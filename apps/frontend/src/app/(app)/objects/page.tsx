'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';

import {
  listObjectRegistrySignals,
  listObjects,
  listObjectsPage,
  type ObjectListPage,
  type ObjectRegistrySignal,
  type ObjectSortField,
} from '@/entities/object/api/object-client';
import type { ServiceObject } from '@/entities/object/model/object.types';
import { classifyObjectRegistrySignal, objectRegistryCutoffs } from '@/entities/object/lib/object-registry-signal';
import { objectArchiveCounts, parseObjectArchiveState } from '@/entities/object/lib/object-registry-archive';
import { WorkspaceTabs } from '@/shared/ui/workspace-tabs/workspace-tabs';
import { ObjectListTable } from '@/features/object-list/ui/object-list-table';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { RegistryToolbar, type ActiveRegistryFilter, type AvailableRegistryFilter } from '@/shared/ui/registry-filters/registry-toolbar';
import { usePageSizeParam } from '@/shared/lib/use-page-size-param';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';

import styles from './objects-registry.module.css';
import { Alert, Button } from '@/shared/ui/foundation';
import { PlusIcon } from '@/shared/ui/icons/icons';
import { CreateNavigationLink } from '@/shared/create-navigation';

const PAGE_LIMIT = 20;
const SIGNAL_BATCH_SIZE = 50;
const SORT_FIELDS = new Set<ObjectSortField>(['name', 'internalName', 'status', 'updatedAt', 'createdAt']);

type ObjectIssueFilter = '' | 'attention' | 'no_responsible' | 'no_employees' | 'attendance_missing' | 'daily_report_missing';

const ISSUE_LABELS: Record<Exclude<ObjectIssueFilter, ''>, string> = {
  attention: 'Требуют внимания',
  no_responsible: 'Нет ответственного',
  no_employees: 'Нет сотрудников',
  attendance_missing: 'Нет отметки присутствия',
  daily_report_missing: 'Нет дневного отчёта',
};

const STATUS_OPTIONS = [
  { value: 'active', label: 'Активный' },
  { value: 'frozen', label: 'Заморожен' },
] as const;

const ISSUE_OPTIONS = Object.entries(ISSUE_LABELS).map(([value, label]) => ({
  value,
  label,
}));

function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function parseSortBy(value: string | null): ObjectSortField {
  return value && SORT_FIELDS.has(value as ObjectSortField) ? value as ObjectSortField : 'updatedAt';
}

function parseIssue(value: string | null): ObjectIssueFilter {
  if (value === 'without_responsible') return 'no_responsible';
  if (value === 'without_employees') return 'no_employees';
  return value && value in ISSUE_LABELS ? value as ObjectIssueFilter : '';
}

function compareObjects(a: ServiceObject, b: ServiceObject, field: ObjectSortField, direction: 'asc' | 'desc'): number {
  const factor = direction === 'asc' ? 1 : -1;
  const value = (item: ServiceObject): string => {
    switch (field) {
      case 'name': return item.name;
      case 'internalName': return item.internalName ?? '';
      case 'status': return item.status;
      case 'createdAt': return item.createdAt;
      case 'updatedAt': return item.updatedAt;
    }
  };
  return value(a).localeCompare(value(b), 'ru') * factor;
}

async function loadOperationalSignals(items: ServiceObject[]): Promise<Map<string, ObjectRegistrySignal>> {
  const ids = items
    .filter((item) => item.capabilities.canViewOperationalSections)
    .map((item) => item.id);
  if (!ids.length) return new Map();

  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += SIGNAL_BATCH_SIZE) {
    batches.push(ids.slice(index, index + SIGNAL_BATCH_SIZE));
  }

  const responses = await Promise.all(batches.map((batch) => listObjectRegistrySignals(batch)));
  const flattened = responses.flat();
  return new Map(flattened.map((item) => [item.objectId, item]));
}

async function filterByOperationalIssue(items: ServiceObject[], issue: ObjectIssueFilter): Promise<ServiceObject[]> {
  if (!issue) return items;

  const now = new Date();
  const { attendanceDue, reportDue } = objectRegistryCutoffs(now);
  const needsSignals = (attendanceDue && (issue === 'attention' || issue === 'attendance_missing')) ||
    (reportDue && (issue === 'attention' || issue === 'daily_report_missing'));
  const signals = needsSignals ? await loadOperationalSignals(items) : undefined;
  return items.filter((item) => {
    const today = classifyObjectRegistrySignal(signals?.get(item.id), now);
    const noResponsible = !item.responsible;
    const noEmployees = item.capabilities.canViewEmployees !== false && item.employees.length === 0;
    const attendanceMissing = today.attendance === 'missing';
    const reportMissing = today.reportNeedsAttention;

    switch (issue) {
      case 'attention': return noResponsible || noEmployees || attendanceMissing || reportMissing;
      case 'no_responsible': return noResponsible;
      case 'no_employees': return noEmployees;
      case 'attendance_missing': return attendanceMissing;
      case 'daily_report_missing': return reportMissing;
      default: return true;
    }
  });
}

export default function ObjectsPage(): React.JSX.Element {
  const { user } = useAuth();
  const accessRevision = useAccessRevision();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const query = searchParams.get('q') ?? '';
  const archiveState = parseObjectArchiveState(searchParams.get('archiveState'), searchParams.get('status'));
  const rawStatus = searchParams.get('status');
  const status = archiveState === 'active' && (rawStatus === 'active' || rawStatus === 'frozen') ? rawStatus : '';
  const issue = parseIssue(searchParams.get('issue'));
  const page = parsePage(searchParams.get('page'));
  const { pageSize, pageSizeOptions, setPageSize } = usePageSizeParam(PAGE_LIMIT);
  const sortBy = parseSortBy(searchParams.get('sortBy'));
  const sortDirection = searchParams.get('sortDirection') === 'asc' ? 'asc' : 'desc';

  const [searchInput, setSearchInput] = useState(query);
  const [result, setResult] = useState<ObjectListPage>({ items: [], page: 1, limit: pageSize, total: 0, totalPages: 0 });
  const [signalSnapshot, setSignalSnapshot] = useState<{
    items: ServiceObject[];
    attempt: number;
    signals: Map<string, ObjectRegistrySignal> | null;
  } | null>(null);
  const [signalAttempt, setSignalAttempt] = useState(0);
  const currentSignals = signalSnapshot?.items === result.items && signalSnapshot.attempt === signalAttempt ? signalSnapshot : null;
  const [resultScope, setResultScope] = useState('');
  const searchScope = JSON.stringify([user?.id, accessRevision, query, status, issue]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const allowCreateObject = user?.capabilities?.canCreateObject ?? false;

  const replaceQuery = (updates: Record<string, string | null>): void => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const serialized = next.toString();
    router.replace(serialized ? `${pathname}?${serialized}` : pathname, { scroll: false });
  };

  useEffect(() => setSearchInput(query), [query]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const nextQuery = searchInput.trim();
      if (nextQuery === query) return;
      replaceQuery({ q: nextQuery || null, page: null });
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchInput, query]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setIsLoading(true);
      setError(null);
      try {
        if (!issue) {
          const response = await listObjectsPage({
            q: query || undefined,
            status: status || undefined,
            archiveState,
            page,
            limit: pageSize,
            sortBy,
            sortDirection,
          });
          if (!cancelled) { setResult(response); setResultScope(searchScope); }
          return;
        }

        const allVisible = await listObjects({ search: query || undefined, archiveState: 'all' });
        const filtered = await filterByOperationalIssue(allVisible, issue);
        const archiveCounts = objectArchiveCounts(filtered);
        const selected = filtered.filter(item => (archiveState === 'archived' ? item.status === 'archived' : item.status !== 'archived') && (!status || item.status === status));
        const sorted = [...selected].sort((a, b) => compareObjects(a, b, sortBy, sortDirection));
        const totalPages = Math.ceil(sorted.length / pageSize);
        const safePage = Math.min(page, Math.max(1, totalPages || 1));
        const start = (safePage - 1) * pageSize;
        if (!cancelled) {
          setResult({
            items: sorted.slice(start, start + pageSize),
            page: safePage,
            limit: pageSize,
            total: sorted.length,
            totalPages,
            archiveCounts,
          });
          setResultScope(searchScope);
        }
      } catch {
        if (!cancelled) setError('Не удалось загрузить список объектов.');
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [archiveState, issue, page, pageSize, query, sortBy, sortDirection, status, searchScope, loadAttempt]);

  useEffect(() => {
    let cancelled = false;
    void loadOperationalSignals(result.items)
      .then((nextSignals) => {
        if (!cancelled) setSignalSnapshot({ items: result.items, attempt: signalAttempt, signals: nextSignals });
      })
      .catch(() => {
        if (!cancelled) setSignalSnapshot({ items: result.items, attempt: signalAttempt, signals: null });
      });
    return () => { cancelled = true; };
  }, [result.items, signalAttempt]);

  const handleSort = (field: ObjectSortField): void => {
    const nextDirection = field === sortBy
      ? sortDirection === 'asc' ? 'desc' : 'asc'
      : field === 'name' || field === 'status' ? 'asc' : 'desc';
    replaceQuery({ sortBy: field, sortDirection: nextDirection, page: null });
  };

  const firstVisible = result.total === 0 ? 0 : (result.page - 1) * result.limit + 1;
  const lastVisible = Math.min(result.page * result.limit, result.total);
  const activeFilters: ActiveRegistryFilter[] = [
    ...(status ? [{
      id: 'status',
      label: 'Статус',
      value: status,
      options: STATUS_OPTIONS,
      onChange: (value: string) => replaceQuery({ status: value, page: null }),
      onRemove: () => replaceQuery({ status: null, page: null }),
    }] : []),
    ...(issue ? [{
      id: 'issue',
      label: 'Операционный сигнал',
      value: issue,
      options: ISSUE_OPTIONS,
      onChange: (value: string) => replaceQuery({ issue: value, page: null }),
      onRemove: () => replaceQuery({ issue: null, page: null }),
    }] : []),
  ];
  const availableFilters: AvailableRegistryFilter[] = [
    ...(!status && archiveState === 'active' ? [{
      id: 'status',
      label: 'Статус',
      options: STATUS_OPTIONS,
      onAdd: (value: string) => replaceQuery({ status: value, page: null }),
    }] : []),
    ...(!issue ? [{
      id: 'issue',
      label: 'Операционный сигнал',
      options: ISSUE_OPTIONS,
      onAdd: (value: string) => replaceQuery({ issue: value, page: null }),
    }] : []),
  ];

  return (
    <div className={`ui-page object-registry ${styles.page}`}>
      <h1 className={styles.pageTitle}>Объекты</h1>
      <RegistryToolbar
        searchValue={searchInput}
        searchLabel="Поиск по объектам"
        searchPlaceholder="Найти объект по названию, адресу, ответственному или менеджеру"
        onSearchChange={setSearchInput}
        activeFilters={activeFilters}
        availableFilters={availableFilters}
        actions={
          allowCreateObject ? (
            <CreateNavigationLink className="ui-button ui-button--primary" href="/objects/new">
              <span className="ui-button__icon" aria-hidden="true"><PlusIcon /></span>Создать объект
            </CreateNavigationLink>
          ) : null
        }
      />
      <div className={styles.viewBar}>
        <div className={styles.tabs}>
          <WorkspaceTabs
            idPrefix="object-registry"
            label="Состояние объектов"
            value={archiveState}
            items={[
              { value: 'active', label: `Действующие (${resultScope === searchScope && result.archiveCounts ? result.archiveCounts.active : '…'})` },
              { value: 'archived', label: `Архив (${resultScope === searchScope && result.archiveCounts ? result.archiveCounts.archived : '…'})` },
            ]}
            onChange={value => replaceQuery({ archiveState: value === 'archived' ? value : null, status: null, page: null })}
          />
        </div>
        {archiveState === 'active' ? (
          <Button size="sm" variant="ghost" aria-pressed={issue === 'attention'}
            onClick={() => replaceQuery({ issue: issue === 'attention' ? null : 'attention', page: null })}>
            Требуют внимания
          </Button>
        ) : null}
      </div>
      <section role="tabpanel" id={`object-registry-panel-${archiveState}`} aria-labelledby={`object-registry-tab-${archiveState}`} className={styles.panel}>
      {isLoading || (!error && resultScope !== searchScope) ? (
        <div className="ui-empty-state" aria-live="polite">Загрузка списка объектов...</div>
      ) : error ? (
        <Alert
          tone="warning"
          role="alert"
          action={<Button size="sm" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>Повторить</Button>}
        >
          {error}
        </Alert>
      ) : (
        <>
          {currentSignals?.signals === null ? (
            <Alert tone="warning" role="status" action={<Button size="sm" onClick={() => setSignalAttempt((attempt) => attempt + 1)}>Обновить сигналы</Button>}>
              Не удалось загрузить сигналы на сегодня.
            </Alert>
          ) : null}
          <ObjectListTable items={result.items} signals={currentSignals?.signals ?? undefined} signalState={currentSignals ? currentSignals.signals ? 'ready' : 'error' : 'loading'} sortBy={sortBy} sortDirection={sortDirection} onSort={handleSort}
            onSortChange={(field, direction) => replaceQuery({ sortBy: field, sortDirection: direction, page: null })}
            registryKey={searchParams.toString()} />
          <TablePagination
            page={result.page}
            totalPages={result.totalPages}
            onPageChange={(page) => replaceQuery({ page: String(page) })}
            pageSize={pageSize}
            pageSizeOptions={pageSizeOptions}
            onPageSizeChange={setPageSize}
            summary={result.total > 0 ? `Показано ${firstVisible}–${lastVisible} из ${result.total}` : 'Ничего не найдено'}
            label="Страницы объектов"
          />
        </>
      )}
      </section>
    </div>
  );
}
