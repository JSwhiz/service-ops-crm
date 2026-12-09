import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { hasModuleDeny } from '../users-access/utils/access-policy.util';
import type { AccessSubject } from '../users-access/types/access-policy.type';

import { ListOneTimeOrderAttentionQueryDto } from './dto/list-one-time-order-attention-query.dto';
import { OneTimeOrderAttentionResponseDto } from './dto/one-time-order-attention-response.dto';
import { buildOneTimeOrderAccessWhere } from './utils/one-time-order-access.util';

interface CurrentAuthUser extends AccessSubject {
  id: string;
  roleCode: string;
  roleCodes?: string[];
  permissionCodes?: string[];
}

const openOrders: Prisma.OneTimeOrderWhereInput = { status: { notIn: ['completed', 'cancelled'] } };
const orderByDeadline: Prisma.OneTimeOrderOrderByWithRelationInput[] = [
  { deadlineAt: { sort: 'asc', nulls: 'last' } },
  { executionStartDate: { sort: 'asc', nulls: 'last' } },
  { createdAt: 'asc' },
  { id: 'asc' },
];
const previewSelect = {
  id: true,
  title: true,
  status: true,
  executionStartDate: true,
  deadlineAt: true,
  executionAddress: true,
  linkedObject: { select: { id: true, name: true } },
} satisfies Prisma.OneTimeOrderSelect;

function visibleOrders(user: CurrentAuthUser): Prisma.OneTimeOrderWhereInput {
  if (hasModuleDeny(user, 'one_time_orders.access')) {
    throw new ForbiddenException('One-time order registry access denied');
  }
  return buildOneTimeOrderAccessWhere({
    subject: user,
    currentUserId: user.id,
    roleCodes: user.roleCodes?.length ? user.roleCodes : [user.roleCode],
    permissionCodes: user.permissionCodes,
  });
}

function overdueDeadline(now: Date): Prisma.OneTimeOrderWhereInput {
  return { deadlineAt: { lt: now } };
}

function toPreview(row: Prisma.OneTimeOrderGetPayload<{ select: typeof previewSelect }>, now: Date) {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    executionAddress: row.executionAddress,
    linkedObject: row.linkedObject,
    executionStartDate: row.executionStartDate?.toISOString().slice(0, 10) ?? null,
    deadlineAt: row.deadlineAt?.toISOString() ?? null,
    isOverdue: row.deadlineAt !== null && row.deadlineAt < now,
  };
}

@Injectable()
export class OneTimeOrderAttentionService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    user: CurrentAuthUser,
    query: ListOneTimeOrderAttentionQueryDto,
  ): Promise<OneTimeOrderAttentionResponseDto> {
    const now = new Date();
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = (query.q ?? query.search)?.trim();
    const clauses: Prisma.OneTimeOrderWhereInput[] = [
      visibleOrders(user),
      openOrders,
    ];

    if (query.overdue) clauses.push(overdueDeadline(now));
    if (query.status) clauses.push({ status: query.status });
    if (query.managerUserId) {
      clauses.push({
        assignments: {
          some: {
            userId: query.managerUserId,
            assignmentRoleCode: 'one_time_manager',
            isActive: true,
          },
        },
      });
    }
    if (query.linkedObjectId) clauses.push({ linkedObjectId: query.linkedObjectId });
    if (query.dateFrom) clauses.push({ executionEndDate: { gte: new Date(`${query.dateFrom}T00:00:00.000Z`) } });
    if (query.dateTo) clauses.push({ executionStartDate: { lte: new Date(`${query.dateTo}T00:00:00.000Z`) } });
    if (search) {
      clauses.push({
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { executionAddress: { contains: search, mode: 'insensitive' } },
          { contactName: { contains: search, mode: 'insensitive' } },
          { contactPhone: { contains: search, mode: 'insensitive' } },
          { linkedObject: { name: { contains: search, mode: 'insensitive' } } },
          {
            assignments: {
              some: {
                assignmentRoleCode: 'one_time_manager',
                isActive: true,
                user: {
                  OR: [
                    { fullName: { contains: search, mode: 'insensitive' } },
                    { login: { contains: search, mode: 'insensitive' } },
                  ],
                },
              },
            },
          },
        ],
      });
    }

    const where: Prisma.OneTimeOrderWhereInput = { AND: clauses };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.oneTimeOrder.findMany({
        where,
        select: {
          ...previewSelect,
          executionEndDate: true,
          assignments: {
            where: { assignmentRoleCode: 'one_time_manager', isActive: true },
            select: {
              userId: true,
              user: { select: { login: true, fullName: true } },
            },
          },
        },
        orderBy: orderByDeadline,
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.oneTimeOrder.count({ where }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

    return {
      items: rows.map((row) => ({
        ...toPreview(row, now),
        executionEndDate: row.executionEndDate?.toISOString().slice(0, 10) ?? null,
        managers: row.assignments.map((assignment) => ({
          userId: assignment.userId,
          login: assignment.user.login,
          fullName: assignment.user.fullName,
        })),
      })),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getDashboardSummary(user: CurrentAuthUser, now: Date, scheduledDate: string) {
    const visible = visibleOrders(user);
    const openScope = [visible, openOrders];
    const [rows, totalAccessible, overdueTotal, startingToday] = await this.prisma.$transaction([
      this.prisma.oneTimeOrder.findMany({
        where: { AND: openScope },
        select: previewSelect,
        orderBy: orderByDeadline,
        take: 3,
      }),
      this.prisma.oneTimeOrder.count({ where: visible }),
      this.prisma.oneTimeOrder.count({ where: { AND: [...openScope, overdueDeadline(now)] } }),
      this.prisma.oneTimeOrder.count({ where: {
        AND: [...openScope, { executionStartDate: new Date(`${scheduledDate}T00:00:00.000Z`) }],
      } }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    return { items: rows.map((row) => toPreview(row, now)), totalAccessible, overdueTotal, startingToday };
  }
}
