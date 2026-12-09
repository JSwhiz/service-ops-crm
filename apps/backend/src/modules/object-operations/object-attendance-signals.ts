import type { Prisma } from '@prisma/client';

import { dateOnly, isWorkingScheduleDay } from '../object-scheduling/scheduling-calendar';
import type { RotationGroupDto, TemplateDto } from '../object-scheduling/scheduling.dto';

export interface AttendanceDaySignal {
  required: boolean;
  submitted: boolean;
}

/** The caller supplies only object IDs whose attendance the viewer can read. */
export async function loadAttendanceDaySignals(
  prisma: Prisma.TransactionClient,
  objectIds: string[],
  operationDate: string,
): Promise<Map<string, AttendanceDaySignal>> {
  if (!objectIds.length) return new Map();
  const date = dateOnly(operationDate);
  const start = new Date(`${operationDate}T00:00:00+03:00`);
  const end = new Date(start.getTime() + 86_400_000);
  const objectId = { in: objectIds };
  const [manual, confirmed, positions] = await Promise.all([
    prisma.objectAuditLog.findMany({
      where: {
        objectId,
        actionCode: 'attendance.submitted',
        createdAt: { gte: start, lt: end },
        payload: { path: ['operationDate'], equals: operationDate },
      },
      select: { objectId: true }, distinct: ['objectId'],
    }),
    prisma.objectShiftAttendance.findMany({
      where: { objectId, operationDate: date, status: 'confirmed' },
      select: { objectId: true }, distinct: ['objectId'],
    }),
    prisma.objectStaffPosition.findMany({
      where: { objectId },
      select: {
        objectId: true,
        revisions: {
          where: { effectiveFrom: { lte: date } },
          orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
          take: 1,
          select: { archived: true, template: true, groups: true },
        },
      },
    }),
  ]);
  const submitted = new Set([...manual, ...confirmed].map(item => item.objectId));
  const scheduled = new Set<string>();
  const objectsWithPlannedWork = new Set<string>();
  for (const position of positions) {
    const revision = position.revisions[0];
    if (!revision || revision.archived) continue;
    scheduled.add(position.objectId);
    const template = revision.template as unknown as TemplateDto;
    const groups = revision.groups as unknown as RotationGroupDto[];
    if (groups.some(group => group.timeRanges.length > 0 && isWorkingScheduleDay(template, operationDate, group.offsetDays))) {
      objectsWithPlannedWork.add(position.objectId);
    }
  }
  return new Map(objectIds.map(id => [id, {
    required: !scheduled.has(id) || objectsWithPlannedWork.has(id),
    submitted: submitted.has(id),
  }]));
}
