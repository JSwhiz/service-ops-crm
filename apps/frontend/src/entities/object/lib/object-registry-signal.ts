import type { ObjectRegistrySignal } from '../api/object-client';

const moscowClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function objectRegistryCutoffs(now: Date) {
  const [hours = 0, minutes = 0] = moscowClock.format(now).split(':').map(Number);
  const time = hours * 60 + minutes;
  return { attendanceDue: time >= 8 * 60 + 30, reportDue: time >= 17 * 60 };
}

export function classifyObjectRegistrySignal(signal: ObjectRegistrySignal | undefined, now = new Date()) {
  const { attendanceDue, reportDue } = objectRegistryCutoffs(now);
  const report = signal?.dailyReportState ?? (
    signal?.dailyReportSubmitted === undefined ? undefined : signal.dailyReportSubmitted ? 'submitted' : 'missing'
  );
  const attendance = signal?.attendanceSubmitted === undefined ? 'unavailable'
    : signal.attendanceRequired === false ? 'not_required'
    : signal.attendanceSubmitted ? 'submitted'
    : attendanceDue ? 'missing' : 'expected';

  return {
    attendance,
    report: report === 'missing' && !reportDue ? 'expected' : report ?? 'unavailable',
    reportNeedsAttention: reportDue && (report === 'missing' || report === 'draft'),
  } as const;
}
