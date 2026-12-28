import { createHash } from "node:crypto";
import { lockActorAccessRevision } from "../../common/access/lock-actor-access-revision";
import { projectCommittedWrite, type SavedWithoutAccess } from "../../common/access/project-committed-write";
import { resourceAccessTarget } from '../../common/access/resource-access-context';

import { assertOneTimeOrderAction } from "./utils/one-time-order-access.util";
import { decideAccess, hasModuleDeny } from '../users-access/utils/access-policy.util';
import { canEnterAccessModule } from '../users-access/utils/access-summary.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";

import { AuditHistoryEvent, AuditService } from "../audit/audit.service";
import { AuditHistoryPage, ListAuditHistoryQueryDto } from "../audit/dto/list-audit-history-query.dto";
import {
  ACCOUNTABILITY_CLOSURE_APPROVAL_SOURCE_ENTITY_TYPE,
  ACCOUNTABILITY_CLOSURE_CONFIRMATION_TYPE,
} from "../approvals/constants/approval.constants";
import {
  canCorrectAccountabilityReceipt,
  canReviewAccountability,
} from "../accountability/utils/accountability-access.util";
import { ChatsService } from "../chats/chats.service";
import { EquipmentScopeResponseDto } from "../equipment/dto/equipment-response.dto";
import { EquipmentService } from "../equipment/equipment.service";
import { SafeFileResponseDto } from "../files/dto/safe-file-response.dto";
import { mapSafeFileResponse } from "../files/utils/safe-file-response.mapper";
import { LEADERSHIP_OBJECT_ROLE_CODES } from "../objects/utils/object-access.util";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { TaskResponseDto } from "../tasks/dto/task-response.dto";
import { TasksService } from "../tasks/tasks.service";
import { buildTaskAccessWhere } from "../tasks/utils/task-access.util";
import { taskVisibilityWhere } from "../tasks/utils/task-policy.util";

import { AssignOneTimeOrderManagerDto } from "./dto/assign-one-time-order-manager.dto";
import { ChangeOneTimeOrderStatusDto } from "./dto/change-one-time-order-status.dto";
import { CorrectOneTimeOrderPaymentDto } from "./dto/correct-one-time-order-payment.dto";
import {
  CompleteOneTimeOrderDto,
  OneTimeOrderCompletionPaymentDto,
} from "./dto/complete-one-time-order.dto";
import { CreateOneTimeOrderCommentDto } from "./dto/create-one-time-order-comment.dto";
import { CreateOneTimeOrderPhotoDto } from "./dto/create-one-time-order-photo.dto";
import { CreateOneTimeOrderDto } from "./dto/create-one-time-order.dto";
import { CopyOneTimeOrderDto } from "./dto/copy-one-time-order.dto";
import { CreateOneTimeOrderSpecificationItemDto } from "./dto/create-one-time-order-specification-item.dto";
import { CreateSpecificationItemCommentDto } from "./dto/create-specification-item-comment.dto";
import { ApplyOneTimeOrderSpecificationCatalogDto } from "./dto/apply-one-time-order-specification-catalog.dto";
import { DeleteOneTimeOrderPhotoDto } from "./dto/delete-one-time-order-photo.dto";
import { ListOneTimeOrdersQueryDto } from "./dto/list-one-time-orders-query.dto";
import { ListOneTimeOrderReviewsQueryDto } from "./dto/list-one-time-order-reviews-query.dto";
import { ListOneTimeOrderReferencesQueryDto } from "./dto/list-one-time-order-references-query.dto";
import { OneTimeOrderAuditLogResponseDto } from "./dto/one-time-order-audit-log-response.dto";
import { OneTimeOrderCommentResponseDto } from "./dto/one-time-order-comment-response.dto";
import { OneTimeOrderCompletionResponseDto } from "./dto/one-time-order-completion-response.dto";
import { OneTimeOrderConflictResponseDto } from "./dto/one-time-order-conflict-response.dto";
import { OneTimeOrderDailyReportResponseDto } from "./dto/one-time-order-daily-report-response.dto";
import {
  OneTimeOrderListItemResponseDto,
  OneTimeOrderListResponseDto,
} from "./dto/one-time-order-list-response.dto";
import { OneTimeOrderPhotoResponseDto } from "./dto/one-time-order-photo-response.dto";
import { OneTimeOrderResponseDto } from "./dto/one-time-order-response.dto";
import { OneTimeOrderReviewListResponseDto } from "./dto/one-time-order-review-list-response.dto";
import { OneTimeOrderSpecificationItemResponseDto } from "./dto/one-time-order-specification-item-response.dto";
import { SpecificationItemCommentResponseDto } from "./dto/specification-item-comment-response.dto";
import { ReorderOneTimeOrderSpecificationItemsDto } from "./dto/reorder-one-time-order-specification-items.dto";
import { UpsertOneTimeOrderDailyReportDto } from "./dto/upsert-one-time-order-daily-report.dto";
import { UpdateOneTimeOrderDto } from "./dto/update-one-time-order.dto";
import { UpdateOneTimeOrderReviewDto } from "./dto/update-one-time-order-review.dto";
import { UpdateOneTimeOrderSpecificationItemDto } from "./dto/update-one-time-order-specification-item.dto";
import { OneTimeOrderConflictService } from "./one-time-order-conflict.service";
import {
  loadOrderAttendanceSubmissions,
  orderAttendanceClock,
  orderAttendanceIsDue,
} from "./utils/one-time-order-attendance-signals";
import {
  buildOneTimeOrderCapabilities,
  canOpenLinkedObjectCard,
} from "./utils/one-time-order-capabilities.util";
import {
  formatBusinessDate,
  getOneTimeOrderDurationDays,
  normalizeOneTimeOrderDateRange,
  normalizeOneTimeOrderDateRangePatch,
} from "./utils/one-time-order-date-range.util";
import {
  buildOneTimeOrderAccessWhere,
  canBeOneTimeOrderManager,
  canCreateOneTimeOrder,
  canAccessOneTimeOrders,
  hasOneTimeOrderPermission,
  hasWideOneTimeOrderAccess,
  ONE_TIME_ORDER_MANAGER_ROLE_CODES,
  ONE_TIME_ORDER_REVIEW_EDIT_PERMISSION,
  ONE_TIME_ORDER_REVIEW_VIEW_ALL_PERMISSION,
} from "./utils/one-time-order-access.util";

interface CurrentAuthUser {
  id: string;
  login: string;
  fullName: string;
  roleCode: string;
  roleCodes?: string[];
  permissionCodes?: string[];
  isActive: boolean;
}

interface OneTimeOrderAssignmentView {
  userId: string;
  assignmentRoleCode: string;
  isActive: boolean;
  user: {
    id: string;
    login: string;
    fullName: string;
    isActive: boolean;
    deletedAt: Date | null;
    roles: Array<{
      role: {
        code: string;
      };
    }>;
  };
}

interface OneTimeOrderView {
  id: string;
  title: string;
  executionAddress: string;
  linkedObjectId: string | null;
  status: string;
  description: string | null;
  executionDate: Date | null;
  executionStartDate: Date | null;
  executionEndDate: Date | null;
  contactName: string;
  contactPhone: string | null;
  agreedSum: number | null;
  plannedPaymentMethod: string | null;
  financialNotes: string | null;
  expenseNotes: string | null;
  reviewText: string | null;
  reviewRating: number | null;
  reviewUpdatedAt: Date | null;
  reviewUpdatedByUserId: string | null;
  workCycle: number;
  completedAt: Date | null;
  completedByUserId: string | null;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy: {
    id: string;
    login: string;
    fullName: string;
  };
  reviewUpdatedBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
  completedBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
  linkedObject: {
    id: string;
    name: string;
    createdByUserId: string;
    assignments: Array<{
      userId: string;
      isActive: boolean;
    }>;
  } | null;
  assignments: OneTimeOrderAssignmentView[];
}

interface OneTimeOrderCompletionView {
  id: string;
  oneTimeOrderId: string;
  workCycle: number;
  completedAt: Date | null;
  completedByUserId: string | null;
  completionComment: string | null;
  completionSource: string;
  status: string;
  clientRequestId: string | null;
  payloadFingerprint: string | null;
  createdAt: Date;
  updatedAt: Date;
  completedBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
  payments: OneTimeOrderCompletionPaymentView[];
}

interface OneTimeOrderCompletionPaymentView {
  id: string;
  completionId: string;
  oneTimeOrderId: string;
  recipientUserId: string | null;
  amount: Prisma.Decimal;
  paymentMethod: string | null;
  paymentDestination: string | null;
  zeroReason: string | null;
  comment: string | null;
  differenceReason: string | null;
  receivedAt: Date;
  recordedByUserId: string;
  status: string;
  reversalOfPaymentId: string | null;
  reversedByPaymentId: string | null;
  correctedFromPaymentId: string | null;
  correctedByPaymentId: string | null;
  createdAt: Date;
  updatedAt: Date;
  recipient: {
    id: string;
    login: string;
    fullName: string;
  } | null;
  recordedBy: {
    id: string;
    login: string;
    fullName: string;
  };
}

interface NormalizedOneTimeOrderCompletionPayment {
  recipientUserId: string | null;
  amount: Prisma.Decimal;
  paymentMethod: string | null;
  paymentDestination: string | null;
  zeroReason: string | null;
  comment: string | null;
  differenceReason: string | null;
  receivedAt: Date;
  recordedByUserId: string;
  status: string;
}

interface OneTimeOrderListView extends OneTimeOrderView {
  specificationItems: Array<{
    isCompleted: boolean;
  }>;
}

interface OneTimeOrderDailyReportView {
  id: string;
  oneTimeOrderId: string;
  reportDate: Date;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  updatedBy: {
    id: string;
    login: string;
    fullName: string;
  };
}

interface OneTimeOrderPhotoView {
  id: string;
  oneTimeOrderId: string;
  photoCategory: string;
  comment: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  deletedByUserId: string | null;
  deleteReason: string | null;
  restoredAt: Date | null;
  restoredByUserId: string | null;
  createdBy: {
    id: string;
    login: string;
    fullName: string;
  };
  deletedBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
  restoredBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
}

interface OneTimeOrderSpecificationItemView {
  id: string;
  oneTimeOrderId: string;
  title: string;
  description: string | null;
  sortOrder: number;
  requiresAttachment: boolean;
  isCompleted: boolean;
  completedAt: Date | null;
  completedByUserId: string | null;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  deletedByUserId: string | null;
  completedBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
  createdBy: {
    id: string;
    login: string;
    fullName: string;
  };
}

interface StoredFileView {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
}

type AuditPrimitive = string | number | boolean | null;

interface ScheduleConflictCheckInput {
  executionStartDate: Date | null;
  executionEndDate: Date | null;
  managerUserIds: string[];
  excludeOrderId?: string;
  conflictFingerprint?: string;
}

interface ScheduleConflictAuditInput {
  executionStartDate: Date | null;
  executionEndDate: Date | null;
  managerUserIds: string[];
  conflictResult: OneTimeOrderConflictResponseDto | null;
}

@Injectable()
export class OneTimeOrdersService {
  private readonly logger = new Logger(OneTimeOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly tasksService: TasksService,
    private readonly equipmentService: EquipmentService,
    private readonly chatsService: ChatsService,
    private readonly oneTimeOrderConflictService: OneTimeOrderConflictService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private creationFingerprint(
    payload: CreateOneTimeOrderDto,
    sourceOneTimeOrderId?: string,
  ): string {
    const request = { ...payload };
    delete request.creationRequestId;
    delete request.conflictFingerprint;
    const canonicalize = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(canonicalize);
      if (value && typeof value === "object") {
        return Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .filter(([, item]) => item !== undefined)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([key, item]) => [key, canonicalize(item)]),
        );
      }
      return value;
    };
    return createHash("sha256")
      .update(
        JSON.stringify({
          sourceOneTimeOrderId: sourceOneTimeOrderId ?? null,
          payload: canonicalize(request),
        }),
      )
      .digest("hex");
  }

  private async findCreationReplay(
    currentUser: CurrentAuthUser,
    creationRequestId: string | undefined,
    fingerprint: string,
  ): Promise<OneTimeOrderView | null> {
    if (!creationRequestId) return null;
    const existing = await this.prisma.oneTimeOrder.findUnique({
      where: {
        createdByUserId_creationRequestId: {
          createdByUserId: currentUser.id,
          creationRequestId,
        },
      },
      include: this.getOrderInclude(),
    });
    if (!existing) return null;
    await assertOneTimeOrderAction(this.prisma, currentUser, existing.id, 'one_time_orders.read');
    if (existing.creationRequestFingerprint !== fingerprint) {
      throw new ConflictException(
        "Ключ отправки уже использован с другими данными. Обновите форму и повторите создание.",
      );
    }
    return existing as OneTimeOrderView;
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return Boolean(
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002",
    );
  }

  async listOrders(
    currentUser: CurrentAuthUser,
    query: ListOneTimeOrdersQueryDto,
    openOnly = false,
  ): Promise<OneTimeOrderListResponseDto> {
    if (hasModuleDeny(currentUser, 'one_time_orders.access'))
      throw new ForbiddenException('One-time order registry access denied');
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const sortBy = query.sortBy ?? "updatedAt";
    const sortDirection = query.sortDirection ?? "desc";
    const search = (query.q ?? query.search)?.trim();
    const clauses: Prisma.OneTimeOrderWhereInput[] = [
      buildOneTimeOrderAccessWhere({ subject: currentUser,
        currentUserId: currentUser.id,
        roleCodes: this.getRoleCodes(currentUser),
        permissionCodes: this.getPermissionCodes(currentUser),
      }),
    ];

    if (openOnly) clauses.push({ status: { notIn: ['completed', 'cancelled'] } });
    if (query.status) clauses.push({ status: query.status });
    if (query.withoutDate) {
      clauses.push({
        executionDate: null,
        executionStartDate: null,
        executionEndDate: null,
      });
    }
    if (query.withoutActiveManager) {
      clauses.push({
        assignments: {
          none: {
            assignmentRoleCode: "one_time_manager",
            isActive: true,
            user: { isActive: true, deletedAt: null },
          },
        },
      });
    }
    if (query.managerUserId) {
      clauses.push({
        assignments: {
          some: {
            userId: query.managerUserId,
            assignmentRoleCode: "one_time_manager",
            isActive: true,
            user: { isActive: true, deletedAt: null },
          },
        },
      });
    }
    if (query.linkedObjectId) {
      clauses.push({ linkedObjectId: query.linkedObjectId });
    }
    if (query.dateFrom) {
      clauses.push({
        executionEndDate: {
          gte: this.parseRegistryDate(query.dateFrom),
        },
      });
    }
    if (query.dateTo) {
      clauses.push({
        executionStartDate: {
          lte: this.parseRegistryDate(query.dateTo),
        },
      });
    }
    for (const value of new Set([query.activeOn, query.withoutAttendanceOn])) {
      if (!value) continue;
      const date = this.parseRegistryDate(value);
      clauses.push({
        status: { notIn: ["completed", "cancelled"] },
        executionStartDate: { lte: date },
        OR: [
          { executionEndDate: { gte: date } },
          { executionEndDate: null, executionStartDate: date },
        ],
      });
    }
    if (query.reviewStatus === "missing") {
      clauses.push({
        status: "completed",
        reviewText: null,
        reviewRating: null,
      });
    } else if (query.reviewStatus === "present") {
      clauses.push({
        OR: [{ reviewText: { not: null } }, { reviewRating: { not: null } }],
      });
    }
    if (search) {
      clauses.push({
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { executionAddress: { contains: search, mode: "insensitive" } },
          { contactName: { contains: search, mode: "insensitive" } },
          { contactPhone: { contains: search, mode: "insensitive" } },
          { reviewText: { contains: search, mode: "insensitive" } },
          {
            linkedObject: {
              name: { contains: search, mode: "insensitive" },
            },
          },
          {
            assignments: {
              some: {
                assignmentRoleCode: "one_time_manager",
                isActive: true,
                user: {
                  isActive: true,
                  deletedAt: null,
                  OR: [
                    { fullName: { contains: search, mode: "insensitive" } },
                    { login: { contains: search, mode: "insensitive" } },
                  ],
                },
              },
            },
          },
        ],
      });
    }

    const where: Prisma.OneTimeOrderWhereInput = { AND: clauses };
    const orderBy: Prisma.OneTimeOrderOrderByWithRelationInput[] = [
      { [sortBy]: sortDirection },
      { id: "desc" },
    ];
    const listPage = (client: Prisma.TransactionClient, where: Prisma.OneTimeOrderWhereInput) => [
      client.oneTimeOrder.findMany({
        where,
        include: {
          ...this.getOrderInclude(),
          specificationItems: {
            where: { deletedAt: null },
            select: { isCompleted: true },
          },
        },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      client.oneTimeOrder.count({ where }),
    ] as const;
    const attendanceDay = query.withoutAttendanceOn;
    const [rows, total] = attendanceDay
      ? await this.prisma.$transaction(async (tx) => {
          const eligibleOrders = orderAttendanceIsDue(attendanceDay, orderAttendanceClock(new Date()))
            ? await tx.oneTimeOrder.findMany({
                where: { AND: [where, buildOneTimeOrderAccessWhere({
                  subject: currentUser,
                  actionCode: "one_time_orders.attendance.read",
                  currentUserId: currentUser.id,
                  roleCodes: this.getRoleCodes(currentUser),
                  permissionCodes: this.getPermissionCodes(currentUser),
                })] },
                select: { id: true, workCycle: true },
              })
            : [];
          const submitted = await loadOrderAttendanceSubmissions(tx, eligibleOrders.map((order) => order.id), attendanceDay);
          const missingIds = eligibleOrders
            .filter(({ id, workCycle }) => !submitted.has(`${id}:${workCycle}`))
            .map(({ id }) => id);
          return Promise.all(listPage(tx, { AND: [where, { id: { in: missingIds } }] }));
        }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
      : await this.prisma.$transaction([...listPage(this.prisma, where)]);
    const orders = rows as OneTimeOrderListView[];
    const orderIds = orders.map((order) => order.id);
    const taskCountRows =
      orderIds.length === 0
        ? []
        : await this.prisma.task.groupBy({
            by: ["oneTimeOrderId"],
            where: {
              AND: [
                { oneTimeOrderId: { in: orderIds } },
                taskVisibilityWhere(currentUser, buildTaskAccessWhere({
                  currentUserId: currentUser.id,
                  roleCodes: this.getRoleCodes(currentUser),
                })),
              ],
            },
            _count: { _all: true },
          });
    const taskCountMap = new Map(
      taskCountRows.flatMap((row) =>
        row.oneTimeOrderId
          ? [[row.oneTimeOrderId, row._count._all] as const]
          : [],
      ),
    );

    return {
      items: orders.map((order) =>
        this.mapOrderListItem(
          order,
          currentUser,
          taskCountMap.get(order.id) ?? 0,
        ),
      ),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  async listReviews(
    currentUser: CurrentAuthUser,
    query: ListOneTimeOrderReviewsQueryDto,
  ): Promise<OneTimeOrderReviewListResponseDto> {
    this.assertCanViewAllReviews(currentUser);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.q?.trim();
    const clauses: Prisma.OneTimeOrderWhereInput[] = [
      { OR: [{ reviewText: { not: null } }, { reviewRating: { not: null } }] },
      buildOneTimeOrderAccessWhere({ subject: currentUser, currentUserId: currentUser.id,
        roleCodes: this.getRoleCodes(currentUser), permissionCodes: this.getPermissionCodes(currentUser),
        legacyWhere: this.hasLegacyAllReviewsAccess(currentUser) ? {} : { id: { in: [] } },
        actionCode: 'one_time_orders.review.view_all' }),
    ];
    if (query.status) clauses.push({ status: query.status });
    if (query.managerUserId) {
      clauses.push({
        assignments: {
          some: {
            userId: query.managerUserId,
            assignmentRoleCode: "one_time_manager",
            isActive: true,
          },
        },
      });
    }
    if (query.dateFrom) {
      clauses.push({
        executionEndDate: { gte: this.parseRegistryDate(query.dateFrom) },
      });
    }
    if (query.dateTo) {
      clauses.push({
        executionStartDate: { lte: this.parseRegistryDate(query.dateTo) },
      });
    }
    if (search) {
      clauses.push({
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { reviewText: { contains: search, mode: "insensitive" } },
          {
            assignments: {
              some: {
                assignmentRoleCode: "one_time_manager",
                isActive: true,
                user: {
                  OR: [
                    { fullName: { contains: search, mode: "insensitive" } },
                    { login: { contains: search, mode: "insensitive" } },
                  ],
                },
              },
            },
          },
        ],
      });
    }
    const where: Prisma.OneTimeOrderWhereInput = { AND: clauses };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.oneTimeOrder.findMany({
        where,
        select: {
          id: true,
          title: true,
          executionStartDate: true,
          executionEndDate: true,
          executionDate: true,
          status: true,
          reviewRating: true,
          reviewText: true,
          reviewUpdatedAt: true,
          assignments: {
            where: {
              assignmentRoleCode: "one_time_manager",
              isActive: true,
              user: { isActive: true, deletedAt: null },
            },
            select: {
              user: { select: { id: true, login: true, fullName: true } },
            },
          },
        },
        orderBy: [{ reviewUpdatedAt: "desc" }, { updatedAt: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.oneTimeOrder.count({ where }),
    ]);

    return {
      items: items.map((item) => ({
        id: item.id,
        title: item.title,
        executionStartDate: formatBusinessDate(
          item.executionStartDate ?? item.executionDate,
        ),
        executionEndDate: formatBusinessDate(
          item.executionEndDate ??
            item.executionStartDate ??
            item.executionDate,
        ),
        status: item.status,
        managers: item.assignments.map(({ user }) => ({
          userId: user.id,
          login: user.login,
          fullName: user.fullName,
        })),
        reviewRating: item.reviewRating,
        reviewText: item.reviewText,
        reviewUpdatedAt: item.reviewUpdatedAt?.toISOString() ?? null,
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  async listManagerReferences(
    currentUser: CurrentAuthUser,
    query: ListOneTimeOrderReferencesQueryDto,
  ): Promise<Array<{ id: string; login: string; fullName: string }>> {
    const canAccessRegistry = canAccessOneTimeOrders(
      this.getRoleCodes(currentUser),
      this.getPermissionCodes(currentUser),
    );
    if (!canAccessRegistry) this.assertCanViewAllReviews(currentUser);
    const accessWhere: Prisma.OneTimeOrderWhereInput = canAccessRegistry
      ? buildOneTimeOrderAccessWhere({ subject: currentUser,
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: this.getPermissionCodes(currentUser),
        })
      : {
          OR: [{ reviewText: { not: null } }, { reviewRating: { not: null } }],
        };
    const search = query.search?.trim();
    return this.prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        oneTimeOrderAssignments: {
          some: {
            assignmentRoleCode: "one_time_manager",
            isActive: true,
            oneTimeOrder: accessWhere,
          },
        },
        ...(search
          ? {
              OR: [
                {
                  fullName: { contains: search, mode: "insensitive" as const },
                },
                { login: { contains: search, mode: "insensitive" as const } },
                ...(query.selectedId ? [{ id: query.selectedId }] : []),
              ],
            }
          : query.selectedId
            ? { OR: [{ id: query.selectedId }] }
            : {}),
      },
      select: { id: true, login: true, fullName: true },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      take: 30,
    });
  }

  async listObjectReferences(
    currentUser: CurrentAuthUser,
    query: ListOneTimeOrderReferencesQueryDto,
  ): Promise<Array<{ id: string; name: string }>> {
    this.assertCanAccessRegistry(currentUser);
    const accessWhere = buildOneTimeOrderAccessWhere({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
    });
    const search = query.search?.trim();
    return this.prisma.object.findMany({
      where: {
        deletedAt: null,
        linkedOneTimeOrders: { some: accessWhere },
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: "insensitive" as const } },
                ...(query.selectedId ? [{ id: query.selectedId }] : []),
              ],
            }
          : query.selectedId
            ? { OR: [{ id: query.selectedId }] }
            : {}),
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 30,
    });
  }

  async getOrderById(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.read");
    const order = (await this.prisma.oneTimeOrder.findFirst({
      where: {
        id,
        ...buildOneTimeOrderAccessWhere({ subject: currentUser,
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: this.getPermissionCodes(currentUser),
        }),
      },
      include: this.getOrderInclude(),
    })) as OneTimeOrderView | null;

    if (!order) {
      throw new NotFoundException("One-time order not found");
    }

    return this.mapOrder(order, currentUser);
  }

  async createOrder(
    currentUser: CurrentAuthUser,
    payload: CreateOneTimeOrderDto,
  ): Promise<OneTimeOrderResponseDto> {
    const roleCodes = this.getRoleCodes(currentUser);
    this.assertSpecificationComposerIfRequested(currentUser, payload);

    if (
      !decideAccess(currentUser, 'one_time_orders.create', canCreateOneTimeOrder(roleCodes, this.getPermissionCodes(currentUser)))
    ) {
      throw new ForbiddenException("One-time order creation denied");
    }

    if (payload.status === "completed") {
      throw new ConflictException("Use the order completion endpoint");
    }

    const requestFingerprint = this.creationFingerprint(payload);
    const replay = await this.findCreationReplay(
      currentUser,
      payload.creationRequestId,
      requestFingerprint,
    );
    if (replay) return this.mapOrder(replay, currentUser);

    await this.ensureLinkedObjectExists(payload.linkedObjectId ?? null);
    const dateRange = normalizeOneTimeOrderDateRange({
      executionStartDate: payload.executionStartDate,
      executionEndDate: payload.executionEndDate,
      executionDate: payload.executionDate,
    });
    const managerUserIds = Array.from(
      new Set((payload.managerUserIds ?? []).filter(Boolean)),
    );
    const managerUsers = await this.loadManagerUsers(managerUserIds);

    let created: OneTimeOrderView;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const conflictResult =
          (payload.status ?? "new") === "cancelled"
            ? null
            : await this.checkScheduleConflicts(tx, currentUser, {
                executionStartDate: dateRange.executionStartDate,
                executionEndDate: dateRange.executionEndDate,
                managerUserIds,
                conflictFingerprint: payload.conflictFingerprint,
              });
        const specificationItems = await this.resolveSpecificationSnapshot(
          tx,
          currentUser,
          payload,
        );
        await lockActorAccessRevision(tx, currentUser);
        const order = await tx.oneTimeOrder.create({
          data: {
            title: payload.title.trim(),
            executionAddress: payload.executionAddress.trim(),
            linkedObjectId: payload.linkedObjectId ?? null,
            status: payload.status ?? "new",
            description: payload.description?.trim() || null,
            executionDate: dateRange.executionStartDate,
            executionStartDate: dateRange.executionStartDate,
            executionEndDate: dateRange.executionEndDate,
            contactName: payload.contactName.trim(),
            contactPhone: payload.contactPhone?.trim() || null,
            agreedSum: payload.agreedSum ?? null,
            plannedPaymentMethod: payload.plannedPaymentMethod,
            financialNotes: payload.financialNotes?.trim() || null,
            expenseNotes: payload.expenseNotes?.trim() || null,
            createdByUserId: currentUser.id,
            creationRequestId: payload.creationRequestId ?? null,
            creationRequestFingerprint: payload.creationRequestId
              ? requestFingerprint
              : null,
            assignments: managerUsers.length
              ? {
                  create: managerUsers.map((user) => ({
                    userId: user.id,
                    assignmentRoleCode: "one_time_manager",
                    isActive: true,
                  })),
                }
              : undefined,
            specificationItems: specificationItems.length
              ? {
                  create: specificationItems.map((item, sortOrder) => ({
                    ...item,
                    sortOrder,
                    isCompleted: false,
                    createdByUserId: currentUser.id,
                  })),
                }
              : undefined,
          },
          include: this.getOrderInclude(),
        });

        await assertOneTimeOrderAction(tx, currentUser, order.id, "one_time_orders.read");

        await this.writeScheduleConflictOverrideAudit(
          tx,
          currentUser,
          order.id,
          {
            executionStartDate: dateRange.executionStartDate,
            executionEndDate: dateRange.executionEndDate,
            managerUserIds,
            conflictResult,
          },
        );

        await this.writeAuditEvent(tx, {
          entityType: "one_time_order",
          entityId: order.id,
          actorUserId: currentUser.id,
          action: "one_time_order.created",
          newValues: {
            title: order.title,
            status: order.status,
            linkedObjectId: order.linkedObjectId,
            plannedPaymentMethod: order.plannedPaymentMethod,
            specificationItems,
          },
        });

        await this.notifyOrderCreated(
          tx,
          order,
          managerUserIds,
          currentUser.id,
        );

        return order as OneTimeOrderView;
      });
    } catch (error) {
      const racedReplay = this.isUniqueConstraintError(error)
        ? await this.findCreationReplay(
            currentUser,
            payload.creationRequestId,
            requestFingerprint,
          )
        : null;
      if (racedReplay) return this.mapOrder(racedReplay, currentUser);
      throw error;
    }

    await this.chatsService.createSystemMessage(
      "one_time_orders",
      `Создан разовый заказ: ${created.title}`,
      {
        oneTimeOrderId: created.id,
        status: created.status,
        linkedObjectId: created.linkedObjectId,
      },
      currentUser.id,
    );
    await this.chatsService.createSystemMessage(
      "leadership",
      `Создан разовый заказ: ${created.title}`,
      {
        oneTimeOrderId: created.id,
        status: created.status,
        linkedObjectId: created.linkedObjectId,
      },
      currentUser.id,
    );

    return this.mapOrder(created, currentUser);
  }

  async copyOrder(
    currentUser: CurrentAuthUser,
    sourceOneTimeOrderId: string,
    payload: CopyOneTimeOrderDto,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, sourceOneTimeOrderId, "one_time_orders.copy");
    const source = await this.prisma.oneTimeOrder.findFirst({
      where: {
        id: sourceOneTimeOrderId,
        ...buildOneTimeOrderAccessWhere({ subject: currentUser,
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: this.getPermissionCodes(currentUser),
        }),
      },
      select: { id: true, createdByUserId: true, assignments: { where: { isActive: true, assignmentRoleCode: 'one_time_manager' }, select: { userId: true } } },
    });
    if (!source) {
      throw new NotFoundException("One-time order not found");
    }
    this.assertSpecificationComposerIfRequested(currentUser, payload);
    if (
      !decideAccess(currentUser, 'one_time_orders.copy', canCreateOneTimeOrder(
        this.getRoleCodes(currentUser),
        this.getPermissionCodes(currentUser),
      ), { resourceType: 'one_time_order', resourceId: source.id, ownerUserId: source.createdByUserId, assignedUserIds: source.assignments.map(a => a.userId) })
    ) {
      throw new ForbiddenException("One-time order creation denied");
    }

    const requestFingerprint = this.creationFingerprint(
      payload,
      sourceOneTimeOrderId,
    );
    const replay = await this.findCreationReplay(
      currentUser,
      payload.creationRequestId,
      requestFingerprint,
    );
    if (replay) return this.mapOrder(replay, currentUser);

    await this.ensureLinkedObjectExists(payload.linkedObjectId ?? null);
    const dateRange = normalizeOneTimeOrderDateRange({
      executionStartDate: payload.executionStartDate,
      executionEndDate: payload.executionEndDate,
      executionDate: payload.executionDate,
    });
    const managerUserIds = Array.from(
      new Set((payload.managerUserIds ?? []).filter(Boolean)),
    );
    const managerUsers = await this.loadCopyManagerUsers(managerUserIds);
    let created: OneTimeOrderView;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const conflictResult = await this.checkScheduleConflicts(
          tx,
          currentUser,
          {
            executionStartDate: dateRange.executionStartDate,
            executionEndDate: dateRange.executionEndDate,
            managerUserIds: managerUsers.map((user) => user.id),
            conflictFingerprint: payload.conflictFingerprint,
          },
        );
        const specificationItems = await this.resolveSpecificationSnapshot(
          tx,
          currentUser,
          payload,
        );
        const order = await tx.oneTimeOrder.create({
          data: {
            title: payload.title.trim(),
            executionAddress: payload.executionAddress.trim(),
            linkedObjectId: payload.linkedObjectId ?? null,
            status: "new",
            description: payload.description?.trim() || null,
            executionDate: dateRange.executionStartDate,
            executionStartDate: dateRange.executionStartDate,
            executionEndDate: dateRange.executionEndDate,
            contactName: payload.contactName.trim(),
            contactPhone: payload.contactPhone?.trim() || null,
            agreedSum: payload.agreedSum ?? null,
            plannedPaymentMethod: payload.plannedPaymentMethod,
            financialNotes: payload.financialNotes?.trim() || null,
            expenseNotes: payload.expenseNotes?.trim() || null,
            workCycle: 1,
            createdByUserId: currentUser.id,
            creationRequestId: payload.creationRequestId ?? null,
            creationRequestFingerprint: payload.creationRequestId
              ? requestFingerprint
              : null,
            assignments: managerUsers.length
              ? {
                  create: managerUsers.map((user) => ({
                    userId: user.id,
                    assignmentRoleCode: "one_time_manager",
                    isActive: true,
                  })),
                }
              : undefined,
            specificationItems: specificationItems.length
              ? {
                  create: specificationItems.map((item, sortOrder) => ({
                    ...item,
                    sortOrder,
                    isCompleted: false,
                    createdByUserId: currentUser.id,
                  })),
                }
              : undefined,
          },
          include: this.getOrderInclude(),
        });

        await assertOneTimeOrderAction(tx, currentUser, order.id, "one_time_orders.read");

        await this.writeScheduleConflictOverrideAudit(
          tx,
          currentUser,
          order.id,
          {
            executionStartDate: dateRange.executionStartDate,
            executionEndDate: dateRange.executionEndDate,
            managerUserIds: managerUsers.map((user) => user.id),
            conflictResult,
          },
        );
        await this.writeAuditEvent(tx, {
          entityType: "one_time_order",
          entityId: order.id,
          actorUserId: currentUser.id,
          action: "one_time_order.copied",
          newValues: {
            title: order.title,
            status: order.status,
            sourceOneTimeOrderId,
            specificationItems,
          },
          metadata: { sourceOneTimeOrderId },
        });
        await this.notifyOrderCreated(
          tx,
          order,
          managerUsers.map((user) => user.id),
          currentUser.id,
        );
        return order as OneTimeOrderView;
      });
    } catch (error) {
      const racedReplay = this.isUniqueConstraintError(error)
        ? await this.findCreationReplay(
            currentUser,
            payload.creationRequestId,
            requestFingerprint,
          )
        : null;
      if (racedReplay) return this.mapOrder(racedReplay, currentUser);
      throw error;
    }

    const systemMessagePayload = {
      oneTimeOrderId: created.id,
      status: created.status,
      linkedObjectId: created.linkedObjectId,
      sourceOneTimeOrderId,
    };
    await this.chatsService.createSystemMessage(
      "one_time_orders",
      `Создан разовый заказ: ${created.title}`,
      systemMessagePayload,
      currentUser.id,
    );
    await this.chatsService.createSystemMessage(
      "leadership",
      `Создан разовый заказ: ${created.title}`,
      systemMessagePayload,
      currentUser.id,
    );

    return this.mapOrder(created, currentUser);
  }

  async updateOrder(
    currentUser: CurrentAuthUser,
    id: string,
    payload: UpdateOneTimeOrderDto,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.update");
    const existing = await this.getOrderForWrite(currentUser, id, "one_time_orders.update");
    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order: existing,
    });

    const hasOperationalUpdate = [
      payload.title,
      payload.executionAddress,
      payload.description,
      payload.executionDate,
      payload.executionStartDate,
      payload.executionEndDate,
      payload.contactName,
      payload.contactPhone,
    ].some((value) => value !== undefined);
    const hasFinancialUpdate = [
      payload.agreedSum,
      payload.plannedPaymentMethod,
      payload.financialNotes,
      payload.expenseNotes,
    ].some((value) => value !== undefined);

    if (hasOperationalUpdate && !capabilities.canEditOperationalFields) {
      throw new ForbiddenException("One-time order operational edit denied");
    }

    if (hasFinancialUpdate && !capabilities.canEditFinancialFields) {
      throw new ForbiddenException("One-time order financial edit denied");
    }

    const isLinkedObjectChanging =
      payload.linkedObjectId !== undefined &&
      payload.linkedObjectId !== existing.linkedObjectId;

    if (isLinkedObjectChanging && !capabilities.canChangeLinkedObject) {
      throw new ForbiddenException("Linked object relinking denied");
    }

    await this.ensureLinkedObjectExists(payload.linkedObjectId ?? undefined);

    const hasDateRangeUpdate =
      payload.executionStartDate !== undefined ||
      payload.executionEndDate !== undefined ||
      payload.executionDate !== undefined;
    const dateRange = hasDateRangeUpdate
      ? normalizeOneTimeOrderDateRangePatch(
          {
            executionStartDate: payload.executionStartDate,
            executionEndDate: payload.executionEndDate,
            executionDate: payload.executionDate,
          },
          {
            executionStartDate:
              existing.executionStartDate ?? existing.executionDate,
            executionEndDate:
              existing.executionEndDate ??
              existing.executionStartDate ??
              existing.executionDate,
          },
        )
      : null;

    const nextValues = {
      title: payload.title?.trim(),
      executionAddress: payload.executionAddress?.trim(),
      linkedObjectId:
        payload.linkedObjectId === undefined
          ? undefined
          : payload.linkedObjectId,
      description:
        payload.description === undefined
          ? undefined
          : payload.description?.trim() || null,
      executionDate: dateRange?.executionStartDate,
      executionStartDate: dateRange?.executionStartDate,
      executionEndDate: dateRange?.executionEndDate,
      contactName: payload.contactName?.trim(),
      contactPhone:
        payload.contactPhone === undefined
          ? undefined
          : payload.contactPhone?.trim() || null,
      agreedSum: payload.agreedSum,
      plannedPaymentMethod:
        payload.plannedPaymentMethod === undefined
          ? undefined
          : payload.plannedPaymentMethod,
      financialNotes:
        payload.financialNotes === undefined
          ? undefined
          : payload.financialNotes?.trim() || null,
      expenseNotes:
        payload.expenseNotes === undefined
          ? undefined
          : payload.expenseNotes?.trim() || null,
    };

    const managerUserIds = existing.assignments
      .filter(
        (assignment) =>
          assignment.assignmentRoleCode === "one_time_manager" &&
          assignment.isActive,
      )
      .map((assignment) => assignment.userId);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockOneTimeOrder(tx, id);
      await lockActorAccessRevision(tx, currentUser);
      if (nextValues.agreedSum !== undefined) {
        const components = await tx.oneTimeOrderServiceLine.findMany({
          where: { oneTimeOrderId: id },
        });
        if (
          components.length > 0 &&
          components.reduce((sum, line) => sum + line.amount, 0) !==
            nextValues.agreedSum
        ) {
          throw new ConflictException(
            "Agreed total must reconcile with explicit cleaning and drycleaning components",
          );
        }
      }
      const conflictResult =
        hasDateRangeUpdate && existing.status !== "cancelled"
          ? await this.checkScheduleConflicts(tx, currentUser, {
              executionStartDate: dateRange?.executionStartDate ?? null,
              executionEndDate: dateRange?.executionEndDate ?? null,
              managerUserIds,
              excludeOrderId: id,
              conflictFingerprint: payload.conflictFingerprint,
            })
          : null;
      const order = (await tx.oneTimeOrder.update({
        where: { id },
        data: {
          ...(nextValues.title !== undefined
            ? { title: nextValues.title }
            : {}),
          ...(nextValues.executionAddress !== undefined
            ? { executionAddress: nextValues.executionAddress }
            : {}),
          ...(nextValues.linkedObjectId !== undefined
            ? { linkedObjectId: nextValues.linkedObjectId }
            : {}),
          ...(nextValues.description !== undefined
            ? { description: nextValues.description }
            : {}),
          ...(nextValues.executionDate !== undefined
            ? { executionDate: nextValues.executionDate }
            : {}),
          ...(nextValues.executionStartDate !== undefined
            ? { executionStartDate: nextValues.executionStartDate }
            : {}),
          ...(nextValues.executionEndDate !== undefined
            ? { executionEndDate: nextValues.executionEndDate }
            : {}),
          ...(nextValues.contactName !== undefined
            ? { contactName: nextValues.contactName }
            : {}),
          ...(nextValues.contactPhone !== undefined
            ? { contactPhone: nextValues.contactPhone }
            : {}),
          ...(nextValues.agreedSum !== undefined
            ? { agreedSum: nextValues.agreedSum }
            : {}),
          ...(nextValues.plannedPaymentMethod !== undefined
            ? { plannedPaymentMethod: nextValues.plannedPaymentMethod }
            : {}),
          ...(nextValues.financialNotes !== undefined
            ? { financialNotes: nextValues.financialNotes }
            : {}),
          ...(nextValues.expenseNotes !== undefined
            ? { expenseNotes: nextValues.expenseNotes }
            : {}),
        },
        include: this.getOrderInclude(),
      })) as OneTimeOrderView;

      await this.writeScheduleConflictOverrideAudit(tx, currentUser, id, {
        executionStartDate: dateRange?.executionStartDate ?? null,
        executionEndDate: dateRange?.executionEndDate ?? null,
        managerUserIds,
        conflictResult,
      });

      const changes = this.buildOrderChanges(existing, order);

      if (Object.keys(changes).length > 0) {
        await this.writeAuditEvent(tx, {
          entityType: "one_time_order",
          entityId: order.id,
          actorUserId: currentUser.id,
          action: "one_time_order.updated",
          metadata: { changes },
        });
        await this.notifyOrderChanged(
          tx,
          order,
          managerUserIds,
          currentUser.id,
        );
      }

      return order;
    });

    return this.mapOrder(updated, currentUser);
  }

  async updateReview(
    currentUser: CurrentAuthUser,
    id: string,
    payload: UpdateOneTimeOrderReviewDto,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.review.edit");
    await this.getOrderForReviewChange(currentUser, id);
    if (
      payload.reviewText === undefined &&
      payload.reviewRating === undefined
    ) {
      throw new BadRequestException("Review update payload is empty");
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockOneTimeOrder(tx, id);
      await lockActorAccessRevision(tx, currentUser);
      const existing = await this.getOrderForReviewChange(currentUser, id, 'one_time_orders.review.edit', tx);
      // Omitted fields belong to the locked version, not the preflight snapshot.
      const reviewText = payload.reviewText === undefined
        ? existing.reviewText : payload.reviewText?.trim() || null;
      const reviewRating = payload.reviewRating === undefined
        ? existing.reviewRating : payload.reviewRating;
      if (reviewText === null && reviewRating === null) {
        throw new BadRequestException(
          "Review text or rating must be provided; use DELETE to clear review",
        );
      }
      if (reviewText === existing.reviewText && reviewRating === existing.reviewRating) {
        return existing;
      }
      const order = (await tx.oneTimeOrder.update({
        where: { id },
        data: {
          reviewText,
          reviewRating,
          reviewUpdatedAt: new Date(),
          reviewUpdatedByUserId: currentUser.id,
        },
        include: this.getOrderInclude(),
      })) as OneTimeOrderView;

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.review_updated",
        oldValues: {
          reviewText: existing.reviewText,
          reviewRating: existing.reviewRating,
        },
        newValues: {
          reviewText: order.reviewText,
          reviewRating: order.reviewRating,
        },
        metadata: { actorUserId: currentUser.id },
      });

      return order;
    });

    return this.mapOrder(updated, currentUser);
  }

  async clearReview(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.review.delete");
    await this.getOrderForReviewChange(currentUser, id, 'one_time_orders.review.delete');

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockOneTimeOrder(tx, id);
      await lockActorAccessRevision(tx, currentUser);
      const existing = await this.getOrderForReviewChange(currentUser, id, 'one_time_orders.review.delete', tx);
      if (existing.reviewText === null && existing.reviewRating === null) {
        return existing;
      }
      const order = (await tx.oneTimeOrder.update({
        where: { id },
        data: {
          reviewText: null,
          reviewRating: null,
          reviewUpdatedAt: null,
          reviewUpdatedByUserId: null,
        },
        include: this.getOrderInclude(),
      })) as OneTimeOrderView;

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.review_cleared",
        oldValues: {
          reviewText: existing.reviewText,
          reviewRating: existing.reviewRating,
        },
        newValues: { reviewText: null, reviewRating: null },
        metadata: { actorUserId: currentUser.id },
      });

      return order;
    });

    return this.mapOrder(updated, currentUser);
  }

  async listSpecificationItems(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderSpecificationItemResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.read");
    await this.getOrderById(currentUser, id);
    const items = (await this.prisma.oneTimeOrderSpecificationItem.findMany({
      where: {
        oneTimeOrderId: id,
        deletedAt: null,
      },
      include: this.getSpecificationItemInclude(),
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    })) as OneTimeOrderSpecificationItemView[];
    const attachments = await this.listAttachmentsByEntityIds(
      currentUser,
      "one_time_order_specification_item",
      items.map((item) => item.id),
    );

    return items.map((item) =>
      this.mapSpecificationItem(item, attachments.get(item.id) ?? []),
    );
  }

  async listSpecificationItemComments(
    currentUser: CurrentAuthUser,
    orderId: string,
    itemId: string,
  ): Promise<SpecificationItemCommentResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, orderId, "one_time_orders.specification.read");
    await this.getOrderById(currentUser, orderId);
    const item = await this.prisma.oneTimeOrderSpecificationItem.findFirst({
      where: { id: itemId, oneTimeOrderId: orderId, deletedAt: null },
      select: { id: true },
    });
    if (!item) throw new NotFoundException("Specification item not found");
    const comments = await this.prisma.oneTimeOrderSpecificationComment.findMany({
      where: { itemId },
      include: { createdBy: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return comments.map((comment) => ({
      id: comment.id,
      itemId: comment.itemId,
      content: comment.content,
      createdAt: comment.createdAt.toISOString(),
      createdBy: {
        id: comment.createdBy.id,
        login: comment.createdBy.login,
        fullName: comment.createdBy.fullName,
      },
    }));
  }

  async createSpecificationItemComment(
    currentUser: CurrentAuthUser,
    orderId: string,
    itemId: string,
    payload: CreateSpecificationItemCommentDto,
  ): Promise<SpecificationItemCommentResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, orderId, "one_time_orders.specification.comments");
    await this.getOrderForSpecificationWrite(currentUser, orderId, 'one_time_orders.specification.comments');
    const content = payload.content.trim();
    if (!content) throw new BadRequestException("Comment cannot be empty");
    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, orderId, currentUser);
      await this.assertSpecificationExecutionWritableTx(tx, currentUser, orderId, 'one_time_orders.specification.comments');
      const item = await this.getSpecificationItemFromTx(tx, orderId, itemId);
      const prior = await tx.oneTimeOrderSpecificationComment.findFirst({
        where: { itemId, requestId: payload.requestId },
        include: { createdBy: true },
      });
      if (prior) {
        if (prior.itemId !== itemId || prior.content !== content || prior.createdByUserId !== currentUser.id) {
          throw new ConflictException("Comment request ID was already used with different content");
        }
        return prior;
      }
      const comment = await tx.oneTimeOrderSpecificationComment.create({
        data: { itemId, requestId: payload.requestId, content, createdByUserId: currentUser.id },
        include: { createdBy: true },
      });
      await this.writeSpecificationAudit(tx, {
        oneTimeOrderId: orderId,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_item_comment_created",
        itemId,
        oldValues: null,
        newValues: { specificationItemTitle: item.title, commentId: comment.id, requestId: comment.requestId },
      });
      return comment;
    });
    return {
      id: created.id,
      itemId: created.itemId,
      content: created.content,
      createdAt: created.createdAt.toISOString(),
      createdBy: { id: created.createdBy.id, login: created.createdBy.login, fullName: created.createdBy.fullName },
    };
  }

  async detachSpecificationItemAttachment(
    currentUser: CurrentAuthUser,
    orderId: string,
    itemId: string,
    fileId: string,
  ): Promise<OneTimeOrderSpecificationItemResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, orderId, "one_time_orders.specification.detach");
    await this.getOrderForSpecificationWrite(currentUser, orderId, 'one_time_orders.specification.detach');
    await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, orderId, currentUser);
      await this.assertSpecificationExecutionWritableTx(tx, currentUser, orderId, 'one_time_orders.specification.detach');
      const item = await this.getSpecificationItemFromTx(tx, orderId, itemId);
      const attachment = await tx.fileAttachment.findFirst({
        where: { fileId, entityType: "one_time_order_specification_item", entityId: itemId },
        include: { file: { select: { originalName: true } } },
      });
      if (!attachment) throw new NotFoundException("Attachment not found on this specification item");
      await tx.fileAttachment.delete({ where: { id: attachment.id } });
      await this.writeSpecificationAudit(tx, {
        oneTimeOrderId: orderId,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_item_attachment_detached",
        itemId,
        oldValues: { specificationItemTitle: item.title, fileId, originalName: attachment.file.originalName },
        newValues: null,
      });
    });
    const item = (await this.prisma.oneTimeOrderSpecificationItem.findFirst({
      where: { id: itemId, oneTimeOrderId: orderId, deletedAt: null },
      include: this.getSpecificationItemInclude(),
    })) as OneTimeOrderSpecificationItemView | null;
    if (!item) throw new NotFoundException("Specification item not found");
    return this.mapSpecificationItem(item, await this.listSpecificationItemAttachments(currentUser, itemId));
  }

  async applySpecificationCatalog(
    currentUser: CurrentAuthUser,
    id: string,
    payload: ApplyOneTimeOrderSpecificationCatalogDto,
  ): Promise<OneTimeOrderSpecificationItemResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.manage");
    const order = await this.getOrderForSpecificationStructureWrite(
      currentUser,
      id,
    );
    if (payload.templateIds.length === 0 && payload.catalogItemIds.length === 0) {
      throw new BadRequestException("Select at least one template or item");
    }
    const reason = payload.reason?.trim() || null;
    if (order.status === "in_progress" && (!reason || reason.length < 5)) {
      throw new BadRequestException(
        "A reason of at least 5 characters is required while the order is in progress",
      );
    }

    const payloadFingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          templateIds: payload.templateIds,
          catalogItemIds: payload.catalogItemIds,
          expectedTemplateVersions: payload.expectedTemplateVersions,
          expectedCatalogItems: payload.expectedCatalogItems,
          reason,
        }),
      )
      .digest("hex");

    const itemIds = await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, id, currentUser);
      const currentOrder = await this.getOrderForSpecificationStructureWrite(currentUser, id, tx);
      if (currentOrder.status === 'in_progress' && (!reason || reason.length < 5)) {
        throw new BadRequestException('A reason of at least 5 characters is required while the order is in progress');
      }
      const priorRequest =
        await tx.oneTimeOrderSpecificationApplyRequest.findUnique({
          where: {
            oneTimeOrderId_requestId: {
              oneTimeOrderId: id,
              requestId: payload.requestId,
            },
          },
        });
      if (priorRequest) {
        if (priorRequest.payloadFingerprint !== payloadFingerprint) {
          throw new ConflictException(
            "This request ID was already used for a different specification selection",
          );
        }
        return Array.isArray(priorRequest.itemIds)
          ? priorRequest.itemIds.filter(
              (itemId): itemId is string => typeof itemId === "string",
            )
          : [];
      }

      // A known request above replays an order snapshot. New selections must
      // pass the catalog gate before even checking current catalog revisions.
      await this.assertLiveSpecificationCatalogReadable(tx, currentUser);

      if (
        payload.expectedTemplateVersions.length !== payload.templateIds.length ||
        payload.expectedCatalogItems.length !== payload.catalogItemIds.length
      ) {
        throw new BadRequestException(
          "Expected catalog versions must match the selected entries",
        );
      }
      if (payload.templateIds.length > 0) {
        const templates = await tx.oneTimeOrderSpecificationTemplate.findMany({
          where: { id: { in: payload.templateIds }, isArchived: false },
          select: { id: true, version: true },
        });
        const expectedVersions = new Map(
          payload.expectedTemplateVersions.map(({ templateId, version }) => [
            templateId,
            version,
          ]),
        );
        if (
          templates.length !== payload.templateIds.length ||
          templates.some(
            (template) => expectedVersions.get(template.id) !== template.version,
          )
        ) {
          throw new ConflictException(
            "A selected specification template changed. Reload the catalog and review it again.",
          );
        }
      }
      if (payload.catalogItemIds.length > 0) {
        const catalogItems =
          await tx.oneTimeOrderSpecificationCatalogItem.findMany({
            where: { id: { in: payload.catalogItemIds }, isArchived: false },
            select: { id: true, updatedAt: true },
          });
        const expectedUpdatedAt = new Map(
          payload.expectedCatalogItems.map(({ catalogItemId, updatedAt }) => [
            catalogItemId,
            new Date(updatedAt).getTime(),
          ]),
        );
        if (
          catalogItems.length !== payload.catalogItemIds.length ||
          catalogItems.some(
            (item) =>
              expectedUpdatedAt.get(item.id) !== item.updatedAt.getTime(),
          )
        ) {
          throw new ConflictException(
            "A selected catalog item changed. Reload the catalog and review it again.",
          );
        }
      }

      const snapshot = await this.resolveSpecificationSnapshot(tx, currentUser, {
        specificationTemplateIds: payload.templateIds,
        specificationCatalogItemIds: payload.catalogItemIds,
      });
      if (snapshot.length === 0) {
        throw new BadRequestException(
          "Selected templates and catalog items contain no specification points",
        );
      }

      const lastItem = await tx.oneTimeOrderSpecificationItem.findFirst({
        where: { oneTimeOrderId: id, deletedAt: null },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      });
      const existingItemCount = await tx.oneTimeOrderSpecificationItem.count({
        where: { oneTimeOrderId: id, deletedAt: null },
      });
      let nextSortOrder = (lastItem?.sortOrder ?? -1) + 1;
      const createdItems: OneTimeOrderSpecificationItemView[] = [];
      for (const entry of snapshot) {
        const created = (await tx.oneTimeOrderSpecificationItem.create({
          data: {
            oneTimeOrderId: id,
            title: entry.title,
            description: entry.description,
            sortOrder: nextSortOrder++,
            requiresAttachment: entry.requiresAttachment,
            createdByUserId: currentUser.id,
          },
          include: this.getSpecificationItemInclude(),
        })) as OneTimeOrderSpecificationItemView;
        createdItems.push(created);
      }

      const createdIds = createdItems.map(({ id: itemId }) => itemId);
      const selectedTemplates = payload.templateIds.length
        ? await tx.oneTimeOrderSpecificationTemplate.findMany({
            where: { id: { in: payload.templateIds } },
            select: { name: true },
          })
        : [];
      await tx.oneTimeOrderSpecificationApplyRequest.create({
        data: {
          oneTimeOrderId: id,
          requestId: payload.requestId,
          payloadFingerprint,
          itemIds: createdIds,
        },
      });
      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_catalog_applied",
        oldValues: { activeSpecificationItemCount: existingItemCount },
        newValues: {
          addedCount: createdIds.length,
          items: snapshot.map(({ title }) => title),
          templates: selectedTemplates.map(({ name }) => name),
          reason,
        },
        metadata: { requestId: payload.requestId },
      });

      const assignedManagerIds = order.assignments
        .filter((assignment) => assignment.isActive)
        .map((assignment) => assignment.userId);
      const leadershipIds =
        await this.notificationsService.listActiveUserIdsByRoles(
          [...LEADERSHIP_OBJECT_ROLE_CODES],
          tx,
        );
      await this.notificationsService.createForRecipients(
        {
          recipientUserIds: [...assignedManagerIds, ...leadershipIds].filter(
            (userId) => userId !== currentUser.id,
          ),
          type: "one_time_order.specification_updated",
          title: "Дополнено техническое задание разового заказа",
          body: `${order.title}: добавлено пунктов — ${createdIds.length}`,
          entityType: "one_time_order",
          entityId: id,
          targetUrl: `/one-time-orders/${encodeURIComponent(id)}?section=execution`,
          dedupeKey: `one-time-order:${id}:specification:${payload.requestId}`,
        },
        tx,
      );

      return createdIds;
    });

    if (itemIds.length === 0) return [];
    const created = (await this.prisma.oneTimeOrderSpecificationItem.findMany({
      where: { id: { in: itemIds }, oneTimeOrderId: id },
      include: this.getSpecificationItemInclude(),
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    })) as OneTimeOrderSpecificationItemView[];
    const attachments = await this.listAttachmentsByEntityIds(
      currentUser,
      "one_time_order_specification_item",
      itemIds,
    );
    return created.map((item) =>
      this.mapSpecificationItem(item, attachments.get(item.id) ?? []),
    );
  }

  async createSpecificationItem(
    currentUser: CurrentAuthUser,
    id: string,
    payload: CreateOneTimeOrderSpecificationItemDto,
  ): Promise<OneTimeOrderSpecificationItemResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.manage");
    await this.getOrderForSpecificationStructureWrite(currentUser, id);
    const title = payload.title.trim();

    if (!title) {
      throw new BadRequestException("Specification item title is required");
    }

    const item = await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, id, currentUser);
      await this.getOrderForSpecificationStructureWrite(currentUser, id, tx);
      const lastItem = await tx.oneTimeOrderSpecificationItem.findFirst({
        where: { oneTimeOrderId: id, deletedAt: null },
        orderBy: { sortOrder: "desc" },
        select: { sortOrder: true },
      });

      const created = await tx.oneTimeOrderSpecificationItem.create({
        data: {
          oneTimeOrderId: id,
          title,
          description: payload.description?.trim() || null,
          sortOrder: (lastItem?.sortOrder ?? -1) + 1,
          requiresAttachment: false,
          createdByUserId: currentUser.id,
        },
        include: this.getSpecificationItemInclude(),
      });

      await this.writeSpecificationAudit(tx, {
        oneTimeOrderId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_item_created",
        itemId: created.id,
        oldValues: null,
        newValues: {
          title: created.title,
          description: created.description,
          requiresAttachment: created.requiresAttachment,
          sortOrder: created.sortOrder,
        },
      });

      return created;
    });

    return this.mapSpecificationItem(
      item as OneTimeOrderSpecificationItemView,
      [],
    );
  }

  async updateSpecificationItem(
    currentUser: CurrentAuthUser,
    id: string,
    itemId: string,
    payload: UpdateOneTimeOrderSpecificationItemDto,
  ): Promise<OneTimeOrderSpecificationItemResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.manage");
    await this.getOrderForSpecificationStructureWrite(currentUser, id);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, id, currentUser);
      await this.getOrderForSpecificationStructureWrite(currentUser, id, tx);
      const existing = await this.getSpecificationItemFromTx(tx, id, itemId);
      const title =
        payload.title === undefined ? existing.title : payload.title.trim();
      const description =
        payload.description === undefined
          ? existing.description
          : payload.description?.trim() || null;
      const requiresAttachment = false;

      if (!title) {
        throw new BadRequestException("Specification item title is required");
      }

      const hasMeaningfulChanges =
        title !== existing.title ||
        description !== existing.description ||
        requiresAttachment !== existing.requiresAttachment;

      if (
        existing.isCompleted &&
        hasMeaningfulChanges &&
        payload.reopenCompleted !== true
      ) {
        throw new ConflictException(
          "Completed specification item must be explicitly reopened before editing",
        );
      }

      if (!hasMeaningfulChanges) {
        return existing;
      }

      const item = (await tx.oneTimeOrderSpecificationItem.update({
        where: { id: itemId },
        data: {
          title,
          description,
          requiresAttachment,
          ...(existing.isCompleted
            ? {
                isCompleted: false,
                completedAt: null,
                completedByUserId: null,
              }
            : {}),
        },
        include: this.getSpecificationItemInclude(),
      })) as OneTimeOrderSpecificationItemView;

      await this.writeSpecificationAudit(tx, {
        oneTimeOrderId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_item_updated",
        itemId,
        oldValues: this.specificationAuditValues(existing),
        newValues: this.specificationAuditValues(item),
      });

      return item;
    });

    return this.mapSpecificationItem(
      updated,
      await this.listSpecificationItemAttachments(currentUser, itemId),
    );
  }

  async deleteSpecificationItem(
    currentUser: CurrentAuthUser,
    id: string,
    itemId: string,
  ): Promise<OneTimeOrderSpecificationItemResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.manage");
    await this.getOrderForSpecificationStructureWrite(currentUser, id);
    const deleted = await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, id, currentUser);
      await this.getOrderForSpecificationStructureWrite(currentUser, id, tx);
      const existing = await this.getSpecificationItemFromTx(tx, id, itemId);
      const item = (await tx.oneTimeOrderSpecificationItem.update({
        where: { id: itemId },
        data: {
          deletedAt: new Date(),
          deletedByUserId: currentUser.id,
        },
        include: this.getSpecificationItemInclude(),
      })) as OneTimeOrderSpecificationItemView;

      await this.writeSpecificationAudit(tx, {
        oneTimeOrderId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_item_deleted",
        itemId,
        oldValues: this.specificationAuditValues(existing),
        newValues: null,
      });

      return item;
    });

    return this.mapSpecificationItem(
      deleted,
      await this.listSpecificationItemAttachments(currentUser, itemId),
    );
  }

  async completeSpecificationItem(
    currentUser: CurrentAuthUser,
    id: string,
    itemId: string,
  ): Promise<OneTimeOrderSpecificationItemResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.execute");
    await this.getOrderForSpecificationWrite(currentUser, id);
    const completed = await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, id, currentUser);
      await this.assertSpecificationExecutionWritableTx(tx, currentUser, id);
      const existing = await this.getSpecificationItemFromTx(tx, id, itemId);

      if (existing.isCompleted) {
        return existing;
      }

      const item = (await tx.oneTimeOrderSpecificationItem.update({
        where: { id: itemId },
        data: {
          isCompleted: true,
          completedAt: new Date(),
          completedByUserId: currentUser.id,
        },
        include: this.getSpecificationItemInclude(),
      })) as OneTimeOrderSpecificationItemView;

      await this.writeSpecificationAudit(tx, {
        oneTimeOrderId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_item_completed",
        itemId,
        oldValues: this.specificationAuditValues(existing),
        newValues: this.specificationAuditValues(item),
      });

      return item;
    });

    return this.mapSpecificationItem(
      completed,
      await this.listSpecificationItemAttachments(currentUser, itemId),
    );
  }

  async reopenSpecificationItem(
    currentUser: CurrentAuthUser,
    id: string,
    itemId: string,
  ): Promise<OneTimeOrderSpecificationItemResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.execute");
    await this.getOrderForSpecificationWrite(currentUser, id);
    const reopened = await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, id, currentUser);
      await this.assertSpecificationExecutionWritableTx(tx, currentUser, id);
      const existing = await this.getSpecificationItemFromTx(tx, id, itemId);

      if (!existing.isCompleted) {
        return existing;
      }

      const item = (await tx.oneTimeOrderSpecificationItem.update({
        where: { id: itemId },
        data: {
          isCompleted: false,
          completedAt: null,
          completedByUserId: null,
        },
        include: this.getSpecificationItemInclude(),
      })) as OneTimeOrderSpecificationItemView;

      await this.writeSpecificationAudit(tx, {
        oneTimeOrderId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_item_reopened",
        itemId,
        oldValues: this.specificationAuditValues(existing),
        newValues: this.specificationAuditValues(item),
      });

      return item;
    });

    return this.mapSpecificationItem(
      reopened,
      await this.listSpecificationItemAttachments(currentUser, itemId),
    );
  }

  async reorderSpecificationItems(
    currentUser: CurrentAuthUser,
    id: string,
    payload: ReorderOneTimeOrderSpecificationItemsDto,
  ): Promise<OneTimeOrderSpecificationItemResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.specification.manage");
    await this.getOrderForSpecificationStructureWrite(currentUser, id);
    await this.prisma.$transaction(async (tx) => {
      await this.lockSpecification(tx, id, currentUser);
      await this.getOrderForSpecificationStructureWrite(currentUser, id, tx);
      const existing = await tx.oneTimeOrderSpecificationItem.findMany({
        where: { oneTimeOrderId: id, deletedAt: null },
        select: { id: true, sortOrder: true },
        orderBy: { sortOrder: "asc" },
      });
      const existingIds = existing.map((item) => item.id).sort();
      const requestedIds = [...payload.itemIds].sort();

      if (
        existingIds.length !== requestedIds.length ||
        existingIds.some((itemId, index) => itemId !== requestedIds[index])
      ) {
        throw new BadRequestException(
          "Reorder payload must contain every active specification item exactly once",
        );
      }

      if (existing.every((item, index) => item.id === payload.itemIds[index])) {
        return;
      }

      for (const [index, itemId] of payload.itemIds.entries()) {
        await tx.oneTimeOrderSpecificationItem.update({
          where: { id: itemId },
          data: { sortOrder: -index - 1 },
        });
      }

      for (const [index, itemId] of payload.itemIds.entries()) {
        await tx.oneTimeOrderSpecificationItem.update({
          where: { id: itemId },
          data: { sortOrder: index },
        });
      }

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.specification_reordered",
        metadata: {
          previousOrder: existing.map((item) => item.id),
          nextOrder: payload.itemIds,
        },
      });
    });

    return this.listSpecificationItems(currentUser, id);
  }

  async changeStatus(
    currentUser: CurrentAuthUser,
    id: string,
    payload: ChangeOneTimeOrderStatusDto,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.status");
    const existing = await this.getOrderForWrite(currentUser, id, "one_time_orders.status");

    if (payload.status === "completed") {
      throw new ConflictException("Use the order completion endpoint");
    }

    if (existing.status === "completed") {
      throw new ConflictException("Use the order reopen endpoint");
    }

    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order: existing,
    });

    if (!capabilities.canChangeStatus) {
      throw new ForbiddenException("One-time order status change denied");
    }

    if (existing.status === payload.status) {
      return this.mapOrder(existing, currentUser);
    }

    const managerUserIds = existing.assignments
      .filter(
        (assignment) =>
          assignment.assignmentRoleCode === "one_time_manager" &&
          assignment.isActive,
      )
      .map((assignment) => assignment.userId);
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockOneTimeOrder(tx, id);
      await lockActorAccessRevision(tx, currentUser);
      const current = await tx.oneTimeOrder.findUnique({
        where: { id },
        select: { status: true, workCycle: true },
      });

      if (
        !current ||
        current.status !== existing.status ||
        current.workCycle !== existing.workCycle
      ) {
        throw new ConflictException("One-time order state changed");
      }

      const conflictResult =
        existing.status === "cancelled" && payload.status !== "cancelled"
          ? await this.checkScheduleConflicts(tx, currentUser, {
              executionStartDate: existing.executionStartDate,
              executionEndDate: existing.executionEndDate,
              managerUserIds,
              excludeOrderId: id,
              conflictFingerprint: payload.conflictFingerprint,
            })
          : null;
      const order = (await tx.oneTimeOrder.update({
        where: { id },
        data: {
          status: payload.status,
        },
        include: this.getOrderInclude(),
      })) as OneTimeOrderView;

      await this.writeScheduleConflictOverrideAudit(tx, currentUser, id, {
        executionStartDate: existing.executionStartDate,
        executionEndDate: existing.executionEndDate,
        managerUserIds,
        conflictResult,
      });

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: order.id,
        actorUserId: currentUser.id,
        action: "one_time_order.status_changed",
        oldValues: { status: existing.status },
        newValues: { status: order.status },
      });

      return order;
    });

    return this.mapOrder(updated, currentUser);
  }

  async completeOrder(
    currentUser: CurrentAuthUser,
    id: string,
    payload: CompleteOneTimeOrderDto,
  ): Promise<OneTimeOrderCompletionResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.complete");
    const expected = await this.getOrderForWrite(currentUser, id, "one_time_orders.complete");
    // Completion and recording payment are separate grants, including zero-payment records.
    if (payload.payments.length > 0) await assertOneTimeOrderAction(this.prisma, currentUser, id, 'one_time_orders.payments.create');
    const payloadFingerprint = this.buildCompletionPayloadFingerprint(payload);

    const completion = await this.prisma.$transaction(async (tx) => {
      await this.lockOneTimeOrder(tx, id);
      await lockActorAccessRevision(tx, currentUser);
      const order = await this.getOrderForCompletionTx(tx, currentUser, id);
      if (payload.payments.length > 0) await assertOneTimeOrderAction(tx, currentUser, id, 'one_time_orders.payments.create');
      if (payload.payments.length > 0 && !buildOneTimeOrderCapabilities({ subject: currentUser, currentUserId: currentUser.id,
        roleCodes: this.getRoleCodes(currentUser), permissionCodes: this.getPermissionCodes(currentUser), order }).canRegisterPayments) throw new ForbiddenException('Order payment registration denied');

      if (payload.clientRequestId) {
        const existingRequest = await tx.oneTimeOrderCompletion.findUnique({
          where: {
            oneTimeOrderId_clientRequestId: {
              oneTimeOrderId: id,
              clientRequestId: payload.clientRequestId,
            },
          },
          include: this.getCompletionInclude(),
        });

        if (existingRequest) {
          if (existingRequest.payloadFingerprint !== payloadFingerprint) {
            throw new ConflictException(
              "Completion request id was already used with another payload",
            );
          }

          return existingRequest as OneTimeOrderCompletionView;
        }
      }

      const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
        currentUserId: currentUser.id,
        roleCodes: this.getRoleCodes(currentUser),
        permissionCodes: this.getPermissionCodes(currentUser),
        order,
      });

      if (!capabilities.canComplete) {
        throw new ConflictException(
          order.status === "completed"
            ? "One-time order is already completed"
            : "One-time order cannot be completed in the current status",
        );
      }

      if (
        order.workCycle !== payload.workCycle ||
        order.workCycle !== expected.workCycle ||
        order.status !== expected.status
      ) {
        throw new ConflictException("One-time order state changed");
      }

      const payments = await this.normalizeCompletionPayments(
        tx,
        order,
        payload.payments,
        currentUser.id,
      );
      const completedAt = new Date();
      const created = await tx.oneTimeOrderCompletion.create({
        data: {
          oneTimeOrderId: id,
          workCycle: order.workCycle,
          completedAt,
          completedByUserId: currentUser.id,
          completionComment: payload.completionComment?.trim() || null,
          status: "active",
          clientRequestId: payload.clientRequestId ?? null,
          payloadFingerprint,
        },
      });
      for (const payment of payments) {
        const createdPayment = await tx.oneTimeOrderCompletionPayment.create({
          data: {
            completionId: created.id,
            oneTimeOrderId: id,
            ...payment,
          },
        });

        await this.createAccountabilityReceiptFunding(tx, {
          payment: createdPayment,
          completionId: created.id,
          actorUserId: currentUser.id,
        });
      }
      const updated = await tx.oneTimeOrder.updateMany({
        where: {
          id,
          workCycle: order.workCycle,
          status: order.status,
        },
        data: {
          status: "completed",
          completedAt,
          completedByUserId: currentUser.id,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException("One-time order state changed");
      }

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.completed",
        oldValues: { status: order.status, workCycle: order.workCycle },
        newValues: { status: "completed", workCycle: order.workCycle },
        metadata: {
          completionId: created.id,
          paymentCount: payments.length,
          totalAmount: payments
            .reduce(
              (sum, payment) => sum.add(payment.amount),
              new Prisma.Decimal(0),
            )
            .toNumber(),
        },
      });

      return (await tx.oneTimeOrderCompletion.findUniqueOrThrow({
        where: { id: created.id },
        include: this.getCompletionInclude(),
      })) as OneTimeOrderCompletionView;
    });

    return this.mapCompletion(completion, currentUser);
  }

  async reopenOrder(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.reopen");
    const expected = await this.getOrderForWrite(currentUser, id, "one_time_orders.reopen");

    if (expected.status !== "completed") {
      throw new ConflictException(
        "Only completed one-time order can be reopened",
      );
    }

    const reopened = await this.prisma.$transaction(async (tx) => {
      await this.lockOneTimeOrder(tx, id);
      await lockActorAccessRevision(tx, currentUser);
      const order = await this.getOrderForCompletionTx(tx, currentUser, id);
      const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
        currentUserId: currentUser.id,
        roleCodes: this.getRoleCodes(currentUser),
        permissionCodes: this.getPermissionCodes(currentUser),
        order,
      });

      if (!capabilities.canReopen) {
        throw new ConflictException(
          "Only completed one-time order can be reopened",
        );
      }

      if (
        order.workCycle !== expected.workCycle ||
        order.status !== expected.status
      ) {
        throw new ConflictException("One-time order state changed");
      }

      const superseded = await tx.oneTimeOrderCompletion.updateMany({
        where: {
          oneTimeOrderId: id,
          workCycle: order.workCycle,
          status: "active",
        },
        data: { status: "superseded" },
      });

      if (superseded.count !== 1) {
        throw new ConflictException(
          "Active completion history is inconsistent",
        );
      }

      const nextWorkCycle = order.workCycle + 1;
      const updated = await tx.oneTimeOrder.updateMany({
        where: {
          id,
          workCycle: order.workCycle,
          status: "completed",
        },
        data: {
          workCycle: nextWorkCycle,
          status: "in_progress",
          completedAt: null,
          completedByUserId: null,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException("One-time order state changed");
      }

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.reopened",
        oldValues: { status: "completed", workCycle: order.workCycle },
        newValues: { status: "in_progress", workCycle: nextWorkCycle },
      });

      return (await tx.oneTimeOrder.findUniqueOrThrow({
        where: { id },
        include: this.getOrderInclude(),
      })) as OneTimeOrderView;
    });

    return this.mapOrder(reopened, currentUser);
  }

  async listCompletions(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderCompletionResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.finance.read");
    await this.getOrderById(currentUser, id);
    const completions = await this.prisma.oneTimeOrderCompletion.findMany({
      where: { oneTimeOrderId: id },
      orderBy: [{ workCycle: "desc" }, { completedAt: "desc" }],
      include: this.getCompletionInclude(),
    });

    return Promise.all(completions.map((completion) =>
      this.mapCompletion(completion as OneTimeOrderCompletionView, currentUser),
    ));
  }

  async correctPayment(
    currentUser: CurrentAuthUser,
    orderId: string,
    paymentId: string,
    payload: CorrectOneTimeOrderPaymentDto,
  ): Promise<OneTimeOrderCompletionResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, orderId, "one_time_orders.payments.correct");
    const reason = payload.reason.trim();

    if (!reason) {
      throw new BadRequestException("Payment correction reason is required");
    }

    const completion = await this.prisma.$transaction(async (tx) => {
      await this.lockOneTimeOrder(tx, orderId);
      await tx.$queryRaw`SELECT "id" FROM "one_time_order_completion_payments" WHERE "id" = ${paymentId} FOR UPDATE`;
      await lockActorAccessRevision(tx, currentUser);

      const sourcePayment = await tx.oneTimeOrderCompletionPayment.findUnique({
        where: { id: paymentId },
        include: {
          accountabilityFunding: {
            include: {
              accountabilityAccount: true,
            },
          },
        },
      });

      if (!sourcePayment || sourcePayment.oneTimeOrderId !== orderId) {
        throw new NotFoundException("One-time order payment not found");
      }
      if (
        sourcePayment.status !== "active" ||
        sourcePayment.reversedByPaymentId ||
        sourcePayment.correctedByPaymentId
      ) {
        throw new ConflictException(
          "One-time order payment is already resolved",
        );
      }
      if (sourcePayment.accountabilityFunding?.reversedByFundingId) {
        throw new ConflictException(
          "Accountability receipt is already reversed",
        );
      }

      const order = (await tx.oneTimeOrder.findUnique({
        where: { id: orderId },
        include: this.getOrderInclude(),
      })) as OneTimeOrderView | null;

      if (!order) {
        throw new NotFoundException("One-time order not found");
      }

      if (!decideAccess(currentUser, 'one_time_orders.payments.correct', canCorrectAccountabilityReceipt({ permissionCodes: this.getPermissionCodes(currentUser) }), {
        resourceType: 'one_time_order', resourceId: order.id, ownerUserId: order.createdByUserId,
        assignedUserIds: order.assignments.filter(a => a.isActive && a.assignmentRoleCode === 'one_time_manager').map(a => a.userId),
      })) throw new ForbiddenException('Order payment correction denied');

      const historicalRecipientIds = (
        await tx.oneTimeOrderCompletionPayment.findMany({
          where: {
            oneTimeOrderId: orderId,
            completionId: sourcePayment.completionId,
            recipientUserId: { not: null },
          },
          select: { recipientUserId: true },
        })
      )
        .map((payment) => payment.recipientUserId)
        .filter((userId): userId is string => Boolean(userId));

      const [correctedInput] = await this.normalizeCompletionPayments(
        tx,
        order,
        [
          {
            recipientUserId: payload.recipientUserId ?? null,
            amount: payload.correctedAmount,
            paymentMethod: payload.paymentMethod,
            paymentDestination: payload.paymentDestination,
            zeroReason: payload.zeroReason ?? null,
            comment: payload.comment ?? null,
            differenceReason: reason,
            receivedAt: sourcePayment.receivedAt.toISOString(),
          },
        ],
        currentUser.id,
        sourcePayment.id,
        historicalRecipientIds,
      );

      if (!correctedInput) {
        throw new BadRequestException("Corrected payment is required");
      }

      const accountabilityUserIds = [
        sourcePayment.accountabilityFunding?.accountabilityAccount.userId,
        correctedInput.paymentDestination === "manager_accountability" &&
        !correctedInput.amount.isZero()
          ? correctedInput.recipientUserId
          : null,
      ].filter((userId): userId is string => Boolean(userId));
      await this.lockActiveAccountabilityUsers(tx, accountabilityUserIds);

      const reversalPayment = await tx.oneTimeOrderCompletionPayment.create({
        data: {
          completionId: sourcePayment.completionId,
          oneTimeOrderId: sourcePayment.oneTimeOrderId,
          recipientUserId: sourcePayment.recipientUserId,
          amount: sourcePayment.amount,
          paymentMethod: sourcePayment.paymentMethod,
          paymentDestination: sourcePayment.paymentDestination,
          zeroReason: sourcePayment.zeroReason,
          comment: sourcePayment.comment,
          differenceReason: reason,
          receivedAt: new Date(),
          recordedByUserId: currentUser.id,
          status: "reversal",
          reversalOfPaymentId: sourcePayment.id,
        },
      });
      const reversed = await tx.oneTimeOrderCompletionPayment.updateMany({
        where: {
          id: sourcePayment.id,
          status: "active",
          reversedByPaymentId: null,
          correctedByPaymentId: null,
        },
        data: {
          status: "reversed",
          reversedByPaymentId: reversalPayment.id,
        },
      });

      if (reversed.count !== 1) {
        throw new ConflictException("One-time order payment state changed");
      }

      let reversalFundingId: string | null = null;
      if (sourcePayment.accountabilityFunding) {
        const sourceFunding = sourcePayment.accountabilityFunding;
        const reversalFunding = await tx.accountabilityFunding.create({
          data: {
            accountabilityAccountId: sourceFunding.accountabilityAccountId,
            amount: sourceFunding.amount,
            comment: reason,
            issuedByUserId: currentUser.id,
            issuedAt: new Date(),
            fundingType: "one_time_order_receipt_reversal",
            entryDirection: "debit",
            oneTimeOrderPaymentId: reversalPayment.id,
            oneTimeOrderId: sourcePayment.oneTimeOrderId,
            oneTimeOrderCompletionId: sourcePayment.completionId,
            recordedByUserId: currentUser.id,
            reversalOfFundingId: sourceFunding.id,
          },
        });
        const reversedFunding = await tx.accountabilityFunding.updateMany({
          where: {
            id: sourceFunding.id,
            reversedByFundingId: null,
          },
          data: { reversedByFundingId: reversalFunding.id },
        });

        if (reversedFunding.count !== 1) {
          throw new ConflictException("Accountability receipt state changed");
        }

        reversalFundingId = reversalFunding.id;
        await this.writeAuditEvent(tx, {
          entityType: "accountability_funding",
          entityId: reversalFunding.id,
          actorUserId: currentUser.id,
          action: "accountability_funding.one_time_order_receipt_reversed",
          newValues: {
            amount: reversalFunding.amount.toNumber(),
            entryDirection: "debit",
            reversalOfFundingId: sourceFunding.id,
            reason,
          },
        });
      }

      const correctedPayment = await tx.oneTimeOrderCompletionPayment.create({
        data: {
          completionId: sourcePayment.completionId,
          oneTimeOrderId: sourcePayment.oneTimeOrderId,
          ...correctedInput,
          correctedFromPaymentId: sourcePayment.id,
        },
      });
      const correctedSource = await tx.oneTimeOrderCompletionPayment.updateMany(
        {
          where: {
            id: sourcePayment.id,
            correctedByPaymentId: null,
          },
          data: { correctedByPaymentId: correctedPayment.id },
        },
      );

      if (correctedSource.count !== 1) {
        throw new ConflictException(
          "One-time order payment correction changed",
        );
      }

      const correctedFundingId = await this.createAccountabilityReceiptFunding(
        tx,
        {
          payment: correctedPayment,
          completionId: sourcePayment.completionId,
          actorUserId: currentUser.id,
        },
      );
      const activePaymentTotal =
        await tx.oneTimeOrderCompletionPayment.aggregate({
          where: {
            oneTimeOrderId: orderId,
            status: "active",
          },
          _sum: { amount: true },
        });
      const cumulativeActiveAmount =
        activePaymentTotal._sum.amount ?? new Prisma.Decimal(0);
      const createsFinancialDifference =
        order.agreedSum !== null &&
        !cumulativeActiveAmount.equals(order.agreedSum);

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: orderId,
        actorUserId: currentUser.id,
        action: "one_time_order.payment_corrected",
        oldValues: {
          paymentId: sourcePayment.id,
          amount: sourcePayment.amount.toNumber(),
          paymentMethod: sourcePayment.paymentMethod,
          paymentDestination: sourcePayment.paymentDestination,
          recipientUserId: sourcePayment.recipientUserId,
        },
        newValues: {
          paymentId: correctedPayment.id,
          amount: correctedPayment.amount.toNumber(),
          paymentMethod: correctedPayment.paymentMethod,
          paymentDestination: correctedPayment.paymentDestination,
          recipientUserId: correctedPayment.recipientUserId,
        },
        metadata: {
          reason,
          cumulativeActiveAmount: cumulativeActiveAmount.toNumber(),
          agreedSum: order.agreedSum,
          createsFinancialDifference,
          sourcePaymentId: sourcePayment.id,
          reversalPaymentId: reversalPayment.id,
          correctedPaymentId: correctedPayment.id,
          sourceFundingId: sourcePayment.accountabilityFunding?.id ?? null,
          reversalFundingId,
          correctedFundingId,
        },
      });

      return (await tx.oneTimeOrderCompletion.findUniqueOrThrow({
        where: { id: sourcePayment.completionId },
        include: this.getCompletionInclude(),
      })) as OneTimeOrderCompletionView;
    });

    return this.mapCompletion(completion, currentUser);
  }

  async assignManager(
    currentUser: CurrentAuthUser,
    id: string,
    payload: AssignOneTimeOrderManagerDto,
  ): Promise<OneTimeOrderResponseDto | SavedWithoutAccess> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.managers.manage");
    const order = await this.getOrderForManagerChange(currentUser, id);
    const [manager] = await this.loadManagerUsers([payload.userId]);

    if (!manager) {
      throw new NotFoundException("Selected one-time order manager not found");
    }

    await this.prisma.$transaction(async (tx) => {
      await lockActorAccessRevision(tx, currentUser);
      await this.lockOneTimeOrder(tx, id);
      const currentOrder = await tx.oneTimeOrder.findUniqueOrThrow({
        where: { id },
        select: { executionStartDate: true, executionEndDate: true },
      });
      const conflictResult = await this.checkScheduleConflicts(tx, currentUser, {
        executionStartDate: currentOrder.executionStartDate,
        executionEndDate: currentOrder.executionEndDate,
        managerUserIds: [manager.id],
        excludeOrderId: id,
        conflictFingerprint: payload.conflictFingerprint,
      }, { orderId: id, managerUserId: manager.id });
      const assignment = await tx.oneTimeOrderAssignment.upsert({
        where: {
          oneTimeOrderId_userId_assignmentRoleCode: {
            oneTimeOrderId: id,
            userId: manager.id,
            assignmentRoleCode: "one_time_manager",
          },
        },
        update: {
          isActive: true,
        },
        create: {
          oneTimeOrderId: id,
          userId: manager.id,
          assignmentRoleCode: "one_time_manager",
          isActive: true,
        },
      });
      await this.writeScheduleConflictOverrideAudit(tx, currentUser, id, {
        executionStartDate: currentOrder.executionStartDate,
        executionEndDate: currentOrder.executionEndDate,
        managerUserIds: [manager.id],
        conflictResult,
      });

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.manager_added",
        metadata: {
          managerUserId: manager.id,
          managerFullName: manager.fullName,
        },
      });
      if (
        !order.assignments.some(
          (item) =>
            item.userId === manager.id &&
            item.assignmentRoleCode === "one_time_manager" &&
            item.isActive,
        )
      ) {
        await this.notifyOrderAssignmentChanged(
          tx,
          { id, title: order.title, updatedAt: assignment.updatedAt },
          [manager.id],
          currentUser.id,
          "назначен",
        );
      }
    });

    return projectCommittedWrite(this.prisma, currentUser, () => this.getOrderById(currentUser, id));
  }

  async removeManager(
    currentUser: CurrentAuthUser,
    id: string,
    userId: string,
  ): Promise<OneTimeOrderResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.managers.manage");
    await this.getOrderForManagerChange(currentUser, id);

    await this.prisma.$transaction(async (tx) => {
      // Order-scoped stock shipments hold this lock while they authorize and write.
      await this.lockOneTimeOrder(tx, id);
      await lockActorAccessRevision(tx, currentUser);
      await this.getOrderForManagerChange(currentUser, id, tx);
      const assignment = await tx.oneTimeOrderAssignment.findFirst({
        where: {
          oneTimeOrderId: id,
          userId,
          assignmentRoleCode: "one_time_manager",
          isActive: true,
        },
        select: { updatedAt: true },
      });
      const result = await tx.oneTimeOrderAssignment.updateMany({
        where: {
          oneTimeOrderId: id,
          userId,
          assignmentRoleCode: "one_time_manager",
          isActive: true,
        },
        data: { isActive: false },
      });

      if (result.count === 0) {
        throw new NotFoundException(
          "One-time order manager assignment not found",
        );
      }

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.manager_removed",
        metadata: { managerUserId: userId },
      });
      const remainingManagerIds = await tx.oneTimeOrderAssignment.findMany({
        where: {
          oneTimeOrderId: id,
          assignmentRoleCode: "one_time_manager",
          isActive: true,
        },
        select: { userId: true },
      });
      await this.notifyOrderAssignmentChanged(
        tx,
        {
          id,
          title: (
            await tx.oneTimeOrder.findUniqueOrThrow({
              where: { id },
              select: { title: true },
            })
          ).title,
          updatedAt: assignment?.updatedAt ?? new Date(),
        },
        [
          ...remainingManagerIds.map(({ userId: managerId }) => managerId),
          userId,
        ],
        currentUser.id,
        "снят",
      );
    });

    return this.getOrderById(currentUser, id);
  }

  async listComments(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderCommentResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.comments.read");
    await this.getOrderById(currentUser, id);

    const items = await this.prisma.oneTimeOrderComment.findMany({
      where: {
        oneTimeOrderId: id,
      },
      include: {
        createdBy: true,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 50,
    });

    const attachmentsMap = await this.listAttachmentsByEntityIds(
      currentUser,
      "one_time_order_comment",
      items.map((item) => item.id),
    );

    return items.map((item) =>
      this.mapComment(item, attachmentsMap.get(item.id) ?? []),
    );
  }

  async createComment(
    currentUser: CurrentAuthUser,
    id: string,
    payload: CreateOneTimeOrderCommentDto,
  ): Promise<OneTimeOrderCommentResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.comments.create");
    const order = await this.getOrderForWrite(currentUser, id, "one_time_orders.comments.create");
    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });

    if (!capabilities.canComment) {
      throw new ForbiddenException("One-time order comment creation denied");
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await lockActorAccessRevision(tx, currentUser);
      const created = await tx.oneTimeOrderComment.create({
        data: {
          oneTimeOrderId: id,
          content: payload.content.trim(),
          commentType: payload.commentType?.trim() || "manual",
          createdByUserId: currentUser.id,
        },
        include: {
          createdBy: true,
        },
      });

      await this.auditService.writeAuditEvent({
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.comment_created",
        metadata: {
          commentId: created.id,
          commentType: created.commentType,
        },
      }, tx);
      return created;
    });

    return this.mapComment(created, []);
  }

  async getTodayDailyReport(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderDailyReportResponseDto | null> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.reports.read");
    await this.getOrderById(currentUser, id);

    const item = (await this.prisma.oneTimeOrderDailyReport.findUnique({
      where: {
        oneTimeOrderId_reportDate: {
          oneTimeOrderId: id,
          reportDate: this.startOfToday(),
        },
      },
      include: {
        updatedBy: true,
      },
    })) as OneTimeOrderDailyReportView | null;

    if (!item) {
      return null;
    }

    const attachmentsMap = await this.listAttachmentsByEntityIds(
      currentUser,
      "one_time_order_daily_report",
      [item.id],
    );

    return this.mapDailyReport(item, attachmentsMap.get(item.id) ?? []);
  }

  async upsertTodayDailyReport(
    currentUser: CurrentAuthUser,
    id: string,
    payload: UpsertOneTimeOrderDailyReportDto,
  ): Promise<OneTimeOrderDailyReportResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.reports.update");
    await this.getOrderForWrite(currentUser, id, "one_time_orders.reports.update");

    const reportDate = this.startOfToday();
    const item = await this.prisma.$transaction(async (tx) => {
      await lockActorAccessRevision(tx, currentUser);
      const item = (await tx.oneTimeOrderDailyReport.upsert({
        where: {
          oneTimeOrderId_reportDate: {
            oneTimeOrderId: id,
            reportDate: reportDate,
          },
        },
        update: {
          content: payload.content,
          updatedByUserId: currentUser.id,
        },
        create: {
          oneTimeOrderId: id,
          reportDate: reportDate,
          content: payload.content,
          updatedByUserId: currentUser.id,
        },
        include: {
          updatedBy: true,
        },
      })) as OneTimeOrderDailyReportView;

      await this.auditService.writeAuditEvent({
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.daily_report_upserted",
        metadata: {
          reportId: item.id,
          reportDate: item.reportDate.toISOString(),
        },
      }, tx);
      return item;
    });

    return this.mapDailyReport(item, []);
  }

  async listPhotos(
    currentUser: CurrentAuthUser,
    id: string,
    includeDeleted = false,
  ): Promise<OneTimeOrderPhotoResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.photos.read");
    const order = await this.getOrderById(currentUser, id);
    const canIncludeDeleted =
      includeDeleted && order.capabilities.canRestorePhotos;

    const items = (await this.prisma.oneTimeOrderPhoto.findMany({
      where: {
        oneTimeOrderId: id,
        ...(!canIncludeDeleted ? { deletedAt: null } : {}),
      },
      include: {
        createdBy: true,
        deletedBy: true,
        restoredBy: true,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 100,
    })) as OneTimeOrderPhotoView[];

    const attachmentsMap = await this.listAttachmentsByEntityIds(
      currentUser,
      "one_time_order_photo",
      items.filter((item) => !item.deletedAt).map((item) => item.id),
    );

    return items.map((item) =>
      this.mapPhoto(item, attachmentsMap.get(item.id) ?? [], {
        canDelete:
          !item.deletedAt &&
          (order.capabilities.canDeletePhotos ||
            (item.createdBy.id === currentUser.id &&
              order.capabilities.canUploadPhotos)),
        canRestore: !!item.deletedAt && order.capabilities.canRestorePhotos,
      }),
    );
  }

  async createPhoto(
    currentUser: CurrentAuthUser,
    id: string,
    payload: CreateOneTimeOrderPhotoDto,
  ): Promise<OneTimeOrderPhotoResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.photos.create");
    const order = await this.getOrderForWrite(currentUser, id, "one_time_orders.photos.create");
    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });

    if (!capabilities.canUploadPhotos) {
      throw new ForbiddenException("One-time order photo upload denied");
    }

    const item = (await this.prisma.oneTimeOrderPhoto.create({
      data: {
        oneTimeOrderId: id,
        photoCategory: payload.category,
        comment: payload.comment?.trim() || null,
        createdByUserId: currentUser.id,
      },
      include: {
        createdBy: true,
        deletedBy: true,
        restoredBy: true,
      },
    })) as OneTimeOrderPhotoView;

    await this.auditService.writeAuditEvent({
      entityType: "one_time_order",
      entityId: id,
      actorUserId: currentUser.id,
      action: "one_time_order.photo_created",
      metadata: {
        photoId: item.id,
        category: item.photoCategory,
      },
    });

    return this.mapPhoto(item, [], {
      canDelete:
        capabilities.canDeletePhotos || item.createdBy.id === currentUser.id,
      canRestore: false,
    });
  }

  async deletePhoto(
    currentUser: CurrentAuthUser,
    id: string,
    photoId: string,
    payload: DeleteOneTimeOrderPhotoDto,
  ): Promise<OneTimeOrderPhotoResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.photos.delete");
    const order = await this.getOrderForWrite(currentUser, id, "one_time_orders.photos.delete");
    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });
    const existing = await this.getPhoto(id, photoId);
    const canDelete =
      capabilities.canDeletePhotos ||
      (existing.createdBy.id === currentUser.id &&
        capabilities.canUploadPhotos);

    if (!canDelete) {
      throw new ForbiddenException("One-time order photo delete denied");
    }

    if (existing.deletedAt) {
      return this.mapPhoto(existing, [], {
        canDelete: false,
        canRestore: capabilities.canRestorePhotos,
      });
    }

    const deleteReason = payload.reason?.trim() || null;
    const item = await this.prisma.$transaction(async (tx) => {
      const photo = (await tx.oneTimeOrderPhoto.update({
        where: { id: photoId },
        data: {
          deletedAt: new Date(),
          deletedByUserId: currentUser.id,
          deleteReason,
          restoredAt: null,
          restoredByUserId: null,
        },
        include: {
          createdBy: true,
          deletedBy: true,
          restoredBy: true,
        },
      })) as OneTimeOrderPhotoView;

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.photo_deleted",
        metadata: { photoId, deleteReason },
      });

      return photo;
    });

    return this.mapPhoto(item, [], {
      canDelete: false,
      canRestore: capabilities.canRestorePhotos,
    });
  }

  async restorePhoto(
    currentUser: CurrentAuthUser,
    id: string,
    photoId: string,
  ): Promise<OneTimeOrderPhotoResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.photos.restore");
    const order = await this.getOrderForWrite(currentUser, id, "one_time_orders.photos.restore");
    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });

    if (!capabilities.canRestorePhotos) {
      throw new ForbiddenException("One-time order photo restore denied");
    }

    const existing = await this.getPhoto(id, photoId);

    if (!existing.deletedAt) {
      const attachments = await this.getPhotoAttachments(currentUser, photoId);
      return this.mapPhoto(existing, attachments, {
        canDelete: capabilities.canDeletePhotos,
        canRestore: false,
      });
    }

    const item = await this.prisma.$transaction(async (tx) => {
      const photo = (await tx.oneTimeOrderPhoto.update({
        where: { id: photoId },
        data: {
          deletedAt: null,
          deletedByUserId: null,
          deleteReason: null,
          restoredAt: new Date(),
          restoredByUserId: currentUser.id,
        },
        include: {
          createdBy: true,
          deletedBy: true,
          restoredBy: true,
        },
      })) as OneTimeOrderPhotoView;

      await this.writeAuditEvent(tx, {
        entityType: "one_time_order",
        entityId: id,
        actorUserId: currentUser.id,
        action: "one_time_order.photo_restored",
        metadata: {
          photoId,
          previousDeleteReason: existing.deleteReason,
        },
      });

      return photo;
    });

    return this.mapPhoto(item, await this.getPhotoAttachments(currentUser, photoId), {
      canDelete: capabilities.canDeletePhotos,
      canRestore: false,
    });
  }

  async listHistory(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderAuditLogResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.history");
    await this.getOrderById(currentUser, id);
    const items = await this.auditService.listAuditEvents("one_time_order", id);
    const detailsVisible = await this.orderFinanceVisible(currentUser, id);
    return items.map((item) => this.mapHistoryEvent(item, detailsVisible));
  }

  async listHistoryPage(
    currentUser: CurrentAuthUser,
    id: string,
    query: ListAuditHistoryQueryDto,
  ): Promise<AuditHistoryPage<OneTimeOrderAuditLogResponseDto>> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.history");
    await this.getOrderById(currentUser, id);
    const page = await this.auditService.listAuditEventsPage("one_time_order", id, query);
    const detailsVisible = await this.orderFinanceVisible(currentUser, id);
    return { ...page, items: page.items.map((item) => this.mapHistoryEvent(item, detailsVisible)) };
  }

  private async orderFinanceVisible(user: CurrentAuthUser, id: string): Promise<boolean> {
    const order = await this.prisma.oneTimeOrder.findUniqueOrThrow({ where: { id }, select: { createdByUserId: true,
      assignments: { where: { isActive: true, assignmentRoleCode: 'one_time_manager' }, select: { userId: true } } } });
    return decideAccess(user, 'one_time_orders.finance.read', true, { resourceType: 'one_time_order', resourceId: id,
      ownerUserId: order.createdByUserId, assignedUserIds: order.assignments.map(a => a.userId) });
  }

  private mapHistoryEvent(item: AuditHistoryEvent, detailsVisible = true): OneTimeOrderAuditLogResponseDto {
    return {
      id: item.id,
      entityType: item.entityType,
      entityId: item.entityId,
      action: item.action,
      createdAt: item.createdAt.toISOString(),
      actor: item.actor
        ? {
            id: item.actor.id,
            login: item.actor.login,
            fullName: item.actor.fullName,
          }
        : null,
      oldValues:
        detailsVisible && item.oldValues && typeof item.oldValues === "object"
          ? (item.oldValues as Record<string, unknown>)
          : null,
      newValues:
        detailsVisible && item.newValues && typeof item.newValues === "object"
          ? (item.newValues as Record<string, unknown>)
          : null,
      metadata:
        detailsVisible && item.metadata && typeof item.metadata === "object"
          ? (item.metadata as Record<string, unknown>)
          : null,
    };
  }

  async listTasks(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<TaskResponseDto[]> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.read");
    await this.getOrderById(currentUser, id);
    return this.tasksService.listTasksByOneTimeOrder(currentUser, id);
  }

  async listEquipment(
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<EquipmentScopeResponseDto> {
    await assertOneTimeOrderAction(this.prisma, currentUser, id, "one_time_orders.equipment.read");
    await this.getOrderById(currentUser, id);
    return this.equipmentService.listOneTimeOrderEquipment(currentUser, id);
  }

  private async checkScheduleConflicts(
    tx: Prisma.TransactionClient,
    currentUser: CurrentAuthUser,
    input: ScheduleConflictCheckInput,
    managerAssignment?: { orderId: string; managerUserId: string },
  ): Promise<OneTimeOrderConflictResponseDto | null> {
    if (
      !managerAssignment && (
        !input.executionStartDate ||
        !input.executionEndDate ||
        input.managerUserIds.length === 0)
    ) {
      return null;
    }

    const result = managerAssignment
      ? await this.oneTimeOrderConflictService.checkManagerAssignmentConflicts(
          currentUser, managerAssignment.orderId, managerAssignment.managerUserId, tx,
        )
      : await this.oneTimeOrderConflictService.checkConflicts(
      currentUser,
      {
        executionStartDate: formatBusinessDate(input.executionStartDate)!,
        executionEndDate: formatBusinessDate(input.executionEndDate)!,
        managerUserIds: [...new Set(input.managerUserIds)],
        excludeOrderId: input.excludeOrderId,
      },
      {
        db: tx,
        lockManagerSchedules: true,
      },
    );

    if (!result) return null;

    if (
      result.hasConflicts &&
      result.conflictFingerprint !== input.conflictFingerprint
    ) {
      this.logger.warn(
        JSON.stringify({
          event: "one_time_order.schedule_conflict_rejected",
          actorUserId: currentUser.id,
          executionStartDate: formatBusinessDate(input.executionStartDate),
          executionEndDate: formatBusinessDate(input.executionEndDate),
          managerCount: new Set(input.managerUserIds).size,
          conflictCount: result.conflicts.length,
        }),
      );
      throw new ConflictException({
        message: "Schedule conflicts require confirmation",
        hasConflicts: result.hasConflicts,
        conflictFingerprint: result.conflictFingerprint,
        conflicts: result.conflicts,
      });
    }

    return result;
  }

  private async writeScheduleConflictOverrideAudit(
    tx: Prisma.TransactionClient,
    currentUser: CurrentAuthUser,
    orderId: string,
    input: ScheduleConflictAuditInput,
  ): Promise<void> {
    if (!input.conflictResult?.hasConflicts) {
      return;
    }

    await tx.auditEvent.create({
      data: {
        entityType: "one_time_order",
        entityId: orderId,
        actorUserId: currentUser.id,
        action: "one_time_order.schedule_conflict_overridden",
        metadata: {
          executionStartDate: formatBusinessDate(input.executionStartDate),
          executionEndDate: formatBusinessDate(input.executionEndDate),
          managerUserIds: [...new Set(input.managerUserIds)],
          conflictFingerprint: input.conflictResult.conflictFingerprint,
          conflicts: input.conflictResult
            .conflicts as unknown as Prisma.InputJsonArray,
          actorUserId: currentUser.id,
        } as Prisma.InputJsonObject,
      },
    });
    this.logger.log(
      JSON.stringify({
        event: "one_time_order.schedule_conflict_overridden",
        actorUserId: currentUser.id,
        orderId,
        executionStartDate: formatBusinessDate(input.executionStartDate),
        executionEndDate: formatBusinessDate(input.executionEndDate),
        managerCount: new Set(input.managerUserIds).size,
        conflictCount: input.conflictResult.conflicts.length,
        conflictFingerprint: input.conflictResult.conflictFingerprint,
      }),
    );
  }

  private async getOrderForWrite(
    currentUser: CurrentAuthUser,
    id: string,
    actionCode = 'one_time_orders.update',
  ): Promise<OneTimeOrderView> {
    const order = (await this.prisma.oneTimeOrder.findFirst({
      where: {
        id,
        ...buildOneTimeOrderAccessWhere({ subject: currentUser,
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: this.getPermissionCodes(currentUser),
        }),
      },
      include: this.getOrderInclude(),
    })) as OneTimeOrderView | null;

    if (!order) {
      throw new NotFoundException("One-time order not found");
    }

    const roleCodes = this.getRoleCodes(currentUser);
    const capabilities = buildOneTimeOrderCapabilities({
      currentUserId: currentUser.id,
      roleCodes,
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });

    if (!decideAccess(currentUser, actionCode, capabilities.canEdit, { resourceType: 'one_time_order', resourceId: order.id,
      ownerUserId: order.createdByUserId, assignedUserIds: order.assignments.filter(a => a.isActive && a.assignmentRoleCode === 'one_time_manager').map(a => a.userId) })) {
      throw new ForbiddenException("One-time order edit denied");
    }

    return order;
  }

  private async getOrderForCompletionTx(
    tx: Prisma.TransactionClient,
    currentUser: CurrentAuthUser,
    id: string,
  ): Promise<OneTimeOrderView> {
    const order = (await tx.oneTimeOrder.findFirst({
      where: {
        id,
        ...buildOneTimeOrderAccessWhere({ subject: currentUser,
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: this.getPermissionCodes(currentUser),
        }),
      },
      include: this.getOrderInclude(),
    })) as OneTimeOrderView | null;

    if (!order) {
      throw new NotFoundException("One-time order not found");
    }

    return order;
  }

  private async lockOneTimeOrder(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "one_time_orders" WHERE "id" = ${id} FOR UPDATE`;
  }

  private assertCanCorrectPayment(currentUser: CurrentAuthUser): void {
    if (
      !canCorrectAccountabilityReceipt({
        permissionCodes: this.getPermissionCodes(currentUser),
      })
    ) {
      throw new ForbiddenException(
        "You cannot correct one-time order payments",
      );
    }
  }

  private async lockActiveAccountabilityUsers(
    tx: Prisma.TransactionClient,
    userIds: string[],
  ): Promise<void> {
    const uniqueUserIds = [...new Set(userIds)].sort();

    for (const userId of uniqueUserIds) {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${"accountability:" + userId}))::text`,
      );
      const account = await tx.accountabilityAccount.findUnique({
        where: { userId },
      });

      if (!account) {
        continue;
      }

      await tx.$queryRaw`SELECT "id" FROM "accountability_accounts" WHERE "id" = ${account.id} FOR UPDATE`;
      const lockedAccount = await tx.accountabilityAccount.findUniqueOrThrow({
        where: { id: account.id },
      });

      if (lockedAccount.status !== "active") {
        throw new ConflictException(
          "Accountability account does not accept order receipt corrections",
        );
      }
    }
  }

  private async getPhoto(
    oneTimeOrderId: string,
    photoId: string,
  ): Promise<OneTimeOrderPhotoView> {
    const item = (await this.prisma.oneTimeOrderPhoto.findFirst({
      where: {
        id: photoId,
        oneTimeOrderId,
      },
      include: {
        createdBy: true,
        deletedBy: true,
        restoredBy: true,
      },
    })) as OneTimeOrderPhotoView | null;

    if (!item) {
      throw new NotFoundException("One-time order photo not found");
    }

    return item;
  }

  private async getPhotoAttachments(
    currentUser: CurrentAuthUser,
    photoId: string,
  ): Promise<SafeFileResponseDto[]> {
    const map = await this.listAttachmentsByEntityIds(currentUser, "one_time_order_photo", [
      photoId,
    ]);
    return map.get(photoId) ?? [];
  }

  private async getOrderForReviewChange(
    currentUser: CurrentAuthUser,
    id: string,
    actionCode = 'one_time_orders.review.edit',
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<OneTimeOrderView> {
    const order = (await database.oneTimeOrder.findFirst({
      where: {
        id,
        ...buildOneTimeOrderAccessWhere({ subject: currentUser,
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: this.getPermissionCodes(currentUser),
        }),
      },
      include: this.getOrderInclude(),
    })) as OneTimeOrderView | null;

    if (!order) {
      throw new NotFoundException("One-time order not found");
    }

    if (!decideAccess(currentUser, actionCode, hasOneTimeOrderPermission(this.getPermissionCodes(currentUser), ONE_TIME_ORDER_REVIEW_EDIT_PERMISSION), {
      resourceType: 'one_time_order', resourceId: order.id, ownerUserId: order.createdByUserId,
      assignedUserIds: order.assignments.filter(a => a.isActive && a.assignmentRoleCode === 'one_time_manager').map(a => a.userId),
    })) {
      throw new ForbiddenException("One-time order review edit denied");
    }

    return order;
  }

  private async getOrderForSpecificationWrite(
    currentUser: CurrentAuthUser,
    id: string,
    actionCode = 'one_time_orders.specification.execute',
  ): Promise<OneTimeOrderView> {
    const order = await this.getOrderForCompletionTx(this.prisma, currentUser, id);
    const assigned = order.assignments.some(a => a.isActive && a.assignmentRoleCode === 'one_time_manager' && a.userId === currentUser.id);
    if (!assigned || !decideAccess(currentUser, actionCode, assigned, { resourceType: 'one_time_order', resourceId: order.id,
      ownerUserId: order.createdByUserId, assignedUserIds: order.assignments.filter(a => a.isActive && a.assignmentRoleCode === 'one_time_manager').map(a => a.userId) })) {
      throw new ForbiddenException("One-time order specification edit denied");
    }

    if (order.status === "completed" || order.status === "cancelled") {
      throw new ConflictException(
        "One-time order specification is read-only in the current status",
      );
    }

    return order;
  }

  private async assertSpecificationExecutionWritableTx(
    tx: Prisma.TransactionClient,
    currentUser: CurrentAuthUser,
    orderId: string,
    actionCode = 'one_time_orders.specification.execute',
  ): Promise<void> {
    const orders = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT "status" FROM "one_time_orders" WHERE "id" = ${orderId} FOR UPDATE
    `;
    const order = orders[0];
    if (!order) throw new NotFoundException("One-time order not found");
    if (order.status === "completed" || order.status === "cancelled") {
      throw new ConflictException("One-time order is read-only in the current status");
    }
    const assignments = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "one_time_order_assignments"
      WHERE "oneTimeOrderId" = ${orderId}
        AND "userId" = ${currentUser.id}
        AND "assignmentRoleCode" = 'one_time_manager'
        AND "isActive" = true
      FOR SHARE
    `;
    if (assignments.length === 0) {
      throw new ForbiddenException("Active one-time manager assignment required");
    }
    await assertOneTimeOrderAction(tx, currentUser, orderId, actionCode);
  }

  private async getOrderForSpecificationStructureWrite(
    currentUser: CurrentAuthUser,
    id: string,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<OneTimeOrderView> {
    const order = await this.getOrderForCompletionTx(database, currentUser, id);
    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });
    if (!capabilities.canEditSpecification) {
      throw new ForbiddenException(
        "Leadership circle specification edit required",
      );
    }
    if (order.status === "completed" || order.status === "cancelled") {
      throw new ConflictException(
        "One-time order specification is read-only in the current status",
      );
    }
    return order;
  }

  private assertSpecificationComposerIfRequested(
    currentUser: CurrentAuthUser,
    payload: {
      specificationCatalogItemIds?: string[];
      specificationTemplateIds?: string[];
      specificationItems?: Array<{ title: string }>;
    },
  ) {
    const requested = Boolean(
      payload.specificationCatalogItemIds?.length ||
      payload.specificationTemplateIds?.length ||
      payload.specificationItems?.length,
    );
    const isLeadership = this.getRoleCodes(currentUser).some((role) =>
      LEADERSHIP_OBJECT_ROLE_CODES.includes(role as never),
    );
    if (requested && !isLeadership) {
      throw new ForbiddenException(
        "Only the leadership circle may compose an order specification",
      );
    }
  }

  private async assertLiveSpecificationCatalogReadable(tx: Prisma.TransactionClient, currentUser: CurrentAuthUser): Promise<void> {
    await lockActorAccessRevision(tx, currentUser);
    if (!decideAccess(currentUser, 'specification_catalog.access', true) ||
        !decideAccess(currentUser, 'specification_catalog.read', true)) {
      throw new ForbiddenException('Нет доступа к текущему каталогу ТЗ. Выбранные пункты не применены.');
    }
  }

  private async resolveSpecificationSnapshot(
    tx: Prisma.TransactionClient,
    currentUser: CurrentAuthUser,
    payload: {
      specificationCatalogItemIds?: string[];
      specificationTemplateIds?: string[];
      specificationItems?: Array<{
        title: string;
        description?: string | null;
        requiresAttachment?: boolean;
      }>;
    },
  ) {
    this.assertSpecificationComposerIfRequested(currentUser, payload);
    if (payload.specificationCatalogItemIds?.length || payload.specificationTemplateIds?.length) {
      // Live catalog content has its own source gate. Saved order snapshots
      // and manually entered items do not read this catalog.
      await this.assertLiveSpecificationCatalogReadable(tx, currentUser);
    }
    const result: Array<{
      title: string;
      description: string | null;
      requiresAttachment: boolean;
    }> = [];
    const includedCatalogItemIds = new Set<string>();
    for (const templateId of payload.specificationTemplateIds ?? []) {
      const template = await tx.oneTimeOrderSpecificationTemplate.findFirst({
        where: { id: templateId, isArchived: false },
        include: {
          items: {
            include: { catalogItem: true },
            orderBy: { sortOrder: "asc" },
          },
        },
      });
      if (!template)
        throw new NotFoundException("Specification template not found");
      for (const entry of template.items) {
        if (includedCatalogItemIds.has(entry.catalogItemId)) continue;
        includedCatalogItemIds.add(entry.catalogItemId);
        result.push({
          title: entry.catalogItem.title,
          description: entry.catalogItem.description,
          requiresAttachment: false,
        });
      }
    }
    for (const catalogItemId of payload.specificationCatalogItemIds ?? []) {
      if (includedCatalogItemIds.has(catalogItemId)) continue;
      const item = await tx.oneTimeOrderSpecificationCatalogItem.findFirst({
        where: { id: catalogItemId, isArchived: false },
      });
      if (!item)
        throw new NotFoundException(
          "Active specification catalog item not found",
        );
      includedCatalogItemIds.add(catalogItemId);
      result.push({
        title: item.title,
        description: item.description,
        requiresAttachment: false,
      });
    }
    for (const item of payload.specificationItems ?? []) {
      const title = item.title.trim();
      if (title)
        result.push({
          title,
          description: item.description?.trim() || null,
          requiresAttachment: false,
        });
    }
    return result;
  }

  private async getSpecificationItemFromTx(
    tx: Prisma.TransactionClient,
    oneTimeOrderId: string,
    itemId: string,
  ): Promise<OneTimeOrderSpecificationItemView> {
    const item = (await tx.oneTimeOrderSpecificationItem.findFirst({
      where: {
        id: itemId,
        oneTimeOrderId,
        deletedAt: null,
      },
      include: this.getSpecificationItemInclude(),
    })) as OneTimeOrderSpecificationItemView | null;

    if (!item) {
      throw new NotFoundException(
        "One-time order specification item not found",
      );
    }

    return item;
  }

  private async getOrderForManagerChange(
    currentUser: CurrentAuthUser,
    id: string,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<OneTimeOrderView> {
    const order = (await database.oneTimeOrder.findFirst({
      where: {
        id,
        ...buildOneTimeOrderAccessWhere({ subject: currentUser,
          currentUserId: currentUser.id,
          roleCodes: this.getRoleCodes(currentUser),
          permissionCodes: this.getPermissionCodes(currentUser),
        }),
      },
      include: this.getOrderInclude(),
    })) as OneTimeOrderView | null;

    if (!order) {
      throw new NotFoundException("One-time order not found");
    }

    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });

    if (!capabilities.canManageManagers) {
      throw new ForbiddenException("One-time order manager management denied");
    }

    return order;
  }

  private async ensureLinkedObjectExists(
    linkedObjectId: string | null | undefined,
  ): Promise<void> {
    if (!linkedObjectId) {
      return;
    }

    const object = await this.prisma.object.findFirst({
      where: {
        id: linkedObjectId,
        deletedAt: null,
      },
      select: {
        id: true,
      },
    });

    if (!object) {
      throw new NotFoundException("Linked object not found");
    }
  }

  private async loadManagerUsers(userIds: string[]) {
    if (userIds.length === 0) {
      return [];
    }

    const users = await this.prisma.user.findMany({
      where: {
        id: { in: userIds },
        deletedAt: null,
        isActive: true,
      },
      include: {
        roles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (users.length !== userIds.length) {
      throw new NotFoundException(
        "One or more selected one-time managers were not found",
      );
    }

    for (const user of users) {
      const roleCodes = user.roles.map((item) => item.role.code);

      if (!canBeOneTimeOrderManager(roleCodes)) {
        throw new ForbiddenException(
          "Selected user cannot be one-time order manager",
        );
      }
    }

    return users;
  }

  private async loadCopyManagerUsers(userIds: string[]) {
    if (userIds.length === 0) return [];

    const users = await this.prisma.user.findMany({
      where: {
        id: { in: userIds },
        deletedAt: null,
        isActive: true,
      },
      include: {
        roles: { include: { role: true } },
      },
    });

    return users.filter((user) =>
      canBeOneTimeOrderManager(user.roles.map((item) => item.role.code)),
    );
  }

  private getOrderInclude() {
    return {
      createdBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
      reviewUpdatedBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
      completedBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
      linkedObject: {
        select: {
          id: true,
          name: true,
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
      },
      assignments: {
        where: {
          assignmentRoleCode: "one_time_manager",
          isActive: true,
          user: {
            isActive: true,
            deletedAt: null,
          },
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
    };
  }

  private getCompletionInclude() {
    return {
      completedBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
      payments: {
        orderBy: [
          { receivedAt: "asc" as const },
          { createdAt: "asc" as const },
        ],
        include: {
          recipient: {
            select: {
              id: true,
              login: true,
              fullName: true,
            },
          },
          recordedBy: {
            select: {
              id: true,
              login: true,
              fullName: true,
            },
          },
        },
      },
    };
  }

  private getSpecificationItemInclude() {
    return {
      completedBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
      createdBy: {
        select: {
          id: true,
          login: true,
          fullName: true,
        },
      },
    };
  }

  private mapOrderListItem(
    order: OneTimeOrderListView,
    currentUser: CurrentAuthUser,
    accessibleTaskCount: number,
  ): OneTimeOrderListItemResponseDto {
    const roleCodes = this.getRoleCodes(currentUser);
    const executionStartDate = order.executionStartDate ?? order.executionDate;
    const executionEndDate = order.executionEndDate ?? executionStartDate;
    const specificationCompleted = order.specificationItems.filter(
      (item) => item.isCompleted,
    ).length;
    const reviewPreview = order.reviewText?.trim() || null;

    return {
      id: order.id,
      title: order.title,
      executionStartDate: formatBusinessDate(executionStartDate),
      executionEndDate: formatBusinessDate(executionEndDate),
      durationDays: getOneTimeOrderDurationDays(
        executionStartDate,
        executionEndDate,
      ),
      status: order.status,
      executionAddress: order.executionAddress,
      linkedObject: order.linkedObject
        ? {
            id: order.linkedObject.id,
            name: order.linkedObject.name,
            canOpenObjectCard: canOpenLinkedObjectCard({
              subject: currentUser,
              currentUserId: currentUser.id,
              roleCodes,
              linkedObject: order.linkedObject,
            }),
          }
        : null,
      managers: order.assignments
        .filter(
          (assignment) =>
            assignment.assignmentRoleCode === "one_time_manager" &&
            assignment.isActive &&
            assignment.user.isActive &&
            assignment.user.deletedAt === null,
        )
        .map((assignment) => ({
          userId: assignment.user.id,
          login: assignment.user.login,
          fullName: assignment.user.fullName,
          roleCode: assignment.user.roles[0]?.role.code ?? "unknown",
        })),
      contact: {
        name: order.contactName,
        phone: order.contactPhone,
      },
      reviewRating: order.reviewRating,
      reviewPreview:
        reviewPreview && reviewPreview.length > 200
          ? `${reviewPreview.slice(0, 200)}…`
          : reviewPreview,
      specificationProgress: {
        completed: specificationCompleted,
        total: order.specificationItems.length,
      },
      accessibleTaskCount,
      capabilities: buildOneTimeOrderCapabilities({ subject: currentUser,
        currentUserId: currentUser.id,
        roleCodes,
        permissionCodes: this.getPermissionCodes(currentUser),
        order,
      }),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
    };
  }

  private mapOrder(
    order: OneTimeOrderView,
    currentUser: CurrentAuthUser,
  ): OneTimeOrderResponseDto {
    const roleCodes = this.getRoleCodes(currentUser);
    const capabilities = buildOneTimeOrderCapabilities({ subject: currentUser,
      currentUserId: currentUser.id,
      roleCodes,
      permissionCodes: this.getPermissionCodes(currentUser),
      order,
    });

    const executionStartDate = order.executionStartDate ?? order.executionDate;
    const executionEndDate = order.executionEndDate ?? executionStartDate;

    return {
      id: order.id,
      title: order.title,
      executionAddress: order.executionAddress,
      status: order.status,
      description: order.description,
      executionDate: formatBusinessDate(executionStartDate),
      executionStartDate: formatBusinessDate(executionStartDate),
      executionEndDate: formatBusinessDate(executionEndDate),
      durationDays: getOneTimeOrderDurationDays(
        executionStartDate,
        executionEndDate,
      ),
      contactName: order.contactName,
      contactPhone: order.contactPhone,
      agreedSum: decideAccess(currentUser, 'one_time_orders.finance.read', true, { resourceType: 'one_time_order', resourceId: order.id, ownerUserId: order.createdByUserId, assignedUserIds: order.assignments.filter(a => a.isActive).map(a => a.userId) }) ? order.agreedSum : null,
      plannedPaymentMethod: decideAccess(currentUser, 'one_time_orders.finance.read', true, { resourceType: 'one_time_order', resourceId: order.id, ownerUserId: order.createdByUserId, assignedUserIds: order.assignments.filter(a => a.isActive).map(a => a.userId) }) ? order.plannedPaymentMethod : null,
      financialNotes: decideAccess(currentUser, 'one_time_orders.finance.read', true, { resourceType: 'one_time_order', resourceId: order.id, ownerUserId: order.createdByUserId, assignedUserIds: order.assignments.filter(a => a.isActive).map(a => a.userId) }) ? order.financialNotes : null,
      expenseNotes: decideAccess(currentUser, 'one_time_orders.finance.read', true, { resourceType: 'one_time_order', resourceId: order.id, ownerUserId: order.createdByUserId, assignedUserIds: order.assignments.filter(a => a.isActive).map(a => a.userId) }) ? order.expenseNotes : null,
      reviewText: order.reviewText,
      reviewRating: order.reviewRating,
      reviewUpdatedAt: order.reviewUpdatedAt?.toISOString() ?? null,
      reviewUpdatedBy: order.reviewUpdatedBy
        ? {
            id: order.reviewUpdatedBy.id,
            login: order.reviewUpdatedBy.login,
            fullName: order.reviewUpdatedBy.fullName,
          }
        : null,
      workCycle: order.workCycle,
      completedAt: order.completedAt?.toISOString() ?? null,
      completedBy: order.completedBy
        ? {
            id: order.completedBy.id,
            login: order.completedBy.login,
            fullName: order.completedBy.fullName,
          }
        : null,
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      createdBy: {
        id: order.createdBy.id,
        login: order.createdBy.login,
        fullName: order.createdBy.fullName,
      },
      linkedObject: order.linkedObject
        ? {
            id: order.linkedObject.id,
            name: order.linkedObject.name,
            canOpenObjectCard: canOpenLinkedObjectCard({
              subject: currentUser,
              currentUserId: currentUser.id,
              roleCodes,
              linkedObject: order.linkedObject,
            }),
          }
        : null,
      managers: order.assignments
        .filter(
          (assignment) =>
            assignment.assignmentRoleCode === "one_time_manager" &&
            assignment.isActive &&
            assignment.user.isActive &&
            assignment.user.deletedAt === null,
        )
        .map((assignment) => ({
          userId: assignment.user.id,
          fullName: assignment.user.fullName,
          roleCode: assignment.user.roles[0]?.role.code ?? "unknown",
        })),
      capabilities,
    };
  }

  private async mapCompletion(
    completion: OneTimeOrderCompletionView,
    currentUser: CurrentAuthUser,
  ): Promise<OneTimeOrderCompletionResponseDto> {
    const financeVisible = await this.orderFinanceVisible(currentUser, completion.oneTimeOrderId);
    const isLegacyUnknown = completion.completionSource === "legacy_unknown";
    const canViewAllPayments =
      canReviewAccountability({
        roleCodes: this.getRoleCodes(currentUser),
        permissionCodes: this.getPermissionCodes(currentUser),
      }) ||
      canCorrectAccountabilityReceipt({
        permissionCodes: this.getPermissionCodes(currentUser),
      });
    const visiblePayments = completion.payments.filter((payment) => financeVisible &&
      this.canViewCompletionPayment(
        payment,
        currentUser.id,
        canViewAllPayments,
      ),
    );

    return {
      id: completion.id,
      oneTimeOrderId: completion.oneTimeOrderId,
      workCycle: completion.workCycle,
      completedAt:
        isLegacyUnknown || !completion.completedAt
          ? null
          : completion.completedAt.toISOString(),
      completedBy: isLegacyUnknown ? null : completion.completedBy,
      completionComment: isLegacyUnknown ? null : completion.completionComment,
      completionSource: isLegacyUnknown ? "legacy_unknown" : "native",
      status: completion.status,
      clientRequestId: completion.clientRequestId,
      payments: completion.payments.map((payment) =>
        financeVisible ? this.mapCompletionPayment(payment, currentUser.id, canViewAllPayments) : { id: payment.id, detailsRestricted: true },
      ),
      visibleTotalAmount: !financeVisible ? null : visiblePayments
        .filter((payment) => payment.status === "active")
        .reduce(
          (sum, payment) => sum.add(payment.amount),
          new Prisma.Decimal(0),
        )
        .toNumber(),
      fullTotalAmountVisible:
        financeVisible && visiblePayments.length === completion.payments.length,
      createdAt: isLegacyUnknown ? null : completion.createdAt.toISOString(),
      updatedAt: isLegacyUnknown ? null : completion.updatedAt.toISOString(),
    };
  }

  private canViewCompletionPayment(
    payment: OneTimeOrderCompletionPaymentView,
    currentUserId: string,
    canViewAllPayments: boolean,
  ): boolean {
    return (
      canViewAllPayments ||
      payment.recipientUserId === currentUserId ||
      (payment.paymentDestination === "organization" &&
        payment.recordedByUserId === currentUserId) ||
      (payment.amount.isZero() &&
        payment.zeroReason !== null &&
        payment.recordedByUserId === currentUserId)
    );
  }

  private mapCompletionPayment(
    payment: OneTimeOrderCompletionPaymentView,
    currentUserId: string,
    canViewAllPayments: boolean,
  ): OneTimeOrderCompletionResponseDto["payments"][number] {
    if (
      !this.canViewCompletionPayment(payment, currentUserId, canViewAllPayments)
    ) {
      return {
        id: payment.id,
        detailsRestricted: true,
      };
    }

    return {
      id: payment.id,
      detailsRestricted: false,
      completionId: payment.completionId,
      oneTimeOrderId: payment.oneTimeOrderId,
      recipient: payment.recipient,
      amount: payment.amount.toNumber(),
      paymentMethod: payment.paymentMethod,
      paymentDestination: payment.paymentDestination,
      zeroReason: payment.zeroReason,
      comment: payment.comment,
      differenceReason: payment.differenceReason,
      receivedAt: payment.receivedAt.toISOString(),
      recordedBy: payment.recordedBy,
      status: payment.status,
      reversalOfPaymentId: payment.reversalOfPaymentId,
      reversedByPaymentId: payment.reversedByPaymentId,
      correctedFromPaymentId: payment.correctedFromPaymentId,
      correctedByPaymentId: payment.correctedByPaymentId,
      createdAt: payment.createdAt.toISOString(),
      updatedAt: payment.updatedAt.toISOString(),
    };
  }

  private buildCompletionPayloadFingerprint(
    payload: CompleteOneTimeOrderDto,
  ): string {
    return createHash("sha256")
      .update(
        JSON.stringify({
          workCycle: payload.workCycle,
          completionComment: payload.completionComment?.trim() || null,
          payments: payload.payments.map((payment) => ({
            recipientUserId: payment.recipientUserId ?? null,
            amount: new Prisma.Decimal(payment.amount).toFixed(2),
            paymentMethod: payment.paymentMethod ?? null,
            paymentDestination: payment.paymentDestination ?? null,
            zeroReason: payment.zeroReason ?? null,
            comment: payment.comment?.trim() || null,
            differenceReason: payment.differenceReason?.trim() || null,
            receivedAt: payment.receivedAt
              ? new Date(payment.receivedAt).toISOString()
              : null,
          })),
        }),
      )
      .digest("hex");
  }

  private async normalizeCompletionPayments(
    tx: Prisma.TransactionClient,
    order: OneTimeOrderView,
    input: OneTimeOrderCompletionPaymentDto[],
    actorUserId: string,
    excludePaymentId?: string,
    allowedHistoricalRecipientIds: readonly string[] = [],
  ): Promise<NormalizedOneTimeOrderCompletionPayment[]> {
    const requestedRecipientIds = Array.from(
      new Set(
        input
          .map((payment) => payment.recipientUserId ?? null)
          .filter((userId): userId is string => Boolean(userId)),
      ),
    );
    const activeRecipients =
      requestedRecipientIds.length === 0
        ? []
        : await tx.user.findMany({
            where: {
              id: { in: requestedRecipientIds },
              isActive: true,
              deletedAt: null,
            },
            select: { id: true },
          });
    const allowedRecipientIds = new Set(
      activeRecipients.map((user) => user.id),
    );
    for (const userId of allowedHistoricalRecipientIds) {
      allowedRecipientIds.add(userId);
    }

    const noPaymentCount = input.filter((payment) =>
      new Prisma.Decimal(payment.amount).isZero(),
    ).length;
    if (noPaymentCount > 0 && input.length !== 1) {
      throw new BadRequestException(
        "No-payment state must be the only completion payment row",
      );
    }

    const defaultReceivedAt = new Date();
    const payments = input.map((payment) => {
      const amount = new Prisma.Decimal(payment.amount);
      const recipientUserId = payment.recipientUserId ?? null;
      const comment = payment.comment?.trim() || null;
      const zeroReason = payment.zeroReason ?? null;
      const differenceReason = payment.differenceReason?.trim() || null;
      const paymentMethod = payment.paymentMethod ?? null;
      const paymentDestination = payment.paymentDestination ?? null;
      const isNoPayment = amount.isZero();

      if (isNoPayment) {
        if (!zeroReason) {
          throw new BadRequestException("Zero payment requires reason");
        }
        if (recipientUserId || paymentMethod || paymentDestination) {
          throw new BadRequestException(
            "No-payment state must not contain payment method, destination or recipient",
          );
        }
        if (zeroReason === "other" && !comment) {
          throw new BadRequestException("Other zero reason requires comment");
        }
      } else {
        if (zeroReason) {
          throw new BadRequestException(
            "Zero payment reason is allowed only for zero amount",
          );
        }
        if (!paymentMethod || !paymentDestination) {
          throw new BadRequestException(
            "Actual receipt requires payment method and destination",
          );
        }

        if (paymentDestination === "manager_accountability") {
          if (!recipientUserId) {
            throw new BadRequestException(
              "Manager accountability payment requires recipient",
            );
          }
          if (!allowedRecipientIds.has(recipientUserId)) {
            throw new BadRequestException(
              "Payment recipient must be an active eligible user",
            );
          }
        } else if (recipientUserId) {
          throw new BadRequestException(
            "Organization payment must not have personal recipient",
          );
        }

        if (
          (paymentMethod === "cash" ||
            paymentMethod === "personal_card_transfer") &&
          paymentDestination !== "manager_accountability"
        ) {
          throw new BadRequestException(
            "Selected payment method requires manager accountability destination",
          );
        }
        if (
          paymentMethod === "organization_transfer" &&
          paymentDestination !== "organization"
        ) {
          throw new BadRequestException(
            "Organization transfer requires organization destination",
          );
        }
        if (paymentMethod === "other" && !comment) {
          throw new BadRequestException(
            "Other payment method requires comment",
          );
        }
      }

      return {
        recipientUserId: isNoPayment ? null : recipientUserId,
        amount,
        paymentMethod: isNoPayment ? null : paymentMethod,
        paymentDestination: isNoPayment ? null : paymentDestination,
        zeroReason,
        comment,
        differenceReason,
        receivedAt: payment.receivedAt
          ? new Date(payment.receivedAt)
          : defaultReceivedAt,
        recordedByUserId: actorUserId,
        status: "active",
      };
    });

    const existingTotal = await tx.oneTimeOrderCompletionPayment.aggregate({
      where: {
        oneTimeOrderId: order.id,
        status: "active",
        id: excludePaymentId ? { not: excludePaymentId } : undefined,
      },
      _sum: { amount: true },
    });
    const cumulativeTotal = payments.reduce(
      (sum, payment) => sum.add(payment.amount),
      existingTotal._sum.amount ?? new Prisma.Decimal(0),
    );

    const isExplicitNoPayment =
      payments.length === 1 &&
      payments[0]!.amount.isZero() &&
      Boolean(payments[0]!.zeroReason);

    if (
      order.agreedSum !== null &&
      !cumulativeTotal.equals(order.agreedSum) &&
      !isExplicitNoPayment &&
      !payments.some((payment) => payment.differenceReason)
    ) {
      throw new BadRequestException({
        code: "ACTUAL_AMOUNT_DIFFERENCE_REASON_REQUIRED",
        message:
          "Укажите причину расхождения фактической и согласованной суммы",
      });
    }

    return payments;
  }

  private async createAccountabilityReceiptFunding(
    tx: Prisma.TransactionClient,
    params: {
      payment: {
        id: string;
        oneTimeOrderId: string;
        recipientUserId: string | null;
        amount: Prisma.Decimal;
        paymentDestination: string | null;
        comment: string | null;
        receivedAt: Date;
      };
      completionId: string;
      actorUserId: string;
    },
  ): Promise<string | null> {
    if (
      params.payment.paymentDestination !== "manager_accountability" ||
      params.payment.amount.isZero()
    ) {
      return null;
    }

    const recipientUserId = params.payment.recipientUserId;

    if (!recipientUserId) {
      throw new BadRequestException(
        "Manager accountability payment requires recipient",
      );
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${"accountability:" + recipientUserId}))::text`,
    );
    let account = await tx.accountabilityAccount.findUnique({
      where: { userId: recipientUserId },
    });

    if (account) {
      await tx.$queryRaw`SELECT "id" FROM "accountability_accounts" WHERE "id" = ${account.id} FOR UPDATE`;
      account = await tx.accountabilityAccount.findUniqueOrThrow({
        where: { id: account.id },
      });
    } else {
      account = await tx.accountabilityAccount.create({
        data: {
          userId: recipientUserId,
          status: "active",
        },
      });
    }

    if (account.status === "closing_requested") {
      const requestedClosures = await tx.accountabilityClosure.findMany({
        where: {
          accountabilityAccountId: account.id,
          status: "requested",
        },
        select: { id: true },
      });
      if (requestedClosures.length !== 1) {
        throw new ConflictException(
          "Accountability closing state is inconsistent",
        );
      }
      const closureId = requestedClosures[0]!.id;
      await tx.$queryRaw`
        SELECT "id"
        FROM "accountability_closures"
        WHERE "id" = ${closureId}
        FOR UPDATE
      `;
      const pendingApprovals = await tx.approvalRequest.findMany({
        where: {
          approvalType: ACCOUNTABILITY_CLOSURE_CONFIRMATION_TYPE,
          sourceEntityType: ACCOUNTABILITY_CLOSURE_APPROVAL_SOURCE_ENTITY_TYPE,
          sourceEntityId: closureId,
          status: "pending",
        },
        select: { id: true },
      });
      if (pendingApprovals.length !== 1) {
        throw new ConflictException(
          "Accountability closure approval state is inconsistent",
        );
      }
      const approvalId = pendingApprovals[0]!.id;
      await tx.$queryRaw`
        SELECT "id"
        FROM "approval_requests"
        WHERE "id" = ${approvalId}
        FOR UPDATE
      `;
      const reopenedAt = new Date();
      const reason = "Automatically cancelled by a new one-time order receipt";
      const closureUpdate = await tx.accountabilityClosure.updateMany({
        where: { id: closureId, status: "requested" },
        data: {
          status: "rejected",
          rejectedByUserId: params.actorUserId,
          rejectedAt: reopenedAt,
          comment: reason,
        },
      });
      const approvalUpdate = await tx.approvalRequest.updateMany({
        where: { id: approvalId, status: "pending" },
        data: {
          status: "cancelled",
          cancelledByUserId: params.actorUserId,
          cancelledAt: reopenedAt,
          decisionComment: reason,
        },
      });
      if (closureUpdate.count !== 1 || approvalUpdate.count !== 1) {
        throw new ConflictException("Accountability closure state changed");
      }
      await this.writeAuditEvent(tx, {
        entityType: "accountability_closure",
        entityId: closureId,
        actorUserId: params.actorUserId,
        action: "accountability_closure.cancelled_by_one_time_order_receipt",
        oldValues: { status: "requested" },
        newValues: { status: "rejected", reason },
      });
      await this.writeAuditEvent(tx, {
        entityType: "approval_request",
        entityId: approvalId,
        actorUserId: params.actorUserId,
        action: "approval.request.cancelled",
        oldValues: { status: "pending" },
        newValues: {
          status: "cancelled",
          reason,
          sourceEntityId: closureId,
        },
      });
    } else if (account.status !== "active" && account.status !== "closed") {
      throw new ConflictException(
        "Accountability account does not accept order receipts",
      );
    }

    if (account.status !== "active") {
      const accountUpdate = await tx.accountabilityAccount.updateMany({
        where: { id: account.id, status: account.status },
        data: { status: "active" },
      });
      if (accountUpdate.count !== 1) {
        throw new ConflictException("Accountability account state changed");
      }
      await this.writeAuditEvent(tx, {
        entityType: "accountability_account",
        entityId: account.id,
        actorUserId: params.actorUserId,
        action: "accountability_account.reopened_by_one_time_order_receipt",
        oldValues: { status: account.status },
        newValues: {
          status: "active",
          oneTimeOrderId: params.payment.oneTimeOrderId,
          oneTimeOrderCompletionId: params.completionId,
        },
      });
    }

    const funding = await tx.accountabilityFunding.create({
      data: {
        accountabilityAccountId: account.id,
        amount: params.payment.amount,
        comment: params.payment.comment,
        issuedByUserId: params.actorUserId,
        issuedAt: params.payment.receivedAt,
        fundingType: "one_time_order_receipt",
        entryDirection: "credit",
        oneTimeOrderPaymentId: params.payment.id,
        oneTimeOrderId: params.payment.oneTimeOrderId,
        oneTimeOrderCompletionId: params.completionId,
        recordedByUserId: params.actorUserId,
      },
    });

    await this.writeAuditEvent(tx, {
      entityType: "accountability_funding",
      entityId: funding.id,
      actorUserId: params.actorUserId,
      action: "accountability_funding.one_time_order_receipt_created",
      newValues: {
        accountabilityAccountId: account.id,
        amount: params.payment.amount.toNumber(),
        fundingType: "one_time_order_receipt",
        entryDirection: "credit",
        oneTimeOrderPaymentId: params.payment.id,
        oneTimeOrderId: params.payment.oneTimeOrderId,
        oneTimeOrderCompletionId: params.completionId,
      },
    });

    return funding.id;
  }

  private mapSpecificationItem(
    item: OneTimeOrderSpecificationItemView,
    attachments: SafeFileResponseDto[],
  ): OneTimeOrderSpecificationItemResponseDto {
    return {
      id: item.id,
      oneTimeOrderId: item.oneTimeOrderId,
      title: item.title,
      description: item.description,
      sortOrder: item.sortOrder,
      requiresAttachment: false,
      isCompleted: item.isCompleted,
      completedAt: item.completedAt?.toISOString() ?? null,
      completedBy: item.completedBy
        ? {
            id: item.completedBy.id,
            login: item.completedBy.login,
            fullName: item.completedBy.fullName,
          }
        : null,
      createdBy: {
        id: item.createdBy.id,
        login: item.createdBy.login,
        fullName: item.createdBy.fullName,
      },
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      attachments,
    };
  }

  private async listSpecificationItemAttachments(
    currentUser: CurrentAuthUser,
    itemId: string,
  ): Promise<SafeFileResponseDto[]> {
    const attachments = await this.listAttachmentsByEntityIds(
      currentUser,
      "one_time_order_specification_item",
      [itemId],
    );

    return attachments.get(itemId) ?? [];
  }

  private specificationAuditValues(
    item: OneTimeOrderSpecificationItemView,
  ): Record<string, string | number | boolean | null> {
    return {
      title: item.title,
      description: item.description,
      sortOrder: item.sortOrder,
      requiresAttachment: item.requiresAttachment,
      isCompleted: item.isCompleted,
      completedAt: item.completedAt?.toISOString() ?? null,
      completedByUserId: item.completedByUserId,
    };
  }

  private async lockSpecification(
    tx: Prisma.TransactionClient,
    oneTimeOrderId: string,
    currentUser: CurrentAuthUser,
  ): Promise<void> {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${oneTimeOrderId}))`,
    );
    const orders = await tx.$queryRaw<Array<{ status: string }>>`
      SELECT "status" FROM "one_time_orders" WHERE "id" = ${oneTimeOrderId} FOR UPDATE
    `;
    await lockActorAccessRevision(tx, currentUser);
    if (!orders[0]) throw new NotFoundException('One-time order not found');
    if (orders[0].status === 'completed' || orders[0].status === 'cancelled') {
      throw new ConflictException('One-time order specification is read-only in the current status');
    }
  }

  private async writeSpecificationAudit(
    tx: Prisma.TransactionClient,
    params: {
      oneTimeOrderId: string;
      actorUserId: string;
      action: string;
      itemId: string;
      oldValues: Record<string, string | number | boolean | null> | null;
      newValues: Record<string, string | number | boolean | null> | null;
    },
  ): Promise<void> {
    await this.writeAuditEvent(tx, {
      entityType: "one_time_order",
      entityId: params.oneTimeOrderId,
      actorUserId: params.actorUserId,
      action: params.action,
      oldValues: params.oldValues,
      newValues: params.newValues,
      metadata: {
        specificationItemId: params.itemId,
      },
    });
  }

  private async writeAuditEvent(
    tx: Prisma.TransactionClient,
    params: {
      entityType: string;
      entityId: string;
      actorUserId?: string | null;
      action: string;
      oldValues?: Prisma.InputJsonValue | null;
      newValues?: Prisma.InputJsonValue | null;
      metadata?: Prisma.InputJsonValue | null;
    },
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        entityType: params.entityType,
        entityId: params.entityId,
        actorUserId: params.actorUserId ?? null,
        action: params.action,
        ...(params.oldValues === undefined
          ? {}
          : {
              oldValues:
                params.oldValues === null ? Prisma.JsonNull : params.oldValues,
            }),
        ...(params.newValues === undefined
          ? {}
          : {
              newValues:
                params.newValues === null ? Prisma.JsonNull : params.newValues,
            }),
        ...(params.metadata === undefined
          ? {}
          : {
              metadata:
                params.metadata === null ? Prisma.JsonNull : params.metadata,
            }),
      },
    });
  }

  private mapComment(
    item: {
      id: string;
      oneTimeOrderId: string;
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
    attachments: SafeFileResponseDto[],
  ): OneTimeOrderCommentResponseDto {
    return {
      id: item.id,
      oneTimeOrderId: item.oneTimeOrderId,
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

  private mapDailyReport(
    item: OneTimeOrderDailyReportView,
    attachments: SafeFileResponseDto[],
  ): OneTimeOrderDailyReportResponseDto {
    return {
      id: item.id,
      oneTimeOrderId: item.oneTimeOrderId,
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

  private mapPhoto(
    item: OneTimeOrderPhotoView,
    attachments: SafeFileResponseDto[],
    capabilities: {
      canDelete: boolean;
      canRestore: boolean;
    },
  ): OneTimeOrderPhotoResponseDto {
    return {
      id: item.id,
      oneTimeOrderId: item.oneTimeOrderId,
      category: item.photoCategory,
      comment: item.comment,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
      createdBy: {
        id: item.createdBy.id,
        login: item.createdBy.login,
        fullName: item.createdBy.fullName,
      },
      deletedAt: item.deletedAt?.toISOString() ?? null,
      deletedBy: item.deletedBy
        ? {
            id: item.deletedBy.id,
            login: item.deletedBy.login,
            fullName: item.deletedBy.fullName,
          }
        : null,
      deleteReason: item.deleteReason,
      restoredAt: item.restoredAt?.toISOString() ?? null,
      restoredBy: item.restoredBy
        ? {
            id: item.restoredBy.id,
            login: item.restoredBy.login,
            fullName: item.restoredBy.fullName,
          }
        : null,
      capabilities,
      attachments: item.deletedAt ? [] : attachments,
    };
  }

  private buildOrderChanges(
    previous: OneTimeOrderView,
    next: OneTimeOrderView,
  ): Record<
    string,
    {
      oldValue: AuditPrimitive;
      newValue: AuditPrimitive;
    }
  > {
    const fields: Array<
      keyof Pick<
        OneTimeOrderView,
        | "title"
        | "executionAddress"
        | "status"
        | "description"
        | "contactName"
        | "contactPhone"
        | "agreedSum"
        | "plannedPaymentMethod"
        | "financialNotes"
        | "expenseNotes"
        | "linkedObjectId"
      >
    > = [
      "title",
      "executionAddress",
      "status",
      "description",
      "contactName",
      "contactPhone",
      "agreedSum",
      "plannedPaymentMethod",
      "financialNotes",
      "expenseNotes",
      "linkedObjectId",
    ];
    const changes: Record<
      string,
      {
        oldValue: AuditPrimitive;
        newValue: AuditPrimitive;
      }
    > = {};

    for (const field of fields) {
      if (previous[field] !== next[field]) {
        changes[field] = {
          oldValue: (previous[field] as AuditPrimitive) ?? null,
          newValue: (next[field] as AuditPrimitive) ?? null,
        };
      }
    }

    for (const field of ["executionStartDate", "executionEndDate"] as const) {
      const previousDate = formatBusinessDate(previous[field]);
      const nextDate = formatBusinessDate(next[field]);

      if (previousDate !== nextDate) {
        changes[field] = {
          oldValue: previousDate,
          newValue: nextDate,
        };
      }
    }

    return changes;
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

  private assertCanViewAllReviews(currentUser: CurrentAuthUser): void {
    if (!canEnterAccessModule(currentUser, 'one_time_orders.access',
      ['one_time_orders.review.view_all'], this.hasLegacyAllReviewsAccess(currentUser))) {
      throw new ForbiddenException(
        "One-time order review registry access denied",
      );
    }
  }

  private hasLegacyAllReviewsAccess(currentUser: CurrentAuthUser): boolean {
    return hasWideOneTimeOrderAccess(this.getRoleCodes(currentUser)) ||
      hasOneTimeOrderPermission(this.getPermissionCodes(currentUser), ONE_TIME_ORDER_REVIEW_VIEW_ALL_PERMISSION);
  }

  private async notifyOrderCreated(
    tx: Prisma.TransactionClient,
    order: { id: string; title: string },
    assignedManagerUserIds: string[],
    actorUserId: string,
  ): Promise<void> {
    const [managerUserIds, leadershipUserIds] = await Promise.all([
      this.notificationsService.listActiveUserIdsByRoles(
        [...ONE_TIME_ORDER_MANAGER_ROLE_CODES],
        tx,
      ),
      this.notificationsService.listActiveUserIdsByRoles(
        [...LEADERSHIP_OBJECT_ROLE_CODES],
        tx,
      ),
    ]);
    await this.notificationsService.createForRecipients(
      {
        recipientUserIds: [
          ...assignedManagerUserIds,
          ...managerUserIds,
          ...leadershipUserIds,
        ].filter((userId) => userId !== actorUserId),
        type: "one_time_order.created",
        title: "Создан новый разовый заказ",
        body: order.title,
        entityType: "one_time_order",
        entityId: order.id,
        targetUrl: `/one-time-orders/${encodeURIComponent(order.id)}`,
        dedupeKey: `one-time-order:${order.id}:created`,
      },
      tx,
    );
  }

  private async notifyOrderChanged(
    tx: Prisma.TransactionClient,
    order: { id: string; title: string; updatedAt: Date },
    assignedManagerUserIds: string[],
    actorUserId: string,
  ): Promise<void> {
    const leadershipUserIds =
      await this.notificationsService.listActiveUserIdsByRoles(
        [...LEADERSHIP_OBJECT_ROLE_CODES],
        tx,
      );
    await this.notificationsService.createForRecipients(
      {
        recipientUserIds: [
          ...assignedManagerUserIds,
          ...leadershipUserIds,
        ].filter((userId) => userId !== actorUserId),
        type: "one_time_order.updated",
        title: "Изменён разовый заказ",
        body: order.title,
        entityType: "one_time_order",
        entityId: order.id,
        targetUrl: `/one-time-orders/${encodeURIComponent(order.id)}`,
        dedupeKey: `one-time-order:${order.id}:updated:${order.updatedAt.toISOString()}`,
      },
      tx,
    );
  }

  private async notifyOrderAssignmentChanged(
    tx: Prisma.TransactionClient,
    order: { id: string; title: string; updatedAt: Date },
    managerUserIds: string[],
    actorUserId: string,
    action: "назначен" | "снят",
  ): Promise<void> {
    const leadershipUserIds =
      await this.notificationsService.listActiveUserIdsByRoles(
        [...LEADERSHIP_OBJECT_ROLE_CODES],
        tx,
      );
    await this.notificationsService.createForRecipients(
      {
        recipientUserIds: [...managerUserIds, ...leadershipUserIds].filter(
          (userId) => userId !== actorUserId,
        ),
        type: `one_time_order.manager_${action === "назначен" ? "assigned" : "removed"}`,
        title: `Менеджер ${action} на разовый заказ`,
        body: order.title,
        entityType: "one_time_order",
        entityId: order.id,
        targetUrl: `/one-time-orders/${encodeURIComponent(order.id)}`,
        dedupeKey: `one-time-order:${order.id}:manager:${action}:${order.updatedAt.toISOString()}`,
      },
      tx,
    );
  }

  private assertCanAccessRegistry(currentUser: CurrentAuthUser): void {
    if (
      !decideAccess(currentUser, 'one_time_orders.access', canAccessOneTimeOrders(
        this.getRoleCodes(currentUser),
        this.getPermissionCodes(currentUser),
      ))
    ) {
      throw new ForbiddenException("One-time order registry access denied");
    }
  }

  private getPermissionCodes(currentUser: CurrentAuthUser): string[] {
    return currentUser.permissionCodes ?? [];
  }

  private parseRegistryDate(value: string): Date {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day!));

    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month! - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new BadRequestException("Registry date filter is invalid");
    }

    return date;
  }

  private startOfToday(): Date {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  private async listAttachmentsByEntityIds(
    currentUser: CurrentAuthUser,
    entityType: string,
    entityIds: string[],
  ): Promise<Map<string, SafeFileResponseDto[]>> {
    const map = new Map<string, SafeFileResponseDto[]>();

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
        file: true,
      },
      orderBy: {
        createdAt: "asc",
      },
    });

    const targets = new Map(await Promise.all(entityIds.map(async entityId =>
      [entityId, await resourceAccessTarget(this.prisma, entityType, entityId)] as const,
    )));
    for (const row of rows) {
      const target = targets.get(row.entityId);
      if (!decideAccess(currentUser, 'files.read', true, {
        resourceType: 'file', resourceId: row.file.id,
        ownerUserId: row.file.uploadedByUserId ?? undefined,
        assignedUserIds: target?.context.assignedUserIds,
        parents: target ? [target] : [],
      })) continue;
      const items = map.get(row.entityId) ?? [];
      items.push(mapSafeFileResponse(row.file as StoredFileView));
      map.set(row.entityId, items);
    }

    return map;
  }
}
