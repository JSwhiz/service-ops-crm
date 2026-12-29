// Input follows the stored Decimal(14, 2). Never round a draft to a different charge.
export function readMoney(input: string): number | null {
  const value = input.trim();
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(value)) return null;
  const amount = Number(value.replace(/\s/g, '').replace(',', '.'));
  return amount >= 0.01 && amount < 1e12 ? amount : null;
}

export const invalidMoney = 'Введите от 0,01 до 999 999 999 999,99 ₽, не больше двух знаков после запятой.';

export function ledgerSearch(value: string): string {
  return value.trim().toLocaleLowerCase('ru').replace(/\s/g, '').replace(/(\d)\.(?=\d)/g, '$1,');
}

const stamp = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit',
});

export function ledgerTime(value: string): string {
  return stamp.format(new Date(value)) + ' МСК';
}
