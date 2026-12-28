import type { ObjectCompensation } from '@/entities/object/model/object-compensation.types';
import type { PayContour, SchedulePreview, StaffingPosition } from '@/entities/object/model/object-scheduling.types';

export function dayLabel(key: string) {
  return key.split('-').reverse().join('.');
}

export function addDays(day: string, count: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}

type Dated = { effectiveFrom: string; version: number };
function current<T extends Dated>(items: T[], day: string) {
  return items
    .filter((row) => row.effectiveFrom <= day)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.version - a.version)[0];
}

export function revisionsAt(position: StaffingPosition, date: string) {
  const now = current(position.revisions, date);
  const nextDate = position.revisions
    .map((r) => r.effectiveFrom)
    .filter((day) => day > date)
    .sort()[0];
  return {
    active: now?.archived ? undefined : now,
    next: nextDate ? current(position.revisions, nextDate) : undefined,
  };
}

// Presence and payroll are not inferred from the roster or a calendar template.
export function emptyShiftReason(plan: SchedulePreview, positions: StaffingPosition[]) {
  if (plan.shifts.length) return null;
  if (plan.coverage.some((r) => r.required > 0)) return 'Смена без назначений';
  if (plan.warnings.some((w) => w.code === 'ANCHOR_REQUIRED')) return 'Не задано начало цикла';
  if (plan.coverage.length) return 'Сегодня выходной по графику';
  const next = positions
    .map((p) => revisionsAt(p, plan.from).next)
    .filter((r) => r && !r.archived)
    .map((r) => r!.effectiveFrom)
    .sort()[0];
  if (next) return 'График начнётся ' + dayLabel(next);
  return positions.length ? 'Нет действующего графика' : 'График ещё не задан';
}

const rubles = new Intl.NumberFormat('ru-RU');
export const money = (value: number) => rubles.format(value) + ' ₽';

// Show the selected terms and the allocation, never estimate a payroll result.
export function positionPay(
  pay: ObjectCompensation | null | undefined,
  positionId: string,
  contourId: string | null,
  date: string,
  catalog?: PayContour,
) {
  if (!contourId) return 'По условиям сотрудника или объекта';
  if (pay === undefined) return 'Проверяем условия…';
  if (!pay || !pay.capabilities.canReadRates) return 'Ставка недоступна';
  const policy = current(
    pay.versions.filter((v) => !v.cancelledAt && v.scope === 'contour' && v.scopeId === contourId),
    date,
  );
  if (!policy) {
    if (!catalog?.isActive || !catalog.effectiveFrom || catalog.effectiveFrom.slice(0, 10) > date)
      return 'Нет действующей ставки на эту дату';
    const base = money(catalog.dailyRate);
    return catalog.summerDailyRate == null && catalog.winterDailyRate == null
      ? base + ' за выход'
      : 'За выход · база ' +
          base +
          ' / лето ' +
          money(catalog.summerDailyRate ?? catalog.dailyRate) +
          ' / зима ' +
          money(catalog.winterDailyRate ?? catalog.dailyRate);
  }
  const terms = policy.terms;
  const monthly = () => {
    if (!pay.capabilities.canReadTeamFund) return 'Размер фонда недоступен';
    const allocation = current(pay.teamFunds, date)?.allocations.find(
      (a) => a.contourId === contourId && a.positionId === positionId,
    );
    return allocation ? money(allocation.monthlyAmount) + ' в месяц на позицию' : 'Фонд на позицию не распределён';
  };
  const display = (p: typeof terms, amount = p.baseAmount) =>
    p.ratePolicyType === 'monthly_fixed' ? monthly() : money(amount) + ' за выход';
  const base = display(terms);
  const summer = terms.summerProfile
    ? display(terms.summerProfile)
    : display(terms, terms.summerAmount ?? terms.baseAmount);
  const winter = terms.winterProfile
    ? display(terms.winterProfile)
    : display(terms, terms.winterAmount ?? terms.baseAmount);
  return summer === base && winter === base ? base : 'База · ' + base + ' / Лето · ' + summer + ' / Зима · ' + winter;
}

// Neighbouring dates are needed only to recognise overlapping night shifts.
// Never turn those rows into today's attendance, warnings or staffing counts.
export function scheduleDay(range: SchedulePreview, day: string): SchedulePreview {
  return {
    ...range,
    from: day,
    to: day,
    shifts: range.shifts.filter(shift => shift.operationDate === day),
    coverage: range.coverage.filter(row => row.date === day),
    warnings: range.warnings.filter(warning => !warning.date || warning.date === day),
  };
}
