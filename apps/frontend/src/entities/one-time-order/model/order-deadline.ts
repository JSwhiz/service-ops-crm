const deadlineOptions = {
  timeZone: 'Europe/Moscow',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
} as const;
const shortDeadlineFormatter = new Intl.DateTimeFormat('ru-RU', deadlineOptions);
const fullDeadlineFormatter = new Intl.DateTimeFormat('ru-RU', { ...deadlineOptions, year: 'numeric' });
const moscowYearFormatter = new Intl.DateTimeFormat('en', { timeZone: deadlineOptions.timeZone, year: 'numeric' });

export function formatOrderDeadline(deadlineAt: string, referenceAt?: string): string {
  const deadline = new Date(deadlineAt);
  if (referenceAt && moscowYearFormatter.format(deadline) === moscowYearFormatter.format(new Date(referenceAt))) {
    return shortDeadlineFormatter.format(deadline);
  }
  return fullDeadlineFormatter.format(deadline);
}
