'use client';

import { workspaceObjectDetail } from '@/shared/config/workspace';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { objectDayFocusIds, readObjectDayFocus } from '@/entities/object/lib/object-day-navigation';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { useAuth } from '@/shared/auth/use-auth';
import { getAccessSessionGeneration } from '@/shared/auth/access-generation';
import { AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';
import { isSavedWithoutAccess, type SavedWithoutAccess } from '@/shared/api/saved-without-access';
import { captureObjectWriteFence, objectSavedWithoutAccess } from '@/features/object-shared-ui/object-write-fence';

import { getObjectEquipment } from '@/entities/equipment/api/equipment-client';
import type { EquipmentScope } from '@/entities/equipment/model/equipment.types';
import {
  createObjectInventoryIssue,
  getObjectInventory,
} from '@/entities/inventory/api/inventory-client';
import type { ObjectInventory } from '@/entities/inventory/model/inventory.types';
import {
  addEmployeeToObject,
  createObjectComment,
  getObjectFeed,
  getTodayArrivalPhoto,
  getTodayDailyReport,
  getTodayObjectAttendance,
  listLinkedOneTimeOrders,
  listObjectComments,
  listObjectEmployees,
  removeEmployeeFromObject,
  searchEmployeeDirectory,
  upsertObjectAttendance,
  upsertTodayArrivalPhoto,
  upsertTodayDailyReport,
  updateObjectEmployeeRatePolicy,
  type ObjectAttendanceToday,
} from '@/entities/object/api/object-operations-client';
import {
  addManagerToObject,
  addResponsibleToObject,
  changeObjectStatus,
  getObjectById,
  removeManagerFromObject,
  removeResponsibleFromObject,
} from '@/entities/object/api/object-client';
import type {
  ObjectArrivalPhoto,
  ObjectComment,
  ObjectDailyReport,
  ObjectFeedItem,
  LinkedOneTimeOrderProjection,
} from '@/entities/object/model/object-operations.types';
import type {
  ObjectEmployeeOption,
  ServiceObject,
} from '@/entities/object/model/object.types';
import {
  listFilesByEntity,
  uploadFileToEntity,
} from '@/entities/file/api/file-client';
import type { AttachedFile } from '@/entities/file/model/file.types';
import { ApiError } from '@/shared/api/fetcher';
import { listTasksByObject } from '@/entities/task/api/task-client';
import type { TaskItem } from '@/entities/task/model/task.types';
import {
  listSystemUsers,
  type SystemUserOption,
} from '@/entities/user/api/user-client';
import { EquipmentScopePanel } from '@/features/equipment-scope/ui/equipment-scope-panel';
import { LinkedOneTimeOrdersPanel } from '@/features/linked-one-time-orders/ui/linked-one-time-orders-panel';
import { ObjectArrivalPanel } from '@/features/object-arrival/ui/object-arrival-panel';
import { ObjectAttendancePanel } from '@/features/object-attendance/ui/object-attendance-panel';
import { ObjectSummaryCard, ObjectSummaryDetails } from '@/features/object-card/ui/object-summary-card';
import { ObjectContactsPanel } from '@/features/object-contacts/ui/object-contacts-panel';
import { ObjectPlanningPanel } from '@/features/object-planning/ui/object-planning-panel';
import { ObjectSchedulingPanel } from '@/features/object-scheduling/ui/object-scheduling-panel';
import { TodayShiftsPanel } from '@/features/object-scheduling/ui/today-shifts-panel';
import type { ShiftDayState } from '@/features/object-scheduling/model/shift-day-state';
import { ObjectSetupPanel } from '@/features/object-setup/ui/object-setup-panel';
import { ObjectRubberMatsPanel } from '@/features/object-rubber-mats/ui/object-rubber-mats-panel';
import { ObjectCommentsPanel } from '@/features/object-comments/ui/object-comments-panel';
import { ObjectFeedList } from '@/features/object-feed/ui/object-feed-list';
import { ObjectInventoryPanel } from '@/features/object-inventory/ui/object-inventory-panel';
import { ObjectDailyReportPanel } from '@/features/object-report/ui/object-daily-report-panel';
import { ObjectReportsPanel } from '@/features/object-report/ui/object-reports-panel';
import { ObjectStaffingPanel } from '@/features/object-staffing/ui/object-staffing-panel';
import {
  ObjectPanelError,
  ObjectPanelLoading,
} from '@/features/object-state/ui/object-state-panels';
import { ObjectStatusControlPanel } from '@/features/object-status-control/ui/object-status-control-panel';
import { ObjectTeamPanel } from '@/features/object-team/ui/object-team-panel';
import { ObjectTaskList } from '@/features/task-list/ui/task-list-table';
import { EntityFilesPanel } from '@/shared/ui/entity-files/entity-files-panel';

import styles from './object-detail-workspace.module.css';
import { Alert, Button, Surface } from '@/shared/ui/foundation';

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

function getSectionReadError(error: unknown, section: string, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.statusCode === 403) return `Нет доступа к разделу «${section}».`;
    if (error.statusCode === 404) return `Раздел «${section}» не найден или недоступен.`;
  }
  return getErrorMessage(error, fallback);
}

function todayAsBusinessDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((part) => part.type === 'year')?.value ?? '';
  const month = parts.find((part) => part.type === 'month')?.value ?? '';
  const day = parts.find((part) => part.type === 'day')?.value ?? '';
  return `${year}-${month}-${day}`;
}

const sectionLabels = {
  overview: 'Обзор',
  today: 'Сегодня',
  team: 'Команда',
  contacts: 'Контакты',
  planning: 'Бюджет и сезоны',
  reports: 'Отчёты',
  tasks: 'Задачи',
  inventory: 'Склад',
  equipment: 'Оборудование',
  'rubber-mats': 'Ковры',
  files: 'Файлы',
  history: 'Лента объекта',
} as const;

type ObjectSection = keyof typeof sectionLabels;
const primarySections: ObjectSection[] = ['overview', 'today', 'team'];
const dockSections: ObjectSection[] = [...primarySections, 'tasks'];
const workspaceShortcuts: ObjectSection[] = [...dockSections, 'reports', 'history'];
const secondarySections: Array<{ label: string; links: ObjectSection[] }> = [
  { label: 'Работа', links: ['contacts', 'reports', 'tasks'] },
  { label: 'Ресурсы', links: ['inventory', 'equipment', 'rubber-mats'] },
  { label: 'Сведения', links: ['planning', 'files', 'history'] },
];
const ObjectSectionContext = createContext<ObjectSection>('overview');

function subscribeToSection(onChange: () => void): () => void {
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  let pending = false;
  let active = true;
  function onEntryChange(): void {
    if (pending) return;
    pending = true;
    // Next.js writes router history in useInsertionEffect. Notify React after that commit.
    queueMicrotask(() => {
      pending = false;
      if (active) onChange();
    });
  }
  navigation?.addEventListener('currententrychange', onEntryChange);
  window.addEventListener('hashchange', onEntryChange);
  window.addEventListener('popstate', onEntryChange);
  return () => {
    active = false;
    navigation?.removeEventListener('currententrychange', onEntryChange);
    window.removeEventListener('hashchange', onEntryChange);
    window.removeEventListener('popstate', onEntryChange);
  };
}

function getObjectSection(): ObjectSection {
  const section = window.location.hash.slice(1);
  if (workspaceObjectDetail && section === 'object-day-comments') return 'today';
  if (workspaceObjectDetail && section === 'object-schedule') return 'team';
  if (section === 'compensation-versions') return 'planning';
  if (Object.values(objectDayFocusIds).includes(section as typeof objectDayFocusIds[keyof typeof objectDayFocusIds])) return 'today';
  return Object.hasOwn(sectionLabels, section) ? section as ObjectSection : 'overview';
}

function moveToDayBlock(id: string): void {
  const target = document.getElementById(id);
  target?.scrollIntoView({ block: 'start' });
  target?.focus({ preventScroll: true });
}

function DayIcon({ kind }: { kind: string }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
    <path d={kind === 'shifts' ? 'M4 21a8 8 0 0 1 16 0M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'
      : kind === 'arrival' ? 'M2 7h5l2-3h6l2 3h5v13H2ZM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'
      : kind === 'comments' ? 'M3 4h18v13H10l-6 4v-4H3ZM7 9h10M7 13h7'
      : 'M5 4h14v17H5ZM9 2h6v4H9ZM9 11h6M9 15h6'} />
  </svg>;
}

function WorkspaceSection({
  id,
  title,
  showTitle = false,
  titleAction,
  children,
}: {
  id: ObjectSection;
  title: string;
  showTitle?: boolean;
  titleAction?: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  const selected = useContext(ObjectSectionContext) === id;
  const [visited, setVisited] = useState(selected);
  useEffect(() => { if (selected) setVisited(true); }, [selected]);

  return (
    <section id={id} tabIndex={id === 'today' ? -1 : undefined} className={styles.section} data-active={selected ? true : undefined} aria-labelledby={`${id}-title`}>
      {showTitle ? <div className={styles.sectionTitle}>
        <h2 id={`${id}-title`}>{title}</h2>{titleAction}
      </div> : <h2 id={`${id}-title`} className={styles.visuallyHidden}>{title}</h2>}
      {selected || visited ? children : null}
    </section>
  );
}

export default function ObjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): React.JSX.Element {
  const accessRevision = useAccessRevision();
  const searchParams = useSearchParams();
  const activeSection = useSyncExternalStore(subscribeToSection, getObjectSection, () => 'overview' as ObjectSection);
  const anchor = useSyncExternalStore(subscribeToSection, () => window.location.hash.slice(1), () => '');
  const target = Object.entries(objectDayFocusIds).find(([, id]) => id === anchor);
  const dayFocus = readObjectDayFocus(workspaceObjectDetail && anchor && anchor !== 'today' ? target?.[0] ?? null : searchParams.get('focus'));
  const loadSection = useRef<((section: ObjectSection) => void) | null>(null);
  const surfaceMounted = useRef(true);
  useEffect(() => { surfaceMounted.current = true; return () => { surfaceMounted.current = false; }; }, []);
  const { user, capabilitiesRefreshError, refreshUser } = useAuth();
  const canUploadFile = user?.capabilities?.canUploadFile === true;
  const [loadedAccessRevision, setLoadedAccessRevision] = useState<string | null>(null);
  const [loadedParams, setLoadedParams] = useState<typeof params | null>(null);
  const [objectId, setObjectId] = useState('');
  const [writeAcknowledged, setWriteAcknowledged] = useState<{ objectId: string; actorId: string | undefined; kind: 'arrival' | 'report' | 'comment' | 'workflow' } | null>(null);
  const [checkingWrite, setCheckingWrite] = useState(false);
  const [item, setItem] = useState<ServiceObject | null>(null);
  const visibleSections: ObjectSection[] = ['overview'];
  if (item) {
    if (item.capabilities.canViewOperationalSections) visibleSections.push('today');
    visibleSections.push('team');
    if (item.capabilities.canReadContacts !== false) visibleSections.push('contacts');
    visibleSections.push('planning');
    if (item.capabilities.canViewReportsHistory) visibleSections.push('reports');
    if (item.capabilities.canViewOperationalSections) visibleSections.push('tasks', 'inventory', 'equipment', 'rubber-mats');
    if (item.capabilities.canReadMaterials ?? item.capabilities.canViewOperationalSections) visibleSections.push('files');
    if (item.capabilities.canViewOperationalSections || item.capabilities.canViewReportsHistory) visibleSections.push('history');
  }
  const visibleSection = visibleSections.includes(activeSection) ? activeSection : 'overview';
  const [coreLoading, setCoreLoading] = useState(true);
  const [coreError, setCoreError] = useState<string | null>(null);
  const [coreRetry, setCoreRetry] = useState(0);
  const latestCoreRequest = useRef({ params, coreRetry, accessRevision, capabilitiesRefreshError, userId: user?.id });
  latestCoreRequest.current = { params, coreRetry, accessRevision, capabilitiesRefreshError, userId: user?.id };
  const activeObjectId = useRef('');
  const coreSequence = useRef(0);
  const [financialRevision, setFinancialRevision] = useState(0);
  const [financialAcknowledgement, setFinancialAcknowledgement] = useState<{ params: typeof params; actorId: string | undefined; sessionGeneration: number } | null>(null);
  const financialAcknowledgementSession = getAccessSessionGeneration();

  useEffect(() => {
    // Sections arrive after the initial document; resolve a deep link only
    // once their anchors exist (including links from budget notifications).
    if (!capabilitiesRefreshError && !coreLoading && !coreError && loadedAccessRevision === accessRevision && loadedParams === params &&
        window.location.hash && getObjectSection() === visibleSection && !(visibleSection === 'today' && dayFocus)) {
      if (workspaceObjectDetail && window.location.hash === '#object-schedule' && schedulePanel.current) {
        schedulePanel.current.open = true;
        setScheduleOpenedFor(objectId);
      }
      if (workspaceObjectDetail && window.location.hash === '#overview') {
        document.querySelector('[data-object-view]')?.scrollIntoView({block:'start'});
        return;
      }
      (document.getElementById(window.location.hash.slice(1)) ?? document.getElementById(visibleSection))?.scrollIntoView({ block: 'start' });
    }
  }, [coreLoading, coreError, objectId, loadedAccessRevision, accessRevision, loadedParams, params, capabilitiesRefreshError, dayFocus, visibleSection, anchor]);

  const [responsibleCandidates, setResponsibleCandidates] = useState<SystemUserOption[]>([]);
  const [managerCandidates, setManagerCandidates] = useState<SystemUserOption[]>([]);
  const [teamUsersLoading, setTeamUsersLoading] = useState(false);
  const [teamUsersError, setTeamUsersError] = useState<string | null>(null);

  const [assignedEmployees, setAssignedEmployees] = useState<ObjectEmployeeOption[]>([]);
  const [assignedEmployeesLoading, setAssignedEmployeesLoading] = useState(true);
  const [assignedEmployeesError, setAssignedEmployeesError] = useState<string | null>(null);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const schedulePanel = useRef<HTMLDetailsElement>(null);
  const [scheduleOpenedFor, setScheduleOpenedFor] = useState<string | null>(null);
  const [directoryEmployees, setDirectoryEmployees] = useState<ObjectEmployeeOption[]>([]);
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const [directoryError, setDirectoryError] = useState<string | null>(null);

  const [sourceDate, setSourceDate] = useState<string | null>(null);
  const [suggestedAttendance, setSuggestedAttendance] = useState<string[]>([]);
  const [attendanceEmployeeIds, setAttendanceEmployeeIds] = useState<string[]>([]);
  const [attendancePolicy, setAttendancePolicy] = useState<Pick<ObjectAttendanceToday, 'attendanceMode' | 'needsAttendanceReconciliation'> | null>(null);
  const [attendanceEmployeeFacts, setAttendanceEmployeeFacts] = useState<ObjectAttendanceToday['employeeFacts']>([]);
  const [attendanceEmployees, setAttendanceEmployees] = useState<ObjectEmployeeOption[]>([]);
  const [attendanceLoading, setAttendanceLoading] = useState(true);
  const [attendanceError, setAttendanceError] = useState<string | null>(null);
  const [shiftDayState, setShiftDayState] = useState<(ShiftDayState & { objectId: string }) | null>(null);
  const onShiftDayStateChange = useCallback((state: ShiftDayState): void => {
    setShiftDayState({ ...state, objectId });
  }, [objectId]);
  const currentShiftDay = shiftDayState?.objectId === objectId ? shiftDayState : null;
  const scheduledAttendance = attendancePolicy?.attendanceMode === 'scheduled' || currentShiftDay?.owned === true;
  const legacyAttendanceReadOnlyReason = !scheduledAttendance && (!currentShiftDay?.checked || currentShiftDay.pending)
    ? 'Проверяем отметки за сегодня. Если проверка не завершится, обновите блок «Смены сегодня».'
    : undefined;

  const [arrival, setArrival] = useState<ObjectArrivalPhoto | null>(null);
  const [arrivalLoading, setArrivalLoading] = useState(true);
  const [arrivalError, setArrivalError] = useState<string | null>(null);
  const [report, setReport] = useState<ObjectDailyReport | null>(null);
  const [reportLoading, setReportLoading] = useState(true);
  const [reportError, setReportError] = useState<{ message: string; denied: boolean } | null>(null);
  const [comments, setComments] = useState<ObjectComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [feed, setFeed] = useState<ObjectFeedItem[]>([]);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [linkedOrders, setLinkedOrders] = useState<LinkedOneTimeOrderProjection[]>([]);
  const [linkedOrdersLoading, setLinkedOrdersLoading] = useState(true);
  const [linkedOrdersError, setLinkedOrdersError] = useState<string | null>(null);
  const [objectFiles, setObjectFiles] = useState<AttachedFile[]>([]);
  const [objectFilesLoading, setObjectFilesLoading] = useState(true);
  const [objectFilesError, setObjectFilesError] = useState<string | null>(null);
  const [objectInventory, setObjectInventory] = useState<ObjectInventory | null>(null);
  const [objectInventoryLoading, setObjectInventoryLoading] = useState(true);
  const [objectInventoryError, setObjectInventoryError] = useState<string | null>(null);
  const [objectEquipment, setObjectEquipment] = useState<EquipmentScope | null>(null);
  const [objectEquipmentLoading, setObjectEquipmentLoading] = useState(true);
  const [objectEquipmentError, setObjectEquipmentError] = useState<string | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(true);
  const [tasksError, setTasksError] = useState<string | null>(null);

  const canManageResponsibles = item?.capabilities.canManageResponsibles ?? false;
  const canManageManagers = item?.capabilities.canManageManagers ?? false;
  const canManageObjectStatus = Boolean(item && (
    (item.status !== 'active' && (item.status === 'archived' ? item.capabilities.canRestore ?? item.capabilities.canChangeStatus : item.capabilities.canChangeStatus)) ||
    (item.status !== 'frozen' && (item.capabilities.canFreeze ?? item.capabilities.canChangeStatus)) ||
    (item.status !== 'archived' && (item.capabilities.canArchive ?? item.capabilities.canChangeStatus))
  ));

  const isCurrentObjectRead = (id: string): boolean => activeObjectId.current === id &&
    !latestCoreRequest.current.capabilitiesRefreshError &&
    latestCoreRequest.current.params === params && latestCoreRequest.current.accessRevision === accessRevision &&
    latestCoreRequest.current.coreRetry === coreRetry;

  const captureOperation = () => {
    const targetId = objectId;
    const identity = user?.id;
    const requestParams = params;
    const fence = captureObjectWriteFence(() => surfaceMounted.current && activeObjectId.current === targetId && latestCoreRequest.current.params === requestParams && latestCoreRequest.current.userId === identity);
    const current = () => fence.current() && isCurrentObjectRead(targetId);
    const acknowledge = (kind: 'arrival' | 'report' | 'comment' | 'workflow', refreshSession = true) => {
      if (fence.sameTarget()) { setWriteAcknowledged({ objectId: targetId, actorId: identity, kind }); if (refreshSession) void refreshUser({ force: true }).catch(() => undefined); }
      return objectSavedWithoutAccess;
    };
    return { targetId, current, acknowledge };
  };

  const saveTeamChange = async (write: () => Promise<ServiceObject | SavedWithoutAccess>): Promise<void | SavedWithoutAccess> => {
    const operation = captureOperation();
    if (!operation.current()) throw new Error('Доступ изменился. Выбранные данные сохранены.');
    const result = await write();
    if (isSavedWithoutAccess(result) || !operation.current() || result.id !== operation.targetId) return operation.acknowledge('workflow', false);
    // The backend projected this DTO for the fresh subject. No second read.
    setItem(result);
  };
  const loadCore = async (id: string, isCancelled: () => boolean = () => false, publish = true): Promise<ServiceObject | null> => {
    if (isCancelled() || !isCurrentObjectRead(id)) return null;
    const sequence = ++coreSequence.current;
    const isCurrent = (): boolean => !isCancelled() && isCurrentObjectRead(id) && sequence === coreSequence.current;
    setCoreLoading(true);
    setCoreError(null);
    try {
      const response = await getObjectById(id);
      if (!isCurrent()) return null;
      if (publish) setItem(response);
      return response;
    } catch (error) {
      if (isCurrent()) {
        const message = error instanceof ApiError
          ? error.statusCode === 404
            ? 'Объект не найден или недоступен.'
            : error.statusCode === 403
              ? 'Нет доступа к просмотру объекта.'
              : 'Не удалось загрузить объект. Повторите попытку.'
          : 'Не удалось загрузить объект. Повторите попытку.';
        setCoreError(message);
      }
      return null;
    } finally {
      if (isCurrent()) setCoreLoading(false);
    }
  };

  const loadArrival = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setArrivalLoading(true); setArrivalError(null);
    try { const response = await getTodayArrivalPhoto(id); if (!isCancelled()) setArrival(response); }
    catch (error) { if (!isCancelled()) setArrivalError(getErrorMessage(error, 'Не удалось загрузить фото прибытия.')); }
    finally { if (!isCancelled()) setArrivalLoading(false); }
  };
  const loadReport = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setReportLoading(true); setReportError(null);
    try { const response = await getTodayDailyReport(id); if (!isCancelled()) setReport(response); }
    catch (error) {
      if (!isCancelled()) setReportError({
        message: getSectionReadError(error, 'Ежедневный отчёт', 'Не удалось загрузить отчёт дня.'),
        denied: error instanceof ApiError && error.statusCode === 403,
      });
    }
    finally { if (!isCancelled()) setReportLoading(false); }
  };
  const loadComments = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setCommentsLoading(true); setCommentsError(null);
    try { const response = await listObjectComments(id); if (!isCancelled()) setComments(response); }
    catch (error) { if (!isCancelled()) setCommentsError(getErrorMessage(error, 'Не удалось загрузить комментарии объекта.')); }
    finally { if (!isCancelled()) setCommentsLoading(false); }
  };
  const loadFeed = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setFeedLoading(true); setFeedError(null);
    try { const response = await getObjectFeed(id); if (!isCancelled()) setFeed(response); }
    catch (error) { if (!isCancelled()) setFeedError(getErrorMessage(error, 'Не удалось загрузить ленту объекта.')); }
    finally { if (!isCancelled()) setFeedLoading(false); }
  };
  const loadTasks = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setTasksLoading(true); setTasksError(null);
    try { const response = await listTasksByObject(id); if (!isCancelled()) setTasks(response); }
    catch (error) { if (!isCancelled()) setTasksError(getErrorMessage(error, 'Не удалось загрузить задачи объекта.')); }
    finally { if (!isCancelled()) setTasksLoading(false); }
  };
  const loadLinkedOrders = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setLinkedOrdersLoading(true); setLinkedOrdersError(null);
    try { const response = await listLinkedOneTimeOrders(id); if (!isCancelled()) setLinkedOrders(response); }
    catch (error) { if (!isCancelled()) setLinkedOrdersError(getSectionReadError(error, 'Связанные разовые заказы', 'Не удалось загрузить связанные разовые заказы.')); }
    finally { if (!isCancelled()) setLinkedOrdersLoading(false); }
  };
  const loadObjectInventory = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setObjectInventoryLoading(true); setObjectInventoryError(null);
    try { const response = await getObjectInventory(id); if (!isCancelled()) setObjectInventory(response); }
    catch (error) { if (!isCancelled()) setObjectInventoryError(getSectionReadError(error, 'Расходники объекта', 'Не удалось загрузить расходники объекта.')); }
    finally { if (!isCancelled()) setObjectInventoryLoading(false); }
  };
  const loadObjectEquipment = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setObjectEquipmentLoading(true); setObjectEquipmentError(null);
    try { const response = await getObjectEquipment(id); if (!isCancelled()) setObjectEquipment(response); }
    catch (error) { if (!isCancelled()) setObjectEquipmentError(getSectionReadError(error, 'Оборудование объекта', 'Не удалось загрузить оборудование объекта.')); }
    finally { if (!isCancelled()) setObjectEquipmentLoading(false); }
  };
  const loadObjectFiles = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id), background = false): Promise<void> => {
    if (isCancelled()) return;
    if (!background) setObjectFilesLoading(true);
    setObjectFilesError(null);
    try { const response = await listFilesByEntity('object', id); if (!isCancelled()) setObjectFiles(response); }
    catch (error) { if (!isCancelled()) setObjectFilesError(getErrorMessage(error, 'Не удалось загрузить файлы объекта.')); }
    finally { if (!background && !isCancelled()) setObjectFilesLoading(false); }
  };
  const loadAssignedEmployees = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setAssignedEmployeesLoading(true); setAssignedEmployeesError(null);
    try { const response = await listObjectEmployees(id); if (!isCancelled()) setAssignedEmployees(Array.isArray(response) ? response : []); }
    catch (error) { if (!isCancelled()) setAssignedEmployeesError(getErrorMessage(error, 'Не удалось загрузить текущий состав сотрудников.')); }
    finally { if (!isCancelled()) setAssignedEmployeesLoading(false); }
  };
  const loadDirectory = async (id: string, search: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setDirectoryLoading(true); setDirectoryError(null);
    try { const response = await searchEmployeeDirectory(id, search); if (!isCancelled()) setDirectoryEmployees(Array.isArray(response) ? response : []); }
    catch (error) { if (!isCancelled()) setDirectoryError(getErrorMessage(error, 'Не удалось загрузить справочник сотрудников.')); }
    finally { if (!isCancelled()) setDirectoryLoading(false); }
  };
  const loadAttendance = async (id: string, isCancelled: () => boolean = () => !isCurrentObjectRead(id)): Promise<void> => {
    if (isCancelled()) return;
    setAttendanceLoading(true); setAttendanceError(null);
    try {
      const response = await getTodayObjectAttendance(id);
      if (!isCancelled()) {
        setAttendancePolicy({ attendanceMode: response.attendanceMode, needsAttendanceReconciliation: response.needsAttendanceReconciliation });
        // A proposed roster is not evidence that anyone has arrived.
        setSourceDate(response.prefillSourceDate ?? null);
        setSuggestedAttendance(response.attendanceMode !== 'scheduled' && !response.submittedAt &&
          !response.employeeIds?.length && !response.employeeFacts?.length ? response.suggestedEmployeeIds ?? [] : []);
        setAttendanceEmployeeIds(response.employeeIds ?? []);
        setAttendanceEmployeeFacts(response.employeeFacts ?? []);
        setAttendanceEmployees(Array.isArray(response.employees) ? response.employees : []);
      }
    } catch (error) {
      if (!isCancelled()) setAttendanceError(getErrorMessage(error, 'Не удалось загрузить отметку присутствия за сегодня.'));
    } finally {
      if (!isCancelled()) setAttendanceLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const isRequestCurrent = (): boolean => !cancelled && latestCoreRequest.current.params === params &&
      !latestCoreRequest.current.capabilitiesRefreshError &&
      latestCoreRequest.current.accessRevision === accessRevision && latestCoreRequest.current.coreRetry === coreRetry;
    loadSection.current = null;
    setLoadedAccessRevision(null);
    if (capabilitiesRefreshError) return;
    setCoreLoading(true);
    setCoreError(null);
    void (async () => {
      const resolved = await params;
      if (!isRequestCurrent()) return;
      if (activeObjectId.current !== resolved.id) {
        setItem(null);
        activeObjectId.current = resolved.id;
      }
      setObjectId(resolved.id);
      const isCancelled = (): boolean => !isRequestCurrent() || activeObjectId.current !== resolved.id;
      const core = await loadCore(resolved.id, isCancelled, false);
      if (!core || isCancelled()) return;

      setTeamUsersLoading(core.capabilities.canManageResponsibles || core.capabilities.canManageManagers);
      setTeamUsersError(null);
      setAssignedEmployees([]); setAssignedEmployeesLoading(true); setAssignedEmployeesError(null);
      setDirectoryLoading(true); setDirectoryError(null);
      setArrivalLoading(true); setArrivalError(null);
      setAttendanceLoading(true); setAttendanceError(null); setAttendancePolicy(null);
      setReportLoading(true); setReportError(null);
      setCommentsLoading(true); setCommentsError(null);
      setFeedLoading(true); setFeedError(null);
      setLinkedOrdersLoading(true); setLinkedOrdersError(null);
      setObjectInventoryLoading(true); setObjectInventoryError(null);
      setObjectEquipmentLoading(true); setObjectEquipmentError(null);
      setObjectFilesLoading(true); setObjectFilesError(null);
      setTasksLoading(true); setTasksError(null);

      const readEmployees = core.capabilities.canViewEmployees !== false ? [loadAssignedEmployees] : [];
      const reads: Partial<Record<ObjectSection, typeof readEmployees>> = core.capabilities.canViewOperationalSections ? {
        overview: [loadLinkedOrders],
        today: [...readEmployees, loadArrival, loadAttendance, ...(core.capabilities.canViewReportsHistory ? [loadReport] : []), loadComments],
        team: readEmployees,
        tasks: [loadTasks],
        inventory: [loadObjectInventory],
        equipment: [loadObjectEquipment],
        history: [loadFeed],
      } : { team: readEmployees };
      if (core.capabilities.canReadMaterials ?? core.capabilities.canViewOperationalSections) reads.files = [loadObjectFiles];
      const requested = new Set<typeof loadAssignedEmployees>();
      loadSection.current = section => {
        if (isCancelled()) return;
        for (const read of reads[section] ?? []) {
          if (requested.has(read)) continue;
          requested.add(read);
          void read(resolved.id, isCancelled);
        }
      };
      setItem(core);
      setLoadedAccessRevision(accessRevision);
      setLoadedParams(params);
    })().catch((error) => {
      if (!isRequestCurrent()) return;
      setCoreError(getErrorMessage(error, 'Не удалось загрузить объект. Повторите попытку.'));
      setCoreLoading(false);
    });
    return () => { cancelled = true; };
  }, [params, coreRetry, accessRevision, capabilitiesRefreshError]);

  const accessReady = !capabilitiesRefreshError && !coreLoading && !coreError && loadedAccessRevision === accessRevision && loadedParams === params;
  useEffect(() => {
    if (accessReady) loadSection.current?.(visibleSection);
  }, [accessReady, visibleSection, accessRevision, params, coreRetry]);

  const lastDayFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!accessReady || activeSection !== 'today' || !dayFocus) {
      lastDayFocus.current = null;
      return;
    }
    if ((dayFocus === 'attendance' && attendanceLoading)
      || (dayFocus === 'arrival' && arrivalLoading)
      || (dayFocus === 'report' && item?.capabilities.canViewReportsHistory && reportLoading)) return;
    const key = `${objectId}:${dayFocus}`;
    if (lastDayFocus.current === key) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(objectDayFocusIds[dayFocus]) ?? document.getElementById('today');
      if (!target) return;
      lastDayFocus.current = key;
      moveToDayBlock(target.id);
    });
    return () => cancelAnimationFrame(frame);
  }, [accessReady, activeSection, dayFocus, objectId, attendanceLoading, arrivalLoading, reportLoading, item?.capabilities.canViewReportsHistory]);

  useEffect(() => {
    if (!accessReady || visibleSection !== 'overview' || !objectId || !item) return;
    if (!canManageResponsibles && !canManageManagers) {
      setResponsibleCandidates([]); setManagerCandidates([]); setTeamUsersError(null); setTeamUsersLoading(false); return;
    }
    let cancelled = false;
    void (async () => {
      setTeamUsersLoading(true); setTeamUsersError(null);
      try {
        const [responsibles, managers] = await Promise.all([
          canManageResponsibles ? listSystemUsers({ purpose: 'object_responsible', objectId }) : Promise.resolve([]),
          canManageManagers ? listSystemUsers({ purpose: 'object_manager', objectId }) : Promise.resolve([]),
        ]);
        if (!cancelled) { setResponsibleCandidates(responsibles); setManagerCandidates(managers); }
      } catch (error) {
        if (!cancelled) setTeamUsersError(getErrorMessage(error, 'Не удалось загрузить кандидатов для команды объекта.'));
      } finally { if (!cancelled) setTeamUsersLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [objectId, item, accessReady, visibleSection, canManageResponsibles, canManageManagers]);

  useEffect(() => {
    if (!accessReady || activeSection !== 'team' || !objectId || !item?.capabilities.canManageEmployees) return;
    let cancelled = false;
    const timeout = window.setTimeout(() => void loadDirectory(objectId, employeeSearch, () => cancelled), 250);
    return () => { cancelled = true; window.clearTimeout(timeout); };
  }, [objectId, employeeSearch, item?.capabilities.canManageEmployees, accessRevision, activeSection, accessReady]);

  if (financialAcknowledgement?.params === params && financialAcknowledgement.actorId === user?.id && financialAcknowledgement.sessionGeneration === getAccessSessionGeneration()) {
    return <div className="ui-page"><Alert tone="success" role="status">Изменение сохранено. Подробности сейчас недоступны.</Alert><Link href="/objects">К объектам</Link></div>;
  }

  const dayPanel = anchor === 'object-day-comments' ? 'comments'
    : dayFocus === 'report' && item?.capabilities.canViewReportsHistory ? 'report'
    : dayFocus === 'arrival' ? 'arrival' : 'shifts';
  const dayLinks = [
    { id: 'shifts', href: objectDayFocusIds.shifts, label: 'Смена', short: 'Смены' },
    ...(item?.capabilities.canViewReportsHistory && !reportError?.denied
      ? [{ id: 'report', href: objectDayFocusIds.report, label: 'Дневной отчёт', short: 'Отчёт' }] : []),
    { id: 'arrival', href: objectDayFocusIds.arrival, label: 'Фото прибытия', short: 'Фото' },
    { id: 'comments', href: 'object-day-comments', label: 'Комментарии', short: 'Комментарии' },
  ];
  const renderSectionLinks = (sections: ObjectSection[]) => sections.map(section => (
    <a key={section} href={`#${section}`} data-shortcut={workspaceObjectDetail && workspaceShortcuts.includes(section) || undefined} aria-current={section === visibleSection ? 'location' : undefined}
      onClick={event => {
        const menu = event.currentTarget.closest('details');
        if (menu) {
          menu.open = false;
          menu.querySelector('summary')?.focus({ preventScroll: true });
        }
      }}>
      {workspaceObjectDetail && dockSections.includes(section) && (
        <svg className={styles.tabIcon} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d={section === 'overview' ? 'M4 20V7l8-4 8 4v13H4ZM9 20v-6h6v6M9 10h1m4 0h1'
            : section === 'tasks' ? 'M4 3h16v18H4ZM8 12l3 3 6-7'
            : section === 'team' ? 'M15 20a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7-7a4 4 0 0 1 0 7m1 3a6 6 0 0 1 4 6'
            : 'M3 5h18v16H3ZM7 3v4m10-4v4M3 10h18m-14 5 3 3 6-6'} />
        </svg>
      )}
      {section === 'history' && !item?.capabilities.canViewOperationalSections ? 'Журнал изменений' : sectionLabels[section]}
    </a>
  ));

  return (
    <div className={`ui-page object-detail-page ${styles.fullWidth}`}>
      {(coreLoading || loadedAccessRevision !== accessRevision || loadedParams !== params) && !coreError ? <ObjectPanelLoading title="Обновление доступа к объекту" /> : null}
      {coreError ? <><ObjectPanelError title="Доступ к объекту не подтверждён" message={coreError} /><Button onClick={() => setCoreRetry((attempt) => attempt + 1)}>Повторить проверку доступа</Button></> : null}
      {capabilitiesRefreshError ? <Alert tone="warning" role="alert">{capabilitiesRefreshError}</Alert> : null}
      {(writeAcknowledged?.objectId === objectId && writeAcknowledged.actorId === user?.id) ? <Alert tone="warning" role="status">{writeAcknowledged.kind === 'workflow' ? 'Изменение сохранено. Подробности сейчас недоступны; повторная запись не отправлялась.' : 'Запись сохранена. Подробности или завершение вложений сейчас недоступны; черновик и файлы сохранены. Повторная запись не отправлялась.'}
        <Button pending={checkingWrite} disabled={checkingWrite} onClick={async () => {
          const receipt = writeAcknowledged;
          if (!receipt) return;
          const identity = user?.id;
          setCheckingWrite(true);
          try {
            await refreshUser({ force: true });
            const requestParams = latestCoreRequest.current.params;
            const fence = captureObjectWriteFence(() => surfaceMounted.current && activeObjectId.current === receipt.objectId && latestCoreRequest.current.params === requestParams && latestCoreRequest.current.userId === identity);
            const freshCore = await getObjectById(receipt.objectId);
            if (!fence.current() || latestCoreRequest.current.capabilitiesRefreshError || freshCore.id !== receipt.objectId) return;
            if (receipt.kind === 'report') {
              const fresh = await getTodayDailyReport(receipt.objectId);
              if (!fence.current() || (fresh && fresh.objectId !== receipt.objectId)) return;
              setReport(fresh);
            } else if (receipt.kind === 'arrival') {
              const fresh = await getTodayArrivalPhoto(receipt.objectId);
              if (!fence.current() || (fresh && fresh.objectId !== receipt.objectId)) return;
              setArrival(fresh);
            } else if (receipt.kind === 'comment') {
              const fresh = await listObjectComments(receipt.objectId);
              if (!fence.current()) return;
              setComments(fresh);
            }
            if (!fence.current()) return;
            setItem(freshCore); setLoadedAccessRevision(latestCoreRequest.current.accessRevision); setLoadedParams(requestParams); setCoreError(null); setWriteAcknowledged(null);
          } catch { /* The acknowledged primary write is never automatically repeated. */ }
          finally { if (activeObjectId.current === receipt.objectId && latestCoreRequest.current.userId === identity) setCheckingWrite(false); }
        }}>Проверить сохранённые данные</Button>
      </Alert> : null}
      <AccessSnapshotBoundary blocked={(writeAcknowledged?.objectId === objectId && writeAcknowledged.actorId === user?.id) || !!capabilitiesRefreshError || coreLoading || !!coreError || loadedAccessRevision !== accessRevision || loadedParams !== params}>
      {item ? (
        <ObjectSectionContext.Provider value={visibleSection}>
        <div key={item.id} className={styles.workspace} data-object-view={workspaceObjectDetail ? visibleSection : undefined} data-day-panel={workspaceObjectDetail ? dayPanel : undefined}>
          <ObjectSummaryCard item={item} />
          <div className={styles.sectionDock}>
          <nav className={styles.navigation} aria-label="Разделы объекта">
            <div className={styles.sectionLinks}>{renderSectionLinks(workspaceObjectDetail
              ? workspaceShortcuts.filter(section => visibleSections.includes(section)) : visibleSections)}</div>
            <div className={styles.primarySections}>{renderSectionLinks((workspaceObjectDetail ? dockSections : primarySections).filter(section => visibleSections.includes(section)))}</div>
            <details className={styles.sectionMenu} onKeyDown={event => {
              if (workspaceObjectDetail && event.key === 'Escape') {
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }
            }} onBlur={event => {
              if (workspaceObjectDetail && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}>
              <summary aria-label="Другие разделы объекта" data-current={!(workspaceObjectDetail ? dockSections : primarySections).includes(visibleSection)}>
                {workspaceObjectDetail && <svg className={styles.tabIcon} width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M2 5h16M2 10h16M2 15h16" /></svg>}{workspaceObjectDetail && !dockSections.includes(visibleSection)
                ? <><span className={styles.activeLabel}>{sectionLabels[visibleSection]}</span>
                    {workspaceShortcuts.includes(visibleSection) && <span className={styles.moreLabel}>Ещё</span>}</>
                : 'Ещё'}</summary>
              <div>{secondarySections.map(({ label, links }) => {
                const allowed = links.filter(section => visibleSections.includes(section));
                return allowed.length ? <div className={styles.sectionGroup} key={label}>
                  <span>{label}</span>{renderSectionLinks(allowed)}
                </div> : null;
              })}</div>
            </details>
          </nav>
          {visibleSection === 'today' ? <div className={styles.dayActions} role="group" aria-label="Действия на сегодня">
            {workspaceObjectDetail ? dayLinks.map(link => (
              <a key={link.id} href={'#' + link.href} aria-current={dayPanel === link.id ? 'location' : undefined}>
                {link.short}
              </a>
            )) : <>
            <Button size="sm" onClick={() => moveToDayBlock(scheduledAttendance || attendanceLoading ? objectDayFocusIds.shifts : objectDayFocusIds.attendance)}>
              {scheduledAttendance || attendanceLoading ? 'Смены' : 'Отметить присутствие'}
            </Button>
            {item.capabilities.canViewReportsHistory && !reportError?.denied ? <Button size="sm" onClick={() => moveToDayBlock(objectDayFocusIds.report)}>
              {reportLoading || reportError || !item.capabilities.canEditDailyReport ? 'Отчёт' : !report ? 'Заполнить отчёт' : report.publicationState === 'submitted' ? 'Отчёт отправлен' : 'Продолжить отчёт'}
            </Button> : null}
            <Button size="sm" onClick={() => moveToDayBlock(objectDayFocusIds.arrival)}>Фото прибытия</Button>
            </>}
          </div> : null}
          </div>

          <WorkspaceSection id="overview" title="Обзор">
            {workspaceObjectDetail && item.capabilities.canViewOperationalSections && (
              <div className={styles.overviewLinks}>
                <nav aria-label="Сегодня на объекте">
                  <h2 className="ui-section-title">Сегодня</h2>
                  {dayLinks.map(link => <a key={link.id} href={'#' + link.href}><DayIcon kind={link.id} />{link.label}<span aria-hidden="true">›</span></a>)}
                </nav>
                <nav aria-label="Связанные разделы">
                  {renderSectionLinks((['contacts', 'files', 'team', 'tasks'] as ObjectSection[]).filter(section => visibleSections.includes(section)))}
                </nav>
              </div>
            )}
            <ObjectSummaryDetails item={item} />
            {item.capabilities.canViewOperationalSections ? (
              <Surface padding="md" className={`${styles.quickAction}`}>
                <div className="ui-section-title">Рабочий чат</div>
                <Link href="/chats?room=objects">Открыть чат «Объекты»</Link>
              </Surface>
            ) : null}
            {item.capabilities.canEdit ? <ObjectSetupPanel key={objectId} objectId={objectId} /> : (
              <details className={styles.disclosure}>
                <summary>Договор и плановые показатели</summary>
                <ObjectSetupPanel key={objectId} objectId={objectId} />
              </details>
            )}

            {canManageObjectStatus ? (
              <ObjectStatusControlPanel
                objectId={objectId}
                currentStatus={item.status}
                canChangeStatus={item.capabilities.canChangeStatus}
                canFreeze={item.capabilities.canFreeze}
                canArchive={item.capabilities.canArchive}
                canRestore={item.capabilities.canRestore}
                approvalsHref={`/approvals?sourceEntityType=object&sourceEntityId=${objectId}`}
                onChangeStatus={async (status) => {
                  const operation = captureOperation();
                  if (!operation.current()) throw new Error('Доступ изменился. Запрос не отправлен.');
                  const result = await changeObjectStatus(operation.targetId, { status });
                  if (isSavedWithoutAccess(result) || !operation.current()) return operation.acknowledge('workflow', false);
                }}
              />
            ) : null}

            {(canManageResponsibles || canManageManagers) ? (
              <div>
                {teamUsersLoading ? <ObjectPanelLoading title="Ответственные и менеджеры объекта" /> : null}
                {teamUsersError ? (
                  <ObjectPanelError title="Ответственные и менеджеры объекта" message={teamUsersError} />
                ) : null}
                <AccessSnapshotBoundary blocked={teamUsersLoading || !!teamUsersError}>
                  <div className={styles.twoColumn}>
                  {canManageResponsibles ? (
                    <ObjectTeamPanel
                      key={`${user?.id}:${objectId}:responsible`}
                      objectId={objectId}
                      title="Ответственный объекта"
                      replaceOnly
                      currentItems={item.responsibles}
                      availableUsers={responsibleCandidates}
                      emptyCurrentText="Ответственные пока не назначены."
                      emptyAvailableText="Подходящие пользователи не найдены."
                      addButtonText="Добавить ответственного"
                      removeButtonText="Снять"
                      onAdd={(userId) => saveTeamChange(() => addResponsibleToObject(objectId, userId))}
                      onRemove={(userId) => saveTeamChange(() => removeResponsibleFromObject(objectId, userId))}
                    />
                  ) : null}
                  {canManageManagers ? (
                    <ObjectTeamPanel
                      key={`${user?.id}:${objectId}:manager`}
                      objectId={objectId}
                      title="Менеджеры объекта"
                      currentItems={item.managers}
                      availableUsers={managerCandidates}
                      emptyCurrentText="Менеджеры пока не назначены."
                      emptyAvailableText="Подходящие пользователи не найдены."
                      addButtonText="Добавить менеджера"
                      removeButtonText="Снять"
                      onAdd={(userId) => saveTeamChange(() => addManagerToObject(objectId, userId))}
                      onRemove={(userId) => saveTeamChange(() => removeManagerFromObject(objectId, userId))}
                    />
                  ) : null}
                  </div>
                </AccessSnapshotBoundary>
              </div>
            ) : null}

            {item.capabilities.canViewOperationalSections ? (
              linkedOrdersLoading ? <ObjectPanelLoading title="Связанные разовые заказы" /> : linkedOrdersError ? (
                <ObjectPanelError title="Связанные разовые заказы" message={linkedOrdersError} />
              ) : <LinkedOneTimeOrdersPanel items={linkedOrders} />
            ) : null}
          </WorkspaceSection>

          {item.capabilities.canViewOperationalSections ? (
            <WorkspaceSection id="today" title="Сегодня">
              {workspaceObjectDetail && <aside className={styles.shiftIndex}>
                <h2 className="ui-section-title">За смену</h2>
                {dayLinks.map(link => <a key={link.id} href={'#' + link.href} aria-current={dayPanel === link.id ? 'location' : undefined}>
                  <DayIcon kind={link.id} />{link.label}<span>{link.id === 'report' && !reportLoading && !reportError
                    ? (report ? report.publicationState === 'submitted' ? 'Отправлен' : 'Черновик' : 'Нет отчёта')
                    : link.id === 'arrival' && !arrivalLoading && !arrivalError && arrival ? 'Загружено' : '›'}</span>
                </a>)}
                {visibleSections.includes('team') && (
                  <a href="#team"><DayIcon kind="shifts" />Состав и график
                    <span>{assignedEmployeesLoading || assignedEmployeesError ? '›' : assignedEmployees.length}</span>
                  </a>
                )}
              </aside>}
              <div className={styles.todayGrid}>
              <div className={styles.todayColumn}>
              <TodayShiftsPanel key={objectId} objectId={objectId} employees={assignedEmployees}
                onSubstitutionSaved={async () => { await Promise.all([loadAttendance(objectId), loadAssignedEmployees(objectId)]); }}
                attendanceReadBlocked={attendanceLoading || !!attendanceError}
                attendanceReconciliationNeeded={attendancePolicy?.needsAttendanceReconciliation === true} onDayStateChange={onShiftDayStateChange} onSavedWithoutAccess={() => setFinancialAcknowledgement({ params, actorId: user?.id, sessionGeneration: financialAcknowledgementSession })} onChanged={async () => { setFinancialRevision((value) => value + 1); await Promise.all([loadAttendance(objectId), loadAssignedEmployees(objectId)]); }} />
              <div id={objectDayFocusIds.attendance} className={styles.dayTarget} tabIndex={-1} aria-label="Присутствие">
              {attendanceLoading ? <ObjectPanelLoading title="Кто был сегодня на объекте" /> : null}
              {attendanceError ? (
                <ObjectPanelError title="Кто был сегодня на объекте" message={attendanceError} action={<Button size="sm" onClick={() => void loadAttendance(objectId)}>Повторить</Button>} />
              ) : null}
              <AccessSnapshotBoundary blocked={attendanceLoading || !!attendanceError}>
                <ObjectAttendancePanel
                  key={objectId}
                  objectId={objectId}
                  onSubstitutionSaved={async () => { await Promise.all([loadAttendance(objectId), loadAssignedEmployees(objectId)]); }}
                  employees={attendanceEmployees}
                  suggestionDate={sourceDate}
                  suggestedEmployeeIds={currentShiftDay?.owned ? undefined : suggestedAttendance}
                  initialEmployeeIds={currentShiftDay?.owned ? [...new Set([...attendanceEmployeeFacts.map((fact) => fact.employeeId), ...currentShiftDay.confirmedEmployeeIds])] : attendanceEmployeeIds}
                  initialEmployeeFacts={attendanceEmployeeFacts}
                  scheduledAttendanceHref={scheduledAttendance ? '#object-today-shifts' : undefined}
                  readOnlyReason={item.capabilities.canOperateAttendance === false ? 'Право отмечать выходы недоступно. Черновик сохранён; отправка заблокирована до возврата права.' : legacyAttendanceReadOnlyReason}
                  canEditRates={item.capabilities.canEditDailyRate}
                  canAddExtraShift={item.capabilities.canAddExtraShift ?? false}
                  operationDate={todayAsBusinessDate()}
                  onSave={async (payload) => {
                    const result = await upsertObjectAttendance(objectId, payload);
                    if ('adjustmentId' in result) return result;
                    await Promise.all([loadAttendance(objectId), loadAssignedEmployees(objectId), loadDirectory(objectId, employeeSearch)]);
                  }}
                />
              </AccessSnapshotBoundary>
              </div>
              </div>
              <div className={styles.todayColumn}>
                {item.capabilities.canViewReportsHistory ? <div id={objectDayFocusIds.report} className={styles.dayTarget} tabIndex={-1} aria-label="Ежедневный отчёт">
                {reportLoading ? <ObjectPanelLoading title="Ежедневный отчет" /> : null}
                {reportError ? (
                  <ObjectPanelError title="Ежедневный отчёт" message={reportError.message} action={reportError.denied ? undefined : <Button size="sm" onClick={() => void loadReport(objectId)}>Повторить</Button>} />
                ) : null}
                <AccessSnapshotBoundary blocked={reportLoading || !!reportError}>
                  <ObjectDailyReportPanel key={`${user?.id}:${objectId}`} objectId={objectId} item={report} canSave={item.capabilities.canEditDailyReport === true} canSubmit={item.capabilities.canSubmitDailyReport === true}
                    onSavedWithoutAccess={() => { const operation = captureOperation(); operation.acknowledge('report'); }}
                    onPublished={published => {
                      setReport(published);
                      const operation = captureOperation();
                      void loadFeed(operation.targetId, () => !operation.current());
                    }}
                    onAttachmentsUpdated={async () => {
                      const operation = captureOperation();
                      if (!operation.current()) return null;
                      const fresh = await getTodayDailyReport(operation.targetId);
                      if (!operation.current() || (fresh && fresh.objectId !== operation.targetId)) return null;
                      setReport(fresh); return fresh;
                    }} onSave={async (payload) => {
                      const operation = captureOperation();
                      if (!operation.current()) throw new Error('Доступ изменился. Черновик сохранён.');
                      const saved = await upsertTodayDailyReport(operation.targetId, { content: payload.content, expectedRevision: report?.revision ?? 0 });
                      if (isSavedWithoutAccess(saved) || !operation.current() || saved.objectId !== operation.targetId) return operation.acknowledge('report');
                      try {
                        const fresh = await getTodayDailyReport(operation.targetId);
                        if (!operation.current() || !fresh || fresh.objectId !== operation.targetId) return operation.acknowledge('report');
                        setReport(fresh);
                        await loadFeed(operation.targetId, () => !operation.current());
                        if (!operation.current()) return operation.acknowledge('report');
                        return fresh;
                      } catch { return operation.acknowledge('report'); }
                    }} />
                </AccessSnapshotBoundary>

                </div> : null}
              <div id={objectDayFocusIds.arrival} className={styles.dayTarget} tabIndex={-1} aria-label="Фото прибытия">
              {arrivalLoading ? <ObjectPanelLoading title="Фото прибытия сегодня" /> : null}
              {arrivalError ? (
                  <ObjectPanelError title="Фото прибытия сегодня" message={arrivalError} action={<Button size="sm" onClick={() => void loadArrival(objectId)}>Повторить</Button>} />
              ) : null}
              <AccessSnapshotBoundary blocked={arrivalLoading || !!arrivalError}>
                  <ObjectArrivalPanel key={`${user?.id}:${objectId}`} objectId={objectId} item={arrival} canSave={item.capabilities.canCreateArrivalPhoto === true} onSave={async (payload) => {
                    const operation = captureOperation();
                    if (!operation.current()) throw new Error('Доступ изменился. Черновик сохранён.');
                    const saved = await upsertTodayArrivalPhoto(operation.targetId, { photoUrl: payload.photoUrl, photoType: payload.photoType ?? 'other', comment: payload.comment });
                    if (isSavedWithoutAccess(saved) || !operation.current() || saved.objectId !== operation.targetId) return operation.acknowledge('arrival');
                    try {
                      for (const [index, file] of payload.files.entries()) {
                        if (!operation.current()) return operation.acknowledge('arrival');
                        const uploaded = await uploadFileToEntity({ entityType: 'object_arrival_photo', entityId: saved.id, file, originalName: payload.fileNames[index] ?? file.name });
                        if (isSavedWithoutAccess(uploaded) || !operation.current()) return operation.acknowledge('arrival');
                      }
                      await loadArrival(operation.targetId, () => !operation.current());
                      if (!operation.current()) return operation.acknowledge('arrival');
                      await loadFeed(operation.targetId, () => !operation.current());
                      if (!operation.current()) return operation.acknowledge('arrival');
                    } catch { return operation.acknowledge('arrival'); }
                  }} />
              </AccessSnapshotBoundary>

              </div>

              </div>
              </div>

              <div id="object-day-comments" className={styles.dayTarget} tabIndex={-1}>
              {commentsLoading ? <ObjectPanelLoading title="Оперативный комментарий" /> : null}
              {commentsError ? (
                <ObjectPanelError title="Оперативный комментарий" message={commentsError} action={<Button size="sm" onClick={() => void loadComments(objectId)}>Повторить</Button>} />
              ) : null}
              <AccessSnapshotBoundary blocked={commentsLoading || !!commentsError}>
                <ObjectCommentsPanel key={`${user?.id}:${objectId}`} objectId={objectId} items={comments} canCreate={item.capabilities.canCreateComment === true} onCreate={async (payload) => {
                  const operation = captureOperation();
                  if (!operation.current()) throw new Error('Доступ изменился. Черновик сохранён.');
                  const created = await createObjectComment(operation.targetId, { content: payload.content, commentType: payload.commentType });
                  if (isSavedWithoutAccess(created) || !operation.current() || created.objectId !== operation.targetId) return operation.acknowledge('comment');
                  return created;
                }} onUpload={async (commentId, file) => {
                  const operation = captureOperation();
                  if (!operation.current()) throw new Error('Доступ изменился. Очередь сохранена.');
                  const currentComments = await listObjectComments(operation.targetId);
                  if (!operation.current() || !currentComments.some(row => row.id === commentId && row.objectId === operation.targetId)) throw new Error('Сохранённый комментарий недоступен. Очередь сохранена.');
                  const uploaded = await uploadFileToEntity({ entityType: 'object_comment', entityId: commentId, file });
                  if (isSavedWithoutAccess(uploaded) || !operation.current()) return operation.acknowledge('comment');
                  return uploaded;
                }} onRefresh={async () => {
                  const operation = captureOperation();
                  if (!operation.current()) return false;
                  const fresh = await listObjectComments(operation.targetId);
                  if (!operation.current()) return false;
                  setComments(fresh);
                  await loadFeed(operation.targetId, () => !operation.current());
                  return operation.current();
                }} />
              </AccessSnapshotBoundary>
              </div>
            </WorkspaceSection>
          ) : null}

          <WorkspaceSection id="team" title="Команда">
            {item.capabilities.canViewEmployees === false ? null : <>
            {assignedEmployeesLoading ? <ObjectPanelLoading title="Состав сотрудников объекта" /> : null}
            {assignedEmployeesError ? (
              <ObjectPanelError title="Состав сотрудников объекта" message={assignedEmployeesError} />
            ) : null}
            <AccessSnapshotBoundary blocked={assignedEmployeesLoading || !!assignedEmployeesError}>
              <ObjectStaffingPanel
                onOpenSchedule={workspaceObjectDetail && item.capabilities.canViewOperationalSections ? () => {
                  const panel = schedulePanel.current;
                  if (!panel) return;
                  panel.open = true;
                  panel.querySelector('summary')?.focus({ preventScroll: true });
                  panel.scrollIntoView({ block: 'start' });
                } : undefined}
                object={item}
                assignedEmployees={assignedEmployees}
                directoryEmployees={directoryEmployees}
                search={employeeSearch}
                isSearching={directoryLoading}
                searchError={directoryError}
                onSearchChange={setEmployeeSearch}
                onAdd={async (employeeId) => {
                  await addEmployeeToObject(objectId, employeeId);
                  const reloads = [loadAssignedEmployees(objectId), loadDirectory(objectId, employeeSearch)];
                  if (item.capabilities.canViewOperationalSections) reloads.push(loadAttendance(objectId));
                  await Promise.all(reloads);
                }}
                onRemove={async (employeeId) => {
                  await removeEmployeeFromObject(objectId, employeeId);
                  const reloads = [loadAssignedEmployees(objectId), loadDirectory(objectId, employeeSearch)];
                  if (item.capabilities.canViewOperationalSections) reloads.push(loadAttendance(objectId));
                  await Promise.all(reloads);
                }}
                canManageAssignments={item.capabilities.canManageEmployees}
                canViewRateOptions={item.capabilities.canManageCompensationRates || item.capabilities.canViewOperationalSections}
                canManageRatePolicy={item.capabilities.canManageCompensationRates ?? item.capabilities.canEditDailyRate}
                onUpdateRatePolicy={async (employeeId, payload) => {
                  await updateObjectEmployeeRatePolicy(objectId, employeeId, payload);
                  await Promise.all([loadAssignedEmployees(objectId), loadAttendance(objectId)]);
                }}
              />
            </AccessSnapshotBoundary>
            </>}
            {item.capabilities.canViewOperationalSections ? <details id="object-schedule" ref={schedulePanel} className={styles.disclosure} onToggle={event => {
              if (event.currentTarget.open) setScheduleOpenedFor(objectId);
            }}>
              <summary>Штатные позиции и графики</summary>
              {scheduleOpenedFor === objectId ? <ObjectSchedulingPanel key={objectId} objectId={objectId} canSelectEmployees={item.capabilities.canManageEmployees} employees={assignedEmployees} onSavedWithoutAccess={() => setFinancialAcknowledgement({ params, actorId: user?.id, sessionGeneration: financialAcknowledgementSession })} onChanged={() => { void loadAssignedEmployees(objectId); }} /> : null}
            </details> : null}
          </WorkspaceSection>

          {item.capabilities.canReadContacts !== false ? <WorkspaceSection id="contacts" title="Контакты">
            <ObjectContactsPanel objectId={objectId} canEdit={item.capabilities.canManageContacts ?? item.capabilities.canEdit}
              captureWrite={() => {
                const operation = captureOperation();
                return { current: operation.current, acknowledge: () => { operation.acknowledge('workflow', false); } };
              }}
            />
          </WorkspaceSection> : null}
          {item.capabilities.canViewReportsHistory ? <WorkspaceSection id="reports" title="Ежедневные отчёты"><ObjectReportsPanel objectId={objectId} canOpenToday={item.capabilities.canViewOperationalSections} /></WorkspaceSection> : null}
          {!item.capabilities.canViewOperationalSections && item.capabilities.canViewReportsHistory ? <>
            <WorkspaceSection id="history" title="Лента объекта">
              <Link href={`/objects/${objectId}/history`}>Открыть журнал изменений</Link>
            </WorkspaceSection>
          </> : null}
          <WorkspaceSection id="planning" title="Бюджет и сезоны">
            <ObjectPlanningPanel objectId={objectId} item={item} financialRevision={financialRevision} onChanged={() => { void loadCore(objectId); }} onSavedWithoutAccess={() => setFinancialAcknowledgement({ params, actorId: user?.id, sessionGeneration: financialAcknowledgementSession })} />
          </WorkspaceSection>
          {item.capabilities.canViewOperationalSections ? <>
            <WorkspaceSection id="tasks" title="Задачи" showTitle>
              {tasksLoading ? <ObjectPanelLoading title="Задачи объекта" /> : tasksError ? (
                <ObjectPanelError title="Задачи объекта" message={tasksError} action={<Button size="sm" onClick={() => void loadTasks(objectId)}>Повторить</Button>} />
              ) : <ObjectTaskList items={tasks} />}
            </WorkspaceSection>

            <WorkspaceSection id="inventory" title="Склад">
              {objectInventoryLoading ? <ObjectPanelLoading title="Расходники объекта" /> : null}
              {objectInventoryError ? (
                <ObjectPanelError title="Расходники объекта" message={objectInventoryError} />
              ) : null}
              <AccessSnapshotBoundary blocked={objectInventoryLoading || !!objectInventoryError}>
              {objectInventory ? (
                <ObjectInventoryPanel
                  key={objectId}
                  movements={objectInventory.movements}
                  availableItems={objectInventory.availableItems}
                  canIssueInventoryToObject={objectInventory.capabilities.canIssueInventoryToObject}
                  onIssue={async (payload) => {
                    const created = await createObjectInventoryIssue(objectId, {
                      inventoryItemId: payload.inventoryItemId,
                      quantity: payload.quantity,
                      comment: payload.comment,
                    });
                    return created.id;
                  }}
                  onAttachEvidence={async (movementId, files) => {
                    await Promise.all(files.map((file) => uploadFileToEntity({ entityType: 'inventory_movement', entityId: movementId, file })));
                  }}
                  onRefresh={() => loadObjectInventory(objectId)}
                />
              ) : null}
              </AccessSnapshotBoundary>
            </WorkspaceSection>

            <WorkspaceSection id="equipment" title="Оборудование">
              {objectEquipmentLoading ? <ObjectPanelLoading title="Закреплённое оборудование" /> : objectEquipmentError ? (
                <ObjectPanelError title="Оборудование объекта" message={objectEquipmentError} />
              ) : objectEquipment ? <EquipmentScopePanel className={styles.equipmentPanel} title="Закреплённое оборудование" units={objectEquipment.units} /> : null}
            </WorkspaceSection>

            <WorkspaceSection id="rubber-mats" title="Резиновые ковры">
              <ObjectRubberMatsPanel objectId={objectId} />
            </WorkspaceSection>

          </> : null}
            {(item.capabilities.canReadMaterials ?? item.capabilities.canViewOperationalSections) ? <WorkspaceSection id="files" title="Материалы об объекте">
              {objectFilesLoading ? <ObjectPanelLoading title="Материалы об объекте" /> : null}
              {objectFilesError ? (
                <ObjectPanelError title="Материалы об объекте" message={objectFilesError} />
              ) : null}
              <AccessSnapshotBoundary blocked={objectFilesLoading || !!objectFilesError}>
                {item.capabilities.canViewReportsHistory ? <p className="ui-text-muted">Вложения дневных отчётов доступны в разделе «Отчёты».</p> : null}
                <EntityFilesPanel
                  key={objectId}
                  title="Постоянные материалы объекта"
                  iconOnlyMediaActions
                  files={objectFiles}
                  canUpload={canUploadFile && (item.capabilities.canManageMaterials ?? item.capabilities.canEdit)}
                  onUpload={async (file) => {
                    if (!canUploadFile) throw new Error('Загрузка файлов недоступна.');
                    await uploadFileToEntity({ entityType: 'object', entityId: objectId, file });
                    // A same-source list refresh is not an authority change.
                    // Keep the selected batch usable between successful files.
                    await loadObjectFiles(objectId, undefined, true);
                  }}
                  emptyText="Вложений пока нет."
                />
              </AccessSnapshotBoundary>
            </WorkspaceSection> : null}

          {item.capabilities.canViewOperationalSections ? <>
            <WorkspaceSection id="history" title="Лента объекта" showTitle titleAction={<Link href={`/objects/${objectId}/history`}>Журнал изменений</Link>}>
              {feedLoading ? <ObjectPanelLoading title="Лента событий" /> : feedError ? (
                <ObjectPanelError title="Лента событий" message={feedError} action={<Button size="sm" onClick={() => void loadFeed(objectId)}>Повторить</Button>} />
              ) : <ObjectFeedList items={feed} />}
            </WorkspaceSection>
          </> : null}
        </div>
        </ObjectSectionContext.Provider>
      ) : (
        <div className="ui-empty-state">Объект не найден.</div>
      )}
      </AccessSnapshotBoundary>
    </div>
  );
}
