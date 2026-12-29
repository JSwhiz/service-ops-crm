'use client';

import { candidateView, priorityAssignment, responseDeadline } from './candidate-view';
import { workspaceHR } from '@/shared/config/workspace';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';

import {
  listCandidateManagers,
  listCandidates,
} from '@/entities/candidate/api/candidate-client';
import {
  CANDIDATE_SLA_OPTIONS,
  CANDIDATE_STATUS_OPTIONS,
  CANDIDATE_TYPE_OPTIONS,
  candidateActiveAssignments,
  candidateAssignmentSla,
  candidatePhones,
  candidateSlaLabel,
  candidateStatusLabel,
  candidateTypeLabel,
} from '@/entities/candidate/lib/candidate-presentation';
import type {
  CandidateArchiveState,
  CandidateListResponse,
  CandidateSlaState,
  CandidateStatus,
  CandidateType,
} from '@/entities/candidate/model/candidate.types';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { formatRegistryDate } from '@/shared/lib/registry-presentation';
import {
  SearchableSelect,
  type SearchableSelectOption,
} from '@/shared/ui/searchable-select/searchable-select';
import { RegistryToolbar } from '@/shared/ui/registry-filters/registry-toolbar';
import type {
  ActiveRegistryFilter,
  AvailableRegistryFilter,
} from '@/shared/ui/registry-filters/registry-toolbar';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { RegistryOpenLink } from '@/shared/ui/data-table/registry-open-link';
import { usePageSizeParam } from '@/shared/lib/use-page-size-param';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';
import styles from './candidate-fields.module.css';
import { Alert, Badge, Button, Surface } from '@/shared/ui/foundation';
import { CreateNavigationLink } from '@/shared/create-navigation';
import { PlusIcon } from '@/shared/ui/icons/icons';
import registryStyles from '@/features/candidate-registry/ui/candidate-registry.module.css';
import { PeopleList, PersonName } from '@/shared/ui/person-presentation/person-presentation';
import { formatUiDate } from '@/shared/lib/format-date';

const EMPTY: CandidateListResponse = {
  items: [],
  page: 1,
  limit: 25,
  total: 0,
  totalPages: 0,
};

const ARCHIVE_FILTER_OPTIONS = [
  { value: 'active', label: 'Активные' },
  { value: 'archived', label: 'В архиве' },
];

export function CandidateRegistry({
  fixedType,
}: {
  fixedType?: CandidateType;
}): React.JSX.Element {
  const { user } = useAuth();
  const accessRevision = useAccessRevision();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sequenceRef = useRef(0);
  const q = searchParams.get('q') ?? '';
  const type =
    fixedType ??
    (searchParams.get('candidateType') as CandidateType | null) ??
    '';
  const status = (searchParams.get('status') as CandidateStatus | null) ?? '';
  const managerUserId = searchParams.get('managerUserId') ?? '';
  const slaState =
    (searchParams.get('slaState') as CandidateSlaState | null) ?? '';
  // Without an explicit filter the registry shows active and archived cards together.
  const archiveParam = searchParams.get('archiveState');
  const archiveFilter: Exclude<CandidateArchiveState, 'all'> | '' =
    archiveParam === 'active' || archiveParam === 'archived' ? archiveParam : '';
  const archiveState: CandidateArchiveState = fixedType
    ? 'active'
    : archiveFilter || 'all';
  const requestedPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const { pageSize, pageSizeOptions, setPageSize } = usePageSizeParam(25);
  const [search, setSearch] = useState(q);
  const [manager, setManager] = useState<SearchableSelectOption | null>(null);
  const [managerFilterActive, setManagerFilterActive] = useState(
    Boolean(managerUserId),
  );
  const [snapshot, setSnapshot] = useState<{
    revision: string;
    result: CandidateListResponse;
  } | null>(null);
  const result = snapshot?.revision === accessRevision ? snapshot.result : EMPTY;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [, setClock] = useState(0);
  const canAccess = user?.capabilities?.canAccessCandidates ?? false;
  const canCreate = user?.capabilities?.canCreateCandidate ?? false;
  const managerView = Boolean(workspaceHR && !user?.capabilities?.canManageCandidates &&
    user?.roleCodes?.some(role => role === 'manager' || role === 'operation_manager'));
  const { scope, managerUserId: assignmentFilter } = candidateView(
    searchParams.get('scope'), managerView, archiveState === 'archived',
    managerUserId, slaState, workspaceHR ? user?.id : undefined,
  );
  const [retry, setRetry] = useState(0);

  const replaceQuery = React.useCallback((updates: Record<string, string | null>): void => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    router.replace(next.size ? `${pathname}?${next}` : pathname, {
      scroll: false,
    });
  }, [pathname, router, searchParams]);

  useEffect(() => setSearch(q), [q]);
  useEffect(
    () => setManagerFilterActive(Boolean(managerUserId)),
    [managerUserId],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim();
      if (value !== q) replaceQuery({ q: value || null, page: null });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q, search, replaceQuery]);
  useEffect(() => {
    if (!canAccess || !managerUserId) {
      setManager(null);
      return;
    }
    let active = true;
    void listCandidateManagers({ selectedId: managerUserId })
      .then(([item]) => {
        if (active)
          setManager(
            item
              ? {
                  value: item.id,
                  label: item.fullName || item.login,
                  description: `@${item.login}`,
                  searchText: item.login,
                }
              : null,
          );
      })
      .catch(() => {
        if (active) setManager(null);
      });
    return () => {
      active = false;
    };
  }, [accessRevision, canAccess, managerUserId]);
  useEffect(() => {
    const sequence = ++sequenceRef.current;
    if (!canAccess) {
      setSnapshot(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    void listCandidates({
      scope,
      q: q || undefined,
      candidateType: type || undefined,
      status: status || undefined,
      managerUserId: assignmentFilter,
      slaState: slaState || undefined,
      archiveState,
      page,
      limit: pageSize,
    })
      .then((next) => {
        if (sequence === sequenceRef.current)
          setSnapshot({ revision: accessRevision, result: next });
      })
      .catch(() => {
        if (sequence === sequenceRef.current)
          setError('Не удалось загрузить кандидатов.');
      })
      .finally(() => {
        if (sequence === sequenceRef.current) setLoading(false);
      });
    return () => {
      if (sequence === sequenceRef.current) sequenceRef.current += 1;
    };
  }, [accessRevision, archiveState, assignmentFilter, canAccess, retry, page, pageSize, q, scope, slaState, status, type]);

  const activeRegistryFilters = [
    !workspaceHR ? {
      id: 'scope', label: 'Кандидаты', value: scope,
      options: [{ value: 'mine', label: 'Мои' }, { value: 'all', label: 'Все доступные' }],
      onChange: (value: string) => replaceQuery({ scope: value, page: null }),
      onRemove: () => replaceQuery({ scope: null, page: null }),
    } : null,
    !fixedType && type
      ? {
          id: 'type',
          label: 'Тип',
          value: type,
          options: CANDIDATE_TYPE_OPTIONS,
          onChange: (value: string) =>
            replaceQuery({ candidateType: value || null, page: null }),
          onRemove: () => replaceQuery({ candidateType: null, page: null }),
        }
      : null,
    status
      ? {
          id: 'status',
          label: 'Статус',
          value: status,
          options: CANDIDATE_STATUS_OPTIONS,
          onChange: (value: string) =>
            replaceQuery({ status: value || null, page: null }),
          onRemove: () => replaceQuery({ status: null, page: null }),
        }
      : null,
    managerFilterActive
      ? {
          id: 'manager',
          label: 'Менеджер',
          value: managerUserId,
          options: manager
            ? [{ value: managerUserId, label: manager.label }]
            : [],
          onChange: (value: string) =>
            replaceQuery({ managerUserId: value || null, ...(value && workspaceHR ? { scope: 'all', archiveState: archiveFilter === 'archived' ? null : archiveFilter } : {}), page: null }),
          onRemove: () => {
            replaceQuery({ managerUserId: null, page: null });
            setManagerFilterActive(false);
          },
          customControl: (
            <SearchableSelect
              label="Менеджер"
              hideLabel
              value={managerUserId}
              selectedOption={manager}
              options={[]}
              placeholder="Все менеджеры"
              minimumSearchLength={2}
              searchPlaceholder="Введите ФИО или логин"
              searchPromptText="Введите не менее 2 символов, чтобы найти менеджера"
              searchInputVariant="registry"
              onChange={(value) =>
                replaceQuery({ managerUserId: value || null, ...(value && workspaceHR ? { scope: 'all', archiveState: archiveFilter === 'archived' ? null : archiveFilter } : {}), page: null })
              }
              asyncSearch={async (value) =>
                (await listCandidateManagers({ q: value })).map((item) => ({
                  value: item.id,
                  label: item.fullName || item.login,
                  description: `@${item.login}`,
                  searchText: item.login,
                }))
              }
            />
          ),
        }
      : null,
    slaState
      ? {
          id: 'sla',
          label: 'Первый ответ',
          value: slaState,
          options: CANDIDATE_SLA_OPTIONS,
          onChange: (value: string) =>
            replaceQuery({ slaState: value || null, page: null }),
          onRemove: () => replaceQuery({ slaState: null, page: null }),
        }
      : null,
    !fixedType && archiveFilter
      ? {
          id: 'archive',
          label: 'Архив',
          value: archiveFilter,
          options: ARCHIVE_FILTER_OPTIONS,
          onChange: (value: string) =>
            replaceQuery({ archiveState: value || null, ...(value === 'archived' ? { scope: 'all', slaState: null, managerUserId: null } : {}), page: null }),
          onRemove: () => replaceQuery({ archiveState: null, page: null }),
        }
      : null,
  ].filter(Boolean) as ActiveRegistryFilter[];
  const availableRegistryFilters = [
    !fixedType && !type
      ? {
          id: 'type',
          label: 'Тип',
          options: CANDIDATE_TYPE_OPTIONS,
          onAdd: (value: string) =>
            replaceQuery({ candidateType: value, page: null }),
        }
      : null,
    !status
      ? {
          id: 'status',
          label: 'Статус',
          options: CANDIDATE_STATUS_OPTIONS,
          onAdd: (value: string) => replaceQuery({ status: value, page: null }),
        }
      : null,
    !managerFilterActive
      ? {
          id: 'manager',
          label: 'Менеджер',
          options: [{ value: 'manager', label: 'Выбрать менеджера' }],
          onAdd: () => setManagerFilterActive(true),
        }
      : null,
    !slaState
      ? {
          id: 'sla',
          label: 'Первый ответ',
          options: CANDIDATE_SLA_OPTIONS,
          onAdd: (value: string) =>
            replaceQuery({ slaState: value, page: null }),
        }
      : null,
    !fixedType && !archiveFilter
      ? {
          id: 'archive',
          label: 'Архив',
          options: ARCHIVE_FILTER_OPTIONS,
          onAdd: (value: string) =>
            replaceQuery({ archiveState: value, ...(value === 'archived' ? { scope: 'all', slaState: null, managerUserId: null } : {}), page: null }),
        }
      : null,
  ].filter(Boolean) as AvailableRegistryFilter[];
  useEffect(() => {
    if (
      !result.items.some((item) =>
        candidateActiveAssignments(item).some(
          (assignment) => !assignment.firstRespondedAt,
        ),
      )
    )
      return;
    const timer = window.setInterval(
      () => setClock((value) => value + 1),
      60_000,
    );
    return () => window.clearInterval(timer);
  }, [result.items]);

  if (!canAccess)
    return <Surface padding="md">У вас нет доступа к кандидатам.</Surface>;
  return (
    <div className="candidate-registry ui-page" data-directory={workspaceHR || undefined}>
      {workspaceHR && !fixedType && <div className="ws-registry-heading">
        <h1 className="ws-module-title">Кандидаты</h1>
        {canCreate && <CreateNavigationLink className="ui-button ui-button--primary" href="/candidates/new"
          title="Добавить кандидата" aria-label="Добавить кандидата"><PlusIcon /></CreateNavigationLink>}
      </div>}
      {workspaceHR && <div className="ops-scopes" role="group" aria-label="Область кандидатов">
        {(managerView ? ['mine', 'all'] : ['all', 'mine']).map(option => (
          <button key={option} type="button"
            aria-pressed={scope === option && archiveState !== 'archived'}
            onClick={() => replaceQuery({ scope: option, archiveState: null, managerUserId: null, page: null })}>
            {option === 'mine' ? 'Мои' : 'Все'}
          </button>
        ))}
        <button type="button" aria-pressed={slaState === 'overdue'}
          onClick={() => replaceQuery({ slaState: slaState === 'overdue' ? null : 'overdue', archiveState: archiveFilter === 'archived' ? null : archiveFilter, page: null })}>Без ответа в срок</button>
        {!fixedType && <button type="button" aria-pressed={archiveState === 'archived'}
          onClick={() => replaceQuery({ archiveState: archiveState === 'archived' ? null : 'archived',
            scope: 'all', slaState: null, managerUserId: null, page: null })}>Архив</button>}
      </div>}
      <RegistryToolbar inlineOnMobile layout={workspaceHR ? 'workspace' : 'default'}
        searchValue={search}
        searchLabel="Поиск по кандидатам"
        searchPlaceholder="ФИО или телефон"
        onSearchChange={setSearch}
        activeFilters={activeRegistryFilters}
        availableFilters={availableRegistryFilters}
        actions={
          !workspaceHR && canCreate && !fixedType ? (
            <CreateNavigationLink title="Добавить кандидата" className="ui-button ui-button--primary" href="/candidates/new">
              <span className="ui-button__icon" aria-hidden="true"><PlusIcon /></span>
              <span className="workspace-create-label">Добавить кандидата</span>
            </CreateNavigationLink>
          ) : null
        }
      />
      {loading ? (
        <div className="ui-empty-state">
          Загрузка...
        </div>
      ) : error ? (
        <Alert tone="warning">
          {error} <Button variant="ghost" onClick={() => setRetry(value => value + 1)}>Повторить</Button>
        </Alert>
      ) : result.items.length === 0 ? (
        <div className="ui-empty-state">
          {scope === 'mine' ? 'Нет кандидатов по вашим назначениям.' : 'Кандидаты не найдены.'}
          {page > 1 && <Button onClick={() => replaceQuery({ page: null })}>На первую страницу</Button>}
          {scope === 'mine' && <Button variant="ghost" onClick={() => replaceQuery({ scope: 'all', page: null })}>Все доступные</Button>}
        </div>
      ) : (
        <>
          <DataTable
            label="Таблица кандидатов"
            className={`data-table ${registryStyles.candidateTable}`}
            frameClassName={registryStyles.candidateTableWrap}
          >
            <thead>
              <tr>
                <th>Кандидат{workspaceHR && ` · ${result.total}`}</th>
                {workspaceHR ? <>
                  <th>Назначение</th>
                  <th>Этап</th>
                  <th>Первый ответ</th>
                </> : <>
                <th>Тип / стадия</th>
                <th>Объект</th>
                <th>Ответственные менеджеры</th>
                <th>Последняя обратная связь</th>
                <th>SLA</th>
                <th>Изменён</th>
                </>}
                <th aria-label="Открыть" />
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => {
                const assignments = candidateActiveAssignments(item);
                const first = priorityAssignment(assignments, assignmentFilter ?? (scope === 'mine' ? user?.id : undefined));
                const stage = <>
                    <div>{candidateTypeLabel(item.candidateType)}</div>
                    <div className="ui-text-muted">
                      {candidateStatusLabel(item.status)}
                    </div>
                </>;
                const site = <>
                    {item.object ? (
                      <>
                        <div>{item.object.name}</div>
                        <div className="ui-text-muted">
                          {[item.object.internalName, item.object.address]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </>
                    ) : (
                      <span className={`ui-text-muted ${registryStyles.noWrap}`}>Не назначен</span>
                    )}
                </>;
                const managers = <>
                    {candidateActiveAssignments(item).length ? (
                      <PeopleList label="Ответственные менеджеры" people={candidateActiveAssignments(item).map((assignment) => ({ ...assignment.manager, id: assignment.id, description: assignment.object?.name ?? 'Без объекта рассмотрения' }))} />
                    ) : (
                      <span className="ui-text-muted">Не назначены</span>
                    )}
                </>;
                const feedback = <>
                    {item.latestFeedback ? (
                      <>
                        {item.latestFeedback.text.length > 120 ? <details className={registryStyles.feedback}><summary>{item.latestFeedback.text.slice(0, 120)}…</summary><p>{item.latestFeedback.text}</p></details> : <div>{item.latestFeedback.text}</div>}
                        <div className="ui-text-muted">
                          {item.latestFeedback.author.fullName} ·{' '}
                          {formatUiDate(item.latestFeedback.createdAt, { time: true })}
                        </div>
                      </>
                    ) : (
                      <span className="ui-text-muted">Пока нет</span>
                    )}
                </>;
                const sla = <>
                    {candidateActiveAssignments(item).length
                      ? candidateActiveAssignments(item).map((assignment) => (
                          <div
                            key={assignment.id}
                            className={styles.assignment}
                          >
                            <span className="ui-text-muted">
                              <PersonName person={assignment.manager} compact />
                              {workspaceHR && assignment.object && ' · ' + assignment.object.name}
                            </span>
                            <span
                              className={
                                styles[candidateAssignmentSla(assignment)]
                              }
                            >
                              {candidateSlaLabel(
                                candidateAssignmentSla(assignment),
                                assignment.responseDueAt,
                              )}
                            </span>
                          </div>
                        ))
                      : candidateSlaLabel('unassigned')}
                </>;
                const updated = <>
                    {formatRegistryDate(item.updatedAt)}
                </>;
                return (
                <tr key={item.id}>
                  <td>
                    <Link href={`/candidates/${item.id}`}>{item.fullName}</Link>
                    {item.deletedAt ? (
                      <Badge className={styles.archivedBadge}>В архиве</Badge>
                    ) : null}
                    {candidatePhones(item).length ? (
                      <div className={`ui-text-muted ${styles.phonePreview}`}>
                        <span>{candidatePhones(item)[0]}</span>
                        {candidatePhones(item).length > 1 ? (
                          <span className={styles.phoneCount}>
                            ещё {candidatePhones(item).length - 1}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <div className="ui-text-muted">Телефон не указан</div>
                    )}
                  </td>
                  {workspaceHR ? <>
                    <td>
                      {first ? <>
                        <div>{first.object?.name ?? item.object?.name ?? 'Без объекта'}</div>
                        <span className="ui-text-muted">{first.manager.fullName || first.manager.login}
                          {assignments.length > 1 && ' · ещё ' + (assignments.length - 1)}</span>
                      </> : item.object ? site : <span className="ui-text-muted">{candidateTypeLabel(item.candidateType)}</span>}
                    </td>
                    <td>{candidateStatusLabel(item.status)}
                      {(first || item.object) && <div className="ui-text-muted">{candidateTypeLabel(item.candidateType)}</div>}
                      {item.latestFeedback && <details className={registryStyles.feedback}>
                      <summary>Обратная связь</summary>{feedback}
                    </details>}</td>
                    <td>{first ? <>
                      <span className={styles[candidateAssignmentSla(first)]}>{responseDeadline(first)}</span>
                      {assignments.length > 1 && <details className={registryStyles.feedback}>
                        <summary>Все сроки · {assignments.length}</summary>{sla}
                      </details>}
                    </> : candidateSlaLabel('unassigned')}<div className="ui-text-muted" title={new Date(item.updatedAt).toLocaleString('ru-RU')}>Изменён {updated}</div></td>
                  </> : <>
                    <td>{stage}</td>
                    <td>{site}</td>
                    <td>{managers}</td>
                    <td>{feedback}</td>
                    <td>{sla}</td>
                    <td title={new Date(item.updatedAt).toLocaleString('ru-RU')}>{updated}</td>
                  </>}
                  <td className="registry-open-cell">
                    <RegistryOpenLink
                      href={`/candidates/${item.id}`}
                      label={`Открыть кандидата ${item.fullName}`}
                    />
                  </td>
                </tr>
                );
              })}
            </tbody>
          </DataTable>
          <div data-prospects={workspaceHR || undefined} className={registryStyles.candidateMobileList}>
            {result.items.map((item) => {
              const assignments = candidateActiveAssignments(item);
              const first = priorityAssignment(assignments, assignmentFilter ?? (scope === 'mine' ? user?.id : undefined));
              const phones = candidatePhones(item);
              return (
              <Link
                key={item.id}
                href={`/candidates/${item.id}`}
                className={`ui-surface ui-surface--padded ${registryStyles.candidateMobileCard}`}
              >
                {workspaceHR ? <div className={registryStyles.summary}>
                  <div>
                    <strong>{item.fullName}</strong>
                    <span>{phones[0] ?? 'Без телефона'}{phones.length > 1 && ' · ещё ' + (phones.length - 1)}</span>
                    <span>{first?.object?.name ?? item.object?.name ?? candidateTypeLabel(item.candidateType)}</span>
                    {first && <span>{first.manager.fullName || first.manager.login}
                      {assignments.length > 1 && ' · ещё ' + (assignments.length - 1)}</span>}
                  </div>
                  <div>
                    <span>{item.deletedAt ? 'В архиве · ' : ''}{candidateStatusLabel(item.status)}</span>
                    {first ? <span className={styles[candidateAssignmentSla(first)]}>{responseDeadline(first)}</span> : <span>Не назначен</span>}
                  </div>
                </div> : <>
                <div className="ui-section-header">
                  <strong>{item.fullName}</strong>
                  <span>{candidateStatusLabel(item.status)}</span>
                </div>
                <div>
                  {candidateTypeLabel(item.candidateType)} ·{' '}
                  {item.object?.name ?? 'Объект не назначен'}
                </div>
                <div>
                  <span className={styles.phones}>
                    {candidatePhones(item).map((phone, index) => (
                      <span key={index}>{phone}</span>
                    ))}
                  </span>
                  {candidateActiveAssignments(item).length
                    ? candidateActiveAssignments(item).map((assignment) => (
                        <div key={assignment.id} className={styles.assignment}>
                          <span>
                            {assignment.manager.fullName ||
                              assignment.manager.login}{' '}
                            ·{' '}
                            {assignment.object?.name ??
                              'Без объекта рассмотрения'}
                          </span>
                          <span
                            className={
                              styles[candidateAssignmentSla(assignment)]
                            }
                          >
                            {candidateSlaLabel(
                              candidateAssignmentSla(assignment),
                              assignment.responseDueAt,
                            )}
                          </span>
                        </div>
                      ))
                    : 'Менеджеры не назначены'}
                </div>
                {item.latestFeedback ? (
                  <div className="ui-text-muted">
                    {item.latestFeedback.text.length > 90
                      ? `${item.latestFeedback.text.slice(0, 90)}…`
                      : item.latestFeedback.text}
                  </div>
                ) : null}
                </>}
              </Link>
            );})}
          </div>
        </>
      )}
      {!loading && !error ? (
        <TablePagination
          page={page}
          totalPages={result.totalPages}
          label="Страницы кандидатов"
          summary={
            result.total > 0
              ? `Показано ${(page - 1) * result.limit + 1}–${Math.min(page * result.limit, result.total)} из ${result.total}`
              : 'Кандидаты не найдены'
          }
          onPageChange={(nextPage) => replaceQuery({ page: String(nextPage) })}
          pageSize={pageSize}
          pageSizeOptions={pageSizeOptions}
          onPageSizeChange={setPageSize}
        />
      ) : null}
    </div>
  );
}
