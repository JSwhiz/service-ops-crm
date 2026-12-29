'use client';

import { workspacePeople } from '@/shared/config/workspace';
import { addDays, dayLabel } from '../model/schedule-context';
import { shiftOverlaps } from '../model/shift-overlaps';
import { workspaceObjectDetail } from '@/shared/config/workspace';

import React, { useEffect, useRef, useState } from 'react';
import type { SchedulePreview } from '@/entities/object/model/object-scheduling.types';
import { Alert, Button, EmptyState, Field } from '@/shared/ui/foundation';
import { DatePicker } from '@/shared/ui/date-picker/date-picker';
import { getErrorMessage } from '@/shared/lib/error-message';
import styles from './object-scheduling.module.css';

export function moscowToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
const shiftFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
export function shiftTime(value: string): string {
  return shiftFormat.format(new Date(value));
}

function PlanWarnings({warnings}: {warnings:SchedulePreview['warnings']}) {
  const groups = new Map<string, Set<string>>();
  for (const warning of warnings) {
    const dates = groups.get(warning.message) ?? new Set<string>();
    if (warning.date) dates.add(dayLabel(warning.date));
    groups.set(warning.message, dates);
  }
  if (!groups.size) return null;
  return <details className={styles.planWarnings}>
    <summary>Проверить в графике · {groups.size}</summary>
    {Array.from(groups, ([message, dates]) => <div key={message}>
      {message}{dates.size > 0 && <small>{[...dates].join(', ')}</small>}
    </div>)}
  </details>;
}

function PlanByDay({ result, names }: { result: SchedulePreview; names: Map<string, string> }) {
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const overlaps = React.useMemo(() => shiftOverlaps(workspacePeople ? result.shifts : []), [result.shifts]);
  const [day, selectDay] = useState('');
  const [limit, setLimit] = useState(20);
  const dates = Array.from(new Set([
    ...result.shifts.map(shift => shift.operationDate),
    ...result.coverage.map(row => row.date),
  ])).sort();
  const gaps = new Set(result.coverage.filter(row => row.uncovered > 0).map(row => row.date));
  const coverage = result.coverage.filter(row => !day || row.date === day)
    .sort((a,b)=>a.date.localeCompare(b.date));
  const shifts = result.shifts.filter(row => (!day || row.operationDate === day) && (!conflictsOnly || !overlaps.size || overlaps.has(row)));
  return <div className="object-plan">
    {overlaps.size > 0 && <Button type="button" aria-pressed={conflictsOnly} onClick={() => {
      setConflictsOnly(value => !value); selectDay(''); setLimit(20);
    }}>{conflictsOnly ? 'Все смены' : `Смены с пересечением · ${overlaps.size}`}</Button>}
    {dates.length > 1 && <>
      <div className={styles.rangeTop}>
        <button type="button" aria-pressed={!day} onClick={()=>{selectDay('');setLimit(20);}}>Весь период</button>
        <span>{dayLabel(result.from)} — {dayLabel(result.to)}</span>
      </div>
      <div role="group" aria-label="Дни графика" className={'object-plan-days '+styles.calendar}>
        {dates.map(date=><button type="button" key={date} aria-pressed={day===date}
          aria-label={dayLabel(date)+(gaps.has(date)?' · нехватка сотрудников':'')}
          data-gap={gaps.has(date)||undefined}
          onClick={()=>{selectDay(date);setLimit(20);}}>
          <small>{new Date(date+'T12:00Z').toLocaleDateString('ru-RU',{weekday:'short',timeZone:'UTC'})}</small>
          {dayLabel(date).slice(0,5)}
        </button>)}
      </div>
    </>}
    <div role="status">{conflictsOnly ? 'Пересекающихся смен' : 'Назначенных смен'} · {shifts.length}{gaps.size > 0 && ` · Дней с нехваткой за период: ${gaps.size}`}</div>
    {result.recommendedGroups !== null && <small>Рекомендовано групп · {result.recommendedGroups}</small>}
    {coverage.length > 0 && <details open={Boolean(day && gaps.has(day))}>
      <summary>Покрытие по дням и интервалам · {coverage.length}</summary>
      {coverage.map((row, i) => <div key={i} className="object-plan-line">
        <strong>{'positionName' in row && typeof row.positionName === 'string' && row.positionName + ' · '}{dayLabel(row.date)}</strong>
        {row.required ? <span>Нужно {row.required} · назначено не менее {row.assigned}
          {row.uncovered>0 && <b data-gap> · не хватает {row.uncovered}</b>}</span> : <span>Нет рабочих интервалов</span>}
        {row.intervals.map((part, j) => <small key={j}>{shiftTime(part.startsAt)} — {shiftTime(part.endsAt)} · нужно {part.required}, назначено {part.assigned}, не хватает {part.uncovered}</small>)}
      </div>)}
    </details>}
    {shifts.slice(0, limit).map((shift, index) => <div key={index} className="object-plan-line">
      <strong>{names.get(shift.employeeId) ?? 'Сотрудник из сохранённого назначения'}</strong>
      <span>{shiftTime(shift.startsAt)} — {shiftTime(shift.endsAt)}</span>
      {shift.lateAssignmentStart && <small>В команде с {shiftTime(shift.lateAssignmentStart)} МСК · выход нужно подтвердить отдельно</small>}
      {overlaps.has(shift) ? <span className="people-overlap">Пересечение смен</span> : null}
    </div>)}
    {shifts.length > limit && <Button type="button" onClick={() => setLimit(n => n + 20)}>Показать ещё · {shifts.length - limit}</Button>}
    {!shifts.length && conflictsOnly && overlaps.size > 0 ? <p>На эту дату пересечений в плане нет.</p> : !shifts.length && workspaceObjectDetail ? <p role="status">{coverage.some(row=>row.required>0)
      ? 'Люди не назначены на рабочие интервалы.' : coverage.length ? 'Рабочих интервалов нет.' : 'Нет действующего графика на выбранные даты.'}</p> : !shifts.length && <EmptyState title="Ожидаемых смен нет" description="Проверьте начало цикла, период действия и назначения сотрудников. Это не подтверждение отсутствия." />}
  </div>;
}

export function SchedulePreviewPanel({ draftKey, onPreview, employeeNames, initialDate, initialDays = 1 }: {
  initialDate?: string; initialDays?: number;
  draftKey: string; onPreview: (from: string, to: string) => Promise<SchedulePreview>; employeeNames: Map<string, string>;
}): React.JSX.Element {
  const [from, setFrom] = useState(initialDate || moscowToday);
  const [to, setTo] = useState(()=>addDays(initialDate || moscowToday(),initialDays-1));
  const [result, setResult] = useState<SchedulePreview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const range = useRef<HTMLDivElement>(null);
  useEffect(() => {
    sequence.current += 1;
    setResult(null); setPending(false); setError(null);
    return () => { sequence.current += 1; };
  }, [draftKey, from, to]);
  const preview = async (): Promise<void> => {
    if (pending) return;
    if (workspaceObjectDetail) {
      const invalid = range.current?.querySelector<HTMLInputElement>('input:invalid');
      if (invalid) {
        invalid.reportValidity();
        invalid.focus();
        return;
      }
    }
    const request = ++sequence.current;
    setError(null); setPending(true); setResult(null);
    try {
      if (!from || !to || to < from) throw new Error('Выберите корректный период предпросмотра.');
      const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
      if (days > 93) throw new Error('Период предпросмотра — не более 93 дней.');
      const response = await onPreview(from, to);
      if (request === sequence.current) setResult(response);
    } catch (caught) { if (request === sequence.current) setError(getErrorMessage(caught, 'Не удалось построить предпросмотр.')); }
    finally { if (request === sequence.current) setPending(false); }
  };
  return <section className={styles.section} aria-label="Предпросмотр расписания" data-schedule-preview aria-busy={pending}>
    <h3 className="ui-section-title">Предпросмотр расписания</h3>
    {!workspaceObjectDetail && <p className="ui-text-muted">Предпросмотр показывает план.</p>}
    {workspaceObjectDetail && <div className={styles.period} role="group" aria-label="Длина периода">
      {[1,7,28].map(n=><Button size="sm" variant="ghost" key={n} disabled={pending||!from}
        aria-pressed={!!from && to===addDays(from,n-1)}
        onClick={()=>setTo(addDays(from,n-1))}>{n===1?'День':n===7?'Неделя':'4 недели'}</Button>)}
    </div>}
    <div className={styles.previewDates} ref={range} onInputCapture={workspaceObjectDetail ? () => {
      // The date picker keeps the last valid value while the operator is typing.
      sequence.current += 1;
      setResult(null);
      setError(null);
    } : undefined}>
      <Field label="С даты"><DatePicker displayFormat="numeric" value={from} onChange={setFrom} disabled={pending} /></Field>
      <Field label="По дату"><DatePicker displayFormat="numeric" value={to} onChange={setTo} disabled={pending} /></Field>
      <Button pending={pending} onClick={() => { void preview(); }}>Показать расписание</Button>
    </div>
    {error ? <Alert tone="danger">{error}</Alert> : null}
    {result ? <>
      {result.recommendedGroups !== null && !workspaceObjectDetail ? <p>Рекомендация по числу групп: {result.recommendedGroups}. Назначения не создаются автоматически.</p> : null}
      {workspaceObjectDetail ? <PlanWarnings warnings={result.warnings}/> : result.warnings.map((warning, index) => <Alert tone="warning" key={`${warning.code}-${index}`}>{warning.date ? `${warning.date}: ` : ''}{warning.message}</Alert>)}
      {workspaceObjectDetail ? <PlanByDay result={result} names={employeeNames} /> : <>
      {result.coverage.length ? <details>
        <summary>Покрытие по дням и интервалам ({result.coverage.length})</summary>
        <div className={styles.section}>{result.coverage.map((day, index) => <div key={`${day.positionId}-${day.date}-${index}`}>
          <strong>{day.date}</strong> · одновременно нужно {day.required}, назначено не менее {day.assigned}, не хватает {day.uncovered}.
          {day.intervals.map((interval, intervalIndex) => <div key={intervalIndex} className="ui-text-muted">{shiftTime(interval.startsAt)} — {shiftTime(interval.endsAt)}: нужно {interval.required}, назначено {interval.assigned}, не хватает {interval.uncovered}.</div>)}
        </div>)}</div>
      </details> : null}
      {result.shifts.length ? <details>
        <summary>Ожидаемые смены ({result.shifts.length})</summary>
        <div className={styles.section}>{result.shifts.map((shift, index) => <div key={index}>
          <strong>{employeeNames.get(shift.employeeId) ?? 'Сотрудник из сохранённого назначения'}</strong> · {shiftTime(shift.startsAt)} — {shiftTime(shift.endsAt)}
        </div>)}</div>
      </details> : <EmptyState title="Ожидаемых смен нет" description="Проверьте начало цикла, период действия и назначения сотрудников. Это не подтверждение отсутствия." />}
      </>}
    </> : null}
  </section>;
}
