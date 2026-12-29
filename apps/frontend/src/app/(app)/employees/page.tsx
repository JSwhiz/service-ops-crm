'use client';

import { workspacePeople } from '@/shared/config/workspace';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';

import {
  listEmployeeObjectReferences,
  listEmployeePositionReferences,
  listEmployees,
} from '@/entities/employee/api/employee-client';
import {
  EMPLOYEE_SCHEDULE_OPTIONS,
  getEmployeeLifecycleBadge,
  getEmployeeScheduleLabel,
  getEmployeeTypeLabel,
} from '@/entities/employee/lib/employee-presentation';
import type {
  EmployeeArchiveState,
  EmployeeListItem,
  EmployeeListResponse,
  EmployeeObjectReference,
  EmployeePositionReference,
  EmployeeSortField,
  EmployeeType,
  EmployeeWorkScheduleCode,
} from '@/entities/employee/model/employee.types';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';
import { RegistryToolbar } from '@/shared/ui/registry-filters/registry-toolbar';
import type { ActiveRegistryFilter, AvailableRegistryFilter } from '@/shared/ui/registry-filters/registry-toolbar';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { RegistryOpenLink } from '@/shared/ui/data-table/registry-open-link';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';
import { CreateNavigationLink } from '@/shared/create-navigation';
import {
  SearchableSelect,
  type SearchableSelectOption,
} from '@/shared/ui/searchable-select/searchable-select';

import { PeopleNavigation } from '@/features/employee-workspace/ui/people-navigation';
import { Select } from '@/shared/ui/searchable-select/select';
import { ChevronDownIcon } from '@/shared/ui/icons/icons';
import styles from '@/features/employee-workspace/ui/employee-workspace.module.css';
import { Alert, Badge, Button, EmptyState, PageHeader, Skeleton } from '@/shared/ui/foundation';
import { formatPhone, getPhoneHref } from '@/shared/lib/phone';
import { RelatedValues } from '@/shared/ui/person-presentation/person-presentation';
import { PlusIcon } from '@/shared/ui/icons/icons';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';

const DEFAULT_LIMIT = 25;
const SORT_FIELDS = new Set<EmployeeSortField>([
  'fullName',
  'position',
  'employmentStatus',
  'employeeType',
  'birthDate',
  'createdAt',
  'updatedAt',
]);
const EMPTY_RESULT: EmployeeListResponse = {
  items: [],
  page: 1,
  limit: DEFAULT_LIMIT,
  total: 0,
  totalPages: 0,
  capabilities: { canCreate: false },
};
const MONTH_OPTIONS: SearchableSelectOption[] = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
].map((label, index) => ({ value: String(index + 1), label }));

function parsePositiveInteger(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseArchiveState(value: string | null): EmployeeArchiveState {
  return value === 'archived' || value === 'all' ? value : 'active';
}

function parseSortField(value: string | null): EmployeeSortField {
  return value && SORT_FIELDS.has(value as EmployeeSortField)
    ? (value as EmployeeSortField)
    : 'fullName';
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : 'Не удалось загрузить реестр сотрудников.';
}

async function searchObjectOptions(
  query: string,
): Promise<SearchableSelectOption[]> {
  return (await listEmployeeObjectReferences(query)).map((object) => ({
    value: object.id,
    label: object.name,
  }));
}

async function searchPositionOptions(
  query: string,
): Promise<SearchableSelectOption[]> {
  return (await listEmployeePositionReferences(query)).map((item) => ({
    value: item.value,
    label: item.label,
  }));
}

function getRegistryTab(
  employeeType: string,
  archiveState: EmployeeArchiveState,
): 'all' | 'regular' | 'one_time' | 'substitution' | 'archived' {
  if (archiveState === 'archived') return 'archived';
  if (employeeType === 'regular') return 'regular';
  if (employeeType === 'one_time') return 'one_time';
  if (employeeType === 'substitution') return 'substitution';
  return 'all';
}

export default function EmployeesPage(): React.JSX.Element {
  const { user } = useAuth();
  const accessRevision = useAccessRevision();
  const [loadedRevision, setLoadedRevision] = useState<string | null>(null);
  const [referencesRevision, setReferencesRevision] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestSequenceRef = useRef(0);
  const registryNavRef = useRef<HTMLElement>(null);
  const canAccessEmployeesHr = user?.capabilities?.canAccessEmployeesHr ?? false;

  const querySearch = searchParams.get('search') ?? '';
  const objectId = searchParams.get('objectId') ?? '';
  const position = searchParams.get('position') ?? '';
  const employmentStatus = searchParams.get('employmentStatus') ?? '';
  const employeeType = searchParams.get('employeeType') ?? '';
  const passportFilter = searchParams.get('passportReceived') ?? '';
  const contractFilter = searchParams.get('contractReceived') ?? '';
  const archiveState = parseArchiveState(searchParams.get('archiveState'));
  const birthMonth = searchParams.get('birthMonth') ?? '';
  const assignmentFilter = searchParams.get('hasActiveObjectAssignment') ?? '';
  const workScheduleCode = searchParams.get('workScheduleCode') ?? '';
  const workTimeSearch = searchParams.get('workTimeSearch') ?? '';
  const sortBy = parseSortField(searchParams.get('sortBy'));
  const sortOrder = searchParams.get('sortOrder') === 'desc' ? 'desc' : 'asc';
  const page = parsePositiveInteger(searchParams.get('page'), 1);
  const requestedLimit = parsePositiveInteger(searchParams.get('limit'), DEFAULT_LIMIT);
  const limit = [25, 50, 100].includes(requestedLimit) ? requestedLimit : DEFAULT_LIMIT;

  const [searchInput, setSearchInput] = useState(querySearch);
  const [workTimeInput, setWorkTimeInput] = useState(workTimeSearch);
  const [workTimeFilterActive, setWorkTimeFilterActive] = useState(Boolean(workTimeSearch));
  const [objectFilterActive, setObjectFilterActive] = useState(Boolean(objectId));
  const [result, setResult] = useState<EmployeeListResponse>(EMPTY_RESULT);
  const [objects, setObjects] = useState<EmployeeObjectReference[]>([]);
  const [positions, setPositions] = useState<EmployeePositionReference[]>([]);
  const [isLoadingReferences, setIsLoadingReferences] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadedReloadKey, setLoadedReloadKey] = useState(-1);

  const replaceQuery = (updates: Record<string, string | null>): void => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const serialized = next.toString();
    router.replace(serialized ? `${pathname}?${serialized}` : pathname, { scroll: false });
  };

  useEffect(() => setSearchInput(querySearch), [querySearch]);
  useEffect(() => setWorkTimeInput(workTimeSearch), [workTimeSearch]);
  useEffect(() => setWorkTimeFilterActive(Boolean(workTimeSearch)), [workTimeSearch]);
  useEffect(() => setObjectFilterActive(Boolean(objectId)), [objectId]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const nextSearch = searchInput.trim();
      const nextWorkTime = workTimeInput.trim();
      if (nextSearch === querySearch && nextWorkTime === workTimeSearch) return;
      replaceQuery({ search: nextSearch || null, workTimeSearch: nextWorkTime || null, page: null });
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [querySearch, searchInput, workTimeInput, workTimeSearch]);

  useEffect(() => {
    if (!canAccessEmployeesHr) return;
    let cancelled = false;
    setIsLoadingReferences(true);
    void Promise.all([
      objectId ? listEmployeeObjectReferences(undefined, objectId) : Promise.resolve([]),
      listEmployeePositionReferences(),
    ])
      .then(([nextObjects, nextPositions]) => {
        if (!cancelled) {
          setObjects(nextObjects);
          setReferencesRevision(accessRevision);
          setPositions(
            position && !nextPositions.some((item) => item.value === position)
              ? [{ value: position, label: position }, ...nextPositions]
              : nextPositions,
          );
        }
      })
      .catch(() => { if (!cancelled) { setObjects([]); setPositions([]); } })
      .finally(() => {
        if (!cancelled) setIsLoadingReferences(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canAccessEmployeesHr, objectId, position, accessRevision]);

  useEffect(() => {
    if (!canAccessEmployeesHr) {
      setResult(EMPTY_RESULT);
      setIsLoading(false);
      return;
    }
    const requestSequence = ++requestSequenceRef.current;
    setIsLoading(true);
    setError(null);
    void listEmployees({
      passportReceived: passportFilter === 'true' ? true : passportFilter === 'false' ? false : undefined,
      contractReceived: contractFilter === 'true' ? true : contractFilter === 'false' ? false : undefined,
      search: querySearch || undefined,
      objectId: objectId || undefined,
      position: position || undefined,
      employmentStatus: employmentStatus || undefined,
      employeeType: (employeeType || undefined) as EmployeeType | undefined,
      workScheduleCode: (workScheduleCode || undefined) as EmployeeWorkScheduleCode | undefined,
      workTimeSearch: workTimeSearch || undefined,
      archiveState,
      birthMonth: birthMonth ? Number(birthMonth) : undefined,
      hasActiveObjectAssignment:
        assignmentFilter === 'true' ? true : assignmentFilter === 'false' ? false : undefined,
      sortBy,
      sortOrder,
      page,
      limit,
    })
      .then((response) => {
        if (requestSequence === requestSequenceRef.current) { setResult(response); setLoadedRevision(accessRevision); setLoadedReloadKey(reloadKey); }
      })
      .catch((loadError) => {
        if (requestSequence === requestSequenceRef.current) setError(getErrorMessage(loadError));
      })
      .finally(() => {
        if (requestSequence === requestSequenceRef.current) setIsLoading(false);
      });
    return () => { requestSequenceRef.current += 1; };
  }, [accessRevision, archiveState, assignmentFilter, birthMonth, canAccessEmployeesHr, employeeType,
    employmentStatus, limit, objectId, page, position, querySearch, reloadKey, sortBy,
    sortOrder, workScheduleCode, workTimeSearch, passportFilter, contractFilter]);

  const tab = getRegistryTab(employeeType, archiveState);

  useEffect(() => {
    const nav = registryNavRef.current;
    const activeTab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !activeTab) return;

    const viewport = nav.getBoundingClientRect();
    const selected = activeTab.getBoundingClientRect();
    // Scroll only the navigation strip; scrollIntoView can also move the page.
    if (selected.left < viewport.left) {
      nav.scrollLeft += selected.left - viewport.left;
    } else if (selected.right > viewport.right) {
      nav.scrollLeft += selected.right - viewport.right;
    }
  }, [tab, canAccessEmployeesHr]);

  const activeFilterCount = [objectId, position, employmentStatus, birthMonth,
    assignmentFilter, workScheduleCode, workTimeSearch, passportFilter, contractFilter].filter(Boolean).length;
  const firstItem = result.total === 0 ? 0 : (result.page - 1) * result.limit + 1;
  const lastItem = Math.min(result.total, result.page * result.limit);
  const selectedObjectOption = referencesRevision === accessRevision ? objects.find((object) => object.id === objectId) : undefined;
  const positionOptions = referencesRevision === accessRevision ? positions.map((item) => ({ value: item.value, label: item.label })) : [];

  const setTab = (nextTab: typeof tab): void => {
    replaceQuery({
      employeeType: nextTab === 'regular' || nextTab === 'one_time' || nextTab === 'substitution' ? nextTab : null,
      archiveState: nextTab === 'archived' ? 'archived' : null,
      page: null,
    });
  };

  const statusOptions = [{ value: 'active', label: 'Работает' }, { value: 'inactive', label: 'Неактивен' }];
  const assignmentOptions = [{ value: 'true', label: 'Назначен на объект' }, { value: 'false', label: 'Без активного объекта' }];
  const sortOptions = [{ value: 'fullName', label: 'ФИО' }, { value: 'position', label: 'Должность' }, { value: 'employeeType', label: 'Тип сотрудника' }, { value: 'employmentStatus', label: 'Статус работы' }, { value: 'birthDate', label: 'Дата рождения' }, { value: 'updatedAt', label: 'Дата изменения' }];
  const sortValue = `${sortBy}:${sortOrder}`;
  const sortValueOptions = sortOptions.flatMap((option) => [{ value: `${option.value}:asc`, label: `${option.label} · по возрастанию` }, { value: `${option.value}:desc`, label: `${option.label} · по убыванию` }]);
  const activeRegistryFilters: ActiveRegistryFilter[] = ([
    ...([
      ['passportReceived', 'Паспорт', passportFilter],
      ['contractReceived', 'Трудовой договор', contractFilter],
    ] as const).filter(([, , value]) => value).map(([id, label, value]) => ({
      id, label, value,
      options: [{ value: 'true', label: 'Получен' }, { value: 'false', label: 'Не получен' }],
      onChange: (nextValue: string) => replaceQuery({ [id]: nextValue || null, page: null }),
      onRemove: () => replaceQuery({ [id]: null, page: null }),
    })),
    objectFilterActive || objectId ? { id: 'object', label: 'Объект', value: objectId, options: selectedObjectOption ? [{ value: objectId, label: selectedObjectOption.name }] : [], onChange: (value: string) => replaceQuery({ objectId: value || null, page: null }), onRemove: () => { setObjectFilterActive(false); replaceQuery({ objectId: null, page: null }); }, customControl: <SearchableSelect label="Объект" hideLabel value={objectId} options={[]} selectedOption={selectedObjectOption ? { value: objectId, label: selectedObjectOption.name } : null} placeholder="Все объекты" loading={isLoadingReferences} asyncSearch={searchObjectOptions} minimumSearchLength={2} searchPlaceholder="Введите название объекта" searchPromptText="Введите не менее 2 символов, чтобы найти объект" searchInputVariant="registry" onChange={(value) => replaceQuery({ objectId: value || null, page: null })} /> } : null,
    position ? { id: 'position', label: 'Должность', value: position, options: positionOptions, onChange: (value: string) => replaceQuery({ position: value || null, page: null }), onRemove: () => replaceQuery({ position: null, page: null }), customControl: <SearchableSelect label="Должность" hideLabel value={position} options={positionOptions} placeholder="Все должности" loading={isLoadingReferences} minimumSearchLength={2} searchPlaceholder="Введите должность" searchPromptText="Введите не менее 2 символов, чтобы найти должность" searchInputVariant="registry" asyncSearch={searchPositionOptions} onChange={(value) => replaceQuery({ position: value || null, page: null })} /> } : null,
    employmentStatus ? { id: 'employment', label: 'Статус работы', value: employmentStatus, options: statusOptions, onChange: (value: string) => replaceQuery({ employmentStatus: value || null, page: null }), onRemove: () => replaceQuery({ employmentStatus: null, page: null }) } : null,
    workScheduleCode ? { id: 'schedule', label: 'График', value: workScheduleCode, options: EMPLOYEE_SCHEDULE_OPTIONS, onChange: (value: string) => replaceQuery({ workScheduleCode: value || null, page: null }), onRemove: () => replaceQuery({ workScheduleCode: null, page: null }) } : null,
    workTimeFilterActive ? { id: 'worktime', label: 'Время работы', value: workTimeSearch, options: [], onChange: (value: string) => setWorkTimeInput(value), onRemove: () => { setWorkTimeInput(''); setWorkTimeFilterActive(false); replaceQuery({ workTimeSearch: null, page: null }); }, customControl: <input aria-label="Фильтр времени работы" placeholder="Например: 08:00–17:00" value={workTimeInput} onChange={(event) => setWorkTimeInput(event.target.value)} /> } : null,
    birthMonth ? { id: 'birth-month', label: 'Месяц рождения', value: birthMonth, options: MONTH_OPTIONS, onChange: (value: string) => replaceQuery({ birthMonth: value || null, page: null }), onRemove: () => replaceQuery({ birthMonth: null, page: null }) } : null,
    assignmentFilter ? { id: 'assignment', label: 'Назначение', value: assignmentFilter, options: assignmentOptions, onChange: (value: string) => replaceQuery({ hasActiveObjectAssignment: value || null, page: null }), onRemove: () => replaceQuery({ hasActiveObjectAssignment: null, page: null }) } : null,
    sortValue !== 'fullName:asc' ? { id: 'sort', label: 'Сортировка', value: sortValue, options: sortValueOptions, onChange: (value: string) => { const [sortBy, sortOrder] = value.split(':') as [EmployeeSortField, 'asc' | 'desc']; replaceQuery({ sortBy, sortOrder: sortOrder === 'asc' ? null : sortOrder, page: null }); }, onRemove: () => replaceQuery({ sortBy: null, sortOrder: null, page: null }) } : null,
  ].filter(Boolean) as ActiveRegistryFilter[]);
  const availableRegistryFilters: AvailableRegistryFilter[] = ([
    ...([
      ['passportReceived', 'Паспорт', passportFilter],
      ['contractReceived', 'Трудовой договор', contractFilter],
    ] as const).filter(([, , value]) => !value).map(([id, label]) => ({
      id, label,
      options: [{ value: 'true', label: 'Получен' }, { value: 'false', label: 'Не получен' }],
      onAdd: (value: string) => replaceQuery({ [id]: value, page: null }),
    })),
    !objectFilterActive && !objectId ? { id: 'object', label: 'Объект', options: [{ value: 'object', label: 'Выбрать объект' }], onAdd: () => setObjectFilterActive(true) } : null,
    !position && positionOptions.length ? { id: 'position', label: 'Должность', options: positionOptions, onAdd: (value: string) => replaceQuery({ position: value, page: null }) } : null,
    !employmentStatus ? { id: 'employment', label: 'Статус работы', options: statusOptions, onAdd: (value: string) => replaceQuery({ employmentStatus: value, page: null }) } : null,
    !workScheduleCode ? { id: 'schedule', label: 'График', options: EMPLOYEE_SCHEDULE_OPTIONS, onAdd: (value: string) => replaceQuery({ workScheduleCode: value, page: null }) } : null,
    !workTimeFilterActive ? { id: 'worktime', label: 'Время работы', options: [{ value: 'worktime', label: 'Указать время' }], onAdd: () => { setWorkTimeFilterActive(true); setWorkTimeInput(''); } } : null,
    !birthMonth ? { id: 'birth-month', label: 'Месяц рождения', options: MONTH_OPTIONS, onAdd: (value: string) => replaceQuery({ birthMonth: value, page: null }) } : null,
    !assignmentFilter ? { id: 'assignment', label: 'Назначение на объект', options: assignmentOptions, onAdd: (value: string) => replaceQuery({ hasActiveObjectAssignment: value, page: null }) } : null,
    sortValue === 'fullName:asc' ? { id: 'sort', label: 'Сортировка', options: sortValueOptions, onAdd: (value: string) => { const [sortBy, sortOrder] = value.split(':') as [EmployeeSortField, 'asc' | 'desc']; replaceQuery({ sortBy, sortOrder: sortOrder === 'asc' ? null : sortOrder, page: null }); } } : null,
  ].filter(Boolean) as AvailableRegistryFilter[]);

  const resetFilters = (): void => {
    setSearchInput('');
    setWorkTimeInput('');
    setWorkTimeFilterActive(false);
    setObjectFilterActive(false);
    replaceQuery({
      search: null, objectId: null, position: null, employmentStatus: null, birthMonth: null,
      hasActiveObjectAssignment: null, workScheduleCode: null, workTimeSearch: null,
      passportReceived: null, contractReceived: null, sortBy: null, sortOrder: null, page: null,
    });
  };

  if (!canAccessEmployeesHr) {
    return <div className={styles.page}><Alert tone="warning">У вас нет доступа к разделу сотрудников.</Alert></div>;
  }

  const renderObjects = (item: EmployeeListItem): React.ReactNode => {
    if (!item.currentObjects.length) return <span className={styles.muted}>Без объекта</span>;
    return <RelatedValues values={item.currentObjects.map((object) => ({ id: object.id, label: object.name }))} label="Объекты сотрудника" />;
  };

  const renderStatus = (item: EmployeeListItem): React.ReactNode => {
    const badge = getEmployeeLifecycleBadge(item);
    return <Badge className={styles.badge} tone={badge.tone}>{badge.label}</Badge>;
  };

  const tabs = [['all', 'Все'], ['regular', 'Постоянные'], ['one_time', 'Разовые'], ['substitution', 'Подменные'], ['archived', 'Архив']] as const;
  const reserve = user?.capabilities?.canAccessCandidates ? <Link href="/employees/reserve">Резерв</Link> : null;
  const renderDocuments = (item: EmployeeListItem) => (
    <span className={item.passportReceived && item.contractReceived ? 'ui-text-muted' : 'people-missing'}>
      {item.passportReceived && item.contractReceived ? 'Получены'
        : item.passportReceived ? 'Нет договора' : item.contractReceived ? 'Нет паспорта' : 'Нет обоих'}
    </span>
  );

  const personMeta = (item: EmployeeListItem): string =>
    workspacePeople ? item.position || getEmployeeTypeLabel(item.employeeType) :
    [item.position ?? 'Должность не указана', item.employeeType !== 'regular' ? getEmployeeTypeLabel(item.employeeType) : null]
      .filter(Boolean).join(' · ');

  const scheduleText = (item: EmployeeListItem): string | null =>
    item.workScheduleCode ? getEmployeeScheduleLabel(item.workScheduleCode, item.workScheduleCustom) : null;

  const toolbar = (
      <RegistryToolbar
        layout={workspacePeople ? 'workspace' : 'default'}
        key={accessRevision}
        searchValue={searchInput}
        searchLabel="Поиск по сотрудникам"
        searchPlaceholder="ФИО или телефон"
        onSearchChange={setSearchInput}
        activeFilters={activeRegistryFilters}
        availableFilters={availableRegistryFilters}
      />
  );

  return (
    <div className={styles.page} data-people={workspacePeople ? 'directory' : undefined} data-ops={workspacePeople ? 'people' : undefined}>
      {loadedRevision !== accessRevision || loadedReloadKey !== reloadKey || error ? <Alert tone={error ? 'danger' : 'info'} action={error ? <Button size="sm" onClick={() => setReloadKey((current) => current + 1)}>Повторить</Button> : undefined}>{error ?? 'Обновляем доступ к сотрудникам…'}</Alert> : null}
      <AccessSnapshotBoundary blocked={loadedRevision !== accessRevision || loadedReloadKey !== reloadKey || !!error}>
      <PageHeader
        title="Сотрудники"
        actions={result.capabilities.canCreate
          ? workspacePeople ? <CreateNavigationLink className="ui-button ui-button--primary ws-add" href="/employees/new"
              title="Добавить сотрудника" aria-label="Добавить сотрудника"><PlusIcon /></CreateNavigationLink>
          : <CreateNavigationLink className="ui-button ui-button--primary" href="/employees/new"><span className="ui-button__icon" aria-hidden="true"><PlusIcon /></span>Добавить сотрудника</CreateNavigationLink>
          : null}
      />

      {workspacePeople && <PeopleNavigation current="employees" />}
      {workspacePeople && <div className="people-filters">{toolbar}{reserve}</div>}
      <nav ref={registryNavRef} className={styles.registryNav} aria-label="Разделы реестра">
        {tabs.map(([value, label]) => (
            <Button key={value} aria-current={tab === value ? 'page' : undefined} onClick={() => setTab(value)}>
              {label}
            </Button>
          ))}
        {workspacePeople ? (
          <span className="people-category">
            <Select value={tab} aria-label="Группа сотрудников" onChange={event => setTab(event.target.value as typeof tab)}>
              {tabs.map(([value, label]) => <option key={value} value={value}>{value === 'all' ? 'Все сотрудники' : label}</option>)}
            </Select>
            {reserve}
          </span>
        ) : reserve}
      </nav>

      {!workspacePeople && toolbar}

      {error ? (
        <Alert tone="danger" title="Список не загрузился"
          action={<Button size="sm" onClick={() => setReloadKey((current) => current + 1)}>Повторить</Button>}>
          {error}
        </Alert>
      ) : !isLoading && result.items.length === 0 ? (
        querySearch || activeFilterCount ? (
          <EmptyState title="Ничего не найдено" description="По заданным условиям сотрудников нет."
            action={<Button onClick={resetFilters}>Сбросить фильтры</Button>} />
        ) : (
          <EmptyState title="Сотрудников пока нет"
            description={archiveState === 'archived' ? 'В архиве нет карточек.' : 'Добавьте первого сотрудника.'}
            action={result.capabilities.canCreate && archiveState !== 'archived'
              ? <CreateNavigationLink className="ui-button ui-button--primary" href="/employees/new"><span className="ui-button__icon" aria-hidden="true"><PlusIcon /></span>Добавить сотрудника</CreateNavigationLink> : undefined} />
        )
      ) : (
        <div aria-busy={isLoading}>
          <DataTable label="Сотрудники" className={styles.registryTable} frameClassName={styles.tableFrame}>
            <colgroup>
              <col className={styles.colPerson} />
              {!workspacePeople && <col className={styles.colPhone} />}
              <col className={styles.colObjects} /><col className={styles.colSchedule} /><col className={styles.colStatus} />
              {workspacePeople && <col className={styles.colPhone} />}
              <col className={styles.colOpen} />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">Сотрудник{workspacePeople && ` · ${result.total}`}</th>
                {!workspacePeople && <th scope="col">Телефон</th>}
                <th scope="col">Объекты</th>
                <th scope="col">Рабочий режим</th>
                <th scope="col">{workspacePeople ? 'Документы' : 'Статус'}</th>
                {workspacePeople && <th scope="col">Телефон</th>}
                <th scope="col" aria-label="Открыть" />
              </tr>
            </thead>
            <tbody>
              {isLoading && result.items.length === 0
                ? Array.from({ length: 6 }, (_unused, index) => (
                  <tr key={index} aria-hidden="true">
                    {Array.from({ length: 6 }, (_cell, cell) => <td key={cell}><Skeleton height={16} /></td>)}
                  </tr>
                ))
                : result.items.map((item) => {
                  const phoneHref = getPhoneHref(item.phone);
                  const href = `/employees/${item.id}`;
                  const phoneCell = (
                    <td>
                        {item.phone
                          ? phoneHref ? <a className={styles.phone} href={phoneHref}>{formatPhone(item.phone)}</a> : item.phone
                          : <span className={styles.muted}>—</span>}
                      </td>
                  );
                  return (
                    <tr
                      key={item.id}
                      onClick={(event) => {
                        const target = event.target as HTMLElement;
                        if (target.closest('a, button, input, select, details') || window.getSelection()?.toString()) return;
                        router.push(href);
                      }}
                    >
                      <td>
                        <span className={styles.person}>
                          <UserAvatar fullName={item.fullName} size="medium" variant="soft" decorative />
                          <span className={styles.personText}>
                            <Link className={styles.personName} href={href} title={item.fullName}>{item.fullName}</Link>
                            <span className={styles.personMeta}>{personMeta(item)}{workspacePeople && <> · {getEmployeeLifecycleBadge(item).label}</>}</span>
                          </span>
                        </span>
                      </td>
                      {!workspacePeople && phoneCell}
                      <td>{renderObjects(item)}{workspacePeople && <small className={styles.personMeta}>{getEmployeeTypeLabel(item.employeeType)}</small>}</td>
                      <td>
                        <span className={styles.cellStack}>
                          {workspacePeople
                            ? <Link href={`${href}?section=schedule`} aria-label={`График и подмены: ${item.fullName}`}>{scheduleText(item) || 'График'} →</Link>
                            : <span>{scheduleText(item) ?? <span className={styles.muted}>Не указан</span>}</span>}
                          {item.workTimeText ? <span className={styles.personMeta} title={item.workTimeText}>{item.workTimeText}</span> : null}
                        </span>
                      </td>
                      <td>{workspacePeople ? renderDocuments(item) : renderStatus(item)}</td>
                      {workspacePeople && phoneCell}
                      <td className="registry-open-cell"><RegistryOpenLink href={href} label={`Открыть: ${item.fullName}`} /></td>
                    </tr>
                  );
                })}
            </tbody>
          </DataTable>

          {workspacePeople && <div className="people-mobile-count"><span>Сотрудники · {result.total}</span><span>Объекты</span></div>}
          <ul className={styles.mobileList} aria-label="Сотрудники">
            {result.items.map((item) => {
              const contacts = (
                <span className={styles.mobileMeta} data-contacts={workspacePeople || undefined}>
                    {workspacePeople && getPhoneHref(item.phone)
                      ? <a href={getPhoneHref(item.phone) ?? undefined}>{formatPhone(item.phone)}</a>
                      : <span>{formatPhone(item.phone) ?? 'Телефон не указан'}</span>}
                    {workspacePeople
                      ? <Link href={`/employees/${item.id}?section=schedule`} aria-label={`График и подмены: ${item.fullName}`}>{scheduleText(item) || 'График'} →</Link>
                      : scheduleText(item) ? <span>{scheduleText(item)}</span> : null}
                  </span>
              );
              return (
              <li key={item.id}>
                <article data-person={workspacePeople || undefined} className={styles.mobileRow}>
                  {workspacePeople ? <>
                    <Link className="people-mobile-person" href={`/employees/${item.id}`}>
                      <UserAvatar fullName={item.fullName} variant="soft" decorative />
                      <span>
                        <strong>{item.fullName}</strong>
                        <small>{personMeta(item)} · {getEmployeeLifecycleBadge(item).label}</small>
                      </span>
                    </Link>
                    <div className="people-mobile-sites">{renderObjects(item)}</div>
                    <details>
                      <summary aria-label={`Телефон, график и документы: ${item.fullName}`}><ChevronDownIcon size={18} /></summary>
                      {contacts}
                      <div className="people-mobile-info">
                        {getEmployeeTypeLabel(item.employeeType)}{item.workTimeText && <> · {item.workTimeText}</>}
                        <div>Документы · {renderDocuments(item)}</div>
                      </div>
                    </details>
                  </> : <>
                  <span className={styles.mobileRowHead}>
                    <span className={styles.person}>
                      <UserAvatar fullName={item.fullName} size="medium" variant="soft" decorative />
                      <span className={styles.personText}>
                        <Link className={styles.personName} href={`/employees/${item.id}`}>{item.fullName}</Link>
                        <span className={styles.personMeta}>{personMeta(item)}</span>
                      </span>
                    </span>
                    {renderStatus(item)}
                  </span>
                  {contacts}
                  {renderObjects(item)}
                  </>}
                </article>
              </li>
              );
            })}
          </ul>
        </div>
      )}

      {result.total > 0 ? (
        <div className={styles.pagination}>
          <TablePagination page={result.page} totalPages={result.totalPages} pending={isLoading} label="Страницы сотрудников"
            summary={`Показано ${firstItem}–${lastItem} из ${result.total}`}
            onPageChange={(nextPage) => replaceQuery({ page: String(nextPage) })}
            pageSize={limit}
            pageSizeOptions={[25, 50, 100]}
            onPageSizeChange={(value) => replaceQuery({ limit: value === DEFAULT_LIMIT ? null : String(value), page: null })} />
        </div>
      ) : null}
      </AccessSnapshotBoundary>
    </div>
  );
}
