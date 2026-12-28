import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { workspacePeople } from '@/shared/config/workspace';
import { getDayHeading, getMoscowToday } from '@/features/timesheet-grid/model/matrix-navigation';
import React from 'react';

import type {
  TimesheetOverview,
} from '@/entities/timesheet/model/timesheet.types';
import {
  TimesheetCellEditor,
  type TimesheetCellMutation,
} from '@/features/timesheet-cell-editing/ui/timesheet-cell-editor';
import { isTimesheetDateEditable } from '@/shared/lib/timesheet-edit-window';
import { Button, Surface } from '@/shared/ui/foundation';
import timesheetStyles from '@/entities/timesheet/ui/timesheet-ui.module.css';
import { TimesheetIdentity } from '@/entities/timesheet/ui/timesheet-identity';
import { TimesheetScrollRegion } from '@/features/timesheet-grid/ui/timesheet-scroll-region';
import { TimesheetDayHeading } from '@/features/timesheet-grid/ui/timesheet-day-heading';

const moneyFormatter = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  minimumFractionDigits: 0, maximumFractionDigits: 2,
});

function formatMoney(value: number): string {
  return Number.isFinite(value) ? moneyFormatter.format(value) : 'Нет данных';
}

export function TimesheetOverviewGrid({
  overview,
  initialDay = 0,
  mutationsBlocked = false,
  refreshing = false,
  dataRevision = 0,
  onRefresh,
  onDirectChange,
  onRequestCorrection,
  onOpenDetails,
}: {
  overview: TimesheetOverview;
  initialDay?: number;
  mutationsBlocked?: boolean;
  refreshing?: boolean;
  dataRevision?: number;
  onRefresh?: () => void;
  onDirectChange: (payload: TimesheetCellMutation) => Promise<'pending' | void>;
  onRequestCorrection: (payload: Required<TimesheetCellMutation>) => Promise<void>;
  onOpenDetails: (objectId: string, employeeId: string) => void;
}): React.JSX.Element {
  const [phone, setPhone] = React.useState(false);
  React.useEffect(() => {
    if (!workspacePeople) return;
    const media = matchMedia('(max-width: 1000px)');
    const update = () => setPhone(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [month, setMonth] = React.useState(false);
  const [selection, select] = React.useState<{ period: string; day: number }>();
  const period = overview.year + '-' + overview.month;
  const today = getMoscowToday();
  const current = today.year === overview.year && today.month === overview.month;
  const defaultDay = Number.isInteger(initialDay) && initialDay >= 1 && initialDay <= overview.daysInMonth
    ? initialDay : current ? today.day : 1;
  const chosen = selection?.period === period ? selection.day : defaultDay;
  // Keep inspected editors mounted across resizes and day changes. They own the
  // correction draft, pending approval and refresh fence for their exact cell.
  const [inspected, setInspected] = React.useState<ReadonlySet<string>>(() => new Set());
  const single = phone && !month;
  const move = (day: number) => select({ period, day: Math.min(overview.daysInMonth, Math.max(1, day)) });
  const start = chosen - (new Date(Date.UTC(overview.year, overview.month - 1, chosen)).getUTCDay() + 6) % 7;
  const [limit, setLimit] = React.useState(24);
  const rows = workspacePeople ? overview.rows.slice(0, limit) : overview.rows;
  const days = Array.from(
    { length: overview.daysInMonth },
    (_unused, index) => index + 1,
  );

  const week = workspacePeople && !phone && !month;
  const weekStart = Math.floor((chosen - 1) / 7) * 7 + 1;
  const firstDay = Math.min(days.length - 6, weekStart);
  const visibleDays = single ? [chosen] : week ? days.slice(firstDay - 1, firstDay + 6) : days;
  const visible = new Set(visibleDays);
  const dateLabel = (day: number) => new Date(overview.year, overview.month - 1, day)
    .toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  const counts = React.useMemo(() => {
    const sites = new Map<string, number>();
    const employees = new Set<string>();
    for (const row of overview.rows) {
      sites.set(row.objectId, (sites.get(row.objectId) ?? 0) + 1);
      employees.add(row.employeeId);
    }
    return { sites, employees: employees.size };
  }, [overview.rows]);

  const monthTotal = <div><span>{workspacePeople ? 'Начислено' : 'Итого по выбранным фильтрам'}</span><strong>{formatMoney(overview.totals.monthTotal)}</strong></div>;

  const totals = (
      <div className={timesheetStyles.timesheetOverviewTotals} aria-label="Итоги табеля">
        {workspacePeople && monthTotal}
        <div><span>{workspacePeople ? 'Аванс' : 'Аванс (начислено)'}</span><strong>{formatMoney(overview.totals.advanceTotal)}</strong></div>
        <div><span>{workspacePeople ? 'Зарплата' : 'Зарплата (начислено)'}</span><strong>{formatMoney(overview.totals.salaryTotal)}</strong></div>
        {workspacePeople && !phone && <div><span>Сотрудники</span><strong>{counts.employees}</strong></div>}
        {!workspacePeople && monthTotal}
      </div>

  );
  return (
    <div className={timesheetStyles.timesheetOverview} aria-busy={refreshing}>
      {phone ? (
        <div className="sheet-mobile-bar">
          <button type="button" onClick={() => setMonth(value => !value)}>
            {month ? 'День' : 'Весь месяц'}
          </button>
          {single && current && <button type="button" onClick={() => move(today.day)}>Сегодня</button>}
          <details className="sheet-mobile-totals">
            <summary title="Начислено за месяц. Раскрыть аванс и зарплату">Итого · {formatMoney(overview.totals.monthTotal)}</summary>
            {totals}
          </details>
        </div>
      ) : totals}

      {overview.rows.length === 0 ? (
        <Surface padding="md">По выбранным фильтрам строк табеля нет.</Surface>
      ) : (
        <>
          {workspacePeople && !phone && (
            <div className="sheet-window">
              {week && <>
                <button type="button" aria-label="Предыдущие дни" disabled={firstDay === 1} onClick={() => move(weekStart - 7)}>‹</button>
                <span>{dateLabel(firstDay)} – {dateLabel(firstDay + 6)}</span>
                <button type="button" aria-label="Следующие дни" disabled={firstDay + 6 >= days.length} onClick={() => move(firstDay + 7)}>›</button>
                {current && <button type="button" onClick={() => move(today.day)}>Сегодня</button>}
              </>}
              <button type="button" onClick={() => setMonth(value => !value)}>{week ? 'Весь месяц' : 'Неделя'}</button>
              <span className="sheet-key"><span>Факт</span><span>Корректировка</span></span>
            </div>
          )}
          {phone && <div className="sheet-period">
            {single && <div className="sheet-week" role="group" aria-label="Дни недели">
              <button type="button" aria-label="Предыдущая неделя" disabled={start <= 1} onClick={() => move(chosen - 7)}>‹</button>
              {Array.from({ length: 7 }, (_, index) => {
                const day = start + index;
                if (day < 1 || day > overview.daysInMonth) return <span key={index} />;
                const heading = getDayHeading(overview.year, overview.month, day);
                return <button type="button" key={index} aria-label={heading.label} aria-pressed={day === chosen}
                  onClick={() => move(day)}>{heading.weekday}<strong>{day}</strong></button>;
              })}
              <button type="button" aria-label="Следующая неделя" disabled={start + 6 >= overview.daysInMonth} onClick={() => move(chosen + 7)}>›</button>
            </div>}
          </div>}
          <div className={timesheetStyles.timesheetOverviewDesktop} data-day-grid={single || week || undefined} data-week-grid={week || undefined}>
            <TimesheetScrollRegion year={overview.year} month={overview.month} single={single || week} stickyWidth={240} className={timesheetStyles.timesheetOverviewScroll ?? ''}>
              <table className={timesheetStyles.timesheetOverviewTable} data-people-grid={workspacePeople || undefined}>
                <caption className={timesheetStyles.timesheetCaption}>{workspacePeople
                    ? 'Суммы в рублях. Точка слева — выход, справа — корректировка. Прочерк — 0 ₽ без отметки и корректировки.'
                    : 'Начисления по дням, ₽. Выберите ячейку для просмотра. Стрелки перемещают фокус.'}</caption>
                <colgroup>
                  <col style={{ width: 96 }} /><col style={{ width: workspacePeople ? 236 : 144 }} />
                  {visibleDays.map((day) => <col key={day} style={{ width: single || week ? undefined : 76 }} />)}
                  <col style={{ width: 144 }} /><col style={{ width: 144 }} /><col style={{ width: 120 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col" className="is-object">Объект</th>
                    <th scope="col" className="is-employee">{workspacePeople ? `Сотрудники · ${counts.employees}` : 'Сотрудник'}</th>
                    {visibleDays.map((day) => <TimesheetDayHeading key={day} year={overview.year} month={overview.month} day={day} />)}
                    <th scope="col" className="is-summary">Аванс (начислено)</th>
                    <th scope="col" className="is-summary">Зарплата (начислено)</th>
                    <th scope="col" data-sticky-total={workspacePeople && !phone || undefined} className="is-summary is-total">{single || week ? 'За месяц' : 'Итого'}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <React.Fragment key={`${row.objectId}:${row.employeeId}`}>
                    {workspacePeople && rows[index - 1]?.objectId !== row.objectId && (
                      <tr className="sheet-object">
                        <th colSpan={visibleDays.length + (single || week ? 2 : 4)}>
                          <div>
                            <TimesheetIdentity name={row.objectName} />
                            <span>{counts.sites.get(row.objectId)} чел.</span>
                          </div>
                        </th>
                      </tr>
                    )}
                    <tr>
                      <td className="is-object"><TimesheetIdentity name={row.objectName} /></td>
                      <th scope="row" className="is-employee">
                        {workspacePeople ? (
                          <div className="sheet-employee">
                            <UserAvatar fullName={row.employeeName} variant="soft" decorative />
                            <div>
                              <TimesheetIdentity name={row.employeeName} person full />
                              <small>{row.entries.filter(entry => entry.hasFact).length} дн. с выходом</small>
                            </div>
                          </div>
                        ) : <TimesheetIdentity name={row.employeeName} person />}
                      </th>
                      {row.entries.filter(entry => visible.has(entry.dayOfMonth) ||
                        inspected.has(`${row.objectId}:${row.employeeId}:${entry.dayOfMonth}`)).map((entry) => (
                        <td
                          key={entry.dayOfMonth}
                          hidden={!visible.has(entry.dayOfMonth)}
                          data-timesheet-day={entry.dayOfMonth}
                          data-sheet-fact={workspacePeople && entry.hasFact || undefined}
                          className={entry.isChangedManually ? 'is-manual' : entry.hasFact ? 'has-fact' : undefined}
                        >
                          <TimesheetCellEditor
                            key={`${overview.year}:${overview.month}:${row.objectId}:${row.employeeId}:${entry.dayOfMonth}`}
                            mutationsBlocked={mutationsBlocked}
                            refreshing={refreshing}
                            dataRevision={dataRevision}
                            onRefresh={onRefresh}
                            entry={entry}
                            objectId={row.objectId}
                            objectName={row.objectName}
                            employeeId={row.employeeId}
                            employeeName={row.employeeName}
                            year={overview.year}
                            month={overview.month}
                            dayOfMonth={entry.dayOfMonth}
                            finalValue={entry.finalValue}
                            autoValue={entry.autoValue}
                            isChangedManually={entry.isChangedManually}
                            comment={entry.comment}
                            canDirectEdit={row.capabilities?.canManualCorrection ?? overview.capabilities.canManualCorrection}
                            canRequestCorrection={row.capabilities?.canRequestCorrection ?? (row.capabilities === undefined && !overview.capabilities.canManualCorrection)}
                            isEditableDate={isTimesheetDateEditable({ year: overview.year, month: overview.month, dayOfMonth: entry.dayOfMonth })}
                            onDirectChange={onDirectChange}
                            onRequestCorrection={onRequestCorrection}
                            onInspect={() => {
                              const key = `${row.objectId}:${row.employeeId}:${entry.dayOfMonth}`;
                              setInspected(previous => previous.has(key) ? previous : new Set(previous).add(key));
                            }}
                            onOpenDetails={() => onOpenDetails(row.objectId, row.employeeId)}
                          />
                        </td>
                      ))}
                      <td className="is-summary">{formatMoney(row.advanceTotal)}</td>
                      <td className="is-summary">{formatMoney(row.salaryTotal)}</td>
                      <td className="is-summary is-total">{formatMoney(row.monthTotal)}</td>
                    </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </TimesheetScrollRegion>
            {workspacePeople && overview.rows.length > 24 ? (
              <div className="people-sheet-more">
                <span role="status">Строки 1–{rows.length} из {overview.rows.length} · Итоги по всей выборке</span>
                {limit < overview.rows.length ? <Button onClick={() => setLimit(count => count + 24)}>Показать ещё</Button> : null}
              </div>
            ) : null}
          </div>

        </>
      )}
    </div>
  );
}
