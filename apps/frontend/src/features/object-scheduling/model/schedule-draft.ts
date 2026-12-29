import type { CreatePositionInput, ScheduleRevision } from '@/entities/object/model/object-scheduling.types';

/** Editable values stay strings until validation/serialization at the API boundary. */
export interface IntervalDraft {
  key: string;
  start: string;
  end: string;
  nextDay: boolean;
  contourId: string | null;
}
export interface AssignmentDraft {
  employeeId: string;
  employeeName: string;
  startDate: string;
  endDate: string;
}
export interface GroupDraft {
  key: string;
  name: string;
  offset: string;
  assignments: AssignmentDraft[];
  intervals: IntervalDraft[];
}
export interface PositionDraft {
  key: string;
  name: string;
  headcount: string;
  requiredPerShift: string;
  preset: string;
  // Preserve a saved cycle when only dates, times or assignments change.
  savedCycle?: boolean[];
  cycle: boolean[];
  weekdays: number[];
  anchorDate: string;
  effectiveDate: string;
  intervals: IntervalDraft[];
  groups: GroupDraft[];
  exceptions: { date: string; working: boolean }[];
}

/** Compare only restricted bindings; ordinary schedule edits remain available. */
export function restrictedPositionChanges(value: PositionDraft, baseline: PositionDraft): { assignments: boolean; payConditions: boolean } {
  const assignments = (draft: PositionDraft): string => JSON.stringify(draft.groups
    .filter((group) => group.assignments.length > 0)
    .map((group) => [group.key, group.assignments.map((item) => [item.employeeId, item.startDate, item.endDate]).sort()])
    .sort());
  const payConditions = (draft: PositionDraft): string => JSON.stringify(draft.groups
    .flatMap((group) => group.intervals.filter((item) => item.contourId).map((item) => [group.key, item.key, item.contourId]))
    .sort());
  return { assignments: assignments(value) !== assignments(baseline), payConditions: payConditions(value) !== payConditions(baseline) };
}
export const schedulePresets = [
  { value: 'weekly', label: '5/2 — понедельник–пятница' },
  { value: '2/2', label: '2/2 — две группы, ежедневное покрытие' },
  { value: '2/2-single', label: '2/2 — одна группа' },
  { value: '3/3', label: '3/3' },
  { value: '1/3', label: '1/3' },
  { value: '5/2', label: '5 рабочих / 2 отдыха — скользящий цикл' },
  { value: 'custom', label: 'Своя последовательность' },
];
export function applyPreset(draft: PositionDraft, preset: string): PositionDraft {
  const [work, rest] = preset === 'weekly' ? [5, 2] : preset.replace('-single', '').split('/').map(Number);
  if (!work || !rest) return { ...draft, preset };
  const length = work + rest;
  const phase = Number(draft.groups[0]?.offset ?? 0);
  const offsets = preset === '1/3' ? [phase, phase + 1, phase + 2, phase + 3] : preset === '2/2' || preset === '3/3' ? [phase, phase + work] : [phase];
  const groups = [...draft.groups];
  const modulo = (offset: number): number => ((offset % length) + length) % length;
  for (const offset of offsets) {
    if (groups.some((group) => modulo(Number(group.offset)) === modulo(offset))) continue;
    groups.push({ key: crypto.randomUUID(), name: `Группа ${groups.length + 1}`, offset: String(offset), assignments: [],
      intervals: (draft.groups[0]?.intervals ?? draft.intervals).map((interval) => ({ ...interval, key: crypto.randomUUID() })),
    });
  }
  return {
    ...draft, preset,
    cycle: [...Array<boolean>(work).fill(true), ...Array<boolean>(rest).fill(false)],
    weekdays: [1, 2, 3, 4, 5],
    // Preserve keys, assignments and intervals; offer only missing partner phases.
    groups,
  };
}
export function newPositionDraft(): PositionDraft {
  return applyPreset({
    key: crypto.randomUUID(), name: '', headcount: '', requiredPerShift: '', preset: 'weekly',
    cycle: [], weekdays: [], anchorDate: '', effectiveDate: '',
    intervals: [{ key: crypto.randomUUID(), start: '09:00', end: '18:00', nextDay: false, contourId: null }], groups: [], exceptions: [],
  }, 'weekly');
}

export function positionPayload(value: PositionDraft): CreatePositionInput {
  if (!value.name.trim()) throw new Error('Укажите название позиции.');
  if (!value.effectiveDate) throw new Error('Укажите дату начала действия графика.');
  if (value.preset === 'weekly' ? !value.weekdays.length : !value.cycle.length) throw new Error('Выберите рабочие дни или задайте цикл.');
  const dates = value.exceptions.map(item => item.date);
  if (dates.some(date => !date)) throw new Error('Укажите дату каждого исключения.');
  if (new Set(dates).size !== dates.length) throw new Error('Одна дата указана в исключениях дважды.');
  const integer = (input: string, label: string, min: number, max: number): number => {
    const number = Number(input);
    if (input.trim() === '' || !Number.isInteger(number) || number < min || number > max) throw new Error(`Проверьте поле «${label}».`);
    return number;
  };
  return {
    clientKey: value.key, name: value.name.trim(),
    headcount: value.headcount.trim() === '' ? null : integer(value.headcount, 'Количество мест', 0, 10000),
    ...(value.requiredPerShift.trim() === '' ? {} : { requiredPerShift: integer(value.requiredPerShift, 'Нужно одновременно на смене', 1, 10000) }),
    effectiveFrom: value.effectiveDate,
    template: {
      kind: value.preset === 'weekly' ? 'weekly' :
        value.preset === 'custom' && value.savedCycle?.join() !== value.cycle.join() ? 'custom' : 'cycle',
      ...(value.preset === 'weekly' ? { weekdays: value.weekdays } : { anchorDate: value.anchorDate || null, sequence: value.cycle }),
      exceptions: value.exceptions,
    },
    groups: value.groups.map((group) => {
      if (!group.name.trim()) throw new Error('Укажите название каждой группы.');
      const lastEnd = new Map<string,string>();
      for (const a of [...group.assignments].sort((a,b)=>a.startDate.localeCompare(b.startDate))) {
        if (a.startDate && (lastEnd.get(a.employeeId) ?? '') >= a.startDate) throw new Error('Пересекаются назначения в группе «'+group.name+'» у сотрудника '+a.employeeName+'.');
        lastEnd.set(a.employeeId,a.endDate||'9999-12-31');
      }
      return {
        key: group.key, name: group.name.trim(), offsetDays: integer(group.offset, 'Сдвиг группы', -3660, 3660),
        timeRanges: group.intervals.map((interval) => {
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(interval.start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(interval.end)) throw new Error('Укажите время в формате ЧЧ:ММ.');
          if (interval.nextDay ? interval.end > interval.start : interval.end <= interval.start) {
            throw new Error('Проверьте время в группе «'+group.name+'». Смена должна длиться от минуты до суток. Для ночной смены укажите переход на следующий день.');
          }
          return { key: interval.key, start: interval.start, end: interval.end, endDayOffset: interval.nextDay ? 1 : 0, contourId: interval.contourId };
        }),
        assignments: group.assignments.map((assignment) => {
          if (!assignment.startDate) throw new Error(`Укажите начало назначения: ${assignment.employeeName}.`);
          if (assignment.endDate && assignment.endDate < assignment.startDate) throw new Error('Окончание назначения раньше начала.');
          return { employeeId: assignment.employeeId, from: assignment.startDate, to: assignment.endDate || null };
        }),
      };
    }),
  };
}

export function revisionDraft(clientKey: string, revision: ScheduleRevision, employeeNames: Map<string, string>): PositionDraft {
  const intervals = revision.groups[0]?.timeRanges.map((item) => ({ key: item.key, start: item.start, end: item.end, nextDay: item.endDayOffset === 1, contourId: item.contourId ?? null })) ?? [];
  return {
    key: clientKey, name: revision.name, headcount: revision.headcount === null ? '' : String(revision.headcount),
    requiredPerShift: String(revision.requiredPerShift), preset: revision.template.kind === 'weekly' ? 'weekly' : 'custom',
    savedCycle: revision.template.kind === 'cycle' ? revision.template.sequence : undefined,
    cycle: revision.template.sequence ?? [], weekdays: revision.template.weekdays ?? [],
    anchorDate: revision.template.anchorDate ?? '', effectiveDate: '', intervals,
    exceptions: revision.template.exceptions ?? [],
    groups: revision.groups.map((group) => ({
      key: group.key, name: group.name, offset: String(group.offsetDays),
      intervals: group.timeRanges.map((item) => ({ key: item.key, start: item.start, end: item.end, nextDay: item.endDayOffset === 1, contourId: item.contourId ?? null })),
      assignments: group.assignments.map((item) => ({ employeeId: item.employeeId, employeeName: employeeNames.get(item.employeeId) ?? 'Сотрудник из сохранённого назначения', startDate: item.from, endDate: item.to ?? '' })),
    })),
  };
}
