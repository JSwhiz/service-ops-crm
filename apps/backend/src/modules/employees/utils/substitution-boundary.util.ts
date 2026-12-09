export function parseSubstitutionBoundary(value: string, boundary: 'start' | 'end'): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value);

  // A calendar date covers the whole Moscow day. Explicit timestamps keep their precision.
  return new Date(`${value}T${boundary === 'start' ? '00:00:00.000' : '23:59:59.999'}+03:00`);
}
