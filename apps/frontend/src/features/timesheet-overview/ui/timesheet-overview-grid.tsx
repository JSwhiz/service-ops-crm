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
  maximumFractionDigits: 0,
});

function formatMoney(value: number): string {
  return moneyFormatter.format(Number.isFinite(value) ? value : 0);
}

export function TimesheetOverviewGrid({
  overview,
  mutationsBlocked = false,
  refreshing = false,
  dataRevision = 0,
  onRefresh,
  onDirectChange,
  onRequestCorrection,
  onOpenDetails,
}: {
  overview: TimesheetOverview;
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
    const media = matchMedia('(max-width: 760px)');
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
  const chosen = selection?.period === period ? selection.day : current ? today.day : 1;
  const single = phone && !month;
  const move = (day: number) => select({ period, day: Math.min(overview.daysInMonth, Math.max(1, day)) });
  const start = chosen - (new Date(Date.UTC(overview.year, overview.month - 1, chosen)).getUTCDay() + 6) % 7;
  const [limit, setLimit] = React.useState(24);
  const rows = workspacePeople ? overview.rows.slice(0, limit) : overview.rows;
  const days = Array.from(
    { length: overview.daysInMonth },
    (_unused, index) => index + 1,
  );

  const monthTotal = <div><span>{workspacePeople ? 'Начислено' : 'Итого по выбранным фильтрам'}</span><strong>{formatMoney(overview.totals.monthTotal)}</strong></div>;

  return (
    <div className={timesheetStyles.timesheetOverview} aria-busy={refreshing}>
      <div className={timesheetStyles.timesheetOverviewTotals} aria-label="Итоги табеля">
        {workspacePeople && monthTotal}
        <div><span>{workspacePeople ? 'Аванс' : 'Аванс (начислено)'}</span><strong>{formatMoney(overview.totals.advanceTotal)}</strong></div>
        <div><span>{workspacePeople ? 'Зарплата' : 'Зарплата (начислено)'}</span><strong>{formatMoney(overview.totals.salaryTotal)}</strong></div>
        {!workspacePeople && monthTotal}
      </div>

      {overview.rows.length === 0 ? (
        <Surface padding="md">По выбранным фильтрам строк табеля нет.</Surface>
      ) : (
        <>
          {phone && <div className="sheet-period">
            <div className="ops-scopes">
              <button type="button" aria-pressed={single} onClick={() => setMonth(false)}>День</button>
              <button type="button" aria-pressed={!single} onClick={() => setMonth(true)}>Весь месяц</button>
              {single && current && <button type="button" onClick={() => move(today.day)}>Сегодня</button>}
            </div>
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
          <div className={timesheetStyles.timesheetOverviewDesktop} data-day-grid={single || undefined}>
            <TimesheetScrollRegion year={overview.year} month={overview.month} single={single} stickyWidth={240} className={timesheetStyles.timesheetOverviewScroll ?? ''}>
              <table className={timesheetStyles.timesheetOverviewTable} data-people-grid={workspacePeople || undefined}>
                <caption className={timesheetStyles.timesheetCaption}>Начисления по дням, ₽. Прочерк означает 0 ₽; маркер — ручная корректировка. Выберите ячейку для просмотра. Стрелки перемещают фокус.</caption>
                <colgroup>
                  <col style={{ width: 96 }} /><col style={{ width: 144 }} />
                  {(single ? [chosen] : days).map((day) => <col key={day} style={{ width: 76 }} />)}
                  <col style={{ width: 144 }} /><col style={{ width: 144 }} /><col style={{ width: 120 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col" className="is-object">Объект</th>
                    <th scope="col" className="is-employee">Сотрудник{workspacePeople && <span className="people-grid-object">Объект</span>}</th>
                    {(single ? [chosen] : days).map((day) => <TimesheetDayHeading key={day} year={overview.year} month={overview.month} day={day} />)}
                    <th scope="col" className="is-summary">Аванс (начислено)</th>
                    <th scope="col" className="is-summary">Зарплата (начислено)</th>
                    <th scope="col" className="is-summary is-total">{single ? "За месяц" : "Итого"}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={`${row.objectId}:${row.employeeId}`}>
                      <td className="is-object"><TimesheetIdentity name={row.objectName} /></td>
                      <th scope="row" className="is-employee">
                        <TimesheetIdentity name={row.employeeName} person />
                        {workspacePeople && <span className="people-grid-object"><TimesheetIdentity name={row.objectName} /></span>}
                      </th>
                      {row.entries.map((entry) => (
                        <td
                          key={entry.dayOfMonth}
                          hidden={single && entry.dayOfMonth !== chosen}
                          data-timesheet-day={entry.dayOfMonth}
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
                            onOpenDetails={() => onOpenDetails(row.objectId, row.employeeId)}
                          />
                        </td>
                      ))}
                      <td className="is-summary">{formatMoney(row.advanceTotal)}</td>
                      <td className="is-summary">{formatMoney(row.salaryTotal)}</td>
                      <td className="is-summary is-total">{formatMoney(row.monthTotal)}</td>
                    </tr>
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
