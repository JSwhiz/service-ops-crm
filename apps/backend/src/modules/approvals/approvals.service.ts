import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { lockActorAccessRevision } from "../../common/access/lock-actor-access-revision";
import { projectCommittedWrite, type SavedWithoutAccess } from "../../common/access/project-committed-write";
import type {
  AccessContext,
  AccessSubject,
} from "../users-access/types/access-policy.type";
import { decideAccess } from "../users-access/utils/access-policy.util";

import { AccountabilityService } from "../accountability/accountability.service";
import { AuditService } from "../audit/audit.service";
import { EquipmentService } from "../equipment/equipment.service";
import { InventoryService } from "../inventory/inventory.service";
import { ObjectsService } from "../objects/objects.service";
import { OneTimeManagerAvailabilityService } from "../one-time-orders/one-time-manager-availability.service";
import { PrismaService } from "../prisma/prisma.service";
import { TasksService } from "../tasks/tasks.service";
import { TimesheetsService } from "../timesheets/timesheets.service";
import { ObjectSchedulingService } from "../object-scheduling/object-scheduling.service";
import { ObjectOperationsService } from "../object-operations/object-operations.service";
import { LEADERSHIP_OBJECT_ROLE_CODES } from "../objects/utils/object-access.util";

import {
  ACCOUNTABILITY_CLOSURE_CONFIRMATION_TYPE,
  ApprovalType,
  EQUIPMENT_WRITEOFF_CONFIRMATION_TYPE,
  INVENTORY_EXCEPTION_CONFIRMATION_TYPE,
  INVENTORY_WRITEOFF_CONFIRMATION_TYPE,
  MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE,
  ONE_TIME_MANAGER_AVAILABILITY_APPROVAL_TYPE,
  OBJECT_CHANGE_CONFIRMATION_TYPE,
  TASK_RESULT_CONFIRMATION_TYPE,
} from "./constants/approval.constants";
import { ApprovalRequestResponseDto } from "./dto/approval-request-response.dto";
import { ApprovalRequestListResponseDto } from "./dto/approval-request-list-response.dto";
import { ListApprovalRequestsQueryDto } from "./dto/list-approval-requests-query.dto";
import {
  ApproveApprovalRequestDto,
  CancelApprovalRequestDto,
  RejectApprovalRequestDto,
} from "./dto/resolve-approval-request.dto";
import { canResolveApprovalType } from "./utils/approval-capabilities.util";
import {
  approvalReadVisibilityWhere,
  approvalSourceReadContext,
  type ApprovalReadReference,
} from "./utils/approval-read-access.util";

interface CurrentAuthUser extends AccessSubject {
  id: string;
  login: string;
  fullName: string;
  roleCode: string;
  roleCodes?: string[];
  permissionCodes?: string[];
  isActive: boolean;
}

type ApprovalRequestRecord = {
  id: string;
  approvalType: string;
  sourceEntityType: string;
  sourceEntityId: string;
  status: string;
  createdByUserId: string;
  resolvedByUserId: string | null;
  cancelledByUserId: string | null;
  decisionComment: string | null;
  payloadSnapshot: Prisma.JsonValue;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  cancelledAt: Date | null;
  createdBy: {
    id: string;
    login: string;
    fullName: string;
  };
  resolvedBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
  cancelledBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
};

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly tasksService: TasksService,
    private readonly inventoryService: InventoryService,
    private readonly equipmentService: EquipmentService,
    private readonly objectsService: ObjectsService,
    private readonly timesheetsService: TimesheetsService,
    private readonly accountabilityService: AccountabilityService,
    private readonly oneTimeManagerAvailabilityService: OneTimeManagerAvailabilityService,
    private readonly scheduling: ObjectSchedulingService,
    private readonly objectOperations: ObjectOperationsService,
  ) {}

  async listRequests(
    currentUser: CurrentAuthUser,
    query: ListApprovalRequestsQueryDto & {
      page?: undefined;
      limit?: undefined;
    },
  ): Promise<ApprovalRequestResponseDto[]>;
  async listRequests(
    currentUser: CurrentAuthUser,
    query: ListApprovalRequestsQueryDto & { page: number },
  ): Promise<ApprovalRequestListResponseDto>;
  async listRequests(
    currentUser: CurrentAuthUser,
    query: ListApprovalRequestsQueryDto,
  ): Promise<ApprovalRequestResponseDto[] | ApprovalRequestListResponseDto>;
  async listRequests(
    currentUser: CurrentAuthUser,
    query: ListApprovalRequestsQueryDto,
  ): Promise<ApprovalRequestResponseDto[] | ApprovalRequestListResponseDto> {
    const where: Prisma.ApprovalRequestWhereInput = {
      ...(await this.buildVisibilityWhere(currentUser)),
      ...(query.status ? { status: query.status } : {}),
      ...(query.approvalType ? { approvalType: query.approvalType } : {}),
      ...(query.sourceEntityType
        ? { sourceEntityType: query.sourceEntityType }
        : {}),
      ...(query.sourceEntityId ? { sourceEntityId: query.sourceEntityId } : {}),
      ...this.buildDateRangeWhere(query),
    };
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const shouldPaginate =
      query.page !== undefined || query.limit !== undefined;

    if (query.search || query.decision === "mine") {
      // Apply visibility and structured filters in the database first. Search
      // then runs over the complete authorized queue before pagination, never
      // over only the current page.
      const requests = (await this.prisma.approvalRequest.findMany({
        where,
        include: this.approvalInclude(),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })) as ApprovalRequestRecord[];
      const normalizedSearch = query.search?.toLocaleLowerCase("ru");
      const matching = (
        await Promise.all(
          requests.map((request) => this.mapRequest(request, currentUser)),
        )
      ).filter((request) => {
        if (query.decision === "mine" && !request.capabilities.canApprove && !request.capabilities.canReject) {
          return false;
        }
        return !normalizedSearch || this.matchesSearch(request, normalizedSearch);
      });

      if (!shouldPaginate) return matching;

      const start = (page - 1) * limit;
      return {
        items: matching.slice(start, start + limit),
        page,
        limit,
        total: matching.length,
        totalPages:
          matching.length === 0 ? 0 : Math.ceil(matching.length / limit),
      };
    }

    if (!shouldPaginate) {
      const requests = (await this.prisma.approvalRequest.findMany({
        where,
        include: this.approvalInclude(),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })) as ApprovalRequestRecord[];

      return Promise.all(
        requests.map((request) => this.mapRequest(request, currentUser)),
      );
    }

    const [total, requests] = await this.prisma.$transaction([
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        include: this.approvalInclude(),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      }),
    ]);

    return {
      items: await Promise.all(
        (requests as ApprovalRequestRecord[]).map((request) =>
          this.mapRequest(request, currentUser),
        ),
      ),
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  async getRequestById(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<ApprovalRequestResponseDto> {
    const request = (await this.prisma.approvalRequest.findFirst({
      where: {
        AND: [
          { id },
          await approvalReadVisibilityWhere(this.prisma, currentUser, [id]),
        ],
      },
      include: this.approvalInclude(),
    })) as ApprovalRequestRecord | null;

    if (!request) {
      throw new NotFoundException("Approval request not found");
    }

    return this.mapRequest(request, currentUser);
  }

  async approveRequest(
    currentUser: CurrentAuthUser,
    requestId: string,
    payload: ApproveApprovalRequestDto,
  ): Promise<ApprovalRequestResponseDto | SavedWithoutAccess> {
    const comment = payload.comment?.trim() || null;

    const approved = await this.prisma.$transaction(async (tx) => {
      const request = await this.loadRequestForUpdate(tx, requestId);
      this.assertCanApprove(currentUser, request);
      await this.assertRequestPolicy(
        currentUser,
        request,
        this.resolveAction(request),
        tx,
      );
      await lockActorAccessRevision(tx, currentUser);
      await this.applyApprovalBusinessEffect(tx, request, currentUser, comment);

      const updated = (await tx.approvalRequest.update({
        where: {
          id: requestId,
        },
        data: {
          status: "approved",
          resolvedByUserId: currentUser.id,
          resolvedAt: new Date(),
          decisionComment: comment,
        },
        include: this.approvalInclude(),
      })) as ApprovalRequestRecord;
      await this.writeApprovalAuditEvent(
        tx,
        updated,
        currentUser.id,
        "approved",
      );
      return updated;
    });

    if (approved.approvalType === OBJECT_CHANGE_CONFIRMATION_TYPE) {
      const payloadSnapshot = this.normalizePayloadSnapshot(
        approved.payloadSnapshot,
      );
      await this.auditService.writeObjectAuditLog({
        objectId: approved.sourceEntityId,
        actorUserId: currentUser.id,
        actionCode: "object.status_changed",
        payload: {
          oldStatus: this.getStringPayloadValue(
            payloadSnapshot,
            "currentStatus",
          ),
          newStatus: this.getStringPayloadValue(
            payloadSnapshot,
            "requestedStatus",
          ),
          approvalRequestId: approved.id,
        },
      });
    }

    return projectCommittedWrite(this.prisma, currentUser, () =>
      this.getRequestById(currentUser, approved.id),
    );
  }

  async rejectRequest(
    currentUser: CurrentAuthUser,
    requestId: string,
    payload: RejectApprovalRequestDto,
  ): Promise<ApprovalRequestResponseDto | SavedWithoutAccess> {
    const comment = payload.comment.trim();

    if (!comment) {
      throw new BadRequestException("Reject comment is required");
    }

    const rejected = await this.prisma.$transaction(async (tx) => {
      const request = await this.loadRequestForUpdate(tx, requestId);
      this.assertCanReject(currentUser, request);
      await this.assertRequestPolicy(
        currentUser,
        request,
        this.resolveAction(request),
        tx,
      );
      await lockActorAccessRevision(tx, currentUser);
      await this.applyRejectionBusinessEffect(
        tx,
        request,
        currentUser,
        comment,
      );

      const updated = (await tx.approvalRequest.update({
        where: {
          id: requestId,
        },
        data: {
          status: "rejected",
          resolvedByUserId: currentUser.id,
          resolvedAt: new Date(),
          decisionComment: comment,
        },
        include: this.approvalInclude(),
      })) as ApprovalRequestRecord;
      await this.writeApprovalAuditEvent(
        tx,
        updated,
        currentUser.id,
        "rejected",
      );
      return updated;
    });

    return projectCommittedWrite(this.prisma, currentUser, () =>
      this.getRequestById(currentUser, rejected.id),
    );
  }

  async cancelRequest(
    currentUser: CurrentAuthUser,
    requestId: string,
    payload: CancelApprovalRequestDto,
  ): Promise<ApprovalRequestResponseDto | SavedWithoutAccess> {
    const comment = payload.comment?.trim() || null;

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const request = await this.loadRequestForUpdate(tx, requestId);
      this.assertCanCancel(currentUser, request);
      await this.assertRequestPolicy(currentUser, request, "approvals.cancel", tx);
      await lockActorAccessRevision(tx, currentUser);
      await this.applyCancellationBusinessEffect(
        tx,
        request,
        currentUser,
        comment,
      );

      const updated = (await tx.approvalRequest.update({
        where: {
          id: requestId,
        },
        data: {
          status: "cancelled",
          cancelledByUserId: currentUser.id,
          cancelledAt: new Date(),
          decisionComment: comment,
        },
        include: this.approvalInclude(),
      })) as ApprovalRequestRecord;
      await this.writeApprovalAuditEvent(
        tx,
        updated,
        currentUser.id,
        "cancelled",
      );
      return updated;
    });

    return projectCommittedWrite(this.prisma, currentUser, () =>
      this.getRequestById(currentUser, cancelled.id),
    );
  }

  private requestContext(
    request: ApprovalReadReference,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<AccessContext> {
    return approvalSourceReadContext(database, request);
  }
  private resolveAction(request: { approvalType: string }) {
    if (request.approvalType === "task_result_confirmation")
      return "approvals.resolve_task_result";
    if (request.approvalType.startsWith("inventory_"))
      return "approvals.resolve_inventory_exception";
    if (request.approvalType === "accountability_closure_confirmation")
      return "approvals.resolve_accountability";
    if (
      request.approvalType === "manual_timesheet_exception_confirmation" ||
      request.approvalType === "object_compensation_confirmation"
    )
      return "approvals.resolve_timesheet";
    if (request.approvalType === "one_time_manager_availability")
      return "one_time_order_calendar.availability.approve";
    return "approvals.resolve_object_change";
  }
  private async assertRequestPolicy(
    user: CurrentAuthUser,
    request: ApprovalRequestRecord,
    actionCode: string,
    database: Prisma.TransactionClient = this.prisma,
  ) {
    const context = await this.requestContext(request, database);
    // The legacy resolver was already checked; policy may narrow it, never replace independent approval.
    if (
      !decideAccess(user, "approvals.read", true, context) ||
      !decideAccess(
        user,
        actionCode,
        true,
        this.resolutionContext(actionCode, context),
      )
    )
      throw new ForbiddenException("Approval policy access denied");
  }
  private resolutionContext(
    actionCode: string,
    context: AccessContext,
  ): AccessContext {
    // Calendar actions select the target User, not the approval record UUID.
    if (actionCode === "one_time_order_calendar.availability.approve") {
      const calendar = context.parents?.find(
        (parent) => parent.actionCode === "one_time_order_calendar.read",
      );
      if (calendar?.context)
        return {
          ...calendar.context,
          parents: [{ actionCode: "approvals.read", context }],
        };
    }
    return context;
  }
  private async buildVisibilityWhere(
    user: CurrentAuthUser,
  ): Promise<Prisma.ApprovalRequestWhereInput> {
    return approvalReadVisibilityWhere(this.prisma, user);
  }

  private buildDateRangeWhere(
    query: ListApprovalRequestsQueryDto,
  ): Prisma.ApprovalRequestWhereInput {
    const createdAt: Prisma.DateTimeFilter = {};

    if (query.dateFrom) {
      const dateFrom = new Date(query.dateFrom);

      if (!Number.isNaN(dateFrom.getTime())) {
        createdAt.gte = dateFrom;
      }
    }

    if (query.dateTo) {
      const dateTo = new Date(query.dateTo);

      if (!Number.isNaN(dateTo.getTime())) {
        dateTo.setUTCDate(dateTo.getUTCDate() + 1);
        createdAt.lt = dateTo;
      }
    }

    return Object.keys(createdAt).length > 0 ? { createdAt } : {};
  }

  private matchesSearch(
    request: ApprovalRequestResponseDto,
    normalizedSearch: string,
  ): boolean {
    const statusLabels: Record<string, string> = {
      pending: "ожидает решения",
      approved: "подтверждено",
      rejected: "отклонено",
      cancelled: "отменено",
    };
    const searchableValues = [
      request.summary.title,
      request.summary.subtitle,
      request.approvalType,
      request.sourceEntityType,
      request.status,
      statusLabels[request.status],
      request.decisionComment,
      request.createdBy.fullName,
      request.createdBy.login,
      this.collectSearchablePayloadText(request.payloadSnapshot),
    ];

    return searchableValues.some((value) =>
      value?.toLocaleLowerCase("ru").includes(normalizedSearch),
    );
  }

  private collectSearchablePayloadText(value: unknown, key = ""): string {
    if (/id$/i.test(key) || /uuid/i.test(key)) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }
    if (Array.isArray(value)) {
      return value
        .map((item) => this.collectSearchablePayloadText(item))
        .join(" ");
    }
    if (value !== null && typeof value === "object") {
      return Object.entries(value as Record<string, unknown>)
        .map(([nestedKey, nestedValue]) =>
          this.collectSearchablePayloadText(nestedValue, nestedKey),
        )
        .join(" ");
    }
    return "";
  }

  private approvalInclude() {
    return {
      createdBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
      resolvedBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
      cancelledBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
    } as const;
  }

  private async loadRequestForUpdate(
    tx: Prisma.TransactionClient,
    requestId: string,
  ): Promise<ApprovalRequestRecord> {
    // Match direct source writes by locking the domain row before its approval.
    // Reviewer, creator, policy and unsupported-flow guards remain below.
    const reference = await tx.approvalRequest.findUnique({ where: { id: requestId }, select: {
      approvalType: true, sourceEntityType: true, sourceEntityId: true,
    } });
    const inventoryException = reference?.approvalType === INVENTORY_EXCEPTION_CONFIRMATION_TYPE &&
      reference.sourceEntityType === 'inventory_movement';
    const taskResult = reference?.approvalType === TASK_RESULT_CONFIRMATION_TYPE &&
      reference.sourceEntityType === 'task';
    if (inventoryException) await this.inventoryService.lockInventoryExceptionSource(tx, reference.sourceEntityId);
    if (taskResult) {
      await tx.$queryRaw`SELECT "id" FROM "tasks" WHERE "id" = ${reference.sourceEntityId} FOR UPDATE`;
    }
    await tx.$queryRaw`
      SELECT "id"
      FROM "approval_requests"
      WHERE "id" = ${requestId}
      FOR UPDATE
    `;
    const request = (await tx.approvalRequest.findUnique({
      where: {
        id: requestId,
      },
      include: this.approvalInclude(),
    })) as ApprovalRequestRecord | null;

    if (!request) {
      throw new NotFoundException("Approval request not found");
    }

    if ((inventoryException || taskResult) && (request.approvalType !== reference.approvalType ||
      request.sourceEntityType !== reference.sourceEntityType || request.sourceEntityId !== reference.sourceEntityId)) {
      throw new ConflictException("Approval source changed");
    }

    if (request.status !== "pending") {
      throw new ConflictException(
        "Only pending approval request can be resolved",
      );
    }

    return request;
  }

  private async writeApprovalAuditEvent(
    tx: Prisma.TransactionClient,
    request: ApprovalRequestRecord,
    actorUserId: string,
    action: "approved" | "rejected" | "cancelled",
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        entityType: "approval_request",
        entityId: request.id,
        actorUserId,
        action: `approval.request.${action}`,
        newValues: {
          approvalType: request.approvalType,
          sourceEntityType: request.sourceEntityType,
          sourceEntityId: request.sourceEntityId,
          decisionComment: request.decisionComment,
        },
      },
    });
  }

  private assertCanApprove(
    currentUser: CurrentAuthUser,
    request: ApprovalRequestRecord,
  ): void {
    if (request.approvalType === INVENTORY_EXCEPTION_CONFIRMATION_TYPE && request.createdByUserId === currentUser.id) {
      throw new ForbiddenException("Собственную заявку подтверждает другой пользователь");
    }
    if (
      request.approvalType === "object_compensation_confirmation" ||
      (request.approvalType === MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE &&
        this.normalizePayloadSnapshot(request.payloadSnapshot)
          .independentLeadershipRequired === true)
    ) {
      if (
        !currentUser.isActive ||
        request.createdByUserId === currentUser.id ||
        !this.getRoleCodes(currentUser).some((role) =>
          (LEADERSHIP_OBJECT_ROLE_CODES as readonly string[]).includes(role),
        )
      )
        throw new ForbiddenException(
          "Прошлое начисление подтверждает другой активный пользователь руководящего круга",
        );
      return;
    }
    if (
      !canResolveApprovalType({
        approvalType: request.approvalType as ApprovalType,
        roleCodes: this.getRoleCodes(currentUser),
        permissionCodes: this.getPermissionCodes(currentUser),
      })
    ) {
      throw new ForbiddenException("Approval resolve access denied");
    }
  }

  private assertCanReject(
    currentUser: CurrentAuthUser,
    request: ApprovalRequestRecord,
  ): void {
    this.assertCanApprove(currentUser, request);

    if (request.approvalType === INVENTORY_EXCEPTION_CONFIRMATION_TYPE) {
      throw new ForbiddenException(
        "Inventory exception reject flow is not available in this MVP pass",
      );
    }
  }

  private assertCanCancel(
    currentUser: CurrentAuthUser,
    request: ApprovalRequestRecord,
  ): void {
    if (
      ![
        "object_compensation_confirmation",
        TASK_RESULT_CONFIRMATION_TYPE,
        OBJECT_CHANGE_CONFIRMATION_TYPE,
        MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE,
        INVENTORY_WRITEOFF_CONFIRMATION_TYPE,
        EQUIPMENT_WRITEOFF_CONFIRMATION_TYPE,
        ONE_TIME_MANAGER_AVAILABILITY_APPROVAL_TYPE,
      ].includes(request.approvalType as ApprovalType) ||
      request.createdByUserId !== currentUser.id
    ) {
      throw new ForbiddenException("Approval cancellation denied");
    }
  }

  private async applyApprovalBusinessEffect(
    tx: Prisma.TransactionClient,
    request: ApprovalRequestRecord,
    currentUser: CurrentAuthUser,
    comment: string | null,
  ): Promise<void> {
    switch (request.approvalType) {
      case "object_compensation_confirmation":
        if (
          (
            await tx.objectCompensationAdjustment.findUniqueOrThrow({
              where: { id: request.sourceEntityId },
            })
          ).kind === "legacy_attendance"
        ) {
          await this.objectOperations.applyAttendanceFinancialDecision(
            tx,
            currentUser,
            request.sourceEntityId,
          );
          return;
        }
        await this.scheduling.applyFinancialDecision(
          tx,
          currentUser,
          request.sourceEntityId,
          "approve",
        );
        return;
      case TASK_RESULT_CONFIRMATION_TYPE:
        await this.tasksService.applyTaskResultApprovalDecision(tx, {
          taskId: request.sourceEntityId,
          decision: "approve",
          actorUserId: currentUser.id,
        });
        return;
      case INVENTORY_EXCEPTION_CONFIRMATION_TYPE:
        await this.inventoryService.applyInventoryExceptionApprovalDecision(
          tx,
          {
            movementId: request.sourceEntityId,
            actorUserId: currentUser.id,
          },
        );
        return;
      case INVENTORY_WRITEOFF_CONFIRMATION_TYPE:
        await this.inventoryService.applyInventoryWriteoffApprovalDecision(tx, {
          movementId: request.sourceEntityId,
          actorUserId: currentUser.id,
        });
        return;
      case EQUIPMENT_WRITEOFF_CONFIRMATION_TYPE:
        await this.equipmentService.applyEquipmentWriteoffApprovalDecision(tx, {
          movementId: request.sourceEntityId,
          actorUserId: currentUser.id,
        });
        return;
      case OBJECT_CHANGE_CONFIRMATION_TYPE: {
        const payloadSnapshot = this.normalizePayloadSnapshot(
          request.payloadSnapshot,
        );
        await this.objectsService.applyObjectStatusChangeApprovalDecision(tx, {
          objectId: request.sourceEntityId,
          actorUserId: currentUser.id,
          expectedCurrentStatus: this.getRequiredStringPayloadValue(
            payloadSnapshot,
            "currentStatus",
          ),
          nextStatus: this.getRequiredStringPayloadValue(
            payloadSnapshot,
            "requestedStatus",
          ),
        });
        return;
      }
      case ACCOUNTABILITY_CLOSURE_CONFIRMATION_TYPE:
        await this.accountabilityService.applyClosureApprovalDecision(tx, {
          closureId: request.sourceEntityId,
          decision: "approve",
          actorUserId: currentUser.id,
        });
        return;
      case MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE:
        await this.timesheetsService.applyManualExceptionApprovalDecision(tx, {
          exceptionId: request.sourceEntityId,
          decision: "approve",
          actorUserId: currentUser.id,
        });
        return;
      case ONE_TIME_MANAGER_AVAILABILITY_APPROVAL_TYPE:
        await this.oneTimeManagerAvailabilityService.applyApprovalDecision(tx, {
          availabilityId: request.sourceEntityId,
          decision: "approve",
          actorUserId: currentUser.id,
          comment,
        });
        return;
      default:
        throw new BadRequestException("Approval type is not wired yet");
    }
  }

  private async applyRejectionBusinessEffect(
    tx: Prisma.TransactionClient,
    request: ApprovalRequestRecord,
    currentUser: CurrentAuthUser,
    comment: string,
  ): Promise<void> {
    switch (request.approvalType) {
      case "object_compensation_confirmation":
        await this.scheduling.applyFinancialDecision(
          tx,
          currentUser,
          request.sourceEntityId,
          "reject",
        );
        return;
      case TASK_RESULT_CONFIRMATION_TYPE:
        await this.tasksService.applyTaskResultApprovalDecision(tx, {
          taskId: request.sourceEntityId,
          decision: "reject",
          actorUserId: currentUser.id,
          reason: comment,
        });
        return;
      case ACCOUNTABILITY_CLOSURE_CONFIRMATION_TYPE:
        await this.accountabilityService.applyClosureApprovalDecision(tx, {
          closureId: request.sourceEntityId,
          decision: "reject",
          actorUserId: currentUser.id,
          comment,
        });
        return;
      case INVENTORY_WRITEOFF_CONFIRMATION_TYPE:
        await this.inventoryService.applyInventoryWriteoffRejectionDecision(
          tx,
          {
            movementId: request.sourceEntityId,
            actorUserId: currentUser.id,
            decision: "reject",
          },
        );
        return;
      case EQUIPMENT_WRITEOFF_CONFIRMATION_TYPE:
        await this.equipmentService.applyEquipmentWriteoffRejectionDecision(
          tx,
          {
            movementId: request.sourceEntityId,
            actorUserId: currentUser.id,
            decision: "reject",
          },
        );
        return;
      case OBJECT_CHANGE_CONFIRMATION_TYPE:
        await this.objectsService.assertObjectStatusChangeApprovalStillValid(
          tx,
          {
            objectId: request.sourceEntityId,
          },
        );
        return;
      case MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE:
        await this.timesheetsService.applyManualExceptionApprovalDecision(tx, {
          exceptionId: request.sourceEntityId,
          decision: "reject",
          actorUserId: currentUser.id,
        });
        return;
      case ONE_TIME_MANAGER_AVAILABILITY_APPROVAL_TYPE:
        await this.oneTimeManagerAvailabilityService.applyApprovalDecision(tx, {
          availabilityId: request.sourceEntityId,
          decision: "reject",
          actorUserId: currentUser.id,
          comment,
        });
        return;
      default:
        throw new BadRequestException("Approval reject path is not wired yet");
    }
  }

  private async applyCancellationBusinessEffect(
    tx: Prisma.TransactionClient,
    request: ApprovalRequestRecord,
    currentUser: CurrentAuthUser,
    comment: string | null,
  ): Promise<void> {
    void currentUser;
    void comment;

    switch (request.approvalType) {
      case "object_compensation_confirmation":
        await this.scheduling.applyFinancialDecision(
          tx,
          currentUser,
          request.sourceEntityId,
          "cancel",
        );
        return;
      case TASK_RESULT_CONFIRMATION_TYPE: {
        await this.tasksService.applyTaskResultApprovalDecision(tx, {
          taskId: request.sourceEntityId,
          decision: "cancel",
          actorUserId: currentUser.id,
          reason: comment ?? "Approval request cancelled",
        });
        return;
      }
      case OBJECT_CHANGE_CONFIRMATION_TYPE:
        await this.objectsService.assertObjectStatusChangeApprovalStillValid(
          tx,
          {
            objectId: request.sourceEntityId,
          },
        );
        return;
      case MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE:
        await this.timesheetsService.applyManualExceptionApprovalDecision(tx, {
          exceptionId: request.sourceEntityId,
          decision: "cancel",
          actorUserId: currentUser.id,
        });
        return;
      case INVENTORY_WRITEOFF_CONFIRMATION_TYPE:
        await this.inventoryService.applyInventoryWriteoffRejectionDecision(
          tx,
          {
            movementId: request.sourceEntityId,
            actorUserId: currentUser.id,
            decision: "cancel",
          },
        );
        return;
      case EQUIPMENT_WRITEOFF_CONFIRMATION_TYPE:
        await this.equipmentService.applyEquipmentWriteoffRejectionDecision(
          tx,
          {
            movementId: request.sourceEntityId,
            actorUserId: currentUser.id,
            decision: "cancel",
          },
        );
        return;
      case ONE_TIME_MANAGER_AVAILABILITY_APPROVAL_TYPE:
        await this.oneTimeManagerAvailabilityService.applyApprovalDecision(tx, {
          availabilityId: request.sourceEntityId,
          decision: "cancel",
          actorUserId: currentUser.id,
          comment,
        });
        return;
      default:
        throw new BadRequestException("Approval cancellation is not wired yet");
    }
  }

  private async mapRequest(
    request: ApprovalRequestRecord,
    currentUser: CurrentAuthUser,
  ): Promise<ApprovalRequestResponseDto> {
    const payloadSnapshot = this.normalizePayloadSnapshot(
      request.payloadSnapshot,
    );
    const legacyCanApprove =
      request.status === "pending" &&
      !(request.approvalType === INVENTORY_EXCEPTION_CONFIRMATION_TYPE && request.createdByUserId === currentUser.id) &&
      (request.approvalType === "object_compensation_confirmation" ||
      (request.approvalType === MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE &&
        payloadSnapshot.independentLeadershipRequired === true)
        ? currentUser.isActive &&
          request.createdByUserId !== currentUser.id &&
          this.getRoleCodes(currentUser).some((role) =>
            (LEADERSHIP_OBJECT_ROLE_CODES as readonly string[]).includes(role),
          )
        : canResolveApprovalType({
            approvalType: request.approvalType as ApprovalType,
            roleCodes: this.getRoleCodes(currentUser),
            permissionCodes: this.getPermissionCodes(currentUser),
          }));
    const policyContext = currentUser.accessRules?.length
      ? await this.requestContext(request)
      : {
          resourceType: "approval",
          resourceId: request.id,
          ownerUserId: request.createdByUserId,
        };
    const actionCode = this.resolveAction(request);
    const canRead = decideAccess(
      currentUser,
      "approvals.read",
      true,
      policyContext,
    );
    const financialSourceAllowed = request.approvalType !== 'object_compensation_confirmation' || await this.scheduling.canApplyFinancialDecision(currentUser, request.sourceEntityId);
    const canApprove =
      canRead &&
      financialSourceAllowed &&
      decideAccess(currentUser, actionCode, legacyCanApprove, {
        ...this.resolutionContext(actionCode, policyContext),
        invariantAllowed: legacyCanApprove,
      });
    const canReject =
      canApprove &&
      request.approvalType !== INVENTORY_EXCEPTION_CONFIRMATION_TYPE;
    const legacyCanCancel =
      request.status === "pending" &&
      [
        "object_compensation_confirmation",
        TASK_RESULT_CONFIRMATION_TYPE,
        OBJECT_CHANGE_CONFIRMATION_TYPE,
        MANUAL_TIMESHEET_EXCEPTION_CONFIRMATION_TYPE,
        INVENTORY_WRITEOFF_CONFIRMATION_TYPE,
        EQUIPMENT_WRITEOFF_CONFIRMATION_TYPE,
        ONE_TIME_MANAGER_AVAILABILITY_APPROVAL_TYPE,
      ].includes(request.approvalType as ApprovalType) &&
      request.createdByUserId === currentUser.id;
    const canCancel =
      canRead &&
      financialSourceAllowed &&
      decideAccess(currentUser, "approvals.cancel", legacyCanCancel, {
        ...policyContext,
        invariantAllowed: legacyCanCancel,
      });

    return {
      id: request.id,
      approvalType: request.approvalType,
      sourceEntityType: request.sourceEntityType,
      sourceEntityId: request.sourceEntityId,
      status: request.status,
      decisionComment: request.decisionComment,
      payloadSnapshot,
      createdAt: request.createdAt.toISOString(),
      updatedAt: request.updatedAt.toISOString(),
      resolvedAt: request.resolvedAt?.toISOString() ?? null,
      cancelledAt: request.cancelledAt?.toISOString() ?? null,
      createdBy: request.createdBy,
      resolvedBy: request.resolvedBy,
      cancelledBy: request.cancelledBy,
      summary: {
        title:
          this.getStringPayloadValue(payloadSnapshot, "summaryTitle") ??
          request.approvalType,
        subtitle:
          this.getStringPayloadValue(payloadSnapshot, "summarySubtitle") ??
          null,
      },
      capabilities: {
        canApprove,
        canReject,
        canCancel,
      },
    };
  }

  private normalizePayloadSnapshot(
    payloadSnapshot: Prisma.JsonValue,
  ): Record<string, unknown> {
    if (
      payloadSnapshot !== null &&
      typeof payloadSnapshot === "object" &&
      !Array.isArray(payloadSnapshot)
    ) {
      return payloadSnapshot as Prisma.JsonObject as Record<string, unknown>;
    }

    return {
      value: payloadSnapshot,
    };
  }

  private getStringPayloadValue(
    payloadSnapshot: Record<string, unknown>,
    key: string,
  ): string | null {
    const value = payloadSnapshot[key];
    return typeof value === "string" && value.trim() ? value : null;
  }

  private getRequiredStringPayloadValue(
    payloadSnapshot: Record<string, unknown>,
    key: string,
  ): string {
    const value = this.getStringPayloadValue(payloadSnapshot, key);

    if (!value) {
      throw new BadRequestException(`Approval payload is missing ${key}`);
    }

    return value;
  }

  private getRoleCodes(currentUser: CurrentAuthUser): string[] {
    if (
      Array.isArray(currentUser.roleCodes) &&
      currentUser.roleCodes.length > 0
    ) {
      return currentUser.roleCodes;
    }

    return currentUser.roleCode ? [currentUser.roleCode] : [];
  }

  private getPermissionCodes(currentUser: CurrentAuthUser): string[] {
    return currentUser.permissionCodes ?? [];
  }
}
