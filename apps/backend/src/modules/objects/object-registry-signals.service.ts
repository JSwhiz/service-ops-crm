import { Injectable } from '@nestjs/common';

import { loadAttendanceDaySignals } from '../object-operations/object-attendance-signals';
import { todayMoscow } from '../object-scheduling/scheduling-calendar';
import { PrismaService } from '../prisma/prisma.service';

import type { AccessSubject } from '../users-access/types/access-policy.type';
import { decideAccess } from '../users-access/utils/access-policy.util';
import { objectPolicyContext } from '../users-access/utils/object-policy-context.util';

import { canViewObjectByScope } from './utils/object-access.util';
import { buildObjectCapabilities } from './utils/object-capabilities.util';

interface CurrentAuthUser extends AccessSubject {
  id: string;
  login: string;
  fullName: string;
  roleCode: string;
  roleCodes?: string[];
  permissionCodes?: string[];
  isActive: boolean;
}

export interface ObjectRegistrySignal {
  objectId: string;
  attendanceSubmitted: boolean;
  attendanceRequired: boolean;
  dailyReportSubmitted: boolean;
}

function moscowDayRange(now = new Date()): { start: Date; end: Date } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')?.value ?? 0);
  const month = Number(parts.find((part) => part.type === 'month')?.value ?? 0);
  const day = Number(parts.find((part) => part.type === 'day')?.value ?? 0);
  const start = new Date(Date.UTC(year, month - 1, day, -3, 0, 0));
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

@Injectable()
export class ObjectRegistrySignalsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(currentUser: CurrentAuthUser, requestedIds: string[]): Promise<ObjectRegistrySignal[]> {
    const ids = [...new Set(requestedIds.filter(Boolean))].slice(0, 50);
    if (!ids.length) return [];

    const objects = await this.prisma.object.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: {
        id: true,
        status: true,
        createdByUserId: true,
        assignments: {
          where: { isActive: true },
          select: { userId: true, assignmentRoleCode: true },
        },
      },
    });

    const roleCodes = currentUser.roleCodes?.length ? currentUser.roleCodes : [currentUser.roleCode];
    const permissionCodes = currentUser.permissionCodes ?? [];
    const visibleObjects = objects
      .filter((object) => buildObjectCapabilities({ subject: currentUser,
        objectId: object.id,
        currentUserId: currentUser.id,
        roleCodes,
        permissionCodes,
        objectStatus: object.status,
        createdByUserId: object.createdByUserId,
        assignments: object.assignments.map((assignment) => ({
          userId: assignment.userId,
          roleCode: assignment.assignmentRoleCode,
        })),
      }).canViewOperationalSections);
    const visibleIds = visibleObjects.map((object) => object.id);

    if (!visibleIds.length) return [];

    const attendanceIds = visibleObjects.filter((object) => {
      const context = objectPolicyContext(object);
      const legacyAllowed = canViewObjectByScope({
        currentUserId: currentUser.id, roleCodes, ownScopeOnly: true, object,
      });
      return decideAccess(currentUser, 'objects.attendance.read', legacyAllowed, {
        ...context, parents: [{ actionCode: 'objects.read', context }],
      });
    }).map((object) => object.id);

    const { start, end } = moscowDayRange();
    const [reports, attendance] = await Promise.all([
      this.prisma.objectDailyReport.findMany({
        where: { objectId: { in: visibleIds }, reportDate: { gte: start, lt: end } },
        select: { objectId: true },
      }),
      loadAttendanceDaySignals(this.prisma, attendanceIds, todayMoscow()),
    ]);

    const reportIds = new Set(reports.map((item) => item.objectId));

    return visibleIds.map((objectId) => ({
      objectId,
      attendanceSubmitted: attendance.get(objectId)?.submitted === true,
      attendanceRequired: attendance.get(objectId)?.required === true,
      dailyReportSubmitted: reportIds.has(objectId),
    }));
  }
}
