import {
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { ObjectCompensationService } from "../object-scheduling/object-compensation.service";
import { hasActiveAttendanceSchedule, todayMoscow } from "../object-scheduling/scheduling-calendar";

import { EmployeesService } from "../employees/employees.service";
import { EMPLOYEE_SUBSTITUTION_STATUSES } from "../employees/constants/employee-hr.constants";
import { canManageEmployeeAssignments } from "../employees/utils/employee-hr-access.util";
import { EquipmentScopeResponseDto } from "../equipment/dto/equipment-response.dto";
import { EquipmentService } from "../equipment/equipment.service";
import { FileResponseDto } from "../files/dto/file-response.dto";
import { FilesService } from "../files/files.service";
import { CreateObjectInventoryIssueDto } from "../inventory/dto/create-object-inventory-issue.dto";
import { InventoryMovementResponseDto } from "../inventory/dto/inventory-movement-response.dto";
import { ObjectInventoryResponseDto } from "../inventory/dto/object-inventory-response.dto";
import { InventoryService } from "../inventory/inventory.service";
import { NotificationsService } from "../notifications/notifications.service";
import { ObjectPlanningService } from "../objects/object-planning.service";
import {
  annualSeason,
  baseCompensation,
  moscowDateKey,
  seasonalCompensation,
} from "../objects/utils/object-season.util";
import {
  buildOneTimeOrderAccessWhere,
  canViewOneTimeOrderByScope,
} from "../one-time-orders/utils/one-time-order-access.util";
import {
  canEditObjectDailyRate,
  canOverrideObjectAttendanceRate,
  canViewObjectBasicProfile,
  canViewObjectByScope,
  LEADERSHIP_OBJECT_ROLE_CODES,
} from "../objects/utils/object-access.util";
import { PrismaService } from "../prisma/prisma.service";
import { TimesheetsService } from "../timesheets/timesheets.service";
import { buildTaskAccessWhere } from "../tasks/utils/task-access.util";
import {
  buildObjectDefaultRatePolicy,
  calculateMonthlySalaryDailyRate,
  getRatePolicyLabel,
  normalizeRatePolicy,
  parseRatePolicySnapshot,
  pinRatePolicyProductionCalendar,
} from "../timesheets/utils/timesheet-rate-policy.util";
import { getScheduleConfigurationError } from "../timesheets/utils/russian-production-calendar.util";

import { AddObjectEmployeeDto } from "./dto/add-object-employee.dto";
import { CreateObjectSubstitutionDto } from "./dto/create-object-substitution.dto";
import { CreateObjectCompensationRateDto } from "./dto/create-object-compensation-rate.dto";
import { CreateArrivalPhotoDto } from "./dto/create-arrival-photo.dto";
import { CreateObjectCommentDto } from "./dto/create-object-comment.dto";
import { ListEmployeeDirectoryQueryDto } from "./dto/list-employee-directory-query.dto";
import { ListObjectFeedQueryDto } from "./dto/list-object-feed-query.dto";
import { ObjectArrivalPhotoResponseDto } from "./dto/object-arrival-photo-response.dto";
import { ObjectAttendanceResponseDto } from "./dto/object-attendance-response.dto";
import { ObjectCommentResponseDto } from "./dto/object-comment-response.dto";
import { ObjectCompensationRateResponseDto } from "./dto/object-compensation-rate-response.dto";
import { ObjectDailyReportResponseDto } from "./dto/object-daily-report-response.dto";
import { ObjectDailyReportAttachmentResponseDto } from "./dto/object-daily-report-attachment-response.dto";
import { ObjectEmployeeOptionDto } from "./dto/object-employee-option.dto";
import { ObjectFeedItemDto } from "./dto/object-feed-item.dto";
import { LinkedOneTimeOrderProjectionDto } from "./dto/linked-one-time-order-projection.dto";
import { UpdateObjectEmployeeRatePolicyDto } from "./dto/update-object-employee-rate-policy.dto";
import { UpdateObjectCompensationRateDto } from "./dto/update-object-compensation-rate.dto";
import { UpdateObjectCompensationDefaultsDto } from "./dto/update-object-compensation-defaults.dto";
import { UpsertDailyReportDto } from "./dto/upsert-daily-report.dto";
import { UpsertObjectAttendanceDto } from "./dto/upsert-object-attendance.dto";
import { ObjectDailyReportPublicationService } from "./object-daily-report-publication.service";
import { CorrectDailyReportAttachmentsDto } from "./dto/correct-daily-report-attachments.dto";
import { moscowDayWindow } from "../objects/utils/object-season.util";

import type {
  AccessContext,
  AccessSubject,
} from "../users-access/types/access-policy.type";
import { decideAccess } from "../users-access/utils/access-policy.util";
import { objectPolicyContext } from "../users-access/utils/object-policy-context.util";
import { taskPolicyWhere } from "../tasks/utils/task-policy.util";
import { getAccessAction } from "../users-access/access-action-catalog";
import { hasDelegatedObjectAction, objectDelegationContext, type ObjectDelegationGrant } from "../user-substitutions/object-delegation.context";
import { resolveObjectDelegationGrants } from "../user-substitutions/resolve-object-delegation-grants.util";
import { lockActorAccessRevision } from "../../common/access/lock-actor-access-revision";
import { projectCommittedWrite, type SavedWithoutAccess } from "../../common/access/project-committed-write";
import { loadAccessSubject } from "../../common/access/notification-access";

interface CurrentAuthUser extends AccessSubject {
  id: string;
  login: string;
  fullName: string;
  roleCode: string;
  roleCodes?: string[];
  permissionCodes?: string[];
  isActive: boolean;
}

function startOfToday(): Date {
  return new Date(`${moscowDateKey()}T00:00:00`);
}

function todayAsBusinessDate(): string {
  return moscowDateKey();
}

interface ObjectEmployeeAvailabilityView {
  isUnavailable: boolean;
  availabilityMode: string | null;
  startDate: string | null;
  endDate: string | null;
  comment: string | null;
}

interface ObjectEmployeeSubstitutionView {
  id: string;
  role: "primary" | "replacement";
  counterpartEmployeeId: string;
  counterpartEmployeeName: string;
  startDate: string;
  endDate: string | null;
  status: string;
  reason: string;
  comment: string | null;
}

interface StoredFileView {
  id: string;
  bucket: string;
  objectKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByUserId: string | null;
  createdAt: Date;
  attachments: Array<{
    id: string;
    entityType: string;
    entityId: string;
    fieldCode: string | null;
    uploadedByUserId: string | null;
    createdAt: Date;
  }>;
}

interface LinkedOneTimeOrderView {
  id: string;
  title: string;
  status: string;
  executionDate: Date | null;
  agreedSum: number | null;
  createdByUserId: string;
  assignments: Array<{
    userId: string;
    assignmentRoleCode: string;
    isActive: boolean;
    user: {
      id: string;
      fullName: string;
      roles: Array<{
        role: {
          code: string;
        };
      }>;
    };
  }>;
  _count: {
    comments: number;
    dailyReports: number;
    photos: number;
  };
}

@Injectable()
export class ObjectOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly employeesService: EmployeesService,
    private readonly inventoryService: InventoryService,
    private readonly equipmentService: EquipmentService,
    private readonly timesheetsService: TimesheetsService,
    private readonly notificationsService: NotificationsService,
    private readonly planningService: ObjectPlanningService,
    private readonly reportPublications: ObjectDailyReportPublicationService,
    private readonly filesService: FilesService,
    private readonly compensation: ObjectCompensationService,
  ) {}

  async getTodayArrivalPhoto(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<ObjectArrivalPhotoResponseDto | null> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.arrival.read",
    );

    const item = await this.prisma.objectArrivalPhoto.findUnique({
      where: {
        objectId_operationDate: {
          objectId,
          operationDate: startOfToday(),
        },
      },
      include: {
        createdBy: true,
      },
    });

    if (!item) {
      return null;
    }

    const attachmentsMap = await this.listAttachmentsByEntityIds(
      "object_arrival_photo",
      [item.id],
    );

    return this.mapArrivalPhoto(item, attachmentsMap.get(item.id) ?? []);
  }

  async upsertTodayArrivalPhoto(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: CreateArrivalPhotoDto,
  ): Promise<ObjectArrivalPhotoResponseDto | SavedWithoutAccess> {
    await this.assertObjectWritable(
      currentUser,
      objectId,
      "objects.arrival.create",
    );

    const item = await this.runAuthorizedObjectWrite(currentUser, objectId, 'objects.arrival.create', (tx) => tx.objectArrivalPhoto.upsert({
      where: {
        objectId_operationDate: {
          objectId,
          operationDate: startOfToday(),
        },
      },
      update: {
        photoUrl: payload.photoUrl ?? null,
        photoType: payload.photoType ?? null,
        comment: payload.comment ?? null,
        createdByUserId: currentUser.id,
      },
      create: {
        objectId,
        operationDate: startOfToday(),
        photoUrl: payload.photoUrl ?? null,
        photoType: payload.photoType ?? null,
        comment: payload.comment ?? null,
        createdByUserId: currentUser.id,
      },
      include: {
        createdBy: true,
      },
    }));

    return this.projectCommittedOperation(currentUser, objectId, 'objects.arrival.read', () => this.mapArrivalPhoto(item, []));
  }

  async getTodayDailyReport(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<ObjectDailyReportResponseDto | null> {
    await this.assertReportsReadable(currentUser, objectId);

    const item = await this.prisma.objectDailyReport.findFirst({
      where: { objectId, reportDate: moscowDayWindow() },
      orderBy: { updatedAt: "desc" },
      include: {
        updatedBy: true,
      },
    });

    if (!item) {
      return null;
    }

    const attachmentsMap = await this.listDailyReportAttachmentsByEntityIds([
      item.id,
    ]);
    return this.mapDailyReport(
      item,
      attachmentsMap.get(item.id) ?? [],
      await this.canEditDailyReportAttachments(currentUser, item.id),
    );
  }

  async listDailyReports(
    currentUser: CurrentAuthUser,
    objectId: string,
    date?: string,
  ): Promise<ObjectDailyReportResponseDto[]> {
    await this.assertReportsReadable(currentUser, objectId);
    if (
      date &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        Number.isNaN(Date.parse(date)) ||
        new Date(date).toISOString().slice(0, 10) !== date)
    ) {
      throw new BadRequestException("Укажите дату в формате ГГГГ-ММ-ДД");
    }
    const items = await this.prisma.objectDailyReport.findMany({
      where: {
        objectId,
        ...(date
          ? {
              reportDate: {
                gte: new Date(`${date}T00:00:00+03:00`),
                lt: new Date(
                  new Date(`${date}T00:00:00+03:00`).getTime() + 86400000,
                ),
              },
            }
          : {}),
      },
      include: { updatedBy: true },
      orderBy: [{ reportDate: "desc" }, { id: "desc" }],
    });
    const attachments = await this.listDailyReportAttachmentsByEntityIds(
      items.map((item) => item.id),
    );
    const canEditAttachments = await this.canEditDailyReportAttachments(
      currentUser,
      items[0]?.id ?? "",
    );
    return items.map((item) =>
      this.mapDailyReport(
        item,
        attachments.get(item.id) ?? [],
        canEditAttachments,
      ),
    );
  }

  async upsertTodayDailyReport(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: UpsertDailyReportDto,
  ): Promise<ObjectDailyReportResponseDto | SavedWithoutAccess> {
    await this.assertObjectWritable(
      currentUser,
      objectId,
      "objects.reports.update",
    );

    const item = await this.reportPublications.saveDraft(
      objectId,
      currentUser.id,
      payload.content,
      payload.expectedRevision,
      (write) => this.runAuthorizedObjectWrite(currentUser, objectId, 'objects.reports.update', write),
    );

    return this.projectCommittedOperation(currentUser, objectId, 'objects.reports.read', async (actor) => {
      const attachments = await this.listDailyReportAttachmentsByEntityIds([item.id]);
      return this.mapDailyReport(item, attachments.get(item.id) ?? [], await this.canEditDailyReportAttachments(actor, item.id));
    });
  }

  async submitTodayDailyReport(
    currentUser: CurrentAuthUser,
    objectId: string,
    expectedRevision: number,
  ): Promise<ObjectDailyReportResponseDto | SavedWithoutAccess> {
    await this.assertObjectWritable(
      currentUser,
      objectId,
      "objects.reports.submit",
    );
    const item = await this.reportPublications.submit(
      objectId,
      currentUser.id,
      expectedRevision,
      (write) => this.runAuthorizedObjectWrite(currentUser, objectId, 'objects.reports.submit', write),
    );
    return this.projectCommittedOperation(currentUser, objectId, 'objects.reports.read', async (actor) => {
      const attachments = await this.listDailyReportAttachmentsByEntityIds([item.id]);
      return this.mapDailyReport(item, attachments.get(item.id) ?? [], await this.canEditDailyReportAttachments(actor, item.id));
    });
  }

  async correctDailyReportAttachments(
    currentUser: CurrentAuthUser,
    objectId: string,
    reportId: string,
    payload: CorrectDailyReportAttachmentsDto,
  ) {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.reports.attachments.correct",
    );
    await this.filesService.assertDailyReportWritable(currentUser, reportId);
    const object = await this.prisma.object.findFirst({
      where: { id: objectId, deletedAt: null },
      select: { status: true },
    });
    if (!object) throw new NotFoundException("Object not found");
    if (["frozen", "archived"].includes(object.status))
      throw new ConflictException(
        "Frozen or archived objects cannot be edited",
      );
    const saved = await this.reportPublications.correctAttachments(
      objectId,
      reportId,
      currentUser,
      payload,
      (write) => this.runAuthorizedObjectWrite(currentUser, objectId, 'objects.reports.attachments.correct', write),
    );
    return this.projectCommittedOperation(currentUser, objectId, 'objects.reports.read', () => saved);
  }

  async listComments(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<ObjectCommentResponseDto[]> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.comments.read",
    );

    const items = await this.prisma.objectComment.findMany({
      where: { objectId },
      include: { createdBy: true },
      orderBy: { createdAt: "desc" },
      take: 30,
    });

    const attachmentsMap = await this.listAttachmentsByEntityIds(
      "object_comment",
      items.map((item) => item.id),
    );

    return items.map((item) =>
      this.mapComment(item, attachmentsMap.get(item.id) ?? []),
    );
  }

  async createComment(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: CreateObjectCommentDto,
  ): Promise<ObjectCommentResponseDto | SavedWithoutAccess> {
    await this.assertObjectWritable(
      currentUser,
      objectId,
      "objects.comments.create",
    );

    const outerContext = objectDelegationContext.getStore();
    const originalGrants = outerContext?.actorUserId === currentUser.id
      ? outerContext.grants.filter((grant) => grant.objectId === objectId)
      : [];
    const sourceIds = [...new Set(originalGrants.map((grant) => grant.substitutionId))].sort();
    const principalIds = [...new Set(originalGrants.map((grant) => grant.principalUserId))].sort();
    const committedUsage = new Map<string, ObjectDelegationGrant>();
    const item = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "objects" WHERE "id" = ${objectId} FOR SHARE`;
      await lockActorAccessRevision(tx, currentUser);
      if (principalIds.length) {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join(principalIds)}) ORDER BY "id" FOR SHARE`);
      }
      if (sourceIds.length) {
        // Revoke locks these same rows. A later-created substitution must not
        // silently replace the authority captured for this pending action.
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "user_substitutions" WHERE "id" IN (${Prisma.join(sourceIds)}) ORDER BY "id" FOR SHARE`);
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "user_substitution_objects" WHERE "objectId" = ${objectId} AND "substitutionId" IN (${Prisma.join(sourceIds)}) ORDER BY "id" FOR SHARE`);
      }
      await tx.$queryRaw`SELECT "id" FROM "object_assignments" WHERE "objectId" = ${objectId} AND "isActive" = true ORDER BY "id" FOR SHARE`;
      const freshGrants = sourceIds.length
        ? (await resolveObjectDelegationGrants(tx, currentUser.id)).filter((grant) =>
            grant.objectId === objectId && sourceIds.includes(grant.substitutionId))
        : [];
      return objectDelegationContext.run({ actorUserId: currentUser.id, grants: freshGrants, used: committedUsage }, async () => {
        await this.assertObjectWritable(currentUser, objectId, "objects.comments.create", tx);
        return tx.objectComment.create({
          data: {
            objectId,
            content: payload.content,
            commentType: payload.commentType ?? "manual",
            createdByUserId: currentUser.id,
          },
          include: { createdBy: true },
        });
      });
    });
    if (outerContext?.actorUserId === currentUser.id) {
      // Only committed, freshly checked authority is successful-write audit
      // attribution. Failed attempts retain the interceptor's existing path.
      for (const [key, grant] of outerContext.used) {
        if (grant.objectId === objectId) outerContext.used.delete(key);
      }
      for (const [key, grant] of committedUsage) outerContext.used.set(key, grant);
    }

    return this.projectCommittedOperation(currentUser, objectId, 'objects.comments.read', () => this.mapComment(item, []));
  }

  async getFeed(
    currentUser: CurrentAuthUser,
    objectId: string,
    query: ListObjectFeedQueryDto,
  ): Promise<ObjectFeedItemDto[]> {
    const permitted = async (actionCode: string) => {
      try {
        if (actionCode === "objects.reports.read")
          await this.assertReportsReadable(currentUser, objectId);
        else
          await this.assertObjectVisible(
            currentUser,
            objectId,
            false,
            actionCode,
          );
        return true;
      } catch (error) {
        if (error instanceof ForbiddenException) return false;
        throw error;
      }
    };
    const [arrivalAllowed, reportsAllowed, commentsAllowed] = await Promise.all(
      [
        "objects.arrival.read",
        "objects.reports.read",
        "objects.comments.read",
      ].map(permitted),
    );
    if (!arrivalAllowed && !reportsAllowed && !commentsAllowed)
      throw new ForbiddenException("Object feed access denied");

    const limit = Math.max(1, Math.min(Number(query.limit || 20), 100));

    const [arrivals, reports, comments] = await Promise.all([
      !arrivalAllowed
        ? []
        : this.prisma.objectArrivalPhoto.findMany({
            where: { objectId },
            include: { createdBy: true },
            orderBy: { updatedAt: "desc" },
            take: limit,
          }),
      !reportsAllowed
        ? []
        : this.prisma.objectDailyReport.findMany({
            where: { objectId },
            include: { updatedBy: true },
            orderBy: { updatedAt: "desc" },
            take: limit,
          }),
      !commentsAllowed
        ? []
        : this.prisma.objectComment.findMany({
            where: { objectId },
            include: { createdBy: true },
            orderBy: { createdAt: "desc" },
            take: limit,
          }),
    ]);

    const [arrivalAttachments, reportAttachments, commentAttachments] =
      await Promise.all([
        this.listAttachmentsByEntityIds(
          "object_arrival_photo",
          arrivals.map((item) => item.id),
        ),
        this.listAttachmentsByEntityIds(
          "object_daily_report",
          reports.map((item) => item.id),
        ),
        this.listAttachmentsByEntityIds(
          "object_comment",
          comments.map((item) => item.id),
        ),
      ]);

    const feed: ObjectFeedItemDto[] = [
      ...arrivals.map((item) => ({
        type: "arrival_photo" as const,
        id: item.id,
        occurredAt: item.updatedAt.toISOString(),
        title: "Фото прибытия",
        description: item.comment ?? item.photoUrl ?? "Фото без описания",
        attachments: arrivalAttachments.get(item.id) ?? [],
        author: {
          id: item.createdBy.id,
          login: item.createdBy.login,
          fullName: item.createdBy.fullName,
        },
      })),
      ...reports.map((item) => ({
        type: "daily_report" as const,
        id: item.id,
        occurredAt: item.updatedAt.toISOString(),
        title: "Ежедневный отчет",
        description: item.content,
        attachments: reportAttachments.get(item.id) ?? [],
        author: {
          id: item.updatedBy.id,
          login: item.updatedBy.login,
          fullName: item.updatedBy.fullName,
        },
      })),
      ...comments.map((item) => ({
        type: "comment" as const,
        id: item.id,
        occurredAt: item.createdAt.toISOString(),
        title:
          item.commentType === "system" ? "Служебная запись" : "Комментарий",
        description: item.content,
        attachments: commentAttachments.get(item.id) ?? [],
        author: {
          id: item.createdBy.id,
          login: item.createdBy.login,
          fullName: item.createdBy.fullName,
        },
      })),
    ];

    return feed
      .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1))
      .slice(0, limit);
  }

  async listObjectEmployees(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<ObjectEmployeeOptionDto[]> {
    await this.assertHrObjectProfileVisible(currentUser, objectId);
    const canViewRates = await this.canViewCompensationRatesOnObject(
      currentUser,
      objectId,
    );

    const dayRange = this.getBusinessDayRange(startOfToday());
    const [object, items] = await Promise.all([
      this.prisma.object.findUnique({
        where: {
          id: objectId,
        },
        select: {
          paymentType: true,
          dailyRate: true,
          monthlySalary: true,
          paymentScheduleCode: true,
          paymentScheduleWeekdays: true,
          paymentScheduleCycleStartDate: true,
        },
      }),
      this.prisma.objectEmployeeAssignment.findMany({
        where: {
          objectId,
          isActive: true,
          employee: {
            deletedAt: null,
          },
        },
        include: {
          employee: {
            include: {
              availabilityWindows: {
                where: this.buildAvailabilityOverlapWhere(dayRange),
                orderBy: {
                  startDate: "asc",
                },
              },
              substitutionsAsPrimary: {
                where: this.buildActiveObjectSubstitutionWhere(
                  objectId,
                  dayRange,
                ),
                include: {
                  substituteEmployee: {
                    select: {
                      id: true,
                      fullName: true,
                    },
                  },
                },
              },
              substitutionsAsReplacement: {
                where: this.buildActiveObjectSubstitutionWhere(
                  objectId,
                  dayRange,
                ),
                include: {
                  employee: {
                    select: {
                      id: true,
                      fullName: true,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: {
          employee: {
            fullName: "asc",
          },
        },
      }),
    ]);

    return items.map((item) => {
      const mapped = this.mapObjectEmployeeOption({
        employeeId: item.employee.id,
        fullName: item.employee.fullName,
        position: item.employee.position,
        baseDailyRate: item.employee.baseDailyRate,
        workScheduleCode: item.employee.workScheduleCode,
        workScheduleCustom: item.employee.workScheduleCustom,
        workTimeText: item.employee.workTimeText,
        isAssignedToObject: true,
        ratePolicy: item,
        objectPaymentType: (object?.paymentType ?? "monthly") as
          | "monthly"
          | "daily",
        objectMonthlySalary: object?.monthlySalary ?? 0,
        objectDailyRate: object?.dailyRate ?? 0,
        objectScheduleCode: object?.paymentScheduleCode ?? null,
        objectScheduleWeekdays: object?.paymentScheduleWeekdays ?? [],
        objectScheduleCycleStartDate:
          object?.paymentScheduleCycleStartDate ?? null,
        ratePolicyFallbackAmount: this.getObjectMonthlySalaryDailyFallback({
          paymentType: (object?.paymentType ?? "monthly") as
            | "monthly"
            | "daily",
          monthlySalary: object?.monthlySalary ?? 0,
          dailyRate: object?.dailyRate ?? 0,
          operationDate: startOfToday(),
          scheduleCode: item.ratePolicyUpdatedAt
            ? item.ratePolicyScheduleCode
            : object?.paymentScheduleCode,
          scheduleWeekdays: item.ratePolicyUpdatedAt
            ? item.ratePolicyWeekdays
            : object?.paymentScheduleWeekdays,
          scheduleCycleStartDate: item.ratePolicyUpdatedAt
            ? item.ratePolicyScheduleCycleStartDate
            : object?.paymentScheduleCycleStartDate,
        }),
        availabilityWindows: item.employee.availabilityWindows,
        substitutionsAsPrimary: item.employee.substitutionsAsPrimary,
        substitutionsAsReplacement: item.employee.substitutionsAsReplacement,
      });
      return canViewRates
        ? mapped
        : { ...mapped, baseDailyRate: null, ratePolicy: null };
    });
  }

  async listLinkedOneTimeOrders(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<LinkedOneTimeOrderProjectionDto[]> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.linked_orders.read",
    );
    const orderLeafWhere = (actionCode: string) =>
      buildOneTimeOrderAccessWhere({
        subject: currentUser,
        currentUserId: currentUser.id,
        roleCodes: this.getRoleCodes(currentUser),
        permissionCodes: currentUser.permissionCodes,
        actionCode,
      });

    const orders = (await this.prisma.oneTimeOrder.findMany({
      where: {
        AND: [
          { linkedObjectId: objectId },
          buildOneTimeOrderAccessWhere({
            subject: currentUser,
            currentUserId: currentUser.id,
            roleCodes: this.getRoleCodes(currentUser),
            permissionCodes: currentUser.permissionCodes,
          }),
        ],
      },
      include: {
        assignments: {
          where: {
            isActive: true,
            assignmentRoleCode: "one_time_manager",
          },
          include: {
            user: {
              include: {
                roles: {
                  include: {
                    role: true,
                  },
                },
              },
            },
          },
        },
        _count: {
          select: {
            comments: {
              where: {
                oneTimeOrder: orderLeafWhere("one_time_orders.comments.read"),
              },
            },
            dailyReports: {
              where: {
                oneTimeOrder: orderLeafWhere("one_time_orders.reports.read"),
              },
            },
            photos: {
              where: {
                deletedAt: null,
                oneTimeOrder: orderLeafWhere("one_time_orders.photos.read"),
              },
            },
          },
        },
      },
      orderBy: [
        {
          executionDate: "desc",
        },
        {
          createdAt: "desc",
        },
      ],
    })) as LinkedOneTimeOrderView[];

    // Count the same authorized file set as the direct listing, including file-level denies.
    const fileCountMap = new Map(
      await Promise.all(
        orders.map(async (order) => {
          try {
            const files = await this.filesService.listByEntity({
              currentUser,
              entityType: "one_time_order",
              entityId: order.id,
            });
            return [order.id, files.length] as const;
          } catch (error) {
            if (
              error instanceof ForbiddenException ||
              error instanceof NotFoundException
            )
              return [order.id, 0] as const;
            throw error;
          }
        }),
      ),
    );

    const roleCodes = this.getRoleCodes(currentUser);
    const taskCountRows =
      orders.length === 0
        ? []
        : await this.prisma.task.groupBy({
            by: ["oneTimeOrderId"],
            where: {
              AND: [
                {
                  oneTimeOrderId: {
                    in: orders.map((order) => order.id),
                  },
                },
                taskPolicyWhere(
                  currentUser,
                  buildTaskAccessWhere({
                    currentUserId: currentUser.id,
                    roleCodes,
                    policyActionCode: "tasks.read",
                  }),
                  "tasks.read",
                ),
              ],
            },
            _count: {
              _all: true,
            },
          });
    const taskCountMap = new Map(
      taskCountRows.flatMap((row) =>
        row.oneTimeOrderId
          ? [[row.oneTimeOrderId, row._count._all] as const]
          : [],
      ),
    );

    return orders.map((order) => ({
      id: order.id,
      title: order.title,
      status: order.status,
      executionDate: order.executionDate?.toISOString() ?? null,
      agreedSum: decideAccess(
        currentUser,
        "one_time_orders.finance.read",
        true,
        {
          resourceType: "one_time_order",
          resourceId: order.id,
          ownerUserId: order.createdByUserId,
          assignedUserIds: order.assignments
            .filter((a) => a.isActive)
            .map((a) => a.userId),
        },
      )
        ? order.agreedSum
        : null,
      canOpenOrderCard: canViewOneTimeOrderByScope({
        subject: currentUser,
        currentUserId: currentUser.id,
        roleCodes,
        permissionCodes: currentUser.permissionCodes,
        order: {
          id: order.id,
          createdByUserId: order.createdByUserId,
          assignments: order.assignments.map((assignment) => ({
            userId: assignment.userId,
            assignmentRoleCode: assignment.assignmentRoleCode,
            isActive: assignment.isActive,
          })),
        },
      }),
      managers: order.assignments.map((assignment) => ({
        userId: assignment.user.id,
        fullName: assignment.user.fullName,
        roleCode: assignment.user.roles[0]?.role.code ?? "unknown",
      })),
      summary: {
        commentsCount: order._count.comments,
        reportsCount: order._count.dailyReports,
        photosCount: order._count.photos,
        filesCount: fileCountMap.get(order.id) ?? 0,
        tasksCount: taskCountMap.get(order.id) ?? 0,
      },
    }));
  }

  async getObjectInventory(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<ObjectInventoryResponseDto> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.inventory.read",
    );
    return this.inventoryService.listObjectInventory(currentUser, objectId);
  }

  async createObjectInventoryIssue(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: CreateObjectInventoryIssueDto,
  ): Promise<InventoryMovementResponseDto> {
    await this.assertObjectVisible(currentUser, objectId, false, "objects.read");
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.inventory.issue",
      (context) => decideAccess(currentUser, "inventory.issue_to_object", false, context)
        ? true : undefined,
    );
    return this.inventoryService.createObjectIssueMovement(
      currentUser,
      objectId,
      payload,
    );
  }

  async getObjectEquipment(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<EquipmentScopeResponseDto> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.equipment.read",
    );
    return this.equipmentService.listObjectEquipment(currentUser, objectId);
  }

  async searchEmployeeDirectory(
    currentUser: CurrentAuthUser,
    objectId: string,
    query: ListEmployeeDirectoryQueryDto,
  ): Promise<ObjectEmployeeOptionDto[]> {
    // Object managers may select an existing employee for substitution without HR edit grants.
    try {
      await this.assertObjectVisible(currentUser, objectId, true);
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error;
      await this.assertEmployeeAssignmentWritable(currentUser, objectId);
    }
    const canViewRates = await this.canViewCompensationRatesOnObject(
      currentUser,
      objectId,
    );

    const dayRange = this.getBusinessDayRange(startOfToday());
    const items = await this.prisma.employee.findMany({
      where: {
        deletedAt: null,
        employmentStatus: "active",
        ...(query.search?.trim()
          ? {
              fullName: {
                contains: query.search.trim(),
                mode: "insensitive",
              },
            }
          : {}),
      },
      include: {
        availabilityWindows: {
          where: this.buildAvailabilityOverlapWhere(dayRange),
          orderBy: {
            startDate: "asc",
          },
        },
        substitutionsAsPrimary: {
          where: this.buildActiveObjectSubstitutionWhere(objectId, dayRange),
          include: {
            substituteEmployee: {
              select: {
                id: true,
                fullName: true,
              },
            },
          },
        },
        substitutionsAsReplacement: {
          where: this.buildActiveObjectSubstitutionWhere(objectId, dayRange),
          include: {
            employee: {
              select: {
                id: true,
                fullName: true,
              },
            },
          },
        },
      },
      orderBy: {
        fullName: "asc",
      },
      take: 20,
    });

    return items.map((item) => {
      const mapped = this.mapObjectEmployeeOption({
        employeeId: item.id,
        fullName: item.fullName,
        position: item.position,
        baseDailyRate: item.baseDailyRate,
        workScheduleCode: item.workScheduleCode,
        workScheduleCustom: item.workScheduleCustom,
        workTimeText: item.workTimeText,
        isAssignedToObject: false,
        availabilityWindows: item.availabilityWindows,
        substitutionsAsPrimary: item.substitutionsAsPrimary,
        substitutionsAsReplacement: item.substitutionsAsReplacement,
      });
      return canViewRates
        ? mapped
        : { ...mapped, baseDailyRate: null, ratePolicy: null };
    });
  }

  async createSubstitution(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: CreateObjectSubstitutionDto,
  ): Promise<{ id: string }> {
    await this.assertObjectVisible(currentUser, objectId, true);
    return this.employeesService.addObjectSubstitution(
      currentUser,
      objectId,
      payload.employeeId,
      payload,
    );
  }

  async addEmployeeToObject(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: AddObjectEmployeeDto,
  ): Promise<{ success: true }> {
    await this.assertEmployeeAssignmentWritable(currentUser, objectId);
    await this.employeesService.assignEmployeeToObject(
      currentUser,
      payload.employeeId,
      { objectId },
    );

    return { success: true };
  }

  async removeEmployeeFromObject(
    currentUser: CurrentAuthUser,
    objectId: string,
    employeeId: string,
  ): Promise<{ success: true }> {
    await this.assertEmployeeAssignmentWritable(currentUser, objectId);
    await this.employeesService.removeEmployeeFromObject(
      currentUser,
      employeeId,
      objectId,
    );

    return { success: true };
  }

  async updateEmployeeRatePolicy(
    currentUser: CurrentAuthUser,
    objectId: string,
    employeeId: string,
    payload: UpdateObjectEmployeeRatePolicyDto,
  ): Promise<ObjectEmployeeOptionDto> {
    await this.assertRatePolicyWritable(currentUser, objectId);
    await this.assertObjectVisible(currentUser, objectId);

    if (payload.rateOptionId) {
      const rateOption = await this.prisma.objectCompensationRate.findFirst({
        where: { id: payload.rateOptionId, objectId, isActive: true },
      });
      if (!rateOption) {
        throw new BadRequestException(
          "Выбранный вариант оплаты неактивен или относится к другому объекту",
        );
      }
      if (
        rateOption.ratePolicyType !== payload.ratePolicyType ||
        rateOption.baseAmount !== payload.baseAmount ||
        rateOption.scheduleCode !== (payload.scheduleCode ?? null) ||
        rateOption.standardShiftHours !== (payload.standardShiftHours ?? 8) ||
        [...rateOption.scheduleWeekdays].sort().join(",") !==
          [...(payload.scheduleWeekdays ?? [])].sort().join(",") ||
        (rateOption.scheduleCycleStartDate?.toISOString().slice(0, 10) ??
          null) !== (payload.scheduleCycleStartDate ?? null)
      ) {
        throw new BadRequestException(
          "График и сумма должны совпадать с выбранным вариантом оплаты",
        );
      }
    }

    const scheduleError = getScheduleConfigurationError({
      scheduleCode: payload.scheduleCode,
      scheduleWeekdays: payload.scheduleWeekdays,
      scheduleCycleStartDate: payload.scheduleCycleStartDate,
    });
    if (scheduleError) throw new BadRequestException(scheduleError);

    const assignment = await this.prisma.objectEmployeeAssignment.findFirst({
      where: {
        objectId,
        employeeId,
        isActive: true,
      },
      include: {
        employee: {
          include: {
            availabilityWindows: {
              where: this.buildAvailabilityOverlapWhere(
                this.getBusinessDayRange(startOfToday()),
              ),
              orderBy: {
                startDate: "asc",
              },
            },
            substitutionsAsPrimary: {
              where: this.buildActiveObjectSubstitutionWhere(
                objectId,
                this.getBusinessDayRange(startOfToday()),
              ),
              include: {
                substituteEmployee: {
                  select: {
                    id: true,
                    fullName: true,
                  },
                },
              },
            },
            substitutionsAsReplacement: {
              where: this.buildActiveObjectSubstitutionWhere(
                objectId,
                this.getBusinessDayRange(startOfToday()),
              ),
              include: {
                employee: {
                  select: {
                    id: true,
                    fullName: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!assignment) {
      throw new NotFoundException("Object employee assignment not found");
    }

    const updated = await this.prisma.objectEmployeeAssignment.update({
      where: {
        id: assignment.id,
      },
      data: {
        ratePolicyType: payload.ratePolicyType,
        rateOptionId: payload.rateOptionId ?? null,
        ratePolicyBaseAmount: payload.baseAmount,
        ratePolicyScheduleCode: payload.scheduleCode ?? null,
        ratePolicyScheduleCycleStartDate: payload.scheduleCycleStartDate
          ? new Date(`${payload.scheduleCycleStartDate}T00:00:00.000Z`)
          : null,
        ratePolicyWeekdays: payload.scheduleWeekdays ?? [],
        ratePolicyRoundingMode: payload.roundingMode ?? "none",
        ratePolicyRoundingStep: payload.roundingStep ?? null,
        ratePolicyStandardShiftHours: payload.standardShiftHours ?? null,
        ratePolicyWorkingDaysInMonth: payload.workingDaysInMonth ?? null,
        ratePolicyExcludedHolidayDays: payload.excludedHolidayDays ?? null,
        ratePolicyNotes: payload.notes?.trim() || null,
        ratePolicyUpdatedByUserId: currentUser.id,
        ratePolicyUpdatedAt: new Date(),
      },
      include: {
        employee: {
          include: {
            availabilityWindows: {
              where: this.buildAvailabilityOverlapWhere(
                this.getBusinessDayRange(startOfToday()),
              ),
              orderBy: {
                startDate: "asc",
              },
            },
            substitutionsAsPrimary: {
              where: this.buildActiveObjectSubstitutionWhere(
                objectId,
                this.getBusinessDayRange(startOfToday()),
              ),
              include: {
                substituteEmployee: {
                  select: {
                    id: true,
                    fullName: true,
                  },
                },
              },
            },
            substitutionsAsReplacement: {
              where: this.buildActiveObjectSubstitutionWhere(
                objectId,
                this.getBusinessDayRange(startOfToday()),
              ),
              include: {
                employee: {
                  select: {
                    id: true,
                    fullName: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    return this.mapObjectEmployeeOption({
      employeeId: updated.employee.id,
      fullName: updated.employee.fullName,
      isAssignedToObject: true,
      ratePolicy: updated,
      availabilityWindows: updated.employee.availabilityWindows,
      substitutionsAsPrimary: updated.employee.substitutionsAsPrimary,
      substitutionsAsReplacement: updated.employee.substitutionsAsReplacement,
    });
  }

  async listCompensationRates(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<ObjectCompensationRateResponseDto[]> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.rates.read",
    );
    const items = await this.prisma.objectCompensationRate.findMany({
      where: { objectId },
      orderBy: [{ isActive: "desc" }, { category: "asc" }, { name: "asc" }],
    });
    return items.map((item) => this.mapCompensationRate(item));
  }

  async updateCompensationDefaults(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: UpdateObjectCompensationDefaultsDto,
  ): Promise<{ success: true }> {
    await this.assertRatePolicyWritable(currentUser, objectId);
    await this.assertObjectVisible(currentUser, objectId);
    if (
      await this.prisma.objectCompensationVersion.findFirst({
        where: { objectId, scope: "defaults", cancelledAt: null },
      })
    )
      throw new ConflictException({
        code: "DATED_TERMS_REQUIRED",
        message:
          "Для этого объекта используйте датированную версию условий оплаты",
      });
    const existing = await this.prisma.object.findFirst({
      where: { id: objectId, deletedAt: null },
      select: {
        seasonMode: true,
        baseCompensationProfile: true,
        paymentType: true,
        dailyRate: true,
        monthlySalary: true,
        paymentScheduleCode: true,
        paymentScheduleWeekdays: true,
        paymentScheduleCycleStartDate: true,
        summerPaymentType: true,
        summerDailyRate: true,
        summerMonthlySalary: true,
        summerScheduleCode: true,
        summerScheduleWeekdays: true,
        summerScheduleCycleStartDate: true,
        winterPaymentType: true,
        winterDailyRate: true,
        winterMonthlySalary: true,
        winterScheduleCode: true,
        winterScheduleWeekdays: true,
        winterScheduleCycleStartDate: true,
      },
    });
    if (!existing) throw new NotFoundException("Object not found");
    const baseProfile = baseCompensation(existing);
    const profiles = [
      {
        label: "Базовый график",
        code:
          payload.paymentScheduleCode !== undefined
            ? payload.paymentScheduleCode
            : baseProfile.paymentScheduleCode,
        weekdays:
          payload.paymentScheduleWeekdays ??
          baseProfile.paymentScheduleWeekdays,
        cycleStartDate:
          payload.paymentScheduleCycleStartDate !== undefined
            ? payload.paymentScheduleCycleStartDate
            : baseProfile.paymentScheduleCycleStartDate,
      },
      {
        label: "Летний график",
        code:
          payload.summerScheduleCode !== undefined
            ? payload.summerScheduleCode
            : existing.summerScheduleCode,
        weekdays:
          payload.summerScheduleWeekdays ?? existing.summerScheduleWeekdays,
        cycleStartDate:
          payload.summerScheduleCycleStartDate !== undefined
            ? payload.summerScheduleCycleStartDate
            : existing.summerScheduleCycleStartDate,
      },
      {
        label: "Зимний график",
        code:
          payload.winterScheduleCode !== undefined
            ? payload.winterScheduleCode
            : existing.winterScheduleCode,
        weekdays:
          payload.winterScheduleWeekdays ?? existing.winterScheduleWeekdays,
        cycleStartDate:
          payload.winterScheduleCycleStartDate !== undefined
            ? payload.winterScheduleCycleStartDate
            : existing.winterScheduleCycleStartDate,
      },
    ];
    for (const profile of profiles) {
      const error = getScheduleConfigurationError({
        scheduleCode: profile.code,
        scheduleWeekdays: profile.weekdays,
        scheduleCycleStartDate: profile.cycleStartDate,
      });
      if (error) throw new BadRequestException(`${profile.label}: ${error}`);
    }
    const updateData: Prisma.ObjectUpdateInput = { ...payload };
    for (const field of [
      "paymentScheduleCycleStartDate",
      "summerScheduleCycleStartDate",
      "winterScheduleCycleStartDate",
    ] as const) {
      if (payload[field] !== undefined) {
        updateData[field] = payload[field]
          ? new Date(`${payload[field]}T00:00:00.000Z`)
          : null;
      }
    }
    const summerProfileChanged =
      payload.summerPaymentType !== undefined ||
      payload.summerDailyRate !== undefined ||
      payload.summerMonthlySalary !== undefined ||
      payload.summerScheduleCode !== undefined ||
      payload.summerScheduleWeekdays !== undefined ||
      payload.summerScheduleCycleStartDate !== undefined;
    const winterProfileChanged =
      payload.winterPaymentType !== undefined ||
      payload.winterDailyRate !== undefined ||
      payload.winterMonthlySalary !== undefined ||
      payload.winterScheduleCode !== undefined ||
      payload.winterScheduleWeekdays !== undefined ||
      payload.winterScheduleCycleStartDate !== undefined;
    if (existing.seasonMode === "summer" && summerProfileChanged) {
      updateData.paymentType =
        payload.summerPaymentType ?? existing.summerPaymentType;
      updateData.dailyRate =
        payload.summerDailyRate ?? existing.summerDailyRate;
      updateData.monthlySalary =
        payload.summerMonthlySalary ?? existing.summerMonthlySalary;
      updateData.paymentScheduleCode =
        payload.summerScheduleCode !== undefined
          ? payload.summerScheduleCode
          : existing.summerScheduleCode;
      updateData.paymentScheduleWeekdays =
        payload.summerScheduleWeekdays ?? existing.summerScheduleWeekdays;
      updateData.paymentScheduleCycleStartDate =
        payload.summerScheduleCycleStartDate !== undefined
          ? payload.summerScheduleCycleStartDate
            ? new Date(`${payload.summerScheduleCycleStartDate}T00:00:00.000Z`)
            : null
          : existing.summerScheduleCycleStartDate;
    } else if (existing.seasonMode === "winter" && winterProfileChanged) {
      updateData.paymentType =
        payload.winterPaymentType ?? existing.winterPaymentType;
      updateData.dailyRate =
        payload.winterDailyRate ?? existing.winterDailyRate;
      updateData.monthlySalary =
        payload.winterMonthlySalary ?? existing.winterMonthlySalary;
      updateData.paymentScheduleCode =
        payload.winterScheduleCode !== undefined
          ? payload.winterScheduleCode
          : existing.winterScheduleCode;
      updateData.paymentScheduleWeekdays =
        payload.winterScheduleWeekdays ?? existing.winterScheduleWeekdays;
      updateData.paymentScheduleCycleStartDate =
        payload.winterScheduleCycleStartDate !== undefined
          ? payload.winterScheduleCycleStartDate
            ? new Date(`${payload.winterScheduleCycleStartDate}T00:00:00.000Z`)
            : null
          : existing.winterScheduleCycleStartDate;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "objects" WHERE "id" = ${objectId} FOR UPDATE`;
      let updated = await tx.object.update({
        where: { id: objectId },
        data: {
          ...updateData,
          baseCompensationProfile: {
            paymentType: payload.paymentType ?? baseProfile.paymentType,
            dailyRate: payload.dailyRate ?? baseProfile.dailyRate,
            monthlySalary: payload.monthlySalary ?? baseProfile.monthlySalary,
            paymentScheduleCode: profiles[0].code,
            paymentScheduleWeekdays: profiles[0].weekdays,
            paymentScheduleCycleStartDate: profiles[0].cycleStartDate
              ? new Date(profiles[0].cycleStartDate).toISOString().slice(0, 10)
              : null,
          },
        },
      });
      const policy = await tx.objectPlanningSettings.findUnique({
        where: { objectId },
      });
      const season =
        policy?.automaticSeasons &&
        policy.summerStartsOn &&
        policy.winterStartsOn
          ? annualSeason(policy.summerStartsOn, policy.winterStartsOn)
          : updated.seasonMode;
      updated = await tx.object.update({
        where: { id: objectId },
        data: { seasonMode: season, ...seasonalCompensation(updated, season) },
      });
      await tx.auditEvent.create({
        data: {
          entityType: "object",
          entityId: objectId,
          actorUserId: currentUser.id,
          action: "object.compensation_defaults.updated",
          oldValues: existing as unknown as Prisma.InputJsonObject,
          newValues: {
            paymentType: updated.paymentType,
            effectiveOn: moscowDateKey(),
            baseProfile: updated.baseCompensationProfile,
            dailyRate: updated.dailyRate,
            monthlySalary: updated.monthlySalary,
            paymentScheduleCode: updated.paymentScheduleCode,
            paymentScheduleWeekdays: updated.paymentScheduleWeekdays,
            summerPaymentType: updated.summerPaymentType,
            summerDailyRate: updated.summerDailyRate,
            summerMonthlySalary: updated.summerMonthlySalary,
            summerScheduleCode: updated.summerScheduleCode,
            summerScheduleWeekdays: updated.summerScheduleWeekdays,
            winterPaymentType: updated.winterPaymentType,
            winterDailyRate: updated.winterDailyRate,
            winterMonthlySalary: updated.winterMonthlySalary,
            winterScheduleCode: updated.winterScheduleCode,
            winterScheduleWeekdays: updated.winterScheduleWeekdays,
          },
        },
      });
    });
    return { success: true };
  }

  async createCompensationRate(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: CreateObjectCompensationRateDto,
  ): Promise<ObjectCompensationRateResponseDto> {
    await this.assertRatePolicyWritable(currentUser, objectId);
    await this.assertObjectVisible(currentUser, objectId);
    const scheduleError = getScheduleConfigurationError({
      scheduleCode: payload.scheduleCode,
      scheduleWeekdays: payload.scheduleWeekdays,
      scheduleCycleStartDate: payload.scheduleCycleStartDate,
    });
    if (scheduleError) throw new BadRequestException(scheduleError);
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.objectCompensationRate.create({
        data: {
          objectId,
          name: payload.name.trim(),
          category: payload.category,
          ratePolicyType: payload.ratePolicyType,
          baseAmount: payload.baseAmount,
          scheduleCode: payload.scheduleCode ?? null,
          scheduleCycleStartDate: payload.scheduleCycleStartDate
            ? new Date(`${payload.scheduleCycleStartDate}T00:00:00.000Z`)
            : null,
          scheduleWeekdays: payload.scheduleWeekdays ?? [],
          standardShiftHours: payload.standardShiftHours ?? 8,
          notes: payload.notes?.trim() || null,
          createdByUserId: currentUser.id,
        },
      });
      await tx.auditEvent.create({
        data: {
          entityType: "object_compensation_rate",
          entityId: created.id,
          actorUserId: currentUser.id,
          action: "object.compensation_rate.created",
          newValues: {
            objectId,
            name: created.name,
            category: created.category,
            ratePolicyType: created.ratePolicyType,
            baseAmount: created.baseAmount,
          },
        },
      });
      return created;
    });
    return this.mapCompensationRate(item);
  }

  async updateCompensationRate(
    currentUser: CurrentAuthUser,
    objectId: string,
    rateId: string,
    payload: UpdateObjectCompensationRateDto,
  ): Promise<ObjectCompensationRateResponseDto> {
    await this.assertRatePolicyWritable(currentUser, objectId);
    await this.assertObjectVisible(currentUser, objectId);
    if (
      (await this.prisma.objectCompensationVersion.findFirst({
        where: { objectId, scope: "rate", scopeId: rateId, cancelledAt: null },
      })) &&
      Object.entries(payload).some(
        ([key, value]) =>
          value !== undefined &&
          !["name", "category", "isActive"].includes(key),
      )
    )
      throw new ConflictException({
        code: "DATED_TERMS_REQUIRED",
        message:
          "Измените сумму и график через датированную версию этого условия",
      });
    const existing = await this.prisma.objectCompensationRate.findFirst({
      where: { id: rateId, objectId },
    });
    if (!existing) throw new NotFoundException("Вариант оплаты не найден");
    const scheduleError = getScheduleConfigurationError({
      scheduleCode: payload.scheduleCode ?? existing.scheduleCode,
      scheduleWeekdays: payload.scheduleWeekdays ?? existing.scheduleWeekdays,
      scheduleCycleStartDate:
        payload.scheduleCycleStartDate !== undefined
          ? payload.scheduleCycleStartDate
          : existing.scheduleCycleStartDate,
    });
    if (scheduleError) throw new BadRequestException(scheduleError);
    const item = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.objectCompensationRate.update({
        where: { id: rateId },
        data: {
          ...(payload.name !== undefined ? { name: payload.name.trim() } : {}),
          ...(payload.category !== undefined
            ? { category: payload.category }
            : {}),
          ...(payload.ratePolicyType !== undefined
            ? { ratePolicyType: payload.ratePolicyType }
            : {}),
          ...(payload.baseAmount !== undefined
            ? { baseAmount: payload.baseAmount }
            : {}),
          ...(payload.scheduleCode !== undefined
            ? { scheduleCode: payload.scheduleCode || null }
            : {}),
          ...(payload.scheduleCycleStartDate !== undefined
            ? {
                scheduleCycleStartDate: payload.scheduleCycleStartDate
                  ? new Date(`${payload.scheduleCycleStartDate}T00:00:00.000Z`)
                  : null,
              }
            : {}),
          ...(payload.scheduleWeekdays !== undefined
            ? { scheduleWeekdays: payload.scheduleWeekdays }
            : {}),
          ...(payload.standardShiftHours !== undefined
            ? { standardShiftHours: payload.standardShiftHours }
            : {}),
          ...(payload.notes !== undefined
            ? { notes: payload.notes.trim() || null }
            : {}),
          ...(payload.isActive !== undefined
            ? { isActive: payload.isActive }
            : {}),
          updatedByUserId: currentUser.id,
        },
      });
      await tx.auditEvent.create({
        data: {
          entityType: "object_compensation_rate",
          entityId: updated.id,
          actorUserId: currentUser.id,
          action: "object.compensation_rate.updated",
          oldValues: {
            name: existing.name,
            category: existing.category,
            ratePolicyType: existing.ratePolicyType,
            baseAmount: existing.baseAmount,
            isActive: existing.isActive,
          },
          newValues: {
            name: updated.name,
            category: updated.category,
            ratePolicyType: updated.ratePolicyType,
            baseAmount: updated.baseAmount,
            isActive: updated.isActive,
          },
        },
      });
      return updated;
    });
    return this.mapCompensationRate(item);
  }

  async getTodayAttendance(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<ObjectAttendanceResponseDto> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      true,
      "objects.attendance.read",
    );

    const operationDate = startOfToday();
    const [facts, employees, scheduled] = await Promise.all([
      this.prisma.objectAttendanceFact.findMany({
        where: {
          objectId,
          operationDate,
        },
        select: {
          source: true,
          employeeId: true,
          employee: { select: { fullName: true } },
          createdAt: true,
          updatedAt: true,
          createdBy: { select: { id: true, fullName: true, login: true } },
          workedHours: true,
          dailyRateSnapshot: true,
          ratePolicySnapshot: true,
        },
      }),
      this.listAttendanceEmployees(objectId, operationDate),
      hasActiveAttendanceSchedule(this.prisma, objectId, todayAsBusinessDate()),
    ]);

    const todaySubmission = await this.prisma.objectAuditLog.findFirst({
      where: {
        objectId,
        actionCode: "attendance.submitted",
        payload: { path: ["operationDate"], equals: todayAsBusinessDate() },
      },
    });
    let suggestedEmployeeIds: string[] = [];
    let prefillSourceDate: string | null = null;
    const usesShiftAttendance = scheduled || facts.some((fact) => fact.source === "shifts");
    if (!usesShiftAttendance && !facts.length && !todaySubmission) {
      // Read the last explicitly saved set, including an intentionally empty set.
      const previous = await this.prisma.objectAuditLog.findFirst({
        where: {
          objectId,
          actionCode: "attendance.submitted",
          payload: { path: ["operationDate"], lt: todayAsBusinessDate() },
        },
        orderBy: { createdAt: "desc" },
      });
      const snapshot = previous?.payload as
        | {
            operationDate?: string;
            employeeIds?: string[];
            employeeCount?: number;
          }
        | undefined;
      if (
        snapshot?.operationDate &&
        snapshot.operationDate < todayAsBusinessDate()
      ) {
        prefillSourceDate = snapshot.operationDate;
        if (Array.isArray(snapshot.employeeIds))
          suggestedEmployeeIds = snapshot.employeeIds;
        else if (snapshot.employeeCount !== 0) {
          const saved = await this.prisma.objectAttendanceFact.findMany({
            where: {
              objectId,
              operationDate: this.parseBusinessDate(snapshot.operationDate),
            },
            select: { employeeId: true },
          });
          suggestedEmployeeIds = saved.map((item) => item.employeeId);
        }
      } else if (!previous) {
        const lastFact = await this.prisma.objectAttendanceFact.findFirst({
          where: { objectId, operationDate: { lt: operationDate } },
          orderBy: { operationDate: "desc" },
        });
        if (lastFact) {
          prefillSourceDate = lastFact.operationDate.toISOString().slice(0, 10);
          const lastFacts = await this.prisma.objectAttendanceFact.findMany({
            where: { objectId, operationDate: lastFact.operationDate },
            select: { employeeId: true },
          });
          suggestedEmployeeIds = lastFacts.map((item) => item.employeeId);
        }
      }
      const eligible = new Set(
        employees
          .filter((item) => !item.availability.isUnavailable)
          .map((item) => item.id),
      );
      suggestedEmployeeIds = suggestedEmployeeIds.filter((id) =>
        eligible.has(id),
      );
    }

    return {
      operationDate: todayAsBusinessDate(),
      attendanceMode: usesShiftAttendance ? "scheduled" : "manual",
      needsAttendanceReconciliation: usesShiftAttendance && facts.some((fact) => fact.source !== "shifts"),
      suggestedEmployeeIds,
      prefillSourceDate,
      employeeIds: facts.map((item) => item.employeeId),
      employeeFacts: facts.map((item) => ({
        employeeId: item.employeeId,
        employeeName: item.employee.fullName,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
        createdBy: item.createdBy,
        workedHours: item.workedHours,
        ratePolicyType:
          parseRatePolicySnapshot(item.ratePolicySnapshot)?.ratePolicyType ??
          null,
        rateAmount:
          parseRatePolicySnapshot(item.ratePolicySnapshot)?.baseAmount ??
          item.dailyRateSnapshot,
        dailyRateSnapshot: item.dailyRateSnapshot,
        rateReason:
          parseRatePolicySnapshot(item.ratePolicySnapshot)?.notes ?? null,
      })),
      employees,
    };
  }

  async upsertObjectAttendance(
    currentUser: CurrentAuthUser,
    objectId: string,
    payload: UpsertObjectAttendanceDto,
    approvedTransaction?: Prisma.TransactionClient,
  ) {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      true,
      "objects.attendance.edit",
    );
    if (!approvedTransaction) await this.planningService.applySeason(objectId);
    const client = approvedTransaction ?? this.prisma;

    const inputFacts = payload.employeeFacts ?? [];
    if (
      new Set(inputFacts.map((fact) => fact.employeeId)).size !==
        inputFacts.length ||
      inputFacts.some((fact) => !payload.employeeIds.includes(fact.employeeId))
    ) {
      throw new BadRequestException(
        "Факты должны быть уникальными и относиться только к отмеченным сотрудникам",
      );
    }
    for (const fact of inputFacts) {
      const specialRate =
        fact.ratePolicyType !== undefined ||
        fact.rateAmount !== undefined ||
        fact.rateReason !== undefined ||
        fact.clearRateOverride === true;
      if (!specialRate) continue;
      if (fact.clearRateOverride) {
        await this.assertAttendanceRateOverrideWritable(currentUser);
        if (
          fact.ratePolicyType !== undefined ||
          fact.rateAmount !== undefined ||
          fact.rateReason !== undefined
        ) {
          throw new BadRequestException(
            "Сброс особой ставки нельзя совмещать с новой ставкой",
          );
        }
        continue;
      }
      if (
        !fact.ratePolicyType ||
        fact.rateAmount === undefined ||
        !fact.rateReason?.trim()
      ) {
        throw new BadRequestException(
          "Для особого выхода укажите вид работы, ставку и основание",
        );
      }
    }

    const object = await client.object.findFirst({
      where: {
        id: objectId,
        deletedAt: null,
      },
      include: {
        employeeAssignments: {
          where: { isActive: true },
          include: { employee: true },
        },
      },
    });

    if (!object) {
      throw new NotFoundException("Object not found");
    }

    const sideJobFacts = inputFacts.filter(
      (fact) => fact.ratePolicyType === "side_job",
    );
    if (sideJobFacts.length > 0) {
      const assignedManager = await client.objectAssignment.findFirst({
        where: {
          objectId,
          userId: currentUser.id,
          assignmentRoleCode: "manager",
          isActive: true,
        },
        select: { id: true },
      });
      if (
        !assignedManager &&
        !canOverrideObjectAttendanceRate(this.getRoleCodes(currentUser))
      ) {
        throw new ForbiddenException(
          "Дополнительный выход может назначить только менеджер этого объекта",
        );
      }
    }
    for (const fact of inputFacts) {
      if (fact.ratePolicyType === "complex_shift" || fact.clearRateOverride) {
        await this.assertAttendanceRateOverrideWritable(currentUser);
      }
    }

    const normalizedDate = this.parseBusinessDate(payload.operationDate);
    const workedHoursByEmployeeId = new Map(
      (payload.employeeFacts ?? []).map((item) => [
        item.employeeId,
        item.workedHours ?? null,
      ]),
    );
    const targetYear = normalizedDate.getFullYear();
    const targetMonth = normalizedDate.getMonth() + 1;
    const dayRange = this.getBusinessDayRange(normalizedDate);

    const [existingFacts, activeSubstitutions, unavailableEmployees] =
      await Promise.all([
        client.objectAttendanceFact.findMany({
          where: {
            objectId,
            operationDate: normalizedDate,
          },
          select: {
            employeeId: true,
            ratePolicySnapshot: true,
          },
        }),
        client.employeeSubstitution.findMany({
          where: this.buildActiveObjectSubstitutionWhere(objectId, dayRange),
          include: {
            substituteEmployee: {
              select: {
                id: true,
                fullName: true,
              },
            },
          },
        }),
        client.employee.findMany({
          where: {
            id: {
              in: payload.employeeIds,
            },
            deletedAt: null,
            availabilityWindows: {
              some: {
                availabilityStatus: "unavailable",
                ...this.buildAvailabilityOverlapWhere(dayRange),
              },
            },
          },
          include: {
            availabilityWindows: {
              where: {
                availabilityStatus: "unavailable",
                ...this.buildAvailabilityOverlapWhere(dayRange),
              },
              orderBy: {
                startDate: "asc",
              },
            },
          },
        }),
      ]);

    const allowedEmployeeIds = new Set([
      ...object.employeeAssignments.map((assignment) => assignment.employeeId),
      ...activeSubstitutions.map((item) => item.substituteEmployee.id),
    ]);

    const existingFactEmployeeIds = new Set(
      existingFacts.map((item) => item.employeeId),
    );
    const previousFactByEmployeeId = new Map(
      existingFacts.map((item) => [item.employeeId, item]),
    );
    const sideJobNotificationFacts = sideJobFacts.filter((fact) => {
      const previous = parseRatePolicySnapshot(
        previousFactByEmployeeId.get(fact.employeeId)?.ratePolicySnapshot,
      );
      return (
        previous?.ratePolicyType !== "side_job" ||
        previous.baseAmount !== fact.rateAmount ||
        previous.notes !== fact.rateReason?.trim()
      );
    });
    const unavailableEmployeeIds = new Set(
      unavailableEmployees
        .filter(
          (employee) =>
            this.resolveActiveUnavailableAvailability(
              employee.availabilityWindows,
            ) !== null,
        )
        .map((employee) => employee.id),
    );

    const timesheetEmployees = new Map(
      object.employeeAssignments.map((assignment) => [
        assignment.employeeId,
        assignment.employee.fullName,
      ]),
    );

    for (const substitution of activeSubstitutions) {
      timesheetEmployees.set(
        substitution.substituteEmployee.id,
        substitution.substituteEmployee.fullName,
      );
    }

    if (existingFactEmployeeIds.size > 0) {
      const missingEmployeeIds = [...existingFactEmployeeIds].filter(
        (employeeId) => !timesheetEmployees.has(employeeId),
      );

      if (missingEmployeeIds.length > 0) {
        const additionalEmployees = await client.employee.findMany({
          where: {
            id: {
              in: missingEmployeeIds,
            },
            deletedAt: null,
          },
          select: {
            id: true,
            fullName: true,
          },
        });

        for (const employee of additionalEmployees) {
          timesheetEmployees.set(employee.id, employee.fullName);
        }
      }
    }

    for (const employeeId of payload.employeeIds) {
      if (!allowedEmployeeIds.has(employeeId)) {
        throw new ForbiddenException("Employee is not assigned to object");
      }

      if (
        unavailableEmployeeIds.has(employeeId) &&
        !existingFactEmployeeIds.has(employeeId)
      ) {
        throw new ForbiddenException(
          "Unavailable employee cannot be added to attendance without override",
        );
      }
    }
    if (
      activeSubstitutions.some((s) =>
        payload.employeeIds.includes(s.employeeId),
      )
    )
      throw new ConflictException({
        code: "PRIMARY_SUBSTITUTED",
        message:
          "Для основного сотрудника действует подмена; отметьте фактически вышедшего сменщика",
      });

    const apply = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw`SELECT "id" FROM "objects" WHERE "id" = ${objectId} FOR UPDATE`;
      await lockActorAccessRevision(tx, currentUser);
      await this.assertObjectVisible(currentUser, objectId, true, "objects.attendance.edit", undefined, tx);
      const previousFacts = await tx.objectAttendanceFact.findMany({
        where: { objectId, operationDate: normalizedDate },
      });
      if (await hasActiveAttendanceSchedule(tx, objectId, payload.operationDate)) {
        throw new ConflictException({
          code: "SCHEDULED_ATTENDANCE_REQUIRED",
          message: "На эту дату действует график. Подтвердите выход или подмену в разделе «Смены сегодня».",
        });
      }
      const coveredPrimaryIds = activeSubstitutions
        .filter((s) => payload.employeeIds.includes(s.substituteEmployeeId))
        .map((s) => s.employeeId);
      const holidayOwnerIds = [
        ...new Set([...payload.employeeIds, ...coveredPrimaryIds]),
      ];
      const dayHolidays = await tx.objectPayrollCredit.findMany({
        where: {
          objectId,
          employeeId: { in: holidayOwnerIds },
          operationDate: new Date(
            `${payload.operationDate.slice(0, 10)}T00:00:00.000Z`,
          ),
          sourceKey: { startsWith: "holiday:" },
        },
        orderBy: { sourceKey: "asc" },
      });
      // postCredit intentionally preserves manual final values. A replacement
      // cannot transfer the automatic earning while leaving that primary paid.
      // Run before requesting approval and again in its applied transaction.
      if (
        coveredPrimaryIds.length &&
        (await tx.timesheetDayEntry.findFirst({
          where: {
            dayOfMonth: Number(payload.operationDate.slice(8, 10)),
            isChangedManually: true,
            row: {
              employeeId: { in: coveredPrimaryIds },
              timesheetMonth: {
                objectId,
                year: targetYear,
                month: targetMonth,
              },
            },
          },
        }))
      )
        throw new ConflictException({
          code: "MANUAL_DAY_REQUIRES_RECONCILIATION",
          message:
            "В дне основного сотрудника есть отдельная ручная сумма. Сначала согласуйте её восстановление, чтобы не оплатить подмену дважды",
        });
      if (payload.operationDate.slice(0, 10) > todayMoscow())
        throw new BadRequestException("Будущий выход подтвердить нельзя");
      if (
        payload.operationDate.slice(0, 10) < todayMoscow() &&
        !approvedTransaction
      ) {
        const requestKey = `attendance:${createHash("sha256")
          .update(JSON.stringify({ userId: currentUser.id, objectId, payload }))
          .digest("hex")}`;
        return this.compensation.request(
          tx,
          currentUser,
          objectId,
          {
            requestKey,
            kind: "legacy_attendance",
            operationDate: payload.operationDate.slice(0, 10),
            reason:
              payload.comment?.trim() ||
              "Изменение посещаемости за прошлую дату",
          },
          payload,
          {
            facts: previousFacts.sort((a, b) =>
              a.employeeId.localeCompare(b.employeeId),
            ),
            holidays: dayHolidays,
          },
        );
      }
      if (previousFacts.some((fact) => fact.source === "shifts")) {
        throw new ConflictException({
          code: "SHIFT_ATTENDANCE_CONFLICT",
          message:
            "Эта дата содержит сменные факты. Измените или отмените их через график смен",
        });
      }
      await tx.objectAttendanceFact.deleteMany({
        where: {
          objectId,
          operationDate: normalizedDate,
          employeeId: { notIn: payload.employeeIds },
        },
      });

      if (payload.employeeIds.length > 0) {
        const nextFacts = await Promise.all(
          payload.employeeIds.map(async (employeeId) => {
            const substitution = activeSubstitutions.find(
              (s) => s.substituteEmployeeId === employeeId,
            );
            const assignment = object.employeeAssignments.find(
              (item) =>
                item.employeeId === (substitution?.employeeId ?? employeeId),
            );
            const previous = previousFacts.find(
              (fact) => fact.employeeId === employeeId,
            );
            const inputFact = inputFacts.find(
              (fact) => fact.employeeId === employeeId,
            );
            const savedPolicy = parseRatePolicySnapshot(
              previous?.ratePolicySnapshot,
            );
            const primaryHolidays = substitution
              ? dayHolidays.filter(
                  (c) => c.employeeId === substitution.employeeId,
                )
              : [];
            if (primaryHolidays.length > 1)
              throw new ConflictException({
                code: "SUBSTITUTION_CONTOUR_REQUIRED",
                message:
                  "Подмена затрагивает несколько контуров. Подтвердите заменяемые смены по отдельным контурам",
              });
            const substitutionPolicy = substitution
              ? parseRatePolicySnapshot(
                  previousFacts.find(
                    (f) => f.employeeId === substitution.employeeId,
                  )?.ratePolicySnapshot ?? primaryHolidays[0]?.policySnapshot,
                )
              : null;
            const datedPolicy = previous
              ? null
              : await this.compensation.resolvePolicy(
                  tx,
                  objectId,
                  payload.operationDate.slice(0, 10),
                  substitution?.employeeId ?? employeeId,
                  null,
                );
            const ratePolicy = pinRatePolicyProductionCalendar(
              inputFact?.ratePolicyType === "complex_shift"
                ? normalizeRatePolicy(
                    {
                      ratePolicyType: inputFact.ratePolicyType,
                      ratePolicyBaseAmount: inputFact.rateAmount,
                      ratePolicyNotes: inputFact.rateReason,
                    },
                    inputFact.rateAmount ?? 0,
                  )
                : inputFact?.clearRateOverride
                  ? assignment?.ratePolicyUpdatedAt
                    ? normalizeRatePolicy(
                        assignment,
                        this.getObjectMonthlySalaryDailyFallback({
                          paymentType: object.paymentType as
                            | "monthly"
                            | "daily",
                          monthlySalary: object.monthlySalary,
                          dailyRate: object.dailyRate,
                          operationDate: normalizedDate,
                          scheduleCode:
                            assignment.ratePolicyScheduleCode ??
                            object.paymentScheduleCode,
                          scheduleWeekdays: assignment.ratePolicyWeekdays,
                          scheduleCycleStartDate:
                            assignment.ratePolicyScheduleCycleStartDate ??
                            object.paymentScheduleCycleStartDate,
                        }),
                      )
                    : buildObjectDefaultRatePolicy({
                        paymentType: object.paymentType as "monthly" | "daily",
                        monthlySalary: object.monthlySalary,
                        dailyRate: object.dailyRate,
                        scheduleCode:
                          assignment?.ratePolicyScheduleCode ??
                          object.paymentScheduleCode,
                        scheduleWeekdays:
                          assignment?.ratePolicyWeekdays ??
                          object.paymentScheduleWeekdays,
                        scheduleCycleStartDate:
                          assignment?.ratePolicyScheduleCycleStartDate ??
                          object.paymentScheduleCycleStartDate,
                      })
                  : (savedPolicy ??
                    (previous
                      ? normalizeRatePolicy(
                          {
                            ratePolicyType: "per_attendance",
                            ratePolicyBaseAmount: previous.dailyRateSnapshot,
                          },
                          previous.dailyRateSnapshot,
                        )
                      : (substitutionPolicy ??
                        datedPolicy ??
                        (assignment?.ratePolicyUpdatedAt
                          ? normalizeRatePolicy(
                              assignment,
                              this.getObjectMonthlySalaryDailyFallback({
                                paymentType: object.paymentType as
                                  | "monthly"
                                  | "daily",
                                monthlySalary: object.monthlySalary,
                                dailyRate: object.dailyRate,
                                operationDate: normalizedDate,
                                scheduleCode:
                                  assignment.ratePolicyScheduleCode ??
                                  object.paymentScheduleCode,
                                scheduleWeekdays: assignment.ratePolicyWeekdays,
                                scheduleCycleStartDate:
                                  assignment.ratePolicyScheduleCycleStartDate ??
                                  object.paymentScheduleCycleStartDate,
                              }),
                            )
                          : buildObjectDefaultRatePolicy({
                              paymentType: object.paymentType as
                                | "monthly"
                                | "daily",
                              monthlySalary: object.monthlySalary,
                              dailyRate: object.dailyRate,
                              scheduleCode:
                                assignment?.ratePolicyScheduleCode ??
                                object.paymentScheduleCode,
                              scheduleWeekdays: assignment?.ratePolicyUpdatedAt
                                ? assignment.ratePolicyWeekdays
                                : object.paymentScheduleWeekdays,
                              scheduleCycleStartDate:
                                assignment?.ratePolicyUpdatedAt
                                  ? assignment.ratePolicyScheduleCycleStartDate
                                  : object.paymentScheduleCycleStartDate,
                            }))))),
              targetYear,
            );
            const workedHours = workedHoursByEmployeeId.has(employeeId)
              ? (workedHoursByEmployeeId.get(employeeId) ?? null)
              : (previous?.workedHours ?? null);
            const dailyRateSnapshot =
              ratePolicy.calculationVersion === "half_salary_v2"
                ? await this.compensation.pricePolicyDay(
                    tx,
                    objectId,
                    employeeId,
                    payload.operationDate.slice(0, 10),
                    ratePolicy,
                    `legacy:${employeeId}:${payload.operationDate.slice(0, 10)}`,
                    substitution?.employeeId,
                  )
                : ratePolicy.ratePolicyType === "monthly_fixed"
                  ? calculateMonthlySalaryDailyRate({
                      monthlySalary: ratePolicy.baseAmount,
                      year: targetYear,
                      month: targetMonth,
                      scheduleCode: ratePolicy.scheduleCode,
                      scheduleWeekdays: ratePolicy.scheduleWeekdays,
                      scheduleCycleStartDate: ratePolicy.scheduleCycleStartDate,
                      productionCalendarVersion:
                        ratePolicy.productionCalendarVersion,
                    }).dailyRate
                  : ratePolicy.ratePolicyType === "partial_shift"
                    ? Math.round(
                        (ratePolicy.baseAmount *
                          (workedHours ?? ratePolicy.standardShiftHours)) /
                          ratePolicy.standardShiftHours,
                      )
                    : ratePolicy.baseAmount;

            return {
              objectId,
              employeeId,
              operationDate: normalizedDate,
              dailyRateSnapshot,
              workedHours,
              ratePolicySnapshot:
                ratePolicy as unknown as Prisma.InputJsonObject,
              calculationExplanation:
                ratePolicy.ratePolicyType === "partial_shift"
                  ? `${ratePolicy.baseAmount} * ${workedHours ?? ratePolicy.standardShiftHours} / ${ratePolicy.standardShiftHours}`
                  : null,
              createdByUserId: previous?.createdByUserId ?? currentUser.id,
            };
          }),
        );
        for (const fact of nextFacts) {
          const { createdByUserId, ...values } = fact;
          await tx.objectAttendanceFact.upsert({
            where: {
              objectId_employeeId_operationDate: {
                objectId,
                employeeId: fact.employeeId,
                operationDate: normalizedDate,
              },
            },
            update: values,
            create: { ...values, createdByUserId },
          });
        }
      }

      const monthContainer = await tx.timesheetMonth.upsert({
        where: {
          objectId_year_month: {
            objectId,
            year: targetYear,
            month: targetMonth,
          },
        },
        update: {},
        create: {
          objectId,
          year: targetYear,
          month: targetMonth,
          status: "open",
          createdByUserId: currentUser.id,
        },
      });

      for (const [
        employeeId,
        employeeFullName,
      ] of timesheetEmployees.entries()) {
        await tx.timesheetEmployeeRow.upsert({
          where: {
            timesheetMonthId_employeeId: {
              timesheetMonthId: monthContainer.id,
              employeeId,
            },
          },
          update: {
            employeeNameSnapshot: employeeFullName,
          },
          create: {
            timesheetMonthId: monthContainer.id,
            employeeId,
            employeeNameSnapshot: employeeFullName,
          },
        });
      }
      const currentFacts = await tx.objectAttendanceFact.findMany({
        where: { objectId, operationDate: normalizedDate },
      });
      const managedCredits = await tx.objectPayrollCredit.findMany({
        where: {
          objectId,
          operationDate: new Date(
            `${payload.operationDate.slice(0, 10)}T00:00:00.000Z`,
          ),
          sourceKey: { startsWith: "legacy:" },
        },
      });
      const managedEmployeeIds = new Set([
        ...managedCredits.map((c) => c.employeeId),
        ...currentFacts
          .filter(
            (f) =>
              parseRatePolicySnapshot(f.ratePolicySnapshot)
                ?.calculationVersion === "half_salary_v2",
          )
          .map((f) => f.employeeId),
      ]);
      for (const holiday of dayHolidays) {
        await this.compensation.postCredit(
          tx,
          currentUser.id,
          objectId,
          holiday.employeeId,
          payload.operationDate.slice(0, 10),
          holiday.sourceKey,
          0,
          { ...(holiday.policySnapshot as Prisma.JsonObject), payable: false },
          coveredPrimaryIds.includes(holiday.employeeId)
            ? "Праздничная оплата передана сменщику по исходным условиям"
            : "Праздник учтён фактическим выходом, без повторного начисления",
        );
      }
      await this.timesheetsService.syncAttendanceDay(tx, {
        objectId,
        timesheetMonthId: monthContainer.id,
        year: targetYear,
        month: targetMonth,
        dayOfMonth: normalizedDate.getDate(),
        actorUserId: currentUser.id,
        previousFactEmployeeIds: previousFacts.map((fact) => fact.employeeId),
        employeeIds: [...timesheetEmployees.keys()].filter(
          (id) => !managedEmployeeIds.has(id),
        ),
      });
      for (const employeeId of managedEmployeeIds) {
        const fact = currentFacts.find((f) => f.employeeId === employeeId);
        const old = managedCredits.find((c) => c.employeeId === employeeId);
        await this.compensation.postCredit(
          tx,
          currentUser.id,
          objectId,
          employeeId,
          payload.operationDate.slice(0, 10),
          `legacy:${employeeId}:${payload.operationDate.slice(0, 10)}`,
          fact?.dailyRateSnapshot ?? 0,
          fact?.ratePolicySnapshot ?? {
            ...(old?.policySnapshot as Prisma.JsonObject),
            payable: false,
          },
          fact
            ? `Начисление по сохранённым условиям: ${fact.dailyRateSnapshot} ₽`
            : "Выход снят; начисление отменено",
        );
        const monthlyPolicy = parseRatePolicySnapshot(
          fact?.ratePolicySnapshot ?? old?.policySnapshot,
        );
        if (monthlyPolicy)
          await this.compensation.reconcileSalaryRounding(
            tx,
            currentUser.id,
            objectId,
            employeeId,
            payload.operationDate.slice(0, 10),
            monthlyPolicy,
          );
      }
      for (const extra of sideJobFacts) {
        const oldPolicy = parseRatePolicySnapshot(
          previousFacts.find((f) => f.employeeId === extra.employeeId)
            ?.ratePolicySnapshot,
        );
        if (
          oldPolicy?.ratePolicyType === "side_job" &&
          oldPolicy.baseAmount === extra.rateAmount &&
          oldPolicy.notes === extra.rateReason?.trim()
        )
          continue;
        await this.compensation.postCredit(
          tx,
          currentUser.id,
          objectId,
          extra.employeeId,
          payload.operationDate.slice(0, 10),
          `extra:legacy:${extra.employeeId}:${payload.operationDate.slice(0, 10)}`,
          extra.rateAmount!,
          { kind: "extra_work", reason: extra.rateReason },
          `Допработа +${extra.rateAmount} ₽. Основание: ${extra.rateReason}`,
        );
      }
      const nextFacts = await tx.objectAttendanceFact.findMany({
        where: { objectId, operationDate: normalizedDate },
      });
      const snapshot = (facts: typeof nextFacts) =>
        facts.map((fact) => ({
          employeeId: fact.employeeId,
          dailyRateSnapshot: fact.dailyRateSnapshot,
          workedHours: fact.workedHours,
          ratePolicySnapshot: fact.ratePolicySnapshot,
        }));
      await tx.auditEvent.create({
        data: {
          entityType: "object_attendance",
          entityId: objectId,
          actorUserId: currentUser.id,
          action: "object.attendance.updated",
          oldValues: snapshot(previousFacts) as Prisma.InputJsonValue,
          newValues: snapshot(nextFacts) as Prisma.InputJsonValue,
          metadata: {
            operationDate: payload.operationDate,
            comment: payload.comment?.trim() || null,
          },
        },
      });
      await tx.objectAuditLog.create({
        data: {
          objectId,
          actorUserId: currentUser.id,
          actionCode: "attendance.submitted",
          payload: {
            operationDate: payload.operationDate.slice(0, 10),
            employeeCount: payload.employeeIds.length,
            employeeIds: payload.employeeIds,
          },
        },
      });

      if (sideJobNotificationFacts.length > 0) {
        const recipients =
          await this.notificationsService.listActiveUserIdsByRoles(
            [...LEADERSHIP_OBJECT_ROLE_CODES, "deputy_director"],
            tx,
          );
        const employeeNames = sideJobNotificationFacts
          .map((fact) => timesheetEmployees.get(fact.employeeId))
          .filter((name): name is string => Boolean(name));
        await this.notificationsService.createForRecipients(
          {
            recipientUserIds: recipients.filter((id) => id !== currentUser.id),
            type: "object.extra_shift.created",
            title: "На объекте назначен дополнительный выход",
            body: `${employeeNames.join(", ") || "Сотрудник"} · ${payload.operationDate}`,
            entityType: "object",
            entityId: objectId,
            targetUrl: `/objects/${encodeURIComponent(objectId)}#today`,
          },
          tx,
        );
      }
      return { success: true as const };
    };
    return approvedTransaction
      ? apply(approvedTransaction)
      : this.prisma.$transaction(apply);
  }

  async applyAttendanceFinancialDecision(
    tx: Prisma.TransactionClient,
    currentUser: CurrentAuthUser,
    adjustmentId: string,
  ) {
    const item = await tx.objectCompensationAdjustment.findUniqueOrThrow({
      where: { id: adjustmentId },
    });
    await tx.$queryRaw`SELECT "id" FROM "objects" WHERE "id" = ${item.objectId} FOR UPDATE`;
    const object = await tx.object.findFirst({ where: { id: item.objectId, deletedAt: null },
      select: { id: true, status: true, createdByUserId: true, assignments: { where: { isActive: true }, select: { userId: true } } } });
    if (!object) throw new NotFoundException('Object not found');
    if (['frozen', 'closed', 'archived'].includes(object.status)) {
      throw new ConflictException({ code: 'OBJECT_READ_ONLY', message: 'Объект недоступен для изменения' });
    }
    const context = { ...objectPolicyContext(object),
      parents: [{ actionCode: 'objects.read', context: objectPolicyContext(object) }] };
    // Shared approval has already checked independent leadership eligibility.
    // The legacy attendance branch must retain the same financial deny gates
    // as the scheduling branch, using the actual object rather than approval ID.
    if (!decideAccess(currentUser, 'objects.compensation.correct_past', true, context) ||
        !decideAccess(currentUser, 'objects.compensation.manage', true, context))
      throw new ForbiddenException('Нет доступа к исправлению начислений объекта');
    const payload = item.payload as unknown as UpsertObjectAttendanceDto;
    const facts = await tx.objectAttendanceFact.findMany({
      where: {
        objectId: item.objectId,
        operationDate: this.parseBusinessDate(payload.operationDate),
      },
      orderBy: { employeeId: "asc" },
    });
    let source: unknown = facts;
    if (!Array.isArray(item.beforeSnapshot)) {
      const dayRange = this.getBusinessDayRange(
        this.parseBusinessDate(payload.operationDate),
      );
      const substitutions = await tx.employeeSubstitution.findMany({
        where: {
          ...this.buildActiveObjectSubstitutionWhere(item.objectId, dayRange),
          substituteEmployeeId: { in: payload.employeeIds },
        },
      });
      const employeeIds = [
        ...new Set([
          ...payload.employeeIds,
          ...substitutions.map((s) => s.employeeId),
        ]),
      ];
      const holidays = await tx.objectPayrollCredit.findMany({
        where: {
          objectId: item.objectId,
          employeeId: { in: employeeIds },
          operationDate: new Date(
            `${payload.operationDate.slice(0, 10)}T00:00:00.000Z`,
          ),
          sourceKey: { startsWith: "holiday:" },
        },
        orderBy: { sourceKey: "asc" },
      });
      source = { facts, holidays };
    }
    if (
      !isDeepStrictEqual(
        JSON.parse(JSON.stringify(source)),
        item.beforeSnapshot,
      )
    )
      throw new ConflictException(
        "Посещаемость или праздничное начисление изменились после подачи заявки",
      );
    await this.upsertObjectAttendance(currentUser, item.objectId, payload, tx);
    await tx.objectCompensationAdjustment.update({
      where: { id: item.id },
      data: {
        status: "applied",
        appliedByUserId: currentUser.id,
        appliedAt: new Date(),
        afterSnapshot: item.payload as Prisma.InputJsonValue,
      },
    });
  }

  private async listAttendanceEmployees(
    objectId: string,
    operationDate: Date,
  ): Promise<ObjectEmployeeOptionDto[]> {
    const dayRange = this.getBusinessDayRange(operationDate);
    const [object, assignedEmployees, activeSubstitutions] = await Promise.all([
      this.prisma.object.findUnique({
        where: { id: objectId },
        select: {
          paymentType: true,
          dailyRate: true,
          monthlySalary: true,
          paymentScheduleCode: true,
          paymentScheduleWeekdays: true,
          paymentScheduleCycleStartDate: true,
        },
      }),
      this.prisma.objectEmployeeAssignment.findMany({
        where: {
          objectId,
          isActive: true,
          employee: {
            deletedAt: null,
            employmentStatus: "active",
          },
        },
        include: {
          employee: {
            include: {
              availabilityWindows: {
                where: this.buildAvailabilityOverlapWhere(dayRange),
                orderBy: {
                  startDate: "asc",
                },
              },
              substitutionsAsPrimary: {
                where: this.buildActiveObjectSubstitutionWhere(
                  objectId,
                  dayRange,
                ),
                include: {
                  substituteEmployee: {
                    select: {
                      id: true,
                      fullName: true,
                    },
                  },
                },
              },
              substitutionsAsReplacement: {
                where: this.buildActiveObjectSubstitutionWhere(
                  objectId,
                  dayRange,
                ),
                include: {
                  employee: {
                    select: {
                      id: true,
                      fullName: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.employeeSubstitution.findMany({
        where: this.buildActiveObjectSubstitutionWhere(objectId, dayRange),
        include: {
          employee: {
            select: {
              id: true,
              fullName: true,
            },
          },
          substituteEmployee: {
            include: {
              availabilityWindows: {
                where: this.buildAvailabilityOverlapWhere(dayRange),
                orderBy: {
                  startDate: "asc",
                },
              },
              substitutionsAsPrimary: {
                where: this.buildActiveObjectSubstitutionWhere(
                  objectId,
                  dayRange,
                ),
                include: {
                  substituteEmployee: {
                    select: {
                      id: true,
                      fullName: true,
                    },
                  },
                },
              },
              substitutionsAsReplacement: {
                where: this.buildActiveObjectSubstitutionWhere(
                  objectId,
                  dayRange,
                ),
                include: {
                  employee: {
                    select: {
                      id: true,
                      fullName: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    const mapped = new Map<string, ObjectEmployeeOptionDto>();

    for (const item of assignedEmployees) {
      mapped.set(
        item.employee.id,
        this.mapObjectEmployeeOption({
          employeeId: item.employee.id,
          fullName: item.employee.fullName,
          isAssignedToObject: true,
          ratePolicy: item,
          objectPaymentType: (object?.paymentType ?? "monthly") as
            | "monthly"
            | "daily",
          objectMonthlySalary: object?.monthlySalary ?? 0,
          objectDailyRate: object?.dailyRate ?? 0,
          objectScheduleCode: object?.paymentScheduleCode ?? null,
          objectScheduleCycleStartDate:
            object?.paymentScheduleCycleStartDate ?? null,
          objectScheduleWeekdays: object?.paymentScheduleWeekdays ?? [],
          ratePolicyFallbackAmount: this.getObjectMonthlySalaryDailyFallback({
            paymentType: (object?.paymentType ?? "monthly") as
              | "monthly"
              | "daily",
            monthlySalary: object?.monthlySalary ?? 0,
            dailyRate: object?.dailyRate ?? 0,
            operationDate,
            scheduleCode:
              item.ratePolicyScheduleCode ?? object?.paymentScheduleCode,
            scheduleCycleStartDate: item.ratePolicyUpdatedAt
              ? item.ratePolicyScheduleCycleStartDate
              : object?.paymentScheduleCycleStartDate,
            scheduleWeekdays: item.ratePolicyUpdatedAt
              ? item.ratePolicyWeekdays
              : (object?.paymentScheduleWeekdays ?? []),
          }),
          availabilityWindows: item.employee.availabilityWindows,
          substitutionsAsPrimary: item.employee.substitutionsAsPrimary,
          substitutionsAsReplacement: item.employee.substitutionsAsReplacement,
        }),
      );
    }

    for (const item of activeSubstitutions) {
      if (mapped.has(item.substituteEmployee.id)) {
        continue;
      }

      mapped.set(
        item.substituteEmployee.id,
        this.mapObjectEmployeeOption({
          employeeId: item.substituteEmployee.id,
          fullName: item.substituteEmployee.fullName,
          isAssignedToObject: false,
          objectPaymentType: (object?.paymentType ?? "monthly") as
            | "monthly"
            | "daily",
          objectMonthlySalary: object?.monthlySalary ?? 0,
          objectDailyRate: object?.dailyRate ?? 0,
          objectScheduleCode: object?.paymentScheduleCode ?? null,
          objectScheduleCycleStartDate:
            object?.paymentScheduleCycleStartDate ?? null,
          objectScheduleWeekdays: object?.paymentScheduleWeekdays ?? [],
          ratePolicyFallbackAmount: this.getObjectMonthlySalaryDailyFallback({
            paymentType: (object?.paymentType ?? "monthly") as
              | "monthly"
              | "daily",
            monthlySalary: object?.monthlySalary ?? 0,
            dailyRate: object?.dailyRate ?? 0,
            operationDate,
            scheduleCode: object?.paymentScheduleCode,
            scheduleCycleStartDate: object?.paymentScheduleCycleStartDate,
            scheduleWeekdays: object?.paymentScheduleWeekdays,
          }),
          availabilityWindows: item.substituteEmployee.availabilityWindows,
          substitutionsAsPrimary:
            item.substituteEmployee.substitutionsAsPrimary,
          substitutionsAsReplacement:
            item.substituteEmployee.substitutionsAsReplacement,
        }),
      );
    }

    return [...mapped.values()].sort((left, right) =>
      left.fullName.localeCompare(right.fullName, "ru"),
    );
  }

  private getObjectMonthlySalaryDailyFallback(params: {
    paymentType: "monthly" | "daily";
    monthlySalary: number;
    dailyRate: number;
    operationDate: Date;
    scheduleCode?: string | null;
    scheduleWeekdays?: string[];
    scheduleCycleStartDate?: Date | string | null;
  }): number {
    if (params.paymentType === "daily") {
      return Math.max(0, Math.round(params.dailyRate));
    }
    const calculation = calculateMonthlySalaryDailyRate({
      monthlySalary: params.monthlySalary,
      year: params.operationDate.getFullYear(),
      month: params.operationDate.getMonth() + 1,
      scheduleCode: params.scheduleCode ?? null,
      scheduleWeekdays: params.scheduleWeekdays ?? [],
      scheduleCycleStartDate: params.scheduleCycleStartDate ?? null,
    });

    return calculation.dailyRate;
  }

  private buildActiveObjectSubstitutionWhere(
    objectId: string,
    dayRange: { start: Date; end: Date },
  ) {
    return {
      objectId,
      status: {
        in: EMPLOYEE_SUBSTITUTION_STATUSES.filter(
          (status) => status === "planned" || status === "active",
        ),
      },
      startDate: {
        lte: dayRange.end,
      },
      OR: [
        {
          endDate: null,
        },
        {
          endDate: {
            gte: dayRange.start,
          },
        },
      ],
    };
  }

  private buildAvailabilityOverlapWhere(dayRange: { start: Date; end: Date }) {
    return {
      startDate: {
        lte: dayRange.end,
      },
      OR: [
        {
          endDate: null,
        },
        {
          endDate: {
            gte: dayRange.start,
          },
        },
      ],
    };
  }

  private getBusinessDayRange(operationDate: Date): { start: Date; end: Date } {
    const start = new Date(
      operationDate.getFullYear(),
      operationDate.getMonth(),
      operationDate.getDate(),
      0,
      0,
      0,
      0,
    );
    const end = new Date(
      operationDate.getFullYear(),
      operationDate.getMonth(),
      operationDate.getDate(),
      23,
      59,
      59,
      999,
    );

    return { start, end };
  }

  private resolveActiveUnavailableAvailability(
    windows: Array<{
      id: string;
      startDate: Date;
      endDate: Date | null;
      availabilityMode: string;
      availabilityStatus: string;
      comment: string | null;
    }>,
  ): ObjectEmployeeAvailabilityView | null {
    const unavailableWindow = windows.find(
      (windowItem) => windowItem.availabilityStatus === "unavailable",
    );

    if (!unavailableWindow) {
      return null;
    }

    return {
      isUnavailable: true,
      availabilityMode: unavailableWindow.availabilityMode,
      startDate: unavailableWindow.startDate.toISOString(),
      endDate: unavailableWindow.endDate?.toISOString() ?? null,
      comment: unavailableWindow.comment,
    };
  }

  private mapObjectEmployeeOption(params: {
    employeeId: string;
    fullName: string;
    position?: string | null;
    baseDailyRate?: number | null;
    workScheduleCode?: string | null;
    workScheduleCustom?: string | null;
    workTimeText?: string | null;
    isAssignedToObject: boolean;
    ratePolicy?: {
      ratePolicyType: string | null;
      rateOptionId?: string | null;
      ratePolicyBaseAmount: number | null;
      ratePolicyScheduleCode: string | null;
      ratePolicyScheduleCycleStartDate: Date | null;
      ratePolicyRoundingMode: string | null;
      ratePolicyRoundingStep: number | null;
      ratePolicyStandardShiftHours: number | null;
      ratePolicyWorkingDaysInMonth: number | null;
      ratePolicyExcludedHolidayDays: number | null;
      ratePolicyNotes: string | null;
      ratePolicyWeekdays?: string[];
      ratePolicyUpdatedAt: Date | null;
      employee?: {
        baseDailyRate: number | null;
      };
    } | null;
    objectPaymentType?: "monthly" | "daily";
    objectMonthlySalary?: number;
    objectDailyRate?: number;
    objectScheduleCode?: string | null;
    objectScheduleCycleStartDate?: Date | null;
    objectScheduleWeekdays?: string[];
    ratePolicyFallbackAmount?: number;
    availabilityWindows: Array<{
      id: string;
      startDate: Date;
      endDate: Date | null;
      availabilityMode: string;
      availabilityStatus: string;
      comment: string | null;
    }>;
    substitutionsAsPrimary: Array<{
      id: string;
      startDate: Date;
      endDate: Date | null;
      status: string;
      reason: string;
      comment: string | null;
      substituteEmployee: {
        id: string;
        fullName: string;
      };
    }>;
    substitutionsAsReplacement: Array<{
      id: string;
      ratePolicySnapshot?: unknown;
      rateOptionId?: string | null;
      startDate: Date;
      endDate: Date | null;
      status: string;
      reason: string;
      comment: string | null;
      employee: {
        id: string;
        fullName: string;
      };
    }>;
  }): ObjectEmployeeOptionDto {
    const activeAvailability = this.resolveActiveUnavailableAvailability(
      params.availabilityWindows,
    );

    const activeSubstitutions: ObjectEmployeeSubstitutionView[] = [
      ...params.substitutionsAsPrimary.map((item) => ({
        id: item.id,
        role: "primary" as const,
        counterpartEmployeeId: item.substituteEmployee.id,
        counterpartEmployeeName: item.substituteEmployee.fullName,
        startDate: item.startDate.toISOString(),
        endDate: item.endDate?.toISOString() ?? null,
        status: item.status,
        reason: item.reason,
        comment: item.comment,
      })),
      ...params.substitutionsAsReplacement.map((item) => ({
        id: item.id,
        role: "replacement" as const,
        counterpartEmployeeId: item.employee.id,
        counterpartEmployeeName: item.employee.fullName,
        startDate: item.startDate.toISOString(),
        endDate: item.endDate?.toISOString() ?? null,
        status: item.status,
        reason: item.reason,
        comment: item.comment,
      })),
    ].sort((left, right) => (left.startDate < right.startDate ? 1 : -1));
    const ratePolicy =
      parseRatePolicySnapshot(
        params.substitutionsAsReplacement[0]?.ratePolicySnapshot,
      ) ??
      (params.ratePolicy?.ratePolicyUpdatedAt
        ? normalizeRatePolicy(
            params.ratePolicy,
            params.ratePolicyFallbackAmount ??
              params.ratePolicy.employee?.baseDailyRate ??
              0,
          )
        : params.objectPaymentType
          ? buildObjectDefaultRatePolicy({
              paymentType: params.objectPaymentType,
              monthlySalary: params.objectMonthlySalary ?? 0,
              dailyRate: params.objectDailyRate ?? 0,
              scheduleCode: params.ratePolicy?.ratePolicyUpdatedAt
                ? params.ratePolicy.ratePolicyScheduleCode
                : (params.ratePolicy?.ratePolicyScheduleCode ??
                  params.objectScheduleCode ??
                  null),
              scheduleCycleStartDate: params.ratePolicy?.ratePolicyUpdatedAt
                ? params.ratePolicy.ratePolicyScheduleCycleStartDate
                : (params.ratePolicy?.ratePolicyScheduleCycleStartDate ??
                  params.objectScheduleCycleStartDate ??
                  null),
              scheduleWeekdays: params.ratePolicy?.ratePolicyUpdatedAt
                ? (params.ratePolicy.ratePolicyWeekdays ?? [])
                : params.ratePolicy?.ratePolicyWeekdays?.length
                  ? params.ratePolicy.ratePolicyWeekdays
                  : (params.objectScheduleWeekdays ?? []),
            })
          : null);

    return {
      id: params.employeeId,
      fullName: params.fullName,
      position: params.position ?? null,
      baseDailyRate: params.baseDailyRate ?? null,
      workScheduleCode: params.workScheduleCode ?? null,
      workScheduleCustom: params.workScheduleCustom ?? null,
      workTimeText: params.workTimeText ?? null,
      isAssignedToObject: params.isAssignedToObject,
      ratePolicy: ratePolicy
        ? {
            ...ratePolicy,
            scheduleWeekdays: ratePolicy.scheduleWeekdays ?? [],
            scheduleCycleStartDate: ratePolicy.scheduleCycleStartDate ?? null,
            rateOptionId:
              params.substitutionsAsReplacement[0]?.rateOptionId ??
              params.ratePolicy?.rateOptionId ??
              null,
            label: getRatePolicyLabel(ratePolicy),
            updatedAt:
              params.ratePolicy?.ratePolicyUpdatedAt?.toISOString() ?? null,
          }
        : null,
      availability: activeAvailability ?? {
        isUnavailable: false,
        availabilityMode: null,
        startDate: null,
        endDate: null,
        comment: null,
      },
      activeSubstitutions,
    };
  }

  private async runAuthorizedObjectWrite<T>(
    currentUser: CurrentAuthUser,
    objectId: string,
    actionCode: string,
    write: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    const outerContext = objectDelegationContext.getStore();
    const originalGrants = outerContext?.actorUserId === currentUser.id
      ? outerContext.grants.filter((grant) => grant.objectId === objectId)
      : [];
    const sourceIds = [...new Set(originalGrants.map((grant) => grant.substitutionId))].sort();
    const principalIds = [...new Set(originalGrants.map((grant) => grant.principalUserId))].sort();
    const committedUsage = new Map<string, ObjectDelegationGrant>();
    const saved = await this.prisma.$transaction(async (tx) => {
      // Writers take the strongest object lock first; no shared-to-exclusive
      // upgrade when the existing report transaction also locks this row.
      await tx.$queryRaw`SELECT "id" FROM "objects" WHERE "id" = ${objectId} FOR UPDATE`;
      await lockActorAccessRevision(tx, currentUser);
      if (principalIds.length) {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join(principalIds)}) ORDER BY "id" FOR SHARE`);
      }
      if (sourceIds.length) {
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "user_substitutions" WHERE "id" IN (${Prisma.join(sourceIds)}) ORDER BY "id" FOR SHARE`);
        await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "user_substitution_objects" WHERE "objectId" = ${objectId} AND "substitutionId" IN (${Prisma.join(sourceIds)}) ORDER BY "id" FOR SHARE`);
      }
      await tx.$queryRaw`SELECT "id" FROM "object_assignments" WHERE "objectId" = ${objectId} AND "isActive" = true ORDER BY "id" FOR SHARE`;
      const grants = sourceIds.length
        ? (await resolveObjectDelegationGrants(tx, currentUser.id)).filter((grant) =>
            grant.objectId === objectId && sourceIds.includes(grant.substitutionId))
        : [];
      return objectDelegationContext.run({ actorUserId: currentUser.id, grants, used: committedUsage }, async () => {
        await this.assertObjectWritable(currentUser, objectId, actionCode, tx);
        return write(tx);
      });
    });
    if (outerContext?.actorUserId === currentUser.id) {
      for (const [key, grant] of outerContext.used) {
        if (grant.objectId === objectId) outerContext.used.delete(key);
      }
      for (const [key, grant] of committedUsage) outerContext.used.set(key, grant);
    }
    return saved;
  }

  private projectCommittedOperation<T>(
    currentUser: CurrentAuthUser,
    objectId: string,
    readAction: string,
    project: (actor: CurrentAuthUser) => T | Promise<T>,
  ): Promise<T | SavedWithoutAccess> {
    return projectCommittedWrite(this.prisma, currentUser, async () => {
      const subject = await loadAccessSubject(this.prisma, currentUser.id);
      if (!subject?.isActive) throw new ForbiddenException('Доступ к объекту изменился');
      const actor: CurrentAuthUser = {
        ...currentUser, ...subject, isActive: true, roleCode: subject.roleCodes?.[0] ?? '',
        roleCodes: [...(subject.roleCodes ?? [])], permissionCodes: [...(subject.permissionCodes ?? [])],
      };
      const grants = (await resolveObjectDelegationGrants(this.prisma, actor.id))
        .filter((grant) => grant.objectId === objectId);
      // Response reads must not reuse the pre-write delegation snapshot or
      // replace the committed mutation's audit attribution with a new grant.
      return objectDelegationContext.run({ actorUserId: actor.id, grants, used: new Map() }, async () => {
        await this.assertObjectVisible(actor, objectId, false, readAction);
        return project(actor);
      });
    });
  }

  private async assertObjectVisible(
    currentUser: CurrentAuthUser,
    objectId: string,
    ownScopeOnly = false,
    actionCode = "objects.read",
    legacyOverride?:
      | boolean
      | ((context: AccessContext) => boolean | undefined),
    database: Pick<Prisma.TransactionClient, 'object'> = this.prisma,
  ): Promise<void> {
    const object = await database.object.findFirst({
      where: {
        id: objectId,
        deletedAt: null,
      },
      select: {
        id: true,
        createdByUserId: true,
        assignments: {
          where: {
            isActive: true,
          },
          select: {
            userId: true,
            isActive: true,
          },
        },
      },
    });

    if (!object) {
      throw new NotFoundException("Object not found");
    }

    const override =
      typeof legacyOverride === "function"
        ? legacyOverride(objectPolicyContext(object))
        : legacyOverride;
    if (
      !decideAccess(
        currentUser,
        actionCode,
        override ??
          (canViewObjectByScope({
            currentUserId: currentUser.id,
            roleCodes: this.getRoleCodes(currentUser),
            ownScopeOnly: true,
            object,
          }) ||
            (!ownScopeOnly &&
              getAccessAction(actionCode)?.delegation === "object_only" &&
              hasDelegatedObjectAction(
                currentUser.id,
                object.id,
                actionCode === "objects.read" ? "view" : "operate",
                true,
                actionCode,
                objectPolicyContext(object),
              ))),
        {
          ...objectPolicyContext(object),
          ...(actionCode !== "objects.read"
            ? {
                parents: [
                  {
                    actionCode: "objects.read",
                    context: objectPolicyContext(object),
                  },
                ],
              }
            : {}),
        },
      )
    ) {
      throw new ForbiddenException("Access to object operations denied");
    }
  }

  private async assertReportsReadable(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<void> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      false,
      "objects.reports.read",
      // An extension deny removes only this branch, not ordinary object access.
      (context) =>
        decideAccess(
          currentUser,
          "objects.hr_reports_view",
          currentUser.permissionCodes?.includes("objects.hr_reports_view") ===
            true,
          context,
        )
          ? true
          : undefined,
    );
  }

  private async canViewCompensationRatesOnObject(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<boolean> {
    const object = await this.prisma.object.findFirst({
      where: { id: objectId, deletedAt: null },
      select: {
        id: true,
        createdByUserId: true,
        assignments: {
          where: { isActive: true },
          select: { userId: true, isActive: true },
        },
      },
    });
    if (!object) throw new NotFoundException("Object not found");
    return decideAccess(
      currentUser,
      "objects.rates.read",
      canEditObjectDailyRate(this.getRoleCodes(currentUser)) ||
        canViewObjectByScope({
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          ownScopeOnly: true,
          object,
        }),
      objectPolicyContext(object),
    );
  }

  private async assertHrObjectProfileVisible(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<void> {
    const object = await this.prisma.object.findFirst({
      where: { id: objectId, deletedAt: null },
      select: {
        id: true,
        createdByUserId: true,
        assignments: {
          where: { isActive: true },
          select: { userId: true, isActive: true },
        },
      },
    });
    if (!object) throw new NotFoundException("Object not found");
    if (
      !decideAccess(
        currentUser,
        "objects.staffing.read",
        canViewObjectBasicProfile({
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: currentUser.permissionCodes,
          ownScopeOnly: true,
          object,
        }),
        {
          ...objectPolicyContext(object),
          parents: [{ actionCode: "objects.read", context: objectPolicyContext(object) }],
        },
      )
    ) {
      throw new ForbiddenException("Нет доступа к составу команды объекта");
    }
  }

  private async assertEmployeeAssignmentWritable(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<void> {
    await this.assertHrObjectProfileVisible(currentUser, objectId);
    await this.assertObjectVisible(
      currentUser,
      objectId,
      true,
      "objects.staffing.manage",
      canManageEmployeeAssignments(currentUser.permissionCodes ?? []),
    );
  }

  private async assertObjectWritable(
    currentUser: CurrentAuthUser,
    objectId: string,
    actionCode = "objects.update",
    database: Pick<Prisma.TransactionClient, 'object'> = this.prisma,
  ): Promise<void> {
    await this.assertObjectVisible(currentUser, objectId, false, actionCode, undefined, database);
  }

  private async assertRatePolicyWritable(
    currentUser: CurrentAuthUser,
    objectId: string,
  ): Promise<void> {
    await this.assertObjectVisible(
      currentUser,
      objectId,
      true,
      "objects.rates.manage",
      canEditObjectDailyRate(this.getRoleCodes(currentUser)),
    );
  }

  private mapCompensationRate(item: {
    id: string;
    objectId: string;
    name: string;
    category: string;
    ratePolicyType: string;
    baseAmount: number;
    scheduleCode: string | null;
    scheduleCycleStartDate: Date | null;
    scheduleWeekdays: string[];
    standardShiftHours: number;
    notes: string | null;
    isActive: boolean;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    updatedAt: Date;
  }): ObjectCompensationRateResponseDto {
    return {
      id: item.id,
      objectId: item.objectId,
      name: item.name,
      category: item.category as "standard" | "substitution",
      ratePolicyType: item.ratePolicyType as "daily_rate" | "monthly_fixed",
      baseAmount: item.baseAmount,
      scheduleCode: item.scheduleCode,
      scheduleWeekdays: item.scheduleWeekdays,
      scheduleCycleStartDate:
        item.scheduleCycleStartDate?.toISOString().slice(0, 10) ?? null,
      standardShiftHours: item.standardShiftHours,
      notes: item.notes,
      isActive: item.isActive,
      effectiveFrom: item.effectiveFrom.toISOString(),
      effectiveTo: item.effectiveTo?.toISOString() ?? null,
      updatedAt: item.updatedAt.toISOString(),
    };
  }

  private async assertAttendanceRateOverrideWritable(
    currentUser: CurrentAuthUser,
  ): Promise<void> {
    if (!canOverrideObjectAttendanceRate(this.getRoleCodes(currentUser))) {
      throw new ForbiddenException("Attendance rate override denied");
    }
  }

  private getRoleCodes(currentUser: CurrentAuthUser): string[] {
    if (currentUser.roleCodes && currentUser.roleCodes.length > 0) {
      return currentUser.roleCodes;
    }

    return currentUser.roleCode ? [currentUser.roleCode] : [];
  }

  private mapArrivalPhoto(
    item: {
      id: string;
      objectId: string;
      operationDate: Date;
      photoUrl: string | null;
      photoType: string | null;
      comment: string | null;
      createdAt: Date;
      updatedAt: Date;
      createdBy: {
        id: string;
        login: string;
        fullName: string;
      };
    },
    attachments: FileResponseDto[],
  ): ObjectArrivalPhotoResponseDto {
    return {
      id: item.id,
      objectId: item.objectId,
      operationDate: item.operationDate.toISOString(),
      photoUrl: item.photoUrl,
      photoType: item.photoType,
      comment: item.comment,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      createdBy: {
        id: item.createdBy.id,
        login: item.createdBy.login,
        fullName: item.createdBy.fullName,
      },
      attachments,
    };
  }

  private mapDailyReport(
    item: {
      revision: number;
      submittedRevision: number;
      id: string;
      objectId: string;
      reportDate: Date;
      content: string;
      createdAt: Date;
      updatedAt: Date;
      updatedBy: {
        id: string;
        login: string;
        fullName: string;
      };
    },
    attachments: ObjectDailyReportAttachmentResponseDto[],
    canEditAttachments: boolean,
  ): ObjectDailyReportResponseDto {
    return {
      revision: item.revision,
      submittedRevision: item.submittedRevision,
      publicationState:
        item.submittedRevision === 0
          ? "draft"
          : item.revision === item.submittedRevision
            ? "submitted"
            : "draft_after_submission",
      capabilities: { editAttachments: canEditAttachments },
      id: item.id,
      objectId: item.objectId,
      reportDate: item.reportDate.toISOString(),
      content: item.content,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      updatedBy: {
        id: item.updatedBy.id,
        login: item.updatedBy.login,
        fullName: item.updatedBy.fullName,
      },
      attachments,
    };
  }

  private mapComment(
    item: {
      id: string;
      objectId: string;
      content: string;
      commentType: string;
      createdAt: Date;
      updatedAt: Date;
      createdBy: {
        id: string;
        login: string;
        fullName: string;
      };
    },
    attachments: FileResponseDto[],
  ): ObjectCommentResponseDto {
    return {
      id: item.id,
      objectId: item.objectId,
      content: item.content,
      commentType: item.commentType,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      createdBy: {
        id: item.createdBy.id,
        login: item.createdBy.login,
        fullName: item.createdBy.fullName,
      },
      attachments,
    };
  }

  private async listAttachmentsByEntityIds(
    entityType: string,
    entityIds: string[],
  ): Promise<Map<string, FileResponseDto[]>> {
    const map = new Map<string, FileResponseDto[]>();

    if (entityIds.length === 0) {
      return map;
    }

    const rows = await this.prisma.fileAttachment.findMany({
      where: {
        entityType,
        entityId: {
          in: entityIds,
        },
        file: {
          deletedAt: null,
        },
      },
      include: {
        file: {
          include: {
            attachments: {
              orderBy: {
                createdAt: "asc",
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    for (const row of rows) {
      const items = map.get(row.entityId) ?? [];
      items.push(this.mapFile(row.file as StoredFileView));
      map.set(row.entityId, items);
    }

    return map;
  }

  private async listDailyReportAttachmentsByEntityIds(
    reportIds: string[],
  ): Promise<Map<string, ObjectDailyReportAttachmentResponseDto[]>> {
    const map = new Map<string, ObjectDailyReportAttachmentResponseDto[]>();
    if (reportIds.length === 0) return map;

    const rows = await this.prisma.fileAttachment.findMany({
      where: {
        entityType: "object_daily_report",
        entityId: { in: reportIds },
        file: { deletedAt: null },
      },
      include: {
        file: { include: { attachments: { orderBy: { createdAt: "asc" } } } },
      },
      orderBy: { createdAt: "asc" },
    });

    for (const row of rows) {
      const items = map.get(row.entityId) ?? [];
      items.push({
        ...this.mapFile(row.file as StoredFileView),
        attachmentId: row.id,
      });
      map.set(row.entityId, items);
    }
    return map;
  }

  private async canEditDailyReportAttachments(
    currentUser: CurrentAuthUser,
    reportId: string,
  ): Promise<boolean> {
    try {
      const report = await this.prisma.objectDailyReport.findUnique({
        where: { id: reportId },
        select: { objectId: true },
      });
      if (!report) return false;
      await this.assertObjectVisible(
        currentUser,
        report.objectId,
        false,
        "objects.reports.attachments.correct",
      );
      await this.filesService.assertDailyReportWritable(currentUser, reportId);
      return true;
    } catch {
      return false;
    }
  }

  private mapFile(file: StoredFileView): FileResponseDto {
    return {
      id: file.id,
      bucket: file.bucket,
      objectKey: file.objectKey,
      originalName: file.originalName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      uploadedByUserId: file.uploadedByUserId,
      createdAt: file.createdAt.toISOString(),
      url: `/api/v1/files/${file.id}/content`,
      attachments: file.attachments.map((attachment) => ({
        id: attachment.id,
        entityType: attachment.entityType,
        entityId: attachment.entityId,
        fieldCode: attachment.fieldCode,
        uploadedByUserId: attachment.uploadedByUserId,
        createdAt: attachment.createdAt.toISOString(),
      })),
    };
  }

  private parseBusinessDate(rawDate: string): Date {
    const parts = rawDate.split("-");

    if (parts.length !== 3) {
      throw new BadRequestException("Invalid operationDate format");
    }

    const [yearRaw, monthRaw, dayRaw] = parts;
    const year = Number(yearRaw);
    const month = Number(monthRaw);
    const day = Number(dayRaw);

    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      !Number.isInteger(day)
    ) {
      throw new BadRequestException("Invalid operationDate numeric values");
    }

    if (month < 1 || month > 12) {
      throw new BadRequestException("Invalid operationDate month");
    }

    if (day < 1 || day > 31) {
      throw new BadRequestException("Invalid operationDate day");
    }

    const parsed = new Date(year, month - 1, day);

    if (
      parsed.getFullYear() !== year ||
      parsed.getMonth() !== month - 1 ||
      parsed.getDate() !== day
    ) {
      throw new BadRequestException("Invalid operationDate calendar value");
    }

    return parsed;
  }
}
