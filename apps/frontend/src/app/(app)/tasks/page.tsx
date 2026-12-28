'use client';

import Link from 'next/link';

import { workspaceOperations } from '@/shared/config/workspace';

import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { Suspense, useEffect, useMemo, useState } from 'react';

import { listObjects } from '@/entities/object/api/object-client';
import type { ServiceObject } from '@/entities/object/model/object.types';
import { listTasks } from '@/entities/task/api/task-client';
import type { TaskListResponse } from '@/entities/task/model/task.types';
import { listSystemUsers } from '@/entities/user/api/user-client';
import type { SystemUserOption } from '@/entities/user/model/user.types';
import type { TaskFilterValue } from '@/features/task-filters/ui/task-filters';
import { TaskListTable } from '@/features/task-list/ui/task-list-table';
import { RegistryToolbar } from '@/shared/ui/registry-filters/registry-toolbar';
import { SearchableSelect } from '@/shared/ui/searchable-select/searchable-select';
import { TASK_STATUS_OPTIONS, formatTaskDeadline, getCompletionRequirementLabel, getTaskStatusLabel, getTaskPriorityLabel } from '@/shared/lib/task-presentation';
import { getUserDisplayName } from '@/shared/lib/display-name';
import { usePageSizeParam } from '@/shared/lib/use-page-size-param';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { useAuth } from '@/shared/auth/use-auth';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';
import { Button, EmptyState, Surface } from '@/shared/ui/foundation';
import { CreateNavigationLink } from '@/shared/create-navigation';
import { PlusIcon } from '@/shared/ui/icons/icons';
import taskStyles from '@/entities/task/ui/task-ui.module.css';

const EMPTY_RESULT: TaskListResponse = { items: [], page: 1, limit: 20, total: 0, totalPages: 1 };

const TaskDetail = dynamic(() => import('./[id]/task-detail'), { loading: () => <p role="status">Загружаем задачу…</p> });

function watchTask(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export default function TasksPage(): React.JSX.Element {
  const revision = useAccessRevision();
  return <Suspense fallback={<Surface padding="md">Загрузка…</Surface>}><TasksRegistry key={workspaceOperations ? revision : undefined} /></Suspense>;
}

function TasksRegistry(): React.JSX.Element {
  const { user } = useAuth();
  const canCreateTask = user?.capabilities?.canCreateTask ?? false;
  const router = useRouter();
  const searchParams = useSearchParams();
  const { pageSize, pageSizeOptions, setPageSize } = usePageSizeParam(20);
  const queryKey = searchParams.toString();
  const openDueOn = searchParams.get('openDueOn') || undefined;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(EMPTY_RESULT);
  const selected = React.useSyncExternalStore(watchTask, () => location.hash.slice(1), () => '');
  // The initial pane uses only fields already returned for this page. Details,
  // attachments and history are requested only after explicit selection.
  const preview = workspaceOperations && !selected ? result.items[0] : undefined;
  const active = workspaceOperations && result.items.find(item => 'task-' + item.id === selected);
  const detail = useMemo(() => active ? Promise.resolve({ id: active.id }) : null, [active]);
  const [objects, setObjects] = useState<ServiceObject[]>([]);
  const [users, setUsers] = useState<SystemUserOption[]>([]);
  const [objectFilterActive, setObjectFilterActive] = useState(false);
  const [assigneeFilterActive, setAssigneeFilterActive] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const filters = useMemo<TaskFilterValue>(() => ({
    q: searchParams.get('q') ?? '',
    mode: (searchParams.get('mode') as TaskFilterValue['mode']) ?? 'all',
    status: searchParams.get('status') ?? '',
    overdue: searchParams.get('overdue') === 'true',
    objectId: searchParams.get('objectId') ?? '',
    assigneeUserId: searchParams.get('assigneeUserId') ?? '',
    sortBy: (searchParams.get('sortBy') as TaskFilterValue['sortBy']) ?? 'createdAt',
    sortDirection: (searchParams.get('sortDirection') as TaskFilterValue['sortDirection']) ?? 'desc',
  }), [queryKey, searchParams]);

  useEffect(() => {
    setObjectFilterActive(Boolean(filters.objectId));
  }, [filters.objectId]);
  useEffect(() => {
    setAssigneeFilterActive(Boolean(filters.assigneeUserId));
  }, [filters.assigneeUserId]);

  useEffect(() => {
    void Promise.all([
      listObjects(),
      listSystemUsers({ purpose: 'task_assignee' }),
    ]).then(([nextObjects, nextUsers]) => {
      setObjects(nextObjects);
      setUsers(nextUsers);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    const page = Math.max(1, Number(searchParams.get('page') ?? 1));

    void listTasks({
      q: filters.q || undefined,
      status: filters.status || undefined,
      objectId: filters.objectId || undefined,
      assigneeUserId: filters.assigneeUserId || undefined,
      assignedToMe: filters.mode === 'assigned',
      createdByMe: filters.mode === 'created',
      myObjects: filters.mode === 'objects',
      overdue: filters.overdue,
      openDueOn,
      sortBy: filters.sortBy,
      sortDirection: filters.sortDirection,
      page,
      limit: pageSize,
    }).then((next) => {
      if (!cancelled) setResult(next);
    }).catch(() => {
      if (!cancelled) setError('Не удалось загрузить задачи.');
    }).finally(() => {
      if (!cancelled) setIsLoading(false);
    });

    return () => { cancelled = true; };
  }, [filters, pageSize, queryKey, searchParams, attempt, openDueOn]);

  const updateQuery = (changes: Record<string, string | boolean | number>): void => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value === '' || value === false || (key === 'mode' && value === 'all')) next.delete(key);
      else next.set(key, String(value));
    }
    if (!('page' in changes)) next.delete('page');
    router.replace(`/tasks${next.toString() ? `?${next.toString()}` : ''}`);
  };

  const filterOptions = {
    mode: [
      { value: 'assigned', label: 'Мои задачи' },
      { value: 'created', label: 'Созданные мной' },
      { value: 'objects', label: 'Мои объекты' },
    ],
    status: TASK_STATUS_OPTIONS.map(({ value, label }) => ({ value, label })),
    object: objects.map((object) => ({ value: object.id, label: object.name })),
    assignee: users.map((user) => ({ value: user.id, label: getUserDisplayName(user) })),
    overdue: [{ value: 'true', label: 'Только просроченные' }],
    sort: [
      { value: 'createdAt:desc', label: 'Сначала новые' },
      { value: 'updatedAt:desc', label: 'Недавно изменённые' },
      { value: 'dueAt:asc', label: 'Ближайший срок' },
      { value: 'title:asc', label: 'По названию' },
    ],
  };
  const selectedAssignee = users.find((user) => user.id === filters.assigneeUserId);

  const activeFilters = [
    openDueOn ? { id: 'openDueOn', label: 'Открытые к дате', value: openDueOn,
      options: [{ value: openDueOn, label: openDueOn.split('-').reverse().join('.') }],
      onChange: () => undefined, onRemove: () => updateQuery({ openDueOn: '' }) } : null,
    !workspaceOperations && filters.mode !== 'all' ? { id: 'mode', label: 'Контур', value: filters.mode, options: filterOptions.mode, onChange: (value: string) => updateQuery({ mode: value }), onRemove: () => updateQuery({ mode: 'all' }) } : null,
    filters.status ? { id: 'status', label: 'Статус', value: filters.status, options: filterOptions.status, onChange: (value: string) => updateQuery({ status: value }), onRemove: () => updateQuery({ status: '' }) } : null,
    objectFilterActive || filters.objectId ? { id: 'object', label: 'Объект', value: filters.objectId, options: filterOptions.object, onChange: (value: string) => updateQuery({ objectId: value }), onRemove: () => { setObjectFilterActive(false); updateQuery({ objectId: '' }); }, customControl: <SearchableSelect label="Объект" hideLabel value={filters.objectId} options={filterOptions.object} placeholder="Все объекты" searchPlaceholder="Введите название объекта" minimumSearchLength={2} searchPromptText="Введите не менее 2 символов, чтобы найти объект" searchInputVariant="registry" onChange={(value) => updateQuery({ objectId: value })} /> } : null,
    assigneeFilterActive || filters.assigneeUserId ? { id: 'assignee', label: 'Исполнитель', value: filters.assigneeUserId, options: selectedAssignee ? [{ value: selectedAssignee.id, label: getUserDisplayName(selectedAssignee) }] : [], onChange: (value: string) => updateQuery({ assigneeUserId: value }), onRemove: () => { setAssigneeFilterActive(false); updateQuery({ assigneeUserId: '' }); }, customControl: <SearchableSelect label="Исполнитель" hideLabel value={filters.assigneeUserId} options={filterOptions.assignee} selectedOption={selectedAssignee ? { value: selectedAssignee.id, label: getUserDisplayName(selectedAssignee) } : null} placeholder="Все исполнители" searchPlaceholder="Введите имя исполнителя" minimumSearchLength={2} searchPromptText="Введите не менее 2 символов, чтобы найти исполнителя" searchInputVariant="registry" onChange={(value) => updateQuery({ assigneeUserId: value })} /> } : null,
    filters.overdue ? { id: 'overdue', label: 'Срок', value: 'true', options: filterOptions.overdue, onChange: () => undefined, onRemove: () => updateQuery({ overdue: false }) } : null,
    (filters.sortBy !== 'createdAt' || filters.sortDirection !== 'desc') ? { id: 'sort', label: 'Сортировка', value: `${filters.sortBy}:${filters.sortDirection}`, options: filterOptions.sort, onChange: (value: string) => { const [sortBy, sortDirection] = value.split(':') as [TaskFilterValue['sortBy'], TaskFilterValue['sortDirection']]; updateQuery({ sortBy, sortDirection }); }, onRemove: () => updateQuery({ sortBy: 'createdAt', sortDirection: 'desc' }) } : null,
  ].filter((filter): filter is NonNullable<typeof filter> => filter !== null);

  const availableFilters = [
    !workspaceOperations && filters.mode === 'all' ? { id: 'mode', label: 'Контур', options: filterOptions.mode, onAdd: (value: string) => updateQuery({ mode: value }) } : null,
    !filters.status ? { id: 'status', label: 'Статус', options: filterOptions.status, onAdd: (value: string) => updateQuery({ status: value }) } : null,
    !objectFilterActive && !filters.objectId ? { id: 'object', label: 'Объект', options: [{ value: 'object', label: 'Выбрать объект' }], onAdd: () => setObjectFilterActive(true) } : null,
    !assigneeFilterActive && !filters.assigneeUserId ? { id: 'assignee', label: 'Исполнитель', options: [{ value: 'assignee', label: 'Выбрать исполнителя' }], onAdd: () => setAssigneeFilterActive(true) } : null,
    !filters.overdue ? { id: 'overdue', label: 'Срок', options: filterOptions.overdue, onAdd: () => updateQuery({ overdue: true }) } : null,
    filters.sortBy === 'createdAt' && filters.sortDirection === 'desc' ? { id: 'sort', label: 'Сортировка', options: filterOptions.sort, onAdd: (value: string) => { const [sortBy, sortDirection] = value.split(':') as [TaskFilterValue['sortBy'], TaskFilterValue['sortDirection']]; updateQuery({ sortBy, sortDirection }); } } : null,
  ].filter((filter): filter is NonNullable<typeof filter> => filter !== null);

  const createAction = canCreateTask ? <CreateNavigationLink title="Создать задачу" className="ui-button ui-button--primary" href="/tasks/new"><span className="ui-button__icon" aria-hidden="true"><PlusIcon /></span><span className="workspace-create-label">Создать задачу</span></CreateNavigationLink> : undefined;
  const filtered = Boolean(filters.q || filters.mode !== 'all' || activeFilters.length);
  return (
    <div className={`ui-page ${taskStyles.taskRegistry}`} data-ops={workspaceOperations ? 'tasks' : undefined}>
      {workspaceOperations && <>
        <header className="ops-heading">
          <h1>Задачи</h1>
          {!isLoading && !error && <span>{result.total}</span>}
          {createAction}
        </header>
        <div className="ops-scopes" role="group" aria-label="Выбор задач">
          {[{ value: 'all', label: 'Все' }, ...filterOptions.mode].map(option => (
            <button type="button" key={option.value} aria-pressed={filters.mode === option.value}
              onClick={() => updateQuery({ mode: option.value })}>
              {option.value === 'assigned' ? 'Мне' : option.value === 'created' ? 'От меня' : option.label}
            </button>
          ))}
        </div>
      </>}
      <RegistryToolbar layout={workspaceOperations ? 'workspace' : 'default'}
        searchValue={filters.q}
        searchLabel="Поиск по задачам"
        searchPlaceholder={workspaceOperations ? 'Задача, объект, человек' : 'Задача, объект, автор или исполнитель'}
        onSearchChange={(value) => updateQuery({ q: value })}
        activeFilters={activeFilters}
        availableFilters={availableFilters}
        actions={workspaceOperations ? undefined : createAction}
      />
      {isLoading ? <Surface padding="md">Загрузка…</Surface> : error ? (
        <Surface padding="md" className={taskStyles.taskError} role="alert">{error}
          {workspaceOperations && <Button onClick={() => setAttempt(n => n + 1)}>Повторить</Button>}
        </Surface>
      ) : workspaceOperations && !result.total ? (
        <EmptyState title={filtered ? 'Нет задач по этим условиям' : 'Пока нет задач'}
          action={filtered ? <Button onClick={() => {
            setObjectFilterActive(false);
            setAssigneeFilterActive(false);
            updateQuery({ openDueOn: '', q: '', mode: 'all', status: '', overdue: false, objectId: '', assigneeUserId: '', sortBy: '', sortDirection: '' });
          }}>Сбросить фильтры</Button> : undefined} />
      ) : !workspaceOperations ? <TaskListTable items={result.items} /> : (
        <div className="ops-task-space" data-split={Boolean(detail || preview)}>
          <TaskListTable items={result.items} workspace selectedId={active ? active.id : undefined} />
          {preview && <aside className="ops-task-preview" aria-label="Кратко о первой задаче">
            <div className="ui-text-muted">
              {getTaskStatusLabel(preview.status)} · {getTaskPriorityLabel(preview.priority)}
              {preview.isOverdue && <strong className="ops-overdue"> · Просрочено</strong>}
            </div>
            <h2>{preview.title}</h2>
            {preview.description && <p>{preview.description}</p>}
            <dl className="ops-task-facts">
              <div><dt>Срок</dt><dd className={preview.isOverdue ? 'ops-overdue' : undefined}>
                {formatTaskDeadline(preview.dueAt, preview.dueTimeSpecified)}
              </dd></div>
              <div><dt>Отчёт</dt><dd>{getCompletionRequirementLabel(preview.completionRequirement)}</dd></div>
            </dl>
            <dl>
              <div><dt>Выполнено</dt><dd>{preview.completionProgress.completed} из {preview.completionProgress.total}</dd></div>
              <div><dt>Автор</dt><dd>{getUserDisplayName(preview.createdBy)}</dd></div>
              {preview.assignees.some(a => a.isActive) && <div><dt>Исполнители</dt><dd>{preview.assignees.filter(a => a.isActive).map(a => getUserDisplayName(a)).join(', ')}</dd></div>}
              {preview.object && <div><dt>Объект</dt><dd><Link href={`/objects/${preview.object.id}`}>{preview.object.name}</Link></dd></div>}
              {preview.oneTimeOrder && <div><dt>Разовый заказ</dt><dd><Link href={`/one-time-orders/${preview.oneTimeOrder.id}`}>{preview.oneTimeOrder.title}</Link></dd></div>}
            </dl>
            <a className="ui-button ui-button--primary" href={`#task-${preview.id}`}>Открыть задачу</a>
          </aside>}
          {detail && active && <aside key={active.id} className="ops-read" aria-label="Выбранная задача">
            <div><a href="#task-queue" onClick={() => setAttempt(value => value + 1)}>Закрыть</a>
              <a href={'/tasks/' + active.id}>Во весь экран ↗</a></div>
            <TaskDetail params={detail} />
          </aside>}
        </div>
      )}
      {!isLoading && !error && (!workspaceOperations || result.total > 0) ? <TablePagination page={result.page} totalPages={result.totalPages} label="Страницы задач"
        summary={result.total > 0 ? `Показано ${(result.page - 1) * result.limit + 1}–${Math.min(result.page * result.limit, result.total)} из ${result.total}` : 'Задачи не найдены'}
        onPageChange={(page) => updateQuery({ page })}
        pageSize={pageSize} pageSizeOptions={pageSizeOptions} onPageSizeChange={setPageSize} /> : null}
    </div>
  );
}
