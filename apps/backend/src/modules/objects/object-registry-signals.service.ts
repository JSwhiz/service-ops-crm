import { Injectable } from '@nestjs/common';

import { loadAttendanceDaySignals } from '../object-operations/object-attendance-signals';
import { todayMoscow } from '../object-scheduling/scheduling-calendar';
import { PrismaService } from '../prisma/prisma.service';

import type { AccessSubject } from '../users-access/types/access-policy.type';
import { decideObjectOperationAccess, objectReportReadOverride } from './utils/object-access.util';
import { moscowDayWindow } from './utils/object-season.util';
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
  attendanceSubmitted?: boolean;
  attendanceRequired?: boolean;
  dailyReportSubmitted?: boolean;
  dailyReportState?: 'missing' | 'draft' | 'submitted' | 'draft_after_submission';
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

    const attendanceIds = visibleObjects.filter(object =>
      decideObjectOperationAccess(currentUser, roleCodes, object, 'objects.attendance.read', true),
    ).map(object => object.id);
    const reportOverride = objectReportReadOverride(currentUser);
    const reportIds = visibleObjects.filter(object =>
      decideObjectOperationAccess(currentUser, roleCodes, object, 'objects.reports.read', false, reportOverride),
    ).map(object => object.id);

    const [reports, attendance] = await Promise.all([
      reportIds.length ? this.prisma.objectDailyReport.findMany({
        where: { objectId: { in: reportIds }, reportDate: moscowDayWindow() },
        select: { objectId: true, revision: true, submittedRevision: true },
        orderBy: { updatedAt: 'desc' },
        distinct: ['objectId'],
      }) : [],
      loadAttendanceDaySignals(this.prisma, attendanceIds, todayMoscow()),
    ]);
    const reportByObject = new Map(reports.map(report => [report.objectId, report]));
    const readableReports = new Set(reportIds);

    return visibleIds.map((objectId): ObjectRegistrySignal => {
      const signal: ObjectRegistrySignal = { objectId };
      const attendanceDay = attendance.get(objectId);
      if (attendanceDay) {
        signal.attendanceSubmitted = attendanceDay.submitted;
        signal.attendanceRequired = attendanceDay.required;
      }
      if (readableReports.has(objectId)) {
        const report = reportByObject.get(objectId);
        signal.dailyReportSubmitted = Boolean(report && report.submittedRevision > 0);
        signal.dailyReportState = !report ? 'missing' : report.submittedRevision === 0 ? 'draft' :
          report.revision === report.submittedRevision ? 'submitted' : 'draft_after_submission';
      }
      return signal;
    });
  }
}
