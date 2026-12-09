export const objectDayFocusIds = {
  shifts: 'object-today-shifts',
  attendance: 'object-today-attendance',
  arrival: 'object-today-arrival',
  report: 'object-today-report',
} as const;

export type ObjectDayFocus = keyof typeof objectDayFocusIds;

export function getObjectDayHref(id: string, focus: ObjectDayFocus): string {
  return `/objects/${id}?focus=${focus}#today`;
}

export function readObjectDayFocus(focus: string | null): ObjectDayFocus | null {
  return focus === 'shifts' || focus === 'attendance' || focus === 'arrival' || focus === 'report' ? focus : null;
}
