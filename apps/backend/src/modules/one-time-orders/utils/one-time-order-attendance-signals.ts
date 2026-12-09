import { Prisma } from "@prisma/client";

const moscowClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function orderAttendanceClock(now: Date) {
  const parts = moscowClock.formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "0";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    minutes: Number(part("hour")) * 60 + Number(part("minute")),
  };
}

export function orderAttendanceIsDue(day: string, clock: ReturnType<typeof orderAttendanceClock>): boolean {
  return day < clock.date || (day === clock.date && clock.minutes >= 8 * 60 + 30);
}

export async function loadOrderAttendanceSubmissions(
  prisma: Pick<Prisma.TransactionClient, "$queryRaw">,
  orderIds: string[],
  day: string,
): Promise<Set<string>> {
  if (!orderIds.length) return new Set();
  const rows = await prisma.$queryRaw<Array<{ oneTimeOrderId: string; workCycle: number }>>(Prisma.sql`
    SELECT "oneTimeOrderId", "workCycle"
    FROM "one_time_order_attendance_submissions"
    WHERE "oneTimeOrderId" IN (${Prisma.join(orderIds)})
      AND "operationDate" = CAST(${day} AS DATE)
  `);
  return new Set(rows.map(({ oneTimeOrderId, workCycle }) => `${oneTimeOrderId}:${workCycle}`));
}
