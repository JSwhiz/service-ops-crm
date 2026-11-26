/** Chat presentation only. Preserve stored timestamps; format in the viewer's local timezone. */
export function chatDayKey(value: string): string {
  const date = new Date(value);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function chatTime(value: string): string {
  return new Date(value).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function chatDayLabel(value: string, now = new Date()): string {
  const date = new Date(value);
  if (chatDayKey(value) === chatDayKey(now.toISOString())) return 'Сегодня';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (chatDayKey(value) === chatDayKey(yesterday.toISOString())) return 'Вчера';
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}),
  });
}

export function chatListDate(value: string | null, now = new Date()): string {
  if (!value) return '';
  const date = new Date(value);
  if (chatDayKey(value) === chatDayKey(now.toISOString())) return chatTime(value);
  return date.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'short',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}),
  });
}

export function chatExcerpt(text: string, query: string): string {
  const at = text.toLocaleLowerCase('ru').indexOf(query.trim().toLocaleLowerCase('ru'));
  const start = Math.max(0, at - 35);
  const end = Math.min(text.length, Math.max(start + 140, at + query.trim().length));
  return `${start ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/** Hide a duplicated route only when the same validated destination has a visible action. */
export function chatSystemText(text: string, targetHref: string | null): string {
  if (!targetHref) return text;
  return text.split('\n').filter((line) => line.trim() !== targetHref).join('\n').trim();
}
