'use client';

import { workspaceOrders } from '@/shared/config/workspace';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { getAccessGeneration, isAccessGenerationCurrent } from '@/shared/auth/access-generation';
import { AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';

import React, { useEffect, useMemo, useRef, useState } from 'react';

import {
  addOneTimeWorkforceEmployee,
  downloadOneTimeWorkforceExcel,
  getOneTimeAttendanceCoverage,
  getOneTimeTimesheet,
  getTodayOneTimeAttendance,
  listOneTimeWorkforce,
  listOneTimeWorkforceDirectory,
  removeOneTimeWorkforceEmployee,
  submitTodayOneTimeAttendance,
  updateOneTimeWorkforceEmployeePayment,
  type OneTimeAttendance,
  type OneTimeAttendanceCoverage,
  type OneTimeTimesheet,
  type OneTimeWorkforceEmployee,
} from '@/entities/one-time-order/api/one-time-order-workforce-client';
import { getOneTimeOrderById } from '@/entities/one-time-order/api/one-time-order-client';
import type { OneTimeOrderItem } from '@/entities/one-time-order/model/one-time-order.types';
import { getOneTimeOrderStatusLabel } from '@/shared/lib/one-time-order-presentation';
import { Alert, BackLink, Button, StatusBadge, Surface } from '@/shared/ui/foundation';
import { PageTitle } from '@/shared/ui/page-title/page-title';
import { MonthPeriodPicker } from '@/shared/ui/month-period-picker/month-period-picker';
import { SearchableSelect, type SearchableSelectOption } from '@/shared/ui/searchable-select/searchable-select';

import styles from './workforce.module.css';
import { useConfirm } from '@/shared/ui/overlays';
import { moscowDateKey } from '@/shared/ui/date-picker/date-input';
import { DatePicker } from '@/shared/ui/date-picker/date-picker';

function money(value: number | null): string {
  if (value === null) return '—';
  return `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })} ₽`;
}

function shortDate(value: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', day: '2-digit', month: 'short',
  }).format(new Date(`${value.slice(0, 10)}T12:00:00+03:00`));
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : 'Не удалось выполнить операцию.';
}

export default function OneTimeOrderWorkforcePage({
  params,
}: {
  params: Promise<{ id: string }>;
}): React.JSX.Element {
  const { user, capabilitiesRefreshError } = useAuth();
  const accessRevision = useAccessRevision();
  const [orderId, setOrderId] = useState('');
  const [order, setOrder] = useState<OneTimeOrderItem | null>(null);
  const [workforce, setWorkforce] = useState<OneTimeWorkforceEmployee[]>([]);
  const [attendance, setAttendance] = useState<OneTimeAttendance | null>(null);
  const [coverage, setCoverage] = useState<OneTimeAttendanceCoverage | null>(null);
  const [timesheet, setTimesheet] = useState<OneTimeTimesheet | null>(null);
  const [sheetError, setSheetError] = useState(false);
  const [sheetRevision, refreshSheet] = React.useReducer((revision: number) => revision + 1, 0);
  const [saveErrorMessage, setSaveErrorMessage] = useState('');
  const [dayError, setDayError] = useState(false);
  const [dayPending, setDayPending] = useState(false);
  const [editingDate, setEditingDate] = useState(false);
  const [pickerKey, resetPicker] = React.useReducer((key: number) => key + 1, 0);
  const [confirm, confirmDialog] = useConfirm();
  const dayRequest = useRef(0);
  const [addingEmployee, setAddingEmployee] = useState(false);
  const [rosterSearch, setRosterSearch] = useState('');
  const [attendanceSearch, setAttendanceSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [employeeToAdd, setEmployeeToAdd] = useState('');
  const [paymentDrafts, setPaymentDrafts] = useState<Record<string, string>>({});
  const [month, setMonth] = useState(() => moscowDateKey().slice(0, 7));
  const [attendanceDate, setAttendanceDate] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [exportEmployeeId, setExportEmployeeId] = useState('');
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [accessError, setAccessError] = useState<string | null>(null);
  const [loadedContext, setLoadedContext] = useState<{ params: typeof params; revision: string; userId: string | undefined } | null>(null);
  const dirtyPayments = useRef(new Set<string>());
  const dirtyAttendance = useRef(false);
  const attendanceDateRef = useRef(attendanceDate);
  attendanceDateRef.current = attendanceDate;
  const ready = !loading && !accessError && !capabilitiesRefreshError && loadedContext?.params === params &&
    loadedContext.revision === accessRevision && loadedContext.userId === user?.id;
  const live = useRef({ params, accessRevision, orderId, order, ready, userId: user?.id });
  live.current = { params, accessRevision, orderId, order, ready, userId: user?.id };
  const captureAction = (leaf: keyof OneTimeOrderItem['capabilities']): (() => boolean) => {
    const generation = getAccessGeneration();
    const origin = live.current;
    return () => isAccessGenerationCurrent(generation) && live.current.ready &&
      live.current.params === origin.params && live.current.accessRevision === origin.accessRevision &&
      live.current.userId === origin.userId && live.current.orderId === origin.orderId &&
      live.current.order?.capabilities[leaf] === true;
  };
  const acceptAttendance = (value: OneTimeAttendance | null): void => {
    setAttendance(value);
    if (!value) return;
    setAttendanceDate(value.operationDate.slice(0, 10));
    if (!dirtyAttendance.current) setSelected(new Set(value.employees.filter((item) => item.present).map((item) => item.employeeId)));
  };
  useEffect(() => {
    setDayError(false); setDayPending(false); setEditingDate(false);
    dirtyPayments.current.clear(); dirtyAttendance.current = false;
    setRosterSearch(''); setAttendanceSearch('');
    setPaymentDrafts({}); setSelected(new Set()); setCorrectionReason('');
    setEmployeeToAdd(''); setAttendanceDate(''); setExportEmployeeId('');
  }, [params, user?.id]);

  const activeIds = useMemo(
    () => new Set(workforce.filter((item) => item.isActive).map((item) => item.employeeId)),
    [workforce],
  );
  useEffect(() => {
    setPaymentDrafts((current) =>
      Object.fromEntries(
        workforce.map((employee) => [
          employee.employeeId,
          dirtyPayments.current.has(employee.employeeId) ? (current[employee.employeeId] ?? '') : employee.orderPayment === null ? '' : String(employee.orderPayment),
        ]),
      ),
    );
  }, [workforce]);

  useEffect(() => {
    let cancelled = false;
    const generation = getAccessGeneration();
    const origin = { params, revision: accessRevision, userId: user?.id };
    const current = (): boolean => !cancelled && isAccessGenerationCurrent(generation) &&
      live.current.params === origin.params && live.current.accessRevision === origin.revision && live.current.userId === origin.userId;
    setLoadedContext(null); setAccessError(null); setLoading(true);
    ++dayRequest.current;
    setSaveErrorMessage('');
    setDayPending(false);
    setDayError(false);
    setEditingDate(false);
    setTimesheet(null);
    setSheetError(false);
    if (capabilitiesRefreshError) return () => { cancelled = true; };
    void params.then(async ({ id }) => {
      if (!current()) return;
      const nextOrder = await getOneTimeOrderById(id);
      if (!current()) return;
      const caps = nextOrder.capabilities;
      const [nextWorkforce, nextAttendance, nextCoverage] = await Promise.all([
        caps.canReadEmployees ? listOneTimeWorkforce(id) : Promise.resolve([]),
        caps.canReadAttendance ? getTodayOneTimeAttendance(id, attendanceDateRef.current || undefined) : Promise.resolve(null),
        caps.canReadAttendance ? getOneTimeAttendanceCoverage(id) : Promise.resolve(null),
      ]);
      if (!current()) return;
      setOrderId(id); setOrder(nextOrder); setWorkforce(nextWorkforce);
      acceptAttendance(nextAttendance); setCoverage(nextCoverage);
      setLoadedContext({ params, revision: accessRevision, userId: user?.id });
    }).catch((caught) => { if (current()) setAccessError(errorText(caught)); })
      .finally(() => { if (current()) setLoading(false); });
    return () => { cancelled = true; };
  }, [params, accessRevision, user?.id, capabilitiesRefreshError]);

  useEffect(() => {
    if (!ready || !orderId || !order?.capabilities.canReadTimesheet) return;
    let cancelled = false;
    const current = captureAction('canReadTimesheet');
    setTimesheet(null);
    setSheetError(false);
    void getOneTimeTimesheet(orderId, month)
      .then((value) => {
        if (cancelled || !current()) return;
        if (value.month !== month || value.oneTimeOrderId !== orderId) setSheetError(true);
        else setTimesheet(value);
      })
      .catch(() => { if (!cancelled && current()) setSheetError(true); });
    return () => { cancelled = true; };
  }, [month, orderId, accessRevision, ready, sheetRevision]);

  const chooseDay = async (date: string) => {
    const current = captureAction('canReadAttendance');
    if (!current() || saving || dayPending) return;
    if (date === attendanceDate && attendance) { setEditingDate(false); return; }
    const request = ++dayRequest.current;
    if (dirtyAttendance.current) {
      const discard = await confirm({
        title: 'Сменить дату выхода?',
        consequence: 'Несохранённые отметки и причина исправления будут потеряны.',
        confirmLabel: 'Сменить дату',
      });
      if (!current() || request !== dayRequest.current) return;
      resetPicker();
      if (!discard) { setEditingDate(false); return; }
    }
    dirtyAttendance.current = false;
    setEditingDate(false);
    setDayError(false);
    setSaveErrorMessage('');
    setAttendance(null);
    setSelected(new Set());
    setAttendanceSearch('');
    setCorrectionReason('');
    setAttendanceDate(date);
    setError(null);
    if (!date) return;
    setDayPending(true);
    try {
      const next = await getTodayOneTimeAttendance(orderId, date);
      if (!current() || request !== dayRequest.current) return;
      if (next.operationDate.slice(0, 10) !== date) setDayError(true);
      else acceptAttendance(next);
    } catch {
      if (current() && request === dayRequest.current) setDayError(true);
    } finally {
      if (current() && request === dayRequest.current) setDayPending(false);
    }
  };

  const reloadWorkforce = async (): Promise<void> => {
    const current = captureAction('canReadEmployees');
    if (!current() || !order) return;
    const [value, today, days] = await Promise.all([
      listOneTimeWorkforce(orderId),
      order.capabilities.canReadAttendance ? getTodayOneTimeAttendance(orderId, attendanceDate || undefined) : Promise.resolve(null),
      order.capabilities.canReadAttendance ? getOneTimeAttendanceCoverage(orderId) : Promise.resolve(null),
    ]);
    if (!current()) return;
    setWorkforce(value); acceptAttendance(today); refreshSheet(); setCoverage(days);
  };

  const dayColumns = useMemo(() => {
    const dates = new Set<string>();
    for (const row of timesheet?.rows ?? []) {
      for (const day of row.days) dates.add(day.operationDate.slice(0, 10));
    }
    return Array.from(dates).sort();
  }, [timesheet]);

  const activeWorkforce = useMemo(
    () => workforce.filter((employee) => employee.isActive),
    [workforce],
  );
  const exportEmployeeOptions = useMemo<SearchableSelectOption[]>(
    () => [
      { value: '', label: 'Все сотрудники' },
      ...workforce.map((employee) => ({
        value: employee.employeeId,
        label: employee.fullName,
        description: employee.position ?? undefined,
      })),
    ],
    [workforce],
  );

  // The fragment can arrive before the permission snapshot mounts its target.
  useEffect(() => {
    if (!workspaceOrders || !ready || !['#attendance', '#roster', '#coverage', '#timesheet'].includes(window.location.hash)) return;
    const frame = requestAnimationFrame(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [ready, orderId]);

  function matches(employee: { fullName: string; position: string | null }, query: string) {
    return [employee.fullName, employee.position].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  }
  const roster = activeWorkforce.filter(person => matches(person, rosterSearch));
  const today = moscowDateKey();
  const missing = (coverage?.missingDates ?? []).filter(date => date <= today);
  const dateReady = attendance && !dayPending && !editingDate && attendanceDate === attendance.operationDate.slice(0, 10);
  const presentList = dateReady ? attendance.employees : [];
  const selectedIds = presentList.filter(person => selected.has(person.employeeId)).map(person => person.employeeId);
  const sheetRows = timesheet?.rows.filter(row => !exportEmployeeId || row.employeeId === exportEmployeeId) ?? [];
  const visiblePeople = presentList.filter(person => matches(person, attendanceSearch));

  return (
    <div data-orders={workspaceOrders ? "team" : undefined} className={`ui-page ${styles.root}`}>
      {workspaceOrders && ready && order ? null : <PageTitle title="Команда заказа" />}
      {!ready ? <Surface padding="md" role="status">{capabilitiesRefreshError || accessError || 'Проверяем доступ к команде заказа…'}</Surface> : null}
      <AccessSnapshotBoundary blocked={!ready}>
      {confirmDialog}
      <div className={styles.toolbar}>
        <div className={styles.orderContext}>
          <BackLink href={orderId ? `/one-time-orders/${orderId}` : '/one-time-orders'}>К карточке заказа</BackLink>
          {order ? <>{workspaceOrders ? <h1>{order.title}</h1> : <strong>{order.title}</strong>}<StatusBadge status={order.status}>{getOneTimeOrderStatusLabel(order.status)}</StatusBadge></> : null}
        </div>
        {order?.capabilities.canReadAttendance && attendance ? (
          <span className={styles.status} data-saved={attendance.submittedAt ? 'true' : 'false'}>
            <i />
            {attendance.submittedAt
              ? `Отметка за ${shortDate(attendance.operationDate)} сохранена`
              : `Нет отметки за ${shortDate(attendance.operationDate)}`}
          </span>
        ) : null}
      </div>

      {error ? <div className={styles.error}>{error}</div> : null}

      <nav className={styles.sectionNav} aria-label="Разделы команды заказа">
        {order?.capabilities.canReadEmployees ? <a href="#roster">Состав</a> : null}
        {order?.capabilities.canReadAttendance ? <a href="#attendance">Выходы</a> : null}
        {order?.capabilities.canReadAttendance ? <a href="#coverage">Контроль отметок</a> : null}
        {order?.capabilities.canReadTimesheet ? <a href="#timesheet">Табель</a> : null}
      </nav>

      {!order?.capabilities.canReadEmployees ? <Alert tone="info">Нет доступа к составу команды заказа.</Alert> : null}
      {!order?.capabilities.canReadAttendance ? <Alert tone="info">Нет доступа к отметкам выхода и контролю отметок.</Alert> : null}
      {!order?.capabilities.canReadTimesheet ? <Alert tone="info">Нет доступа к табелю заказа.</Alert> : null}
      <div className={styles.grid}>
        <AccessSnapshotBoundary blocked={!order?.capabilities.canReadEmployees}><section className={styles.card} id="roster">
          <header className={styles.head}>
            <div><h2>Состав команды{workspaceOrders && <span className={styles.count}> {activeWorkforce.length}</span>}</h2><p>Цикл {order?.workCycle ?? '—'}</p></div>
            {workspaceOrders ? order?.capabilities.canManageEmployees && (
              <Button variant="ghost" aria-expanded={addingEmployee} aria-controls="add-order-employee"
                disabled={saving || dayPending} onClick={() => setAddingEmployee(value => !value)}>
                {addingEmployee ? 'Свернуть' : '+ В состав'}
              </Button>
            ) : <span className={styles.count}>{activeWorkforce.length}</span>}
          </header>
          <div className={styles.body}>
            {!order?.capabilities.canManageEmployees ? <Alert tone="info">Назначение и снятие сотрудников недоступны.</Alert> : null}
            {!order?.capabilities.canEditEmployeePayment ? <Alert tone="info">Изменение оплаты сотрудников недоступно.</Alert> : null}
            <AccessSnapshotBoundary blocked={!order?.capabilities.canManageEmployees}><div id="add-order-employee" className={styles.addRow} hidden={workspaceOrders && !addingEmployee}>
              <SearchableSelect
                label="Добавить сотрудника"
                value={employeeToAdd}
                options={[]}
                placeholder="Найти сотрудника"
                searchPlaceholder="ФИО или должность"
                emptyText="Подходящие сотрудники не найдены"
                asyncSearch={async (query) => {
                  const current = captureAction('canManageEmployees');
                  if (!current()) return [];
                  const rows = await listOneTimeWorkforceDirectory(orderId, query);
                  if (!current()) return [];
                  return rows
                    .filter((employee) => !activeIds.has(employee.id))
                    .map((employee) => ({
                      value: employee.id,
                      label: employee.fullName,
                      description: employee.position ?? undefined,
                      searchText: [employee.fullName, employee.position]
                        .filter(Boolean)
                        .join(' '),
                    }))
                }}
                onChange={setEmployeeToAdd}
                disabled={saving || dayPending}
              />
              {workspaceOrders && employeeToAdd && <p className="ui-text-muted" role="status">
                Перед назначением сверьте регулярные смены сотрудника. Календарь заказов проверяет занятость менеджера.
              </p>}
              <Button variant="primary" disabled={!employeeToAdd || saving || dayPending} pending={saving} pendingLabel="Добавляем…" onClick={async () => {
                setSaving(true); setError(null);
                try {
                  const current = captureAction('canManageEmployees');
                  if (!current()) return;
                  await addOneTimeWorkforceEmployee(orderId, employeeToAdd);
                  if (!current()) return;
                  setEmployeeToAdd('');
                  await reloadWorkforce();
                } catch (saveError) { setError(errorText(saveError)); } finally { setSaving(false); }
              }}>Добавить в состав</Button>
            </div></AccessSnapshotBoundary>

            {workspaceOrders && (activeWorkforce.length > 5 || rosterSearch) ? (
              <input className="order-find" type="search" aria-label="Поиск по составу" placeholder="Имя или должность" value={rosterSearch} onChange={event => setRosterSearch(event.target.value)} />
            ) : null}
            <div className={styles.list}>
              {activeWorkforce.length === 0 ? <div className={styles.empty}>Состав ещё не сформирован.</div> : roster.length === 0 ? <p role="status">Никого не нашли</p> : roster.map((employee) => (
                <div className={styles.row} key={employee.employeeId}>
                  <div className={styles.copy}>
                    <strong>{employee.fullName}</strong>
                    <span>{employee.position ?? 'Должность не указана'}</span>
                    <div className={styles.rateFacts}>
                      <span><small>Ставка за выход</small><strong>{money(employee.baseDailyRate)}</strong></span>
                      <span><small>Сумма по заказу</small><strong>{money(employee.orderPayment)}</strong></span>
                    </div>
                  </div>
                  <EmployeeControls editable={Boolean(order?.capabilities.canEditEmployeePayment || order?.capabilities.canManageEmployees)}>
                    <div className={styles.employeeActions}>
                      <AccessSnapshotBoundary blocked={!order?.capabilities.canEditEmployeePayment}><label className={styles.paymentField}>
                        <span>Сумма по заказу</span>
                        <input
                          className={styles.paymentInput}
                          type="number"
                          min="0"
                          step="0.01"
                          value={paymentDrafts[employee.employeeId] ?? ''}
                          placeholder="Не задана"
                          aria-label={`Сумма по заказу для ${employee.fullName}`}
                          onChange={(event) => {
                            dirtyPayments.current.add(employee.employeeId);
                            setPaymentDrafts((current) => ({
                              ...current,
                              [employee.employeeId]: event.target.value,
                            }));
                          }}
                        />
                        <small>Отдельно от ставки за выход и табеля</small>
                      </label>
                        <Button disabled={saving || dayPending} onClick={async () => {
                          const current = captureAction('canEditEmployeePayment');
                          if (!current()) return;
                          const raw = (paymentDrafts[employee.employeeId] ?? '').trim();
                          const amount = raw === '' ? null : Number(raw);
                          if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
                            setError('Оплата за заказ должна быть неотрицательной суммой.');
                            return;
                          }
                          setSaving(true);
                          setError(null);
                          try {
                            await updateOneTimeWorkforceEmployeePayment(
                              orderId,
                              employee.employeeId,
                              amount,
                            );
                            if (!current()) return;
                            dirtyPayments.current.delete(employee.employeeId);
                            await reloadWorkforce();
                          } catch (saveError) {
                            setError(errorText(saveError));
                          } finally {
                            setSaving(false);
                          }
                        }}
                        >Сохранить сумму</Button></AccessSnapshotBoundary>
                      <AccessSnapshotBoundary blocked={!order?.capabilities.canManageEmployees}>
                        <Button variant="ghost" disabled={saving || dayPending} onClick={async () => {
                        setSaving(true); setError(null);
                        try { const current = captureAction('canManageEmployees'); if (!current()) return; await removeOneTimeWorkforceEmployee(orderId, employee.employeeId); if (current()) await reloadWorkforce(); }
                        catch (saveError) { setError(errorText(saveError)); }
                        finally { setSaving(false); }
                        }}>Убрать из состава</Button>
                      </AccessSnapshotBoundary>
                    </div>
                  </EmployeeControls>
                </div>
              ))}
            </div>
          </div>
        </section></AccessSnapshotBoundary>

        <AccessSnapshotBoundary blocked={!order?.capabilities.canReadAttendance}><section className={styles.card} id="attendance">
          <header className={styles.head}>
            <div><h2>Отметить выход</h2><p>{attendanceDate && !editingDate ? shortDate(attendanceDate) : 'Выберите дату'}{attendance?.workCycle ? ` · цикл ${attendance.workCycle}` : ''}</p></div>
            {attendance?.submittedAt ? <span className={styles.savedMark}>Сохранено</span> : null}
          </header>
          <div className={styles.body}>
            <div className={styles.dateField} onChange={event => {
              if (event.target instanceof HTMLInputElement && !event.target.validity.valid) setEditingDate(true);
            }}>
              <span>Дата выхода</span>
              <DatePicker key={pickerKey} aria-label="Дата выхода" displayFormat="numeric"
                value={attendanceDate} max={today} disabled={saving || dayPending}
                onChange={value => void chooseDay(value)} />
            </div>
            {dayError && !editingDate ? <div role="alert">Не удалось загрузить отметки за выбранный день.
              <Button variant="ghost" onClick={() => void chooseDay(attendanceDate)}>Повторить</Button>
            </div> : dayPending ? <div role="status">Загружаем отметки…</div>
              : !dateReady ? <div role="status">Выберите дату выхода.</div> : <>
            {!order?.capabilities.canEditAttendance ? <Alert tone="info">Отметки выхода доступны только для просмотра.</Alert> : null}
            {attendance?.submittedAt ? <div className={styles.savedBy}>Отметил: {attendance.submittedBy?.fullName ?? 'пользователь'} · {new Date(attendance.submittedAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })}</div> : null}
            {attendance?.submittedAt ? (
              <AccessSnapshotBoundary blocked={!order?.capabilities.canEditAttendance}><label className={styles.dateField}>
                <span>Причина изменения сохранённой отметки</span>
                <textarea className={styles.input} rows={2} disabled={saving} maxLength={500} value={correctionReason} onChange={(event) => { dirtyAttendance.current = true; setCorrectionReason(event.target.value); }} placeholder="Укажите, почему корректируете отметку" />
              </label></AccessSnapshotBoundary>
            ) : null}
            {saveErrorMessage && <div role="alert" className={styles.error}>{saveErrorMessage}</div>}
            {order?.capabilities.canEditAttendance && !!presentList.length && (
            <div className={styles.formActions} data-submit-day={workspaceOrders || undefined}>
              {workspaceOrders && <span role="status">Выбрано {selectedIds.length} из {presentList.length}</span>}
              <Button variant="primary" disabled={!dateReady || saving || !presentList.length || (Boolean(attendance?.submittedAt) && !correctionReason.trim())} pending={saving} pendingLabel="Сохраняем…" onClick={async () => {
                const current = captureAction('canEditAttendance');
                setSaving(true); setError(null); setSaveErrorMessage('');
                try {
                  if (!current() || !dateReady) return;
                  const saved = await submitTodayOneTimeAttendance(orderId, selectedIds, attendanceDate, correctionReason.trim() || undefined);
                  if (!current()) return;
                  dirtyAttendance.current = false; acceptAttendance(saved); setCorrectionReason('');
                  refreshSheet();
                  setCoverage(null);
                  try {
                    const days = await getOneTimeAttendanceCoverage(orderId);
                    if (current()) setCoverage(days);
                  } catch {
                    if (current()) setSaveErrorMessage('Выход сохранён. Обновите страницу для проверки пропущенных дат.');
                  }
                } catch (saveError) {
                  if (current()) setSaveErrorMessage(errorText(saveError));
                } finally { setSaving(false); }
              }}>Сохранить отметку</Button>
            </div>)}
            {workspaceOrders && presentList.length > 0 ? <>
              {!order?.capabilities.canEditAttendance && <div className="order-check" role="status">Вышли {selectedIds.length} из {presentList.length}</div>}
              {attendanceSearch.trim() && <div role="status" className="order-check">Найдено {visiblePeople.length}</div>}
              {presentList.length > 5 || attendanceSearch ? (
                <input className="order-find" type="search" aria-label="Поиск для отметки" placeholder="Имя или должность" value={attendanceSearch} onChange={event => setAttendanceSearch(event.target.value)} />
              ) : null}
            </> : null}
            {presentList.length === 0 ? <div className={styles.empty}>Сначала добавьте сотрудников в состав заказа.</div> : visiblePeople.length === 0 ? <p role="status">Никого не нашли</p> : visiblePeople.map((employee) => (
              <label className={styles.attendanceRow} key={employee.employeeId}>
                <input className={styles.checkbox} type="checkbox" checked={selected.has(employee.employeeId)} disabled={saving || !order?.capabilities.canEditAttendance} onChange={(event) => {
                  if (!captureAction('canEditAttendance')()) return;
                  dirtyAttendance.current = true;
                  const next = new Set(selected);
                  if (event.target.checked) next.add(employee.employeeId); else next.delete(employee.employeeId);
                  setSelected(next);
                }} />
                <div className={styles.copy}><strong>{employee.fullName}</strong><span>{employee.position ?? 'Сотрудник'}</span></div>
                <span className={styles.value}>{employee.finalValue === null ? money(employee.baseDailyRate) : money(employee.finalValue)}</span>
              </label>
            ))}
            </>}
          </div>
        </section></AccessSnapshotBoundary>
      </div>

      <AccessSnapshotBoundary blocked={!order?.capabilities.canReadAttendance}><section className={styles.card} id="coverage">
        <header className={styles.head}>
          <div><h2>Контроль отметок</h2></div>
          {coverage?.startDate && <span className={styles.count}>{missing.length} без отметки по {shortDate(today)}</span>}
        </header>
        <div className={styles.body}>
          {!coverage ? <div role="status">Нет актуальных данных о пропусках</div> : !coverage.startDate || !coverage.endDate ? (
            <div className={styles.empty}>Укажите период выполнения в карточке заказа, чтобы видеть даты без отметок.</div>
          ) : missing.length === 0 ? (
            <div className={styles.empty}>{coverage.startDate > today ? 'Период выполнения ещё не начался.' : 'Нет пропущенных дат по сегодняшний день.'}</div>
          ) : (
            <div className={styles.missingDates}>{missing.map(date => (
              <Button key={date} size="sm" disabled={saving || dayPending} onClick={() => {
                void chooseDay(date);
                document.getElementById('attendance')?.scrollIntoView();
              }}>{shortDate(date)}</Button>
            ))}</div>
          )}
          <details className={styles.details}>
            <summary>Как считаются даты без отметки</summary>
            <p>Сравниваются даты периода выполнения по сегодняшний день включительно. Это не означает, что сотрудник должен был выходить каждый календарный день.</p>
          </details>
          {coverage?.history.length ? (
            <details className={styles.correctionHistory}>
              <summary>История отметок и исправлений · {coverage.history.length}</summary>
              <div className={styles.historyList}>
                {coverage.history.map((entry, index) => (
                  <article key={`${entry.at}-${index}`}>
                    <strong>{shortDate(entry.operationDate)} · {entry.action.endsWith('corrected') ? 'Исправление' : 'Первичная отметка'}</strong>
                    <span>{entry.actor} · {new Date(entry.at).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })}</span>
                    {entry.reason ? <span>Причина: {entry.reason}</span> : null}
                    {entry.previousPresentEmployees.length ? <span>Было: {entry.previousPresentEmployees.join(', ')}</span> : null}
                    <span>Стало: {entry.presentEmployees.length ? entry.presentEmployees.join(', ') : 'никто не отмечен'}</span>
                  </article>
                ))}
              </div>
            </details>
          ) : null}
        </div>
      </section></AccessSnapshotBoundary>

      <AccessSnapshotBoundary blocked={!order?.capabilities.canReadTimesheet}><section className={styles.card} id="timesheet">
        <header className={styles.head}>
          <div><h2>Табель выходов</h2><p>Сохранённые выходы и суммы по дням</p></div>
          <div className={styles.exportControls}>
            <MonthPeriodPicker
              year={Number(month.slice(0, 4))}
              month={Number(month.slice(5, 7))}
              onChange={(year, nextMonth) => {
                const value = `${year}-${String(nextMonth).padStart(2, '0')}`;
                if (month !== value) { setTimesheet(null); setSheetError(false); setMonth(value); }
              }}
            />
            <SearchableSelect
              label="Сотрудник"
              value={exportEmployeeId}
              options={exportEmployeeOptions}
              placeholder="Все сотрудники"
              searchPlaceholder="Найти сотрудника"
              emptyText="Сотрудник не найден"
              clearable={false}
              onChange={setExportEmployeeId}
            />
            <AccessSnapshotBoundary blocked={!order?.capabilities.canExportTimesheet}><Button disabled={exporting || !timesheet} pending={exporting} pendingLabel="Готовим Excel…" onClick={() => {
              const current = captureAction('canExportTimesheet');
              if (!current()) return;
              setExporting(true); setError(null);
              void downloadOneTimeWorkforceExcel({ orderId, month, employeeId: exportEmployeeId || undefined }).then((blob) => {
                if (!current()) return;
                const url = URL.createObjectURL(blob);
                const anchor = document.createElement('a');
                anchor.href = url;
                anchor.download = `разовый-заказ-выходы-${month}.xlsx`;
                anchor.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 0);
              }).catch((exportError) => setError(errorText(exportError))).finally(() => setExporting(false));
            }}>Скачать Excel</Button></AccessSnapshotBoundary>
          </div>
        </header>
        <div className={styles.body}>
          {!order?.capabilities.canExportTimesheet ? <Alert tone="info">Выгрузка табеля недоступна.</Alert> : null}
          {sheetError ? <div role="alert">Не удалось загрузить табель.
            <Button variant="ghost" onClick={refreshSheet}>Повторить</Button>
          </div> : !timesheet ? <div role="status">Загружаем табель…</div>
            : !sheetRows.length ? <div className={styles.empty}>{exportEmployeeId
              ? 'У выбранного сотрудника нет записей за месяц.' : 'За выбранный месяц сохранённых выходов пока нет.'}</div> : (
            <div className={styles.timesheetWrap}>
              <table className={styles.table}>
                <thead><tr><th>Сотрудник</th>{dayColumns.map((date) => <th key={date}>{date.slice(8, 10)}</th>)}<th>Начислено</th><th>Выплачено</th><th>Не подтверждено</th><th>Остаток</th></tr></thead>
                <tbody>
                  {sheetRows.map((row) => {
                    const byDate = new Map(row.days.map((day) => [day.operationDate.slice(0, 10), day]));
                    return <tr key={row.employeeId}><td>{row.fullName}</td>{dayColumns.map((date) => {
                      const day = byDate.get(date);
                      return <td data-field={workspaceOrders ? shortDate(date) : undefined} className={day?.present ? styles.present : styles.absent} key={date}>{day ? money(day.finalValue) : '—'}</td>;
                    })}
                      <td data-field="Начислено" className={styles.total}>{money(row.total)}</td>
                      <td data-field="Выплачено">{money(row.paidTotal)}</td>
                      <td data-field="Не подтверждено">{money(row.pendingPayoutTotal)}</td>
                      <td data-field="Остаток">{row.total == null || row.paidTotal == null ? '—' : money(row.total - row.paidTotal)}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section></AccessSnapshotBoundary>
      </AccessSnapshotBoundary>
    </div>
  );
}

function EmployeeControls({ editable, children }: { editable: boolean; children: React.ReactNode }) {
  if (!workspaceOrders) return <>{children}</>;
  return (
    <details className="roster-actions" hidden={!editable}>
      <summary>Управление</summary>
      {children}
    </details>
  );
}
