import type { ObjectEmployeeOption } from './object.types';

export function isSubstitutionForShift(
  substitution: ObjectEmployeeOption['activeSubstitutions'][number],
  shift: { startsAt: string; endsAt: string },
): boolean {
  return substitution.role === 'primary' &&
    (substitution.status === 'planned' || substitution.status === 'active') &&
    Date.parse(substitution.startDate) <= Date.parse(shift.startsAt) &&
    (substitution.endDate === null || Date.parse(substitution.endDate) >= Date.parse(shift.endsAt));
}
