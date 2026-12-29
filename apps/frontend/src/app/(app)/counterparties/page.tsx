'use client';

import { workspaceSystem } from '@/shared/config/workspace';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';

import { listCounterparties } from '@/entities/counterparty/api/counterparty-client';
import type {
  CounterpartyListResponse,
} from '@/entities/counterparty/model/counterparty.types';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { getAccessGeneration, isAccessGenerationCurrent } from '@/shared/auth/access-generation';
import { ApiError } from '@/shared/api/fetcher';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { usePageSizeParam } from '@/shared/lib/use-page-size-param';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';

import styles from './counterparties.module.css';
import { formatPhone, getPhoneHref } from '@/shared/lib/phone';
import { Alert, Button, EmptyState, LoadingState, StatusBadge } from '@/shared/ui/foundation';
import { PlusIcon } from '@/shared/ui/icons/icons';
import { CreateNavigationLink } from '@/shared/create-navigation';
import { RegistryToolbar } from '@/shared/ui/registry-filters/registry-toolbar';

const EMPTY: CounterpartyListResponse = {
  items: [],
  page: 1,
  limit: 25,
  total: 0,
  totalPages: 0,
};

const shortDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
});

const fullDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const STATUS_OPTIONS = [
  { value: 'active', label: 'Активные' },
  { value: 'archived', label: 'Архив' },
];

export default function CounterpartiesPage(): React.JSX.Element {
  const { user, capabilitiesRefreshError } = useAuth();
  const accessRevision = useAccessRevision();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sequenceRef = useRef(0);

  const q = searchParams.get('q') ?? '';
  const rawStatus = searchParams.get('status');
  const status = rawStatus === 'active' || rawStatus === 'archived' ? rawStatus : 'all';
  const rawPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const [attempt, setAttempt] = useState(0);
  const { pageSize, pageSizeOptions, setPageSize } = usePageSizeParam(25);

  const [search, setSearch] = useState(q);
  const [result, setResult] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canAccess = user?.capabilities?.canAccessCounterparties ?? false;
  const canCreate = user?.capabilities?.canCreateCounterparty ?? false;
  const requestKey = JSON.stringify([attempt, accessRevision, page, pageSize, q, status]);
  const reading = loading || loadedKey !== requestKey;

  const replaceQuery = (updates: Record<string, string | null>): void => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.replace(next.size ? `${pathname}?${next}` : pathname, {
      scroll: false,
    });
  };

  useEffect(() => setSearch(q), [q]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim();
      if (value !== q) replaceQuery({ q: value || null, page: null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q, search]);

  useEffect(() => {
    const sequence = ++sequenceRef.current;
    const generation = getAccessGeneration();
    let active = true;
    const current = (): boolean => active && sequence === sequenceRef.current && isAccessGenerationCurrent(generation);
    if (!canAccess || capabilitiesRefreshError) {
      setResult(EMPTY);
      setLoadedKey(null);
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setError(null);
    setResult(EMPTY);
    void listCounterparties({ q: q || undefined, status, page, limit: pageSize })
      .then((next) => {
        if (!current()) return;
        setResult(next);
        setLoadedKey(requestKey);
      })
      .catch((caughtError) => {
        if (!current()) return;
        setError(caughtError instanceof ApiError && [403, 404].includes(caughtError.statusCode)
          ? 'Контрагенты не найдены или недоступны.'
          : 'Не удалось загрузить контрагентов. Повторите попытку.');
        setLoadedKey(requestKey);
      })
      .finally(() => { if (current()) setLoading(false); });
    return () => { active = false; };
  }, [canAccess, capabilitiesRefreshError, accessRevision, page, pageSize, q, status, requestKey]);

  if (!canAccess) {
    return (
      <div className={`ui-page counterparty-workspace ${styles.page}`}>
        <EmptyState title="Нет доступа" description="У вас нет доступа к контрагентам." />
      </div>
    );
  }

  if (capabilitiesRefreshError) {
    return <div className={`ui-page counterparty-workspace ${styles.page}`}><Alert tone="warning" role="alert">Доступ к контрагентам не подтверждён. Повторите проверку прав.</Alert></div>;
  }

  return (
    <div className={`ui-page counterparty-workspace ${styles.page}`}>
      {workspaceSystem && <div className="ws-registry-heading">
        <h1 className="ws-module-title">Контрагенты</h1>
        {canCreate && <CreateNavigationLink href="/counterparties/new" className="ui-button ui-button--primary"
          title="Создать контрагента" aria-label="Создать контрагента"><PlusIcon /></CreateNavigationLink>}
      </div>}
          <RegistryToolbar inlineOnMobile layout={workspaceSystem ? 'workspace' : 'default'}
        searchValue={search}
        searchLabel="Поиск контрагентов"
        searchPlaceholder="Название или контакт"
        onSearchChange={setSearch}
        activeFilters={status !== 'all' ? [{
          id: 'status',
          label: 'Статус',
          value: status,
          options: STATUS_OPTIONS,
          onChange: (value) => replaceQuery({ status: value || null, page: null }),
          onRemove: () => replaceQuery({ status: null, page: null }),
        }] : []}
        availableFilters={status === 'all' ? [{
          id: 'status',
          label: 'Статус',
          options: STATUS_OPTIONS,
          onAdd: (value) => replaceQuery({ status: value, page: null }),
        }] : []}
        actions={!workspaceSystem && canCreate ? (
          <CreateNavigationLink href="/counterparties/new" className="ui-button ui-button--primary">
            <span className="ui-button__icon" aria-hidden="true"><PlusIcon /></span>
            Создать контрагента
          </CreateNavigationLink>
        ) : null}
      />

      {reading ? (
        <LoadingState label="Загружаем контрагентов…" />
      ) : error ? (
        <Alert tone="danger" role="alert" action={<Button onClick={() => setAttempt(value => value + 1)}>Повторить</Button>}>{error}</Alert>
      ) : result.items.length === 0 ? (
        <EmptyState
          action={page > 1 ? <Button onClick={() => replaceQuery({ page: null })}>На первую страницу</Button> :
            q || status !== 'all' ? <Button onClick={() => { setSearch(''); replaceQuery({ q: null, status: null, page: null }); }}>Сбросить условия</Button> : undefined}
          title={page > 1 ? 'Страница пуста' : q || status !== 'all' ? 'Ничего не найдено' : 'Контрагентов пока нет'}
          description={q || status !== 'all' ? 'Измените поиск или уберите фильтр.' : undefined}
        />
      ) : (
        <DataTable
          data-list={workspaceSystem ? 'partners' : undefined}
          label="Таблица контрагентов"
          className={styles.table}
          frameClassName={styles.tableScroll}
        >
            <thead>
              <tr>
                <th>Контрагент</th>
                <th>Объекты</th>
                <th>Основной контакт</th>
                <th>Статус</th>
                <th>Изменён</th>
                <th aria-label="Открыть карточку" />
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Link className={styles.entityLink} href={`/counterparties/${item.id}`}>
                      {item.name}
                    </Link>
                    {item.legalName ? (
                      <div className={styles.muted}>{item.legalName}</div>
                    ) : null}
                  </td>
                  <td data-column="Объектов">{item.objectCount}</td>
                  <td data-column="Контакт">
                    {item.contactName || item.contactPhone ? (
                      <>
                        {item.contactName && <div>{item.contactName}</div>}
                        {item.contactPhone ? (
                          <div className={styles.muted}>{getPhoneHref(item.contactPhone)
                            ? <a href={getPhoneHref(item.contactPhone) ?? undefined}>{formatPhone(item.contactPhone)}</a>
                            : item.contactPhone}</div>
                        ) : null}
                      </>
                    ) : (
                      <span className={styles.muted}>Не указан</span>
                    )}
                  </td>
                  <td>
                    <StatusBadge status={item.status}>
                      {item.status === 'active' ? 'Активный' : 'Архив'}
                    </StatusBadge>
                  </td>
                  <td data-column="Изменён" title={fullDateFormatter.format(new Date(item.updatedAt))}>
                    {shortDateFormatter.format(new Date(item.updatedAt))}
                  </td>
                  <td className={styles.actionCell}>
                    <Link className={styles.openLink} href={`/counterparties/${item.id}`} aria-label={`Открыть контрагента ${item.name}`}>
                      ›
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
        </DataTable>
      )}

      {!reading && !error ? (
        <TablePagination
          page={page}
          totalPages={result.totalPages}
          onPageChange={(nextPage) => replaceQuery({ page: String(nextPage) })}
          summary={result.items.length > 0 ? `Показано ${(page - 1) * result.limit + 1}–${Math.min(page * result.limit, result.total)} из ${result.total}` : 'Ничего не найдено'}
          label="Страницы контрагентов"
          pageSize={pageSize}
          pageSizeOptions={pageSizeOptions}
          onPageSizeChange={setPageSize}
        />
      ) : null}
    </div>
  );
}
