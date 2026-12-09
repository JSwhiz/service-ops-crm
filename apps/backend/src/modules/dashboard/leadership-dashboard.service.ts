import { ForbiddenException, Injectable } from '@nestjs/common';

import { loadAttendanceDaySignals } from '../object-operations/object-attendance-signals';
import { AccountabilityService } from '../accountability/accountability.service';
import { ApprovalRequestResponseDto } from '../approvals/dto/approval-request-response.dto';
import { ApprovalsService } from '../approvals/approvals.service';
import { CandidatesService } from '../candidates/candidates.service';
import { EmployeesService } from '../employees/employees.service';
import { ObjectResponseDto } from '../objects/dto/object-response.dto';
import { ObjectsService } from '../objects/objects.service';
import { OneTimeOrderAttentionService } from '../one-time-orders/one-time-order-attention.service';
import { PrismaService } from '../prisma/prisma.service';
import { TaskListResponseDto, TaskResponseDto } from '../tasks/dto/task-response.dto';
import { TasksService } from '../tasks/tasks.service';

import type { AccessSubject } from '../users-access/types/access-policy.type';
import { assertDashboardAccess, dashboardObjectIds, dashboardObjectWhere, dashboardSection } from './dashboard-access.util';

interface CurrentAuthUser extends AccessSubject {
  id: string;
  login: string;
  fullName: string;
  roleCode: string;
  roleCodes?: string[];
  permissionCodes?: string[];
  isActive: boolean;
}

type ObjectIssueCode =
  | 'no_responsible'
  | 'no_employees'
  | 'attendance_missing'
  | 'daily_report_missing';

type AttentionTone = 'danger' | 'warning' | 'neutral';

export interface LeadershipAttentionItem {
  id: string;
  kind: 'object_issue' | 'task' | 'approval' | 'overdue_orders';
  badge: string;
  tone: AttentionTone;
  title: string;
  subtitle: string;
  meta: string;
  objectIssueCode?: ObjectIssueCode;
  taskId?: string;
  approval?: {
    id: string;
    sourceEntityType: string;
    sourceEntityId: string;
  };
}

export interface LeadershipDashboardObjectPreview {
  id: string;
  name: string;
  address: string;
  responsible: { id: string; login: string; fullName: string } | null;
  employeeCount: number;
  issues: ObjectIssueCode[];
}

export interface LeadershipDashboardResponse {
  generatedAt: string;
  timeZone: 'Europe/Moscow';
  attention: {
    total: number;
    items: LeadershipAttentionItem[];
    objectIssues: {
      noResponsible: number;
      noEmployees: number;
      attendanceMissing: number;
      dailyReportMissing: number;
    };
    pendingApprovals: number;
    overdueTasks: number;
    awaitingConfirmationTasks: number;
  };
  today: {
    activeObjects: number;
    employeesOnObjects: number;
    objectsWithoutAttendanceMark: number;
    oneTimeOrders: number;
    decisionsRequired: number;
  };
  tasks: {
    totalRelevant: number;
    items: TaskResponseDto[];
  };
  money: {
    available: boolean;
    submittedExpenses: number;
    closingRequestedAccounts: number;
    oneTimeOrderReceipts: { count: number; amount: number };
  };
  objects: {
    active: number;
    problematic: number;
    items: LeadershipDashboardObjectPreview[];
  };
  orders: {
    totalAccessible: number;
    items: Array<{
      id: string;
      title: string;
      status: string;
      executionAddress: string;
      executionStartDate: string | null;
      deadlineAt: string | null;
      isOverdue: boolean;
      linkedObject: { id: string; name: string } | null;
    }>;
  };
  people: {
    available: boolean;
    activeEmployees: number;
    employeesWithoutActiveObject: number;
    overdueCandidateSla: number | null;
    userAbsencesAvailable: boolean;
    userAbsencesToday: number | null;
  };
}

const LEADERSHIP_DASHBOARD_ROLE_CODES = new Set([
  'founder',
  'deputy_founder',
  'director',
  'corporate_director',
  'deputy_director',
]);
const PREVIEW_LIMIT = 5;
const EXPANDED_LIMIT = 14;
const orderCountForms = new Intl.PluralRules('ru');

function getRoleCodes(user: CurrentAuthUser): string[] {
  return user.roleCodes?.length ? user.roleCodes : [user.roleCode];
}

function getMoscowClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const value = (type: string): string =>
    parts.find((item) => item.type === type)?.value ?? '0';
  const year = Number(value('year'));
  const month = Number(value('month'));
  const day = Number(value('day'));
  const hour = Number(value('hour'));
  const minute = Number(value('minute'));
  const dayStartUtc = new Date(Date.UTC(year, month - 1, day, -3, 0, 0));
  return {
    date: `${value('year')}-${value('month')}-${value('day')}`,
    minutes: hour * 60 + minute,
    dayStartUtc,
    nextDayStartUtc: new Date(dayStartUtc.getTime() + 86_400_000),
  };
}

function dateKey(value: string | null): string | null {
  return value ? value.slice(0, 10) : null;
}

function taskIsMine(task: TaskResponseDto, userId: string): boolean {
  return Boolean(
    task.myAssignment ||
      task.assignees.some((assignee) => assignee.id === userId && assignee.isActive),
  );
}

function rankTasks(items: TaskResponseDto[], userId: string, today: string): TaskResponseDto[] {
  const rank = (task: TaskResponseDto): number => {
    if (dateKey(task.dueAt) === today) return 0;
    if (dateKey(task.createdAt) === today) return 1;
    return task.dueAt ? 2 : 3;
  };
  return items
    .filter((task) => !['completed', 'cancelled'].includes(task.status))
    .filter((task) => taskIsMine(task, userId))
    .sort((a, b) => {
      const byRank = rank(a) - rank(b);
      if (byRank !== 0) return byRank;
      const aDue = a.dueAt ? new Date(a.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
      const bDue = b.dueAt ? new Date(b.dueAt).getTime() : Number.MAX_SAFE_INTEGER;
      return aDue !== bDue
        ? aDue - bDue
        : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
}

function formatShortDate(value: string | null): string {
  if (!value) return 'Без срока';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: 'short',
  }).format(new Date(value));
}

function taskMeta(task: TaskResponseDto, today: string): string {
  if (task.isOverdue) return task.dueAt ? `до ${formatShortDate(task.dueAt)}` : 'Просрочено';
  if (dateKey(task.dueAt) === today) return 'Сегодня';
  return formatShortDate(task.dueAt);
}

function approvalAttentionItem(item: ApprovalRequestResponseDto): LeadershipAttentionItem {
  return {
    id: `approval-${item.id}`,
    kind: 'approval',
    badge: 'Согласование',
    tone: 'warning',
    title: item.summary.title,
    subtitle: item.summary.subtitle ?? 'Ожидает решения',
    meta: formatShortDate(item.createdAt),
    approval: {
      id: item.id,
      sourceEntityType: item.sourceEntityType,
      sourceEntityId: item.sourceEntityId,
    },
  };
}

@Injectable()
export class LeadershipDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly objectsService: ObjectsService,
    private readonly tasksService: TasksService,
    private readonly orderAttention: OneTimeOrderAttentionService,
    private readonly approvalsService: ApprovalsService,
    private readonly accountabilityService: AccountabilityService,
    private readonly employeesService: EmployeesService,
    private readonly candidatesService: CandidatesService,
  ) {}

  async getDashboard(
    user: CurrentAuthUser,
    expanded = false,
  ): Promise<LeadershipDashboardResponse> {
    assertDashboardAccess(user,'leadership',getRoleCodes(user).some(code=>LEADERSHIP_DASHBOARD_ROLE_CODES.has(code)));

    const now = new Date();
    const clock = getMoscowClock(now);
    const [objectsResult, tasksResult, ordersResult, approvals] = await Promise.all([
      dashboardSection(()=>this.objectsService.listObjects(user, { status: 'active' }), []),
      dashboardSection(()=>this.tasksService.listTasks(user, {
        page: 1,
        limit: 100,
        sortBy: 'dueAt',
        sortDirection: 'asc',
      }), []),
      dashboardSection(
        () => this.orderAttention.getDashboardSummary(user, now, clock.date),
        { items: [], totalAccessible: 0, overdueTotal: 0, startingToday: 0 },
      ),
      dashboardSection(()=>this.approvalsService.listRequests(user, { status: 'pending' }), []),
    ]);

    const activeObjects: ObjectResponseDto[] = Array.isArray(objectsResult)
      ? objectsResult
      : objectsResult.items;
    const taskItems = Array.isArray(tasksResult)
      ? tasksResult
      : (tasksResult as TaskListResponseDto).items;
    const actionableApprovals = approvals.filter(({ capabilities }) =>
      capabilities.canApprove || capabilities.canReject,
    );
    const signalMap = await this.loadObjectSignals(activeObjects, clock,user);
    const mappedObjects = activeObjects.map((object) =>
      this.mapObjectPreview(object, signalMap.get(object.id)),
    );
    const problemObjects = mappedObjects.filter((object) => object.issues.length > 0);
    const objectPreview = [
      ...problemObjects,
      ...mappedObjects.filter((object) => object.issues.length === 0),
    ].slice(0, 4);

    const uniqueEmployees = new Set(
      activeObjects.flatMap((object) => object.employees.map((employee) => employee.id)),
    );
    const [money, people] = await Promise.all([
      this.loadMoney(user),
      this.loadPeople(user),
    ]);

    const countIssue = (code: ObjectIssueCode): number =>
      problemObjects.filter((object) => object.issues.includes(code)).length;
    const noResponsible = countIssue('no_responsible');
    const noEmployees = countIssue('no_employees');
    const attendanceMissing = countIssue('attendance_missing');
    const dailyReportMissing = countIssue('daily_report_missing');
    const overdueTasks = taskItems.filter(
      (task) => task.isOverdue && !['completed', 'cancelled'].includes(task.status),
    );
    const confirmationTasks = taskItems.filter(
      (task) => task.status === 'awaiting_confirmation' && !task.isOverdue,
    );

    const attentionItems = this.buildAttentionItems({
      noResponsible,
      noEmployees,
      attendanceMissing,
      dailyReportMissing,
      overdueOrders: ordersResult.overdueTotal,
      overdueTasks,
      confirmationTasks,
      approvals: actionableApprovals,
      today: clock.date,
    });
    const attentionTaskIds = new Set(attentionItems.flatMap(item => item.taskId ? [item.taskId] : []));
    const rankedTasks = rankTasks(taskItems.filter(task => !attentionTaskIds.has(task.id)), user.id, clock.date);
    const itemLimit = expanded ? EXPANDED_LIMIT : PREVIEW_LIMIT;

    return {
      generatedAt: now.toISOString(),
      timeZone: 'Europe/Moscow',
      attention: {
        total: attentionItems.length,
        items: attentionItems.slice(0, itemLimit),
        objectIssues: {
          noResponsible,
          noEmployees,
          attendanceMissing,
          dailyReportMissing,
        },
        pendingApprovals: approvals.length,
        overdueTasks: overdueTasks.length,
        awaitingConfirmationTasks: confirmationTasks.length,
      },
      today: {
        activeObjects: activeObjects.length,
        employeesOnObjects: uniqueEmployees.size,
        objectsWithoutAttendanceMark: attendanceMissing,
        oneTimeOrders: ordersResult.startingToday,
        decisionsRequired: actionableApprovals.length,
      },
      tasks: {
        totalRelevant: rankedTasks.length,
        items: rankedTasks.slice(0, itemLimit),
      },
      money,
      objects: {
        active: activeObjects.length,
        problematic: problemObjects.length,
        items: objectPreview,
      },
      orders: {
        totalAccessible: ordersResult.totalAccessible,
        items: ordersResult.items,
      },
      people,
    };
  }

  private buildAttentionItems(params: {
    noResponsible: number;
    noEmployees: number;
    attendanceMissing: number;
    dailyReportMissing: number;
    overdueOrders: number;
    overdueTasks: TaskResponseDto[];
    confirmationTasks: TaskResponseDto[];
    approvals: ApprovalRequestResponseDto[];
    today: string;
  }): LeadershipAttentionItem[] {
    const rows: LeadershipAttentionItem[] = [];
    const addObjectIssue = (
      count: number,
      code: ObjectIssueCode,
      badge: string,
      title: string,
      subtitle: string,
      meta: string,
    ): void => {
      if (!count) return;
      rows.push({
        id: `object-${code}`,
        kind: 'object_issue',
        objectIssueCode: code,
        badge,
        tone: 'warning',
        title,
        subtitle,
        meta,
      });
    };

    addObjectIssue(
      params.attendanceMissing,
      'attendance_missing',
      'Объекты',
      'Нет отметки присутствия',
      `${params.attendanceMissing} объектов без отправленной отметки`,
      'Сегодня',
    );
    addObjectIssue(
      params.dailyReportMissing,
      'daily_report_missing',
      'Отчёт',
      'Нет дневного отчёта',
      `${params.dailyReportMissing} объектов без отчёта после 17:00`,
      'Сегодня',
    );
    if (params.overdueOrders > 0) {
      const form = orderCountForms.select(params.overdueOrders);
      const label = form === 'one' ? 'заказ' : form === 'few' ? 'заказа' : 'заказов';
      rows.push({
        id: 'one-time-orders-overdue',
        kind: 'overdue_orders',
        badge: 'Заказы',
        tone: 'danger',
        title: 'Просроченные разовые заказы',
        subtitle: '',
        meta: `${params.overdueOrders} ${label}`,
      });
    }
    addObjectIssue(
      params.noResponsible,
      'no_responsible',
      'Объекты',
      'Нет ответственного',
      `${params.noResponsible} активных объектов без ответственного`,
      'Сейчас',
    );
    addObjectIssue(
      params.noEmployees,
      'no_employees',
      'Объекты',
      'Нет сотрудников',
      `${params.noEmployees} активных объектов без сотрудников`,
      'Сейчас',
    );

    rows.push(
      ...params.overdueTasks.map((task) => ({
        id: `task-overdue-${task.id}`,
        kind: 'task' as const,
        taskId: task.id,
        badge: 'Просрочено',
        tone: 'danger' as const,
        title: task.title,
        subtitle: task.targetName || 'Без привязки',
        meta: taskMeta(task, params.today),
      })),
      ...params.approvals.map(approvalAttentionItem),
      ...params.confirmationTasks.map((task) => ({
        id: `task-confirm-${task.id}`,
        kind: 'task' as const,
        taskId: task.id,
        badge: 'Подтверждение',
        tone: 'neutral' as const,
        title: task.title,
        subtitle: task.targetName || 'Без привязки',
        meta: taskMeta(task, params.today),
      })),
    );

    const seen = new Set<string>();
    return rows.filter((item) => {
      const key = item.taskId ? `task:${item.taskId}` : item.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private async loadObjectSignals(
    objects: ObjectResponseDto[],
    clock: ReturnType<typeof getMoscowClock>,
    user: CurrentAuthUser,
  ): Promise<Map<string, { attendanceMissing: boolean; dailyReportMissing: boolean }>> {
    const result = new Map<string, { attendanceMissing: boolean; dailyReportMissing: boolean }>();
    const ids = objects.map((object) => object.id);
    if (!ids.length) return result;
    const [attendanceAllowed,reportsAllowed]=await Promise.all([dashboardObjectIds(this.prisma,user,ids,'objects.attendance.read'),dashboardObjectIds(this.prisma,user,ids,'objects.reports.read')]);

    const attendanceRequired = clock.minutes >= 8 * 60 + 30;
    const reportRequired = clock.minutes >= 17 * 60;
    const [attendance, reports] = await Promise.all([
      attendanceRequired
        ? loadAttendanceDaySignals(this.prisma, [...attendanceAllowed], clock.date)
        : Promise.resolve(null),
      reportRequired
        ? this.prisma.objectDailyReport.findMany({
            where: {
              objectId: { in: ids }, object:dashboardObjectWhere(user,'objects.reports.read'),
              reportDate: new Date(`${clock.date}T00:00:00.000Z`),
            },
            select: { objectId: true },
          })
        : Promise.resolve([]),
    ]);
    const reportIds = new Set(reports.map((item) => item.objectId));
    for (const object of objects) {
      const day = attendance?.get(object.id);
      result.set(object.id, {
        attendanceMissing: day?.required === true && !day.submitted,
        dailyReportMissing: reportsAllowed.has(object.id)&&reportRequired && !reportIds.has(object.id),
      });
    }
    return result;
  }

  private mapObjectPreview(
    object: ObjectResponseDto,
    signal: { attendanceMissing: boolean; dailyReportMissing: boolean } | undefined,
  ): LeadershipDashboardObjectPreview {
    const issues: ObjectIssueCode[] = [];
    if (!object.responsible) issues.push('no_responsible');
    if (!object.employees.length) issues.push('no_employees');
    if (signal?.attendanceMissing) issues.push('attendance_missing');
    if (signal?.dailyReportMissing) issues.push('daily_report_missing');
    return {
      id: object.id,
      name: object.name,
      address: object.address,
      responsible: object.responsible,
      employeeCount: object.employees.length,
      issues,
    };
  }

  private async loadMoney(
    user: CurrentAuthUser,
  ): Promise<LeadershipDashboardResponse['money']> {
    try {
      const accounts = await this.accountabilityService.listAccounts(user);
      const accountIds = accounts.map((account) => account.accountId);
      const receiptAggregate = accountIds.length
        ? await this.prisma.accountabilityFunding.aggregate({
            where: {
              accountabilityAccountId: { in: accountIds },
              fundingType: 'one_time_order_receipt',
              entryDirection: 'credit',
            },
            _count: { _all: true },
            _sum: { amount: true },
          })
        : null;
      return {
        available: true,
        submittedExpenses: accounts.reduce(
          (sum, account) => sum + account.summary.submittedExpensesCount,
          0,
        ),
        closingRequestedAccounts: accounts.filter(
          (account) => account.status === 'closing_requested',
        ).length,
        oneTimeOrderReceipts: {
          count: receiptAggregate?._count._all ?? 0,
          amount: Number(receiptAggregate?._sum.amount ?? 0),
        },
      };
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return {
          available: false,
          submittedExpenses: 0,
          closingRequestedAccounts: 0,
          oneTimeOrderReceipts: { count: 0, amount: 0 },
        };
      }
      throw error;
    }
  }

  private async loadPeople(
    user: CurrentAuthUser,
  ): Promise<LeadershipDashboardResponse['people']> {
    try {
      const employeeBase = {
        archiveState: 'active' as const,
        sortBy: 'fullName' as const,
        sortOrder: 'asc' as const,
        page: 1,
        limit: 1,
      };
      const [active, unassigned, candidates] = await Promise.all([
        this.employeesService.listEmployees(user, employeeBase),
        this.employeesService.listEmployees(user, {
          ...employeeBase,
          hasActiveObjectAssignment: false,
        }),
        this.candidatesService
          .list(user, {
            archiveState: 'active',
            slaState: 'overdue',
            page: 1,
            limit: 1,
            sort: 'updatedAt',
            sortDirection: 'desc',
          })
          .catch(() => null),
      ]);
      return {
        available: true,
        activeEmployees: active.total,
        employeesWithoutActiveObject: unassigned.total,
        overdueCandidateSla: candidates?.total ?? null,
        userAbsencesAvailable: false,
        userAbsencesToday: null,
      };
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return {
          available: false,
          activeEmployees: 0,
          employeesWithoutActiveObject: 0,
          overdueCandidateSla: null,
          userAbsencesAvailable: false,
          userAbsencesToday: null,
        };
      }
      throw error;
    }
  }
}
