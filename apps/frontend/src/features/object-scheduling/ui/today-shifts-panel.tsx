'use client';

import { workspacePeople } from '@/shared/config/workspace';
import { shiftOverlaps } from '../model/shift-overlaps';
import { workspaceObjectDetail } from '@/shared/config/workspace';

import React, { useContext, useEffect, useRef, useState } from 'react';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { AccessSnapshotBlockedContext, AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';
import { cancelScheduledShift, confirmScheduledShift, getShiftAttendance, getStaffingPositions, previewSchedule } from '@/entities/object/api/object-scheduling-client';
import { checkInOpensAt, emptyShiftReason, dayLabel, addDays, scheduleDay, shiftInterval, clock, gapSummary } from '../model/schedule-context';
import type { StaffingPosition, ExpectedShift, SchedulePreview, ShiftAttendance } from '@/entities/object/model/object-scheduling.types';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { RefreshIcon } from '@/shared/ui/icons/icons';
import { Alert, Button, EmptyState, Field, LoadingState, Surface } from '@/shared/ui/foundation';
import { getErrorMessage } from '@/shared/lib/error-message';
import { ConfirmDialog, Dialog, ReasonDialog, useConfirm } from '@/shared/ui/overlays';
import { Select } from '@/shared/ui/searchable-select/select';
import { confirmedShiftEmployeeIds, type ShiftDayState } from '../model/shift-day-state';
import { moscowToday, shiftTime } from './schedule-preview';
import styles from './object-scheduling.module.css';
import { getObjectCompensation } from '@/entities/object/api/object-compensation-client';
import type { AdjustmentKind, CompensationMutationResult, ObjectCompensation } from '@/entities/object/model/object-compensation.types';
import type { ObjectEmployeeOption } from '@/entities/object/model/object.types';
import { isSubstitutionForShift } from '@/entities/object/model/substitution-coverage';
import { ObjectSubstitutionPanel } from '@/features/object-attendance/ui/object-substitution-panel';
import { CompensationAdjustmentDialog } from '@/features/object-compensation/ui/compensation-adjustment-dialog';
import { OverflowMenu } from '@/shared/ui/overflow-menu/overflow-menu';
import { getAccessGeneration, getAccessSessionGeneration, isAccessGenerationCurrent } from '@/shared/auth/access-generation';
import { isSavedWithoutAccess } from '@/shared/api/saved-without-access';

function slotKey(shift: ExpectedShift): string {
  return [shift.positionId, shift.revisionId, shift.groupKey, shift.timeRangeKey, shift.operationDate].join(':');
}

function eventKey(shift: ExpectedShift): string {
  return `${slotKey(shift)}:${shift.employeeId}`;
}
const shiftPageSize = 6;
const validReason = (value: string) => /[\p{L}\p{N}]/u.test(value);

// One timer for the next transition across the entire roster. Never trust a phone's wall clock.
function useCheckInWindow(preview: SchedulePreview | null, receivedAt?: number) {
  const policy = preview?.attendanceWindow;
  const [sample, setSample] = useState<{ source: number; elapsed: number } | null>(null);
  useEffect(() => {
    if (!preview || !policy || receivedAt == null) return;
    let timer: number | undefined;
    const advance = () => {
      window.clearTimeout(timer);
      const delta = performance.now() - receivedAt;
      setSample({ source: receivedAt, elapsed: delta });
      const now = Date.parse(policy.serverNow) + delta;
      let next = Infinity;
      for (const shift of preview.shifts) {
        const opens = checkInOpensAt(shift.startsAt, policy);
        if (opens > now) next = Math.min(next, opens);
      }
      if (Number.isFinite(next)) timer = window.setTimeout(advance, Math.ceil(next - now));
    };
    advance();
    document.addEventListener('visibilitychange', advance);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', advance);
    };
  }, [policy, preview, receivedAt]);
  const elapsed = sample && sample.source === receivedAt ? sample.elapsed : 0;
  const now = policy ? Date.parse(policy.serverNow) + elapsed : 0;
  return (shift: ExpectedShift) => {
    const opens = checkInOpensAt(shift.startsAt, policy);
    return opens > now ? clock(new Date(opens).toISOString()) : null;
  };
}
const ignoreDayState = (): void => {};
const ignoreChange = async (): Promise<void> => {};

export function TodayShiftsPanel({ objectId, employees, onChanged = ignoreChange, onDayStateChange = ignoreDayState, onSavedWithoutAccess, onSubstitutionSaved, attendanceReadBlocked = false, attendanceReconciliationNeeded = false }: {
  objectId: string; employees: ObjectEmployeeOption[]; onChanged?: () => Promise<void>; onDayStateChange?: (state: ShiftDayState) => void;
  onSavedWithoutAccess?: () => void;
  onSubstitutionSaved?: () => Promise<void>;
  attendanceReadBlocked?: boolean;
  attendanceReconciliationNeeded?: boolean;
}): React.JSX.Element {
  const accessRevision = useAccessRevision();
  const ancestorBlocked = useContext(AccessSnapshotBlockedContext);
  const [loadedAccessRevision, setLoadedAccessRevision] = useState<string | null>(null);
  const [plans,setPlans] = useState<StaffingPosition[]>([]);
  const [schedule, setSchedule] = useState<{ today: string; range: SchedulePreview; receivedAt: number } | null>(null);
  const preview = React.useMemo(() => schedule && scheduleDay(schedule.range, schedule.today), [schedule]);
  const [facts, setFacts] = useState<ShiftAttendance[]>([]);
  const [canConfirm, setCanConfirm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [factsChecked, setFactsChecked] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<ShiftAttendance | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [compensation, setCompensation] = useState<ObjectCompensation['capabilities'] | null>(null);
  const [compensationError, setCompensationError] = useState<string | null>(null);
  const [adjustment, setAdjustment] = useState<{ kind: AdjustmentKind; fact?: ShiftAttendance } | null>(null);
  const [result, setResult] = useState<CompensationMutationResult | null>(null);
  const [replacementShift, setReplacementShift] = useState<ExpectedShift | null>(null);
  const [substitutionId, setSubstitutionId] = useState('');
  const [substitutionNotice, setSubstitutionNotice] = useState<string | null>(null);
  const [attendanceNotice, setAttendanceNotice] = useState<string | null>(null);
  const [scope, setScope] = useState<'all' | 'overlap' | 'replacement'>('all');
  const [shiftQuery, setShiftQuery] = useState('');
  const [visibleShifts, setVisibleShifts] = useState(shiftPageSize);
  const [showHistory, setShowHistory] = useState(false);
  const [lateTarget, setLateTarget] = useState<{ key: string; start: string } | null>(null);
  const earlyUntil = useCheckInWindow(preview, schedule?.receivedAt);
  const [earlyKey, setEarlyKey] = useState<string | null>(null);
  const [earlyReason, setEarlyReason] = useState('');
  useEffect(() => {
    setLateTarget(null);
    setEarlyKey(null);
    setEarlyReason('');
    setReplacementShift(null);
  }, [objectId, accessRevision, refresh, ancestorBlocked, attendanceReadBlocked]);
  const [confirmDiscard, discardDialog] = useConfirm();
  const requests = useRef(new Map<string, string>());
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const employeesById = new Map(employees.map(employee => [employee.id, employee]));
  const replacementOptions = replacementShift
    ? employeesById.get(replacementShift.employeeId)?.activeSubstitutions.filter(
        (substitution) => isSubstitutionForShift(substitution, replacementShift),
      ) ?? []
    : [];
  const closeReplacement = async (): Promise<void> => {
    if (pending) return;
    if (substitutionId && !await confirmDiscard({ title: 'Закрыть подтверждение подмены?', consequence: 'Выбранная подмена не будет подтверждена.', confirmLabel: 'Закрыть' })) return;
    setReplacementShift(null);
  };
  useEffect(() => {
    let active = true;
    setLoading(true); setError(null); setFactsChecked(false);
    setPlans([]); setSchedule(null); setFacts([]); setCanConfirm(false);
    setCompensation(null); setCompensationError(null);
    const today = moscowToday();
    void getObjectCompensation(objectId).then(pay => {
      if (active) setCompensation(pay.capabilities);
    }).catch(cause => {
      if (active) setCompensationError(getErrorMessage(cause, 'Действия с начислениями недоступны до обновления.'));
    });
    void Promise.allSettled([
      getStaffingPositions(objectId), previewSchedule(objectId, workspacePeople
        ? { from: addDays(today, -1), to: addDays(today, 1) }
        : { from: today, to: today }), getShiftAttendance(objectId, today, today),
    ]).then(([positions, planned, confirmed]) => {
      if (!active) return;
      if (positions.status === 'fulfilled') setPlans(positions.value.positions);
      setCanConfirm(positions.status === 'fulfilled' && positions.value.capabilities.confirmAttendance);
      if (planned.status === 'fulfilled') setSchedule({ today, range: planned.value, receivedAt: performance.now() });
      if (confirmed.status === 'fulfilled') {
        setFacts(confirmed.value.attendance); setFactsChecked(true);
        confirmed.value.attendance.filter((fact) => fact.status === 'cancelled').forEach((fact) => requests.current.delete(eventKey(fact)));
      }
      const failed = [positions, planned, confirmed].find((item) => item.status === 'rejected');
      if (failed?.status === 'rejected') setError(getErrorMessage(failed.reason, 'Не удалось загрузить смены.'));
      setLoading(false);
      setLoadedAccessRevision(accessRevision);
    });
    return () => { active = false; };
  }, [objectId, refresh, accessRevision]);
  const adjustmentAccessReason = ancestorBlocked || loading || loadedAccessRevision !== accessRevision || (!compensation && !compensationError)
    ? 'Проверяем доступ. Черновик сохранён; отправка временно заблокирована.'
    : compensationError || error || (adjustment && !(adjustment.kind === 'extra_work' ? compensation?.requestExtraWork : compensation?.requestAdjustment)
      ? 'Право изменять начисления недоступно. Черновик сохранён; отправка заблокирована до возврата права.' : null);
  useEffect(() => {
    const confirmedEmployeeIds = confirmedShiftEmployeeIds(facts, moscowToday());
    onDayStateChange({ checked: factsChecked, pending: loading || !!pending, owned: confirmedEmployeeIds.length > 0, confirmedEmployeeIds });
  }, [facts, factsChecked, loading, pending, onDayStateChange]);
  const confirmShift = async (shift: ExpectedShift, replacement?: { replacementEmployeeId: string; substitutionId: string }, acknowledgedStart?: string, reason?: string): Promise<void> => {
    if (pending || loading || error || attendanceReadBlocked || attendanceReconciliationNeeded || ancestorBlocked || !canConfirm || loadedAccessRevision !== accessRevision) return;
    const key = `${eventKey(shift)}${replacement ? `:${replacement.substitutionId}` : ''}`;
    const requestKey = requests.current.get(key) ?? crypto.randomUUID();
    requests.current.set(key, requestKey);
    const session = getAccessSessionGeneration();
    const generation = getAccessGeneration();
    setPending(key); setError(null); setAttendanceNotice(null);
    try {
      const saved = await confirmScheduledShift(objectId, shift, requestKey, replacement, acknowledgedStart, reason?.trim());
      if (getAccessSessionGeneration() !== session) return;
      if (isSavedWithoutAccess(saved)) { onSavedWithoutAccess?.(); return; }
      if (!mounted.current || !isAccessGenerationCurrent(generation)) { onSavedWithoutAccess?.(); return; }
      setEarlyKey(null);
      setEarlyReason('');
      if ('adjustmentId' in saved) { setResult(saved); setReplacementShift(null); return; }
      setFacts((previous) => [...previous.filter((fact) => fact.id !== saved.id), saved]);
      setAttendanceNotice('Выход подтверждён');
      setReplacementShift(null);
      try { await onChanged(); } catch { setError('Выход записан, но сведения объекта не обновлены. Обновите данные.'); }
    } catch (caught) { setError(getErrorMessage(caught, 'Не удалось подтвердить выход.')); }
    finally { setPending(null); }
  };
  const cancelShift = async (reason: string): Promise<void> => {
    if (pending || !cancelTarget || cancelTarget.operationDate !== moscowToday() || !reason.trim()) return;
    setPending(`cancel:${cancelTarget.id}`); setCancelError(null);
    try {
      const saved = await cancelScheduledShift(objectId, cancelTarget.id, { expectedVersion: cancelTarget.version, reason: reason.trim() });
      if ('adjustmentId' in saved) { setResult(saved); setCancelTarget(null); return; }
      requests.current.delete(eventKey(cancelTarget));
      // A replacement confirmation used the primary's identity plus substitution.
      // Reconfirmation after cancellation must receive a new idempotency key.
      const slotPrefix = `${slotKey(cancelTarget)}:`;
      for (const key of requests.current.keys()) if (key.startsWith(slotPrefix)) requests.current.delete(key);
      setFacts((previous) => previous.map((fact) => fact.id === saved.id ? saved : fact));
      setAttendanceNotice('Отметка выхода отменена');
      setCancelTarget(null); setCancelReason('');
      try { await onChanged(); } catch { setError('Отмена записана, но сведения объекта не обновлены. Обновите данные.'); }
    } catch (caught) { setCancelError(getErrorMessage(caught, 'Не удалось отменить выход.')); }
    finally { setPending(null); }
  };
  const plannedShifts = preview?.shifts ?? [];
  const confirmedBySlot = new Map<string, ShiftAttendance[]>();
  for (const fact of facts) {
    if (fact.status !== 'confirmed') continue;
    const slot = slotKey(fact);
    const confirmed = confirmedBySlot.get(slot) ?? [];
    confirmed.push(fact);
    confirmedBySlot.set(slot, confirmed);
  }
  const plannedEmployeesBySlot = new Map<string, Set<string>>();
  for (const shift of plannedShifts) {
    const slot = slotKey(shift);
    const assigned = plannedEmployeesBySlot.get(slot) ?? new Set<string>();
    assigned.add(shift.employeeId);
    plannedEmployeesBySlot.set(slot, assigned);
  }
  const shifts = plannedShifts.map(shift => {
    const key = eventKey(shift);
    const slot = slotKey(shift);
    const plannedEmployees = plannedEmployeesBySlot.get(slot);
    const employee = employeesById.get(shift.employeeId);
    const substitutions = employee?.activeSubstitutions ?? [];
    const slotFacts = confirmedBySlot.get(slot) ?? [];
    const fact = slotFacts.find((item) => item.employeeId === shift.employeeId)
      ?? slotFacts.find((item) => !plannedEmployees?.has(item.employeeId) && (plannedEmployees?.size === 1 || substitutions.some(
        (substitution) => substitution.role === 'primary' && substitution.counterpartEmployeeId === item.employeeId,
      )));
    const eligibleSubstitutions = substitutions.filter(substitution => isSubstitutionForShift(substitution, shift));
    return { shift, key, employee, fact, eligibleSubstitutions };
  });
  const waiting = shifts.filter(item => !item.fact);
  const conflicts = React.useMemo(() => shiftOverlaps(workspacePeople ? schedule?.range.shifts ?? [] : []), [schedule]);
  const conflictRows = waiting.filter(row => conflicts.has(row.shift));
  const replacements = waiting.filter(row => row.eligibleSubstitutions.length > 0);
  const currentScope = scope === 'overlap' && conflictRows.length ? conflictRows
    : scope === 'replacement' && replacements.length ? replacements : waiting;
  const labels = React.useMemo(()=>new Map(plans.flatMap(p=>p.revisions.flatMap(r=>r.groups.map(g=>[r.id+':'+g.key,r.name+' · '+g.name] as const)))),[plans]);
  const searchable = (workspaceObjectDetail || workspacePeople) && (waiting.length > 10 || !!shiftQuery);
  const term = searchable ? shiftQuery.trim().toLocaleLowerCase('ru') : '';
  const matching = term ? currentScope.filter(({ employee, shift, eligibleSubstitutions }) =>
    [employee?.fullName, labels.get(shift.revisionId+':'+shift.groupKey), shiftTime(shift.startsAt), shiftTime(shift.endsAt),
      ...(workspacePeople ? eligibleSubstitutions.map(item => item.counterpartEmployeeName) : [])].some(text => text?.toLocaleLowerCase('ru').includes(term))
  ) : currentScope;
  const shiftGroups = new Map<string, typeof waiting>();
  for (const row of matching) {
    const interval = `${row.shift.startsAt}/${row.shift.endsAt}`;
    const rows = shiftGroups.get(interval) ?? [];
    rows.push(row);
    shiftGroups.set(interval, rows);
  }
  const groupedWaiting = [...shiftGroups.values()].flatMap(rows => rows.map((row, i) => ({ ...row, groupStart: i === 0 })));
  const primaryByReplacementFact = new Map(shifts.flatMap(({ shift, fact }) =>
    fact && fact.employeeId !== shift.employeeId ? [[fact.id, shift.employeeId] as const] : [],
  ));
  const actionsBlocked = !!pending || loading || !!error || attendanceReadBlocked || ancestorBlocked || loadedAccessRevision !== accessRevision;

  const earlyRow = earlyKey && canConfirm && !loading && !ancestorBlocked && !attendanceReadBlocked &&
      !attendanceReconciliationNeeded && loadedAccessRevision === accessRevision
    ? waiting.find(row => row.key === earlyKey) : null;
  const targetUntil = earlyRow && earlyUntil(earlyRow.shift);
  const replacementUntil = replacementShift && earlyUntil(replacementShift);
  const lateRow = lateTarget && !actionsBlocked && canConfirm && !attendanceReconciliationNeeded
    ? waiting.find(row => row.key === lateTarget.key && row.shift.lateAssignmentStart === lateTarget.start)
    : null;
  const showGaps = workspaceObjectDetail && !loading && !error && !ancestorBlocked && loadedAccessRevision === accessRevision;
  const gaps = showGaps ? preview?.coverage.filter(row => row.uncovered > 0) ?? [] : [];
  const warnings = preview?.warnings.filter(warning =>
    warning.code !== 'UNCOVERED' || !gaps.some(row => row.positionId === warning.positionId)
  ) ?? [];
  const emptyPlan = workspacePeople && !loading && !error && preview?.shifts.length === 0;
  const reason = workspaceObjectDetail && emptyPlan && preview && !ancestorBlocked && loadedAccessRevision === accessRevision
    ? emptyShiftReason(preview,plans) : null;
  return <Surface padding="md">
    {discardDialog}
    <ReasonDialog
      open={!!earlyRow} title="Ранний выход"
      onOpenChange={open => { if (!open && !pending) { setEarlyKey(null); setEarlyReason(''); } }}
      description={earlyRow && <span className={styles.earlyDecision}>
        <strong>{earlyRow.employee?.fullName ?? 'Сотрудник'}</strong>
        <span>{shiftInterval(earlyRow.shift)} МСК</span>
        {targetUntil ? 'Подтвердите, только если сотрудник уже вышел. Отметка попадёт в табель.' : 'Уже можно отметить выход без причины.'}
      </span>}
      reasonLabel="Причина раннего выхода" reasonMaxLength={1000} reason={earlyReason} onReasonChange={setEarlyReason}
      reasonRequired={!!targetUntil}
      confirmLabel="Подтвердить выход" confirmVariant="primary" pending={!!pending} error={error}
      confirmDisabled={actionsBlocked || (!!targetUntil && !validReason(earlyReason))}
      onConfirm={value => {
        if (earlyRow) void confirmShift(earlyRow.shift, undefined, undefined, targetUntil ? value : undefined);
      }}
    />
    <ConfirmDialog
      open={!!lateRow}
      onOpenChange={open => { if (!open) setLateTarget(null); }}
      title="Смена уже началась"
      consequence={lateRow && lateTarget ? <div className={styles.lateDecision}>
        <strong>{lateRow.employee?.fullName ?? 'Сотрудник'}</strong>
        <span>{shiftInterval(lateRow.shift)} МСК · В команде с {clock(lateTarget.start)}</span>
        <p>Подтвердите, что сотрудник вышел на смену. Выход попадёт в табель по действующим условиям оплаты.</p>
      </div> : null}
      confirmLabel="Подтвердить выход"
      onConfirm={() => {
        if (!lateRow || !lateTarget) return;
        setLateTarget(null);
        void confirmShift(lateRow.shift, undefined, lateTarget.start);
      }}
    />
    <ReasonDialog open={!!cancelTarget} onOpenChange={(open) => { if (!open && !pending) setCancelTarget(null); }}
      title="Отменить подтверждённый выход?" description="Факт сохранится в истории с автором и причиной отмены. Дневной итог обновит сервер; ручная корректировка табеля сохранится."
      reason={cancelReason} onReasonChange={setCancelReason} reasonRequired confirmLabel="Отменить выход" pending={!!pending} error={cancelError}
      onConfirm={(reason) => { void cancelShift(reason); }} />
    <section data-people={workspacePeople ? 'shifts' : undefined} id="object-today-shifts" tabIndex={-1} className={`${styles.content} ${styles.todayAnchor}`} aria-label="Плановые и подтверждённые смены" aria-busy={loading}>
      <div className="ui-section-header">
        <div><h3 className={`ui-section-title ${styles.shiftHeading}`}>{reason ?? (emptyPlan ? 'Сегодня нет плановых смен' : 'Смены сегодня')}</h3>
          {emptyPlan && !attendanceReadBlocked && employees.length > 0 && (
            <span className="ui-text-muted">В команде · {employees.length}</span>
          )}
          {!loading && !error && shifts.length ? <span className="ui-text-muted" role="status">Ожидают подтверждения: {waiting.length} из {shifts.length}</span> : null}
        </div>
        <Button size="sm" variant={workspacePeople ? 'ghost' : 'default'} disabled={!!pending || loading}
          aria-label="Обновить" title="Обновить" onClick={() => setRefresh(value => value + 1)}>
          {workspacePeople ? <RefreshIcon size={18} /> : 'Обновить'}
        </Button>
      </div>
      {workspacePeople && showGaps && !!shifts.length && !attendanceReadBlocked && !attendanceReconciliationNeeded &&
        <progress className={styles.shiftProgress} aria-label="Подтверждённые смены"
          value={shifts.length - waiting.length} max={shifts.length} />}
      {gaps.map(row => (
        <div key={row.positionId} className={styles.gapLine}>
          {plans.find(p => p.id === row.positionId)?.revisions.filter(r => r.effectiveFrom <= (preview?.from ?? '')).at(-1)?.name ?? 'Позиция'} · {gapSummary(row)}
        </div>
      ))}
      {reason && preview && <div className={styles.planHint}>
        <a href="#object-schedule">К графику</a>
        {!!plans.length && <NextShift key={objectId+accessRevision+refresh} objectId={objectId} today={preview.from} />}
      </div>}
      {attendanceReconciliationNeeded ? <Alert tone="warning" title="Сверьте ручные отметки">
        За сегодня уже есть отметки, сделанные вручную. Сверьте их с руководителем, прежде чем подтверждать смены.
      </Alert> : null}
      {compensationError ? <Alert tone="warning">{compensationError}</Alert> : null}
      {substitutionNotice ? <Alert tone="success" role="status">{substitutionNotice}</Alert> : null}
      {attendanceNotice ? <Alert tone="success" role="status">{attendanceNotice}</Alert> : null}
      {result ? <Alert tone={result.status === 'applied' ? 'success' : 'info'} role="status">{result.status === 'pending' ? 'Запрос ожидает согласования другим пользователем руководящего круга. Прежние деньги сохранены.' : result.status === 'applied' ? 'Изменение начисления применено.' : result.status === 'rejected' ? 'Запрос отклонён.' : 'Запрос отменён.'} {result.approvalRequestId ? <a href={`/approvals?${new URLSearchParams({ sourceEntityType: 'object_compensation_adjustment', sourceEntityId: result.adjustmentId })}`}>Открыть согласование</a> : null}</Alert> : null}
      {loading ? <LoadingState label="Загрузка смен" /> : null}
      {error ? <Alert tone="danger">{error} Введённые и сохранённые данные остаются на месте. Обновите сведения перед следующим действием.</Alert> : null}
      {warnings.length ? <Alert tone="warning" title="Обратите внимание на график">
        <ul className={styles.warnings}>{warnings.map((warning, index) => <li key={`${warning.code}-${index}`}>{warning.message}</li>)}</ul>
      </Alert> : null}
      {workspacePeople && !loading && !error && (conflictRows.length > 0 || replacements.length > 0) ? (
        <div role="group" aria-label="Отбор смен" className="people-segments">
          <Button variant="ghost" aria-pressed={currentScope === waiting} onClick={() => { setScope('all'); setVisibleShifts(shiftPageSize); }}>Все {waiting.length}</Button>
          {conflictRows.length > 0 && <Button variant="ghost" aria-pressed={currentScope === conflictRows} onClick={() => { setScope('overlap'); setVisibleShifts(shiftPageSize); }}>Пересечения {conflictRows.length}</Button>}
          {replacements.length > 0 && <Button variant="ghost" aria-pressed={currentScope === replacements} onClick={() => { setScope('replacement'); setVisibleShifts(shiftPageSize); }}>Подмены {replacements.length}</Button>}
        </div>
      ) : null}
      {!!waiting.length && searchable && <div className="object-person-search">
        <input type="search" placeholder="Имя, группа, время" aria-label="Поиск по сменам"
          value={shiftQuery} onChange={event => { setShiftQuery(event.target.value); setVisibleShifts(shiftPageSize); }} />
        <span role="status">{term ? `Найдено ${matching.length} из ${currentScope.length}` : `Всего · ${currentScope.length}`}</span>
      </div>}
      {workspacePeople && term && !matching.length && waiting.length > 0 ? <Button variant="ghost" onClick={() => { setScope('all'); setShiftQuery(''); }}>Ничего не найдено · Сбросить</Button> : null}
      {matching.length ? <div className={styles.shiftList}>
        {groupedWaiting.slice(0, visibleShifts).map(({ shift, key, employee, eligibleSubstitutions, groupStart }) => <React.Fragment key={key}>
          {groupStart ? <h4 className={styles.shiftTime}>{shiftInterval(shift)} <span>МСК{canConfirm && earlyUntil(shift) ? ` · Отметка с ${earlyUntil(shift)}` : ''}</span></h4> : null}
          <div className={styles.shiftRow} data-compact={workspacePeople || undefined}>
            {workspacePeople && employee?.fullName && <UserAvatar fullName={employee.fullName} variant="soft" size="small" decorative />}
            <div className={styles.shiftPerson}>
              <strong>{employee?.fullName ?? 'Сотрудник из сохранённого назначения'}</strong>
              {workspaceObjectDetail && <small className="ui-text-muted">{labels.get(shift.revisionId+':'+shift.groupKey)}</small>}
              {shift.lateAssignmentStart && <span className={styles.joinedLate}>В команде с {clock(shift.lateAssignmentStart)} · после начала смены</span>}
              {conflicts.has(shift) ? <span className="people-overlap">Пересечение · {shiftTime(conflicts.get(shift)!.startsAt)} — {shiftTime(conflicts.get(shift)!.endsAt)}</span> : null}
              {eligibleSubstitutions.length > 0 ? <span className="ui-text-muted">Назначенная подмена: {eligibleSubstitutions.map(item => item.counterpartEmployeeName).join(', ')}</span> : null}
            </div>
            {canConfirm ? <div className={styles.shiftActions}>
              {!attendanceReconciliationNeeded ? <>
                <Button size="sm" className={workspacePeople ? styles.checkIn : undefined}
                  title={earlyUntil(shift) ? 'Отметить раньше' : 'Подтвердить выход'}
                  variant={workspacePeople ? 'ghost' : earlyUntil(shift) ? 'default' : 'primary'} disabled={actionsBlocked} pending={pending === key} onClick={() => {
                  if (shift.lateAssignmentStart) setLateTarget({key, start: shift.lateAssignmentStart});
                  else if (earlyUntil(shift)) { setEarlyReason(''); setEarlyKey(key); }
                  else void confirmShift(shift);
                }}>{earlyUntil(shift) ? 'Отметить раньше' : workspacePeople ? 'Отметить' : 'Подтвердить выход'}</Button>
                {eligibleSubstitutions.length ? <Button size="sm" disabled={actionsBlocked} onClick={() => { setReplacementShift(shift); setSubstitutionId(''); setEarlyReason(''); }}>Подтвердить подмену</Button> : null}
              </> : null}
              {!eligibleSubstitutions.length && employee?.isAssignedToObject && onSubstitutionSaved ? <AccessSnapshotBoundary blocked={loading || !!error || attendanceReadBlocked || loadedAccessRevision !== accessRevision}>
                <ObjectSubstitutionPanel compact={workspacePeople} objectId={objectId} employees={employees} employee={employee} operationDate={shift.operationDate} onSaved={onSubstitutionSaved} onNotice={setSubstitutionNotice} />
              </AccessSnapshotBoundary> : null}
            </div> : null}
          </div>
        </React.Fragment>)}
        {matching.length > visibleShifts ? <div className={styles.shiftMore}>
          <span className="ui-text-muted" role="status">Показано {visibleShifts} из {matching.length}</span>
          <Button size="sm" onClick={() => setVisibleShifts(count => count + shiftPageSize)}>Показать ещё смены</Button>
        </div> : null}
      </div> : null}
      <div className="ui-inline">
        {compensation?.requestExtraWork ? <Button disabled={!!pending || loading || !!error} onClick={() => setAdjustment({ kind: 'extra_work' })}>Добавить допработу</Button> : null}
        {compensation?.requestAdjustment ? <OverflowMenu triggerLabel="Другие действия с начислениями" items={[
          { key: 'override', label: 'Изменить цену выхода', disabled: !!pending || loading || !!error, onSelect: () => setAdjustment({ kind: 'shift_override' }) },
          { key: 'replacement', label: 'Оплатить подмену вместо основного', disabled: !!pending || loading || !!error, onSelect: () => setAdjustment({ kind: 'replacement' }) },
          { key: 'holiday', label: 'Исключение оплаты праздника', disabled: !!pending || loading || !!error, onSelect: () => setAdjustment({ kind: 'holiday_exception' }) },
        ]} /> : null}
      </div>
      {!emptyPlan && !loading && (!workspaceObjectDetail || !error) && preview && preview.shifts.length === 0
        ? workspaceObjectDetail ? <span className="ui-text-muted">На сегодня нет плановых смен.</span> : <EmptyState title="Плановых смен на сегодня нет" />
        : null}
      {facts.length ? <details className={styles.shiftHistory} onToggle={event => setShowHistory(event.currentTarget.open)}>
        <summary>История отметок · {facts.length}</summary>
        {showHistory ? facts.map((fact) => <div className={styles.shiftFact} key={fact.id}>
          <strong>{employeesById.get(fact.employeeId)?.fullName ?? 'Сотрудник из сохранённого назначения'}</strong> · {shiftTime(fact.startsAt)} — {shiftTime(fact.endsAt)} · {fact.status === 'confirmed' ? 'Выход подтверждён' : 'Отменено'}
          {primaryByReplacementFact.has(fact.id) ? <div className="ui-text-muted">Подмена за сотрудника: {employeesById.get(primaryByReplacementFact.get(fact.id) ?? '')?.fullName ?? 'Имя недоступно'}</div> : null}
          {(!workspaceObjectDetail || compensation?.canReadRates) && <div className="ui-text-muted">Ставка на момент подтверждения · {fact.dailyRateSnapshot === null ? 'не задана' : `${fact.dailyRateSnapshot.toLocaleString('ru-RU')} ₽`}. Итог смотрите в табеле.</div>}
          {fact.cancelReason ? <div>{fact.status === 'confirmed' ? 'Последняя отмена' : 'Причина отмены'}: {fact.cancelReason}</div> : null}
          {fact.status === 'confirmed' && fact.operationDate === moscowToday() && canConfirm ? <div><Button disabled={!!pending || loading || !!error} onClick={() => { setCancelTarget(fact); setCancelReason(''); setCancelError(null); }}>Отменить выход</Button></div> : null}
        </div>) : null}
      </details> : null}
    </section>
    <Dialog open={!!replacementShift} onOpenChange={(open) => { if (!open) void closeReplacement(); }} title="Подтвердить выход сменщика" busy={!!pending}
      description="Сменщик получает оплату вместо основного по сохранённым условиям его смены. Факт основному не создаётся."
      footer={<div className="ui-inline"><Button disabled={!!pending} onClick={() => { void closeReplacement(); }}>Отмена</Button><Button variant="primary" pending={!!pending} disabled={!substitutionId || (!!replacementUntil && !validReason(earlyReason)) || actionsBlocked || !canConfirm || attendanceReconciliationNeeded} onClick={() => {
        if (!replacementShift) return;
        const substitution = replacementOptions.find((s) => s.id === substitutionId);
        if (substitution) void confirmShift(replacementShift, { substitutionId: substitution.id, replacementEmployeeId: substitution.counterpartEmployeeId }, undefined, replacementUntil ? earlyReason : undefined);
      }}>Подтвердить подмену</Button></div>}>
      {replacementShift ? <div className={styles.content}>
        <p tabIndex={-1} data-dialog-initial-focus>Основной сотрудник: {employeesById.get(replacementShift.employeeId)?.fullName ?? 'Имя недоступно'} · {shiftTime(replacementShift.startsAt)}–{shiftTime(replacementShift.endsAt)}</p>
        <Field label="Сменщик из кадровой подмены" required><Select name="substitutionId" value={substitutionId} disabled={!!pending} onChange={(e) => setSubstitutionId(e.target.value)}><option value="">Выберите подмену</option>{replacementOptions.map((s) => <option key={s.id} value={s.id}>{s.counterpartEmployeeName}</option>)}</Select></Field>
        {replacementUntil && <Field label={`Причина раннего выхода · обычная отметка с ${replacementUntil} МСК`} required>
          <textarea className={styles.earlyDecision} maxLength={1000} rows={3} disabled={!!pending}
            value={earlyReason} onChange={event => setEarlyReason(event.target.value)} />
        </Field>}
        <p className="ui-text-muted">Если подходящего назначения нет, сначала оформите кадровую подмену в карточке сотрудника. Сервер проверит покрытие всей смены, доступность и отсутствие второго оплачиваемого выхода.</p>
        {error ? <Alert tone="danger">{error}</Alert> : null}
      </div> : null}
    </Dialog>
    {adjustment ? <CompensationAdjustmentDialog objectId={objectId} kind={adjustment.kind} initialFact={adjustment.fact} employees={employees} accessReason={adjustmentAccessReason} onClose={() => setAdjustment(null)} onSaved={(saved) => { setAdjustment(null); setResult(saved); setRefresh((value) => value + 1); void onChanged().catch(() => setError('Изменение записано, но сведения объекта не обновлены. Обновите данные.')); }} /> : null}
  </Surface>;
}

function NextShift({ objectId, today }: { objectId:string; today:string }) {
  const [status,setStatus]=useState('');
  const [failed,setFailed]=useState(false);
  const [loading,setLoading]=useState(false);
  async function load(){
    setLoading(true);
    try {
      const plan=await previewSchedule(objectId,{from:addDays(today,1),to:addDays(today,31)});
      const next=plan.shifts.map(s=>s.startsAt).sort((a,b)=>Date.parse(a)-Date.parse(b))[0];
      const gap=plan.coverage.filter(c=>c.uncovered>0).map(c=>c.date).sort()[0];
      const messages=[next?'Ближайшая смена · '+shiftTime(next):'В ближайшие 31 день назначенных смен нет'];
      if(gap) messages.push('Не хватает людей · '+dayLabel(gap));
      setFailed(false);setStatus(messages.join('. '));
    } catch {setFailed(true);setStatus('Не удалось проверить график.');}
    finally {setLoading(false);}
  }
  return <>{(!status || failed) && <Button variant="ghost" size="sm" pending={loading} onClick={()=>void load()}>Ближайшие смены</Button>}
    {status && <span role="status">{status}</span>}</>;
}
