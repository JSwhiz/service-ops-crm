import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockActorAccessRevision } from '../../common/access/lock-actor-access-revision';
import { projectCommittedWrite, type SavedWithoutAccess } from '../../common/access/project-committed-write';
import { loadAccessSubject } from '../../common/access/notification-access';
import type { AccessSubject } from '../users-access/types/access-policy.type';
import { decideAccess, hasModuleDeny } from '../users-access/utils/access-policy.util';
import { employeeAction, employeeObjectDenyWhere, employeePolicyWhere } from './utils/employee-policy.util';

import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  canViewObjectBasicProfile,
  canViewObjectByScope,
  canViewObjectCompensationRates,
} from '../objects/utils/object-access.util';
import { normalizeRatePolicy } from '../timesheets/utils/timesheet-rate-policy.util';

import { EmployeeAssignmentHistoryService } from './employee-assignment-history.service';
import { EmployeeScheduleService } from './employee-schedule.service';
import { parseSubstitutionBoundary } from './utils/substitution-boundary.util';
import { CreateEmployeeAvailabilityDto } from './dto/create-employee-availability.dto';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { CreateEmployeeSubstitutionDto } from './dto/create-employee-substitution.dto';
import { AssignEmployeeToObjectDto } from './dto/assign-employee-to-object.dto';
import { ChangeEmployeeStatusDto } from './dto/change-employee-status.dto';
import {
  EmployeeListItemDto,
  EmployeeListResponseDto,
} from './dto/employee-list-item.dto';
import { EmployeeObjectOptionDto } from './dto/employee-object-option.dto';
import { EmployeeCompensationDto, EmployeeResponseDto } from './dto/employee-response.dto';
import { EmployeeVersionDto } from './dto/employee-version.dto';
import {
  EmployeeAttendanceQueryDto,
  EmployeeAttendanceResponseDto,
} from './dto/employee-attendance.dto';
import {
  DeleteEmployeeAssignmentAsErrorDto,
  DeleteEmployeePermanentlyDto,
} from './dto/delete-employee-record.dto';
import {
  EmployeeObjectReferenceDto,
  EmployeePositionReferenceDto,
  ListEmployeeReferencesQueryDto,
} from './dto/list-employee-references-query.dto';
import { ListEmployeesQueryDto } from './dto/list-employees-query.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import {
  EMPLOYEE_AVAILABILITY_MODES,
  EMPLOYEE_SUBSTITUTION_STATUSES,
} from './constants/employee-hr.constants';
import {
  canArchiveEmployee,
  canCreateEmployee,
  canDeleteEmployeeAssignmentAsError,
  canDeleteEmployeePermanently,
  canEditEmployee,
  canManageEmployeeAssignments,
  canRestoreEmployee,
  canViewEmployeesHr,
} from './utils/employee-hr-access.util';

interface CurrentAuthUser extends AccessSubject {
  id: string;
  login: string;
  fullName: string;
  roleCode: string;
  roleCodes?: string[];
  permissionCodes?: string[];
  isActive: boolean;
}

interface EmployeeDocumentState {
  passportReceived: boolean;
  passportReceivedAt: Date | null;
  passportReceivedByUserId: string | null;
  contractReceived: boolean;
  contractReceivedAt: Date | null;
  contractReceivedByUserId: string | null;
}

const MONTHLY_RATE_POLICY_TYPES = new Set([
  'monthly_fixed',
  'monthly_excluding_holidays',
  'shift_2_2_fixed',
]);

function compensationUnit(ratePolicyType: string): 'shift' | 'month' {
  return MONTHLY_RATE_POLICY_TYPES.has(ratePolicyType) ? 'month' : 'shift';
}

/** Phones as stored, falling back to the legacy single number. */
export function employeePhones(employee: { phone: string | null; phones: string[] }): string[] {
  if (employee.phones.length) return employee.phones;
  return employee.phone ? [employee.phone] : [];
}

/**
 * Normalises phone input: `phones` wins over the legacy single `phone`; the
 * first number is mirrored into `phone` for search and exports.
 */
function employeePhoneData(
  payload: { phone?: string | null; phones?: string[] },
  existing: { phone: string | null; phones: string[] },
): { phone: string | null; phones: string[] } {
  let phones: string[];
  if (payload.phones !== undefined) {
    phones = payload.phones;
  } else {
    const rest = employeePhones(existing).slice(1);
    phones = payload.phone ? [payload.phone, ...rest] : rest;
  }
  const unique = [...new Map(phones.map((phone) => [phone.replace(/\D/g, '') || phone, phone])).values()];
  if (unique.some((phone) => phone.replace(/\D/g, '').length < 3)) {
    throw new BadRequestException({
      code: 'EMPLOYEE_PHONE_INVALID',
      message: 'В номере телефона должно быть не меньше 3 цифр.',
    });
  }
  return { phone: unique[0] ?? null, phones: unique };
}

export function describeObjectCompensation(object: {
  paymentType: string;
  dailyRate: number;
  monthlySalary: number;
}): EmployeeCompensationDto {
  const monthly = object.paymentType === 'monthly';
  return {
    source: 'object_default',
    optionName: null,
    amount: (monthly ? object.monthlySalary : object.dailyRate) || null,
    unit: monthly ? 'month' : 'shift',
  };
}

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly assignmentHistoryService: EmployeeAssignmentHistoryService,
    private readonly scheduleService: EmployeeScheduleService,
  ) {}

  async listEmployees(
    currentUser: CurrentAuthUser,
    query: ListEmployeesQueryDto,
  ): Promise<EmployeeListResponseDto> {
    this.assertViewAccess(currentUser);

    const page = query.page;
    const limit = query.limit;
    const offset = (page - 1) * limit;
    const conditions = this.buildEmployeeListConditions(query);
    // Apply effective scope before SQL pagination and count, including selected denies.
    const allowedEmployees = await this.prisma.employee.findMany({ where: employeePolicyWhere(currentUser), select: { id: true } });
    conditions.push(allowedEmployees.length ? Prisma.sql`employee."id" IN (${Prisma.join(allowedEmployees.map(row => row.id))})` : Prisma.sql`FALSE`);
    const whereSql = conditions.length
      ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
      : Prisma.empty;
    const sortColumn = this.getEmployeeSortColumn(query.sortBy);
    const sortOrder = query.sortOrder === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`;

    const { items, total } = await this.prisma.$transaction(async (tx) => {
      const [idRows, countRows] = await Promise.all([
        tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT employee."id"
          FROM "employees" employee
          ${whereSql}
          ORDER BY ${sortColumn} ${sortOrder} NULLS LAST, employee."id" ASC
          LIMIT ${limit}
          OFFSET ${offset}
        `),
        tx.$queryRaw<Array<{ total: number }>>(Prisma.sql`
          SELECT COUNT(*)::integer AS "total"
          FROM "employees" employee
          ${whereSql}
        `),
      ]);

      const ids = idRows.map((row) => row.id);
      const employees = ids.length
        ? await tx.employee.findMany({
            where: {
              id: { in: ids },
            },
            include: {
              objectAssignments: {
                where: {
                  isActive: true,
                  object: {
                    AND: [employeeObjectDenyWhere(currentUser)],
                    deletedAt: null,
                  },
                },
                select: {
                  object: {
                    select: {
                      id: true,
                      name: true,
                    },
                  },
                },
                orderBy: {
                  object: {
                    name: 'asc',
                  },
                },
              },
            },
          })
        : [];
      const employeeById = new Map(employees.map((employee) => [employee.id, employee]));

      return {
        items: ids
          .map((id) => employeeById.get(id))
          .filter((employee): employee is NonNullable<typeof employee> => Boolean(employee))
          .map((employee): EmployeeListItemDto => ({
            id: employee.id,
            fullName: employee.fullName,
            phone: employee.phone,
            position: employee.position,
            birthDate: this.formatDateOnly(employee.birthDate),
            employmentStatus: employee.employmentStatus,
            employeeType: employee.employeeType,
            ...this.mapDocumentState(employee),
            workScheduleCode: employee.workScheduleCode,
            workScheduleCustom: employee.workScheduleCustom,
            workTimeText: employee.workTimeText,
            baseDailyRate: employee.baseDailyRate,
            version: employee.version,
            isArchived: employee.deletedAt !== null,
            deletedAt: employee.deletedAt?.toISOString() ?? null,
            updatedAt: employee.updatedAt.toISOString(),
            currentObjects: employee.objectAssignments.map((assignment) => ({
              id: assignment.object.id,
              name: assignment.object.name,
            })),
            currentObjectCount: employee.objectAssignments.length,
          })),
        total: countRows[0]?.total ?? 0,
      };
    });

    return {
      items,
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      capabilities: {
        canCreate: employeeAction(currentUser, 'employees.create', canCreateEmployee(this.getPermissionCodes(currentUser))),
      },
    };
  }

  async listPositionReferences(
    currentUser: CurrentAuthUser,
    query: ListEmployeeReferencesQueryDto,
  ): Promise<EmployeePositionReferenceDto[]> {
    this.assertViewAccess(currentUser);
    const allowed = await this.prisma.employee.findMany({ where: employeePolicyWhere(currentUser), select: { id: true } });
    const searchPattern = query.search ? `%${query.search}%` : null;
    const rows = await this.prisma.$queryRaw<Array<{ value: string }>>(Prisma.sql`
      SELECT DISTINCT BTRIM("position") AS "value"
      FROM "employees"
      WHERE "position" IS NOT NULL
        AND ${allowed.length ? Prisma.sql`"id" IN (${Prisma.join(allowed.map(row => row.id))})` : Prisma.sql`FALSE`}
        AND BTRIM("position") <> ''
        ${searchPattern ? Prisma.sql`AND BTRIM("position") ILIKE ${searchPattern}` : Prisma.empty}
      ORDER BY "value" ASC
      LIMIT ${query.limit}
    `);

    return rows.map((row) => ({ value: row.value, label: row.value }));
  }

  async listObjectReferences(
    currentUser: CurrentAuthUser,
    query: ListEmployeeReferencesQueryDto,
  ): Promise<EmployeeObjectReferenceDto[]> {
    this.assertViewAccess(currentUser);
    const select = this.getObjectVisibilitySelect();

    const [objects, selectedObject] = await Promise.all([
      this.prisma.object.findMany({
        where: {
          AND: [employeeObjectDenyWhere(currentUser)],
          deletedAt: null,
          ...(query.search
            ? { name: { contains: query.search, mode: 'insensitive' as const } }
            : {}),
        },
        select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: query.limit,
      }),
      query.selectedId
        ? this.prisma.object.findFirst({
            where: { id: query.selectedId, deletedAt: null, AND: [employeeObjectDenyWhere(currentUser)] },
            select,
          })
        : null,
    ]);

    const list =
      selectedObject && !objects.some((object) => object.id === selectedObject.id)
        ? [selectedObject, ...objects]
        : objects;

    return list.map((object) => ({
      id: object.id,
      name: object.name,
      compensation: this.canViewRates(currentUser, object)
        ? describeObjectCompensation(object)
        : null,
    }));
  }

  async listObjectCandidates(
    currentUser: CurrentAuthUser,
  ): Promise<EmployeeObjectOptionDto[]> {
    this.assertAssignmentManageAccess(currentUser);

    const objects = await this.prisma.object.findMany({
      where: {
        deletedAt: null,
        AND: [employeeObjectDenyWhere(currentUser)],
      },
      select: {
        id: true,
        name: true,
        status: true,
      },
      orderBy: {
        name: 'asc',
      },
    });

    return objects;
  }

  async getEmployeeById(
    currentUser: CurrentAuthUser,
    employeeId: string,
  ): Promise<EmployeeResponseDto> {
    this.assertViewAccess(currentUser, employeeId);

    const employee = await this.prisma.employee.findUnique({
      where: {
        id: employeeId,
      },
      include: this.getEmployeeDetailInclude(currentUser),
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    const activeAssignmentCount = await this.prisma.objectEmployeeAssignment.count({ where: { employeeId, isActive: true } });
    const permanentDeleteBlockers = employeeAction(currentUser, 'employees.delete_permanently', canDeleteEmployeePermanently(this.getPermissionCodes(currentUser)), employeeId)
      ? await this.prisma.$transaction((tx) =>
          this.getEmployeeDependencyBlockers(tx, employeeId),
        )
      : [];

    const authorIds = [employee.passportReceivedByUserId, employee.contractReceivedByUserId]
      .filter((id): id is string => id !== null);
    const authors = authorIds.length ? await this.prisma.user.findMany({
      where: { id: { in: authorIds } },
      select: { id: true, fullName: true },
    }) : [];
    const authorNames = new Map(authors.map((author) => [author.id, author.fullName]));
    return {
      ...this.mapEmployee(employee, currentUser, permanentDeleteBlockers, activeAssignmentCount),
      passportReceivedByName: authorNames.get(employee.passportReceivedByUserId ?? '') ?? null,
      contractReceivedByName: authorNames.get(employee.contractReceivedByUserId ?? '') ?? null,
    };
  }

  /**
   * Month calendar of actual attendance facts. Only the fact of a shift is exposed:
   * timesheet amounts, rate snapshots and schedule-derived planned days are not.
   * Archived cards stay readable, matching the employee detail endpoint.
   */
  async getEmployeeAttendance(
    currentUser: CurrentAuthUser,
    employeeId: string,
    query: EmployeeAttendanceQueryDto,
  ): Promise<EmployeeAttendanceResponseDto> {
    this.assertViewAccess(currentUser, employeeId);
    this.assertPermission(employeeAction(currentUser, 'employees.attendance.read', true, employeeId), 'Employee attendance access denied');

    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    // Same server-local month boundaries as attendance writes and the timesheet.
    const facts = await this.prisma.objectAttendanceFact.findMany({
      where: {
        employeeId,
        object: employeeObjectDenyWhere(currentUser),
        operationDate: {
          gte: new Date(query.year, query.month - 1, 1),
          lt: new Date(query.year, query.month, 1),
        },
      },
      orderBy: [{ operationDate: 'asc' }, { objectId: 'asc' }],
      select: {
        operationDate: true,
        workedHours: true,
        object: { select: this.getObjectVisibilitySelect() },
      },
    });

    const days = new Map<string, EmployeeAttendanceResponseDto['days'][number]>();
    for (const fact of facts) {
      const date = [
        fact.operationDate.getFullYear(),
        String(fact.operationDate.getMonth() + 1).padStart(2, '0'),
        String(fact.operationDate.getDate()).padStart(2, '0'),
      ].join('-');
      const day = days.get(date) ?? { date, objects: [] };
      day.objects.push({
        objectId: fact.object.id,
        objectName: fact.object.name,
        canOpenObjectCard: this.canOpenObjectCard(currentUser, fact.object),
        workedHours: fact.workedHours,
      });
      days.set(date, day);
    }

    return { year: query.year, month: query.month, days: [...days.values()] };
  }

  async createEmployee(
    currentUser: CurrentAuthUser,
    payload: CreateEmployeeDto,
  ): Promise<EmployeeResponseDto> {
    this.assertCreateAccess(currentUser);
    if (payload.passportReceived !== undefined || payload.contractReceived !== undefined) this.assertPermission(employeeAction(currentUser, 'employees.documents.edit', canEditEmployee(this.getPermissionCodes(currentUser)) || canCreateEmployee(this.getPermissionCodes(currentUser))), 'Employee document update denied');
    const birthDate = this.parseBirthDate(payload.birthDate);
    const schedule = this.normalizeWorkSchedule({
      workScheduleCode: payload.workScheduleCode ?? null,
      workScheduleCustom: payload.workScheduleCustom ?? null,
    });

    const employeeId = await this.prisma.$transaction(async (tx) => {
      await lockActorAccessRevision(tx, currentUser);
      const employee = await tx.employee.create({
        data: {
          fullName: payload.fullName,
          ...employeePhoneData(payload, { phone: null, phones: [] }),
          position: payload.position ?? null,
          birthDate,
          employeeType: payload.employeeType ?? 'regular',
          ...this.buildDocumentChanges(payload, currentUser.id),
          workScheduleCode: schedule.workScheduleCode,
          workScheduleCustom: schedule.workScheduleCustom,
          workTimeText: payload.workTimeText ?? null,
          residenceAddress: payload.residenceAddress ?? null,
          shiftPreferences: payload.shiftPreferences ?? null,
          baseDailyRate: payload.baseDailyRate ?? null,
          notes: payload.notes ?? null,
          employmentStatus: payload.employmentStatus ?? 'active',
        },
      });

      // The endpoint returns a full Employee card. Reject unreadable creation
      // inside the transaction, not through the guarded post-commit GET.
      this.assertViewAccess(currentUser, employee.id);
      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employee.id,
          actorUserId: currentUser.id,
          action: 'employee.created',
          newValues: this.buildEmployeeAuditSnapshot(employee),
        },
        tx,
      );

      return employee.id;
    });

    return this.getEmployeeById(currentUser, employeeId);
  }

  async updateEmployee(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: UpdateEmployeeDto,
  ): Promise<EmployeeResponseDto> {
    this.assertEditAccess(currentUser, employeeId);
    if (payload.passportReceived !== undefined || payload.contractReceived !== undefined) this.assertPermission(employeeAction(currentUser, 'employees.documents.edit', canEditEmployee(this.getPermissionCodes(currentUser)) || false, employeeId), 'Employee document update denied');
    const birthDate =
      payload.birthDate === undefined
        ? undefined
        : this.parseBirthDate(payload.birthDate);

    await this.prisma.$transaction(async (tx) => {
      // Use the same employee -> actor -> child-row order as archive/restore.
      await tx.$queryRaw`
        SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);
      const existing = await tx.employee.findUnique({
        where: { id: employeeId },
      });

      if (!existing || existing.deletedAt) {
        throw new NotFoundException('Employee not found');
      }

      if (existing.version !== payload.expectedVersion) {
        this.throwVersionConflict();
      }

      const schedule = this.normalizeWorkSchedule({
        workScheduleCode:
          payload.workScheduleCode === undefined
            ? existing.workScheduleCode
            : payload.workScheduleCode,
        workScheduleCustom:
          payload.workScheduleCustom === undefined
            ? existing.workScheduleCustom
            : payload.workScheduleCustom,
      });

      const result = await tx.employee.updateMany({
        where: {
          id: employeeId,
          version: payload.expectedVersion,
          deletedAt: null,
        },
        data: {
          ...this.buildDocumentChanges(payload, currentUser.id, existing),
          ...(payload.fullName !== undefined ? { fullName: payload.fullName } : {}),
          ...(payload.phone !== undefined || payload.phones !== undefined
            ? employeePhoneData(payload, existing)
            : {}),
          ...(payload.position !== undefined ? { position: payload.position } : {}),
          ...(birthDate !== undefined ? { birthDate } : {}),
          ...(payload.employeeType !== undefined
            ? { employeeType: payload.employeeType }
            : {}),
          ...(payload.workScheduleCode !== undefined ||
          payload.workScheduleCustom !== undefined
            ? {
                workScheduleCode: schedule.workScheduleCode,
                workScheduleCustom: schedule.workScheduleCustom,
              }
            : {}),
          ...(payload.workTimeText !== undefined
            ? { workTimeText: payload.workTimeText }
            : {}),
          ...(payload.residenceAddress !== undefined
            ? { residenceAddress: payload.residenceAddress }
            : {}),
          ...(payload.shiftPreferences !== undefined
            ? { shiftPreferences: payload.shiftPreferences }
            : {}),
          ...(payload.baseDailyRate !== undefined
            ? { baseDailyRate: payload.baseDailyRate }
            : {}),
          ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
          ...(payload.employmentStatus !== undefined
            ? { employmentStatus: payload.employmentStatus }
            : {}),
          version: { increment: 1 },
        },
      });

      if (result.count !== 1) {
        this.throwVersionConflict();
      }

      const updated = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
      });

      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employeeId,
          actorUserId: currentUser.id,
          action: 'employee.updated',
          oldValues: this.buildEmployeeAuditSnapshot(existing),
          newValues: this.buildEmployeeAuditSnapshot(updated),
        },
        tx,
      );
    });

    return this.getEmployeeById(currentUser, employeeId);
  }

  async changeEmploymentStatus(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: ChangeEmployeeStatusDto,
  ): Promise<EmployeeResponseDto> {
    return this.updateEmployee(currentUser, employeeId, payload);
  }

  async archiveEmployee(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: EmployeeVersionDto,
  ): Promise<EmployeeResponseDto> {
    this.assertArchiveAccess(currentUser, employeeId);

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "employees"
        WHERE "id" = ${employeeId}
        FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);

      const existing = await tx.employee.findUnique({
        where: { id: employeeId },
      });

      if (!existing) {
        throw new NotFoundException('Employee not found');
      }

      if (existing.version !== payload.expectedVersion) {
        this.throwVersionConflict();
      }

      if (existing.deletedAt) {
        throw new ConflictException({
          code: 'EMPLOYEE_ALREADY_ARCHIVED',
          message: 'Employee is already archived',
        });
      }

      const activeAssignmentCount = await tx.objectEmployeeAssignment.count({
        where: {
          employeeId,
          isActive: true,
        },
      });

      if (activeAssignmentCount > 0) {
        throw new ConflictException({
          code: 'EMPLOYEE_HAS_ACTIVE_OBJECT_ASSIGNMENTS',
          message: 'Employee has active object assignments',
        });
      }

      const archivedAt = new Date();
      const result = await tx.employee.updateMany({
        where: {
          id: employeeId,
          version: payload.expectedVersion,
          deletedAt: null,
        },
        data: {
          deletedAt: archivedAt,
          version: { increment: 1 },
        },
      });

      if (result.count !== 1) {
        this.throwVersionConflict();
      }

      const archived = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
      });

      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employeeId,
          actorUserId: currentUser.id,
          action: 'employee.archived',
          oldValues: this.buildEmployeeAuditSnapshot(existing),
          newValues: this.buildEmployeeAuditSnapshot(archived),
        },
        tx,
      );
    });

    return this.getEmployeeById(currentUser, employeeId);
  }

  async restoreEmployee(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: EmployeeVersionDto,
  ): Promise<EmployeeResponseDto> {
    this.assertRestoreAccess(currentUser, employeeId);

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id"
        FROM "employees"
        WHERE "id" = ${employeeId}
        FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);

      const existing = await tx.employee.findUnique({
        where: { id: employeeId },
      });

      if (!existing) {
        throw new NotFoundException('Employee not found');
      }

      if (existing.version !== payload.expectedVersion) {
        this.throwVersionConflict();
      }

      if (!existing.deletedAt) {
        throw new ConflictException({
          code: 'EMPLOYEE_NOT_ARCHIVED',
          message: 'Employee is not archived',
        });
      }

      const result = await tx.employee.updateMany({
        where: {
          id: employeeId,
          version: payload.expectedVersion,
          deletedAt: { not: null },
        },
        data: {
          deletedAt: null,
          version: { increment: 1 },
        },
      });

      if (result.count !== 1) {
        this.throwVersionConflict();
      }

      const restored = await tx.employee.findUniqueOrThrow({
        where: { id: employeeId },
      });

      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employeeId,
          actorUserId: currentUser.id,
          action: 'employee.restored',
          oldValues: this.buildEmployeeAuditSnapshot(existing),
          newValues: this.buildEmployeeAuditSnapshot(restored),
        },
        tx,
      );
    });

    return this.getEmployeeById(currentUser, employeeId);
  }

  async addAvailabilityWindow(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: CreateEmployeeAvailabilityDto,
  ): Promise<EmployeeResponseDto> {
    this.assertPermission(employeeAction(currentUser, 'employees.availability.manage', canEditEmployee(this.getPermissionCodes(currentUser)), employeeId), 'Employee schedule action denied');
    await this.ensureEmployeeExists(employeeId);

    const startDate = this.parseAvailabilityBoundary(
      payload.startDate,
      payload.availabilityMode,
      'start',
    );
    const endDate = payload.endDate
      ? this.parseAvailabilityBoundary(
          payload.endDate,
          payload.availabilityMode,
          'end',
        )
      : null;

    if (endDate && endDate < startDate) {
      throw new BadRequestException({
        code: 'AVAILABILITY_END_BEFORE_START',
        message: 'Дата окончания раньше даты начала.',
      });
    }

    await this.prisma.$transaction(async (tx) => {
      // Use the same employee -> actor -> child-row order as archive/restore.
      await tx.$queryRaw`
        SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);
      const created = await tx.employeeAvailabilityWindow.create({
        data: {
          employeeId,
          startDate,
          endDate,
          availabilityMode: payload.availabilityMode,
          availabilityStatus: payload.availabilityStatus,
          comment: payload.comment?.trim() || null,
          createdByUserId: currentUser.id,
        },
      });
      await this.auditService.writeAuditEvent({
        entityType: 'employee',
        entityId: employeeId,
        actorUserId: currentUser.id,
        action: 'employee.availability.created',
        newValues: {
          availabilityWindowId: created.id,
          startDate: created.startDate.toISOString(),
          endDate: created.endDate?.toISOString() ?? null,
          availabilityMode: created.availabilityMode,
          availabilityStatus: created.availabilityStatus,
          comment: created.comment,
        },
      }, tx);
    });

    return this.getEmployeeById(currentUser, employeeId);
  }

  async addSubstitution(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: CreateEmployeeSubstitutionDto,
  ): Promise<EmployeeResponseDto> {
    this.assertPermission(employeeAction(currentUser, 'employees.substitutions.manage', canEditEmployee(this.getPermissionCodes(currentUser)), employeeId), 'Employee schedule action denied');
    await this.createSubstitution(currentUser, employeeId, payload);
    return this.getEmployeeById(currentUser, employeeId);
  }

  async addObjectSubstitution(currentUser: CurrentAuthUser, objectId: string, employeeId: string, payload: CreateEmployeeSubstitutionDto): Promise<{ id: string }> {
    await this.assertObjectNotDenied(currentUser, objectId);
    this.assertPermission(decideAccess(currentUser, 'employees.substitutions.manage', true, { resourceType: 'employee', resourceId: employeeId }), 'Employee substitution action denied');
    const object = await this.prisma.object.findFirst({
      where: { id: objectId, deletedAt: null },
      include: { assignments: { where: { isActive: true } } },
    });
    if (!object) throw new NotFoundException('Object not found');
    if (!canViewObjectByScope({ currentUserId: currentUser.id, roleCodes: currentUser.roleCodes?.length ? currentUser.roleCodes : [currentUser.roleCode], ownScopeOnly: true, object })) {
      throw new ForbiddenException('Подмены доступны только в пределах ваших объектов');
    }
    const created = await this.createSubstitution(currentUser, employeeId, { ...payload, objectId, status: 'planned' }, true);
    return { id: created.id };
  }

  private async createSubstitution(currentUser: CurrentAuthUser, employeeId: string, payload: CreateEmployeeSubstitutionDto, requireAssignment = false) {
    if (payload.rateOptionId && !payload.objectId) throw new BadRequestException('Для варианта ставки укажите объект подмены');

    if (employeeId === payload.substituteEmployeeId) {
      throw new BadRequestException('Employee substitution requires different employees');
    }

    const [employee, substituteEmployee] = await Promise.all([
      this.ensureEmployeeExists(employeeId),
      this.ensureEmployeeExists(payload.substituteEmployeeId),
    ]);
    if ([employeeId, payload.substituteEmployeeId].some(id => hasModuleDeny(currentUser, 'employees.view', { resourceType: 'employee', resourceId: id }))) throw new ForbiddenException('Employee reference access denied');

    if (substituteEmployee.employmentStatus !== 'active') {
      throw new ForbiddenException('Substitute employee must be active');
    }

    if (payload.objectId) {
      const object = await this.prisma.object.findFirst({
        where: {
          id: payload.objectId,
          deletedAt: null,
        },
        select: {
          id: true,
        },
      });

      if (!object) {
        throw new NotFoundException('Object for substitution not found');
      }
    }

    const startDate = parseSubstitutionBoundary(payload.startDate, 'start');
    const endDate = payload.endDate ? parseSubstitutionBoundary(payload.endDate, 'end') : null;

    if (endDate && endDate < startDate) {
      throw new BadRequestException({
        code: 'SUBSTITUTION_END_BEFORE_START',
        message: 'Окончание подмены раньше её начала.',
      });
    }

    const status = payload.status ?? EMPLOYEE_SUBSTITUTION_STATUSES[0];
    return this.prisma.$transaction(async (tx) => {
      // Lock both people so two parallel requests cannot double-book them.
      await tx.$queryRaw`
        SELECT "id" FROM "employees" WHERE "id" IN (${employee.id}, ${substituteEmployee.id}) ORDER BY "id" FOR UPDATE
      `;
      if (requireAssignment && !await tx.objectEmployeeAssignment.findFirst({ where: { objectId: payload.objectId, employeeId, isActive: true, employee: { deletedAt: null, employmentStatus: 'active' } } })) {
        throw new ForbiddenException('Заменяемый сотрудник не назначен на этот объект');
      }
      const option = payload.rateOptionId ? await tx.objectCompensationRate.findFirst({ where: { id: payload.rateOptionId, objectId: payload.objectId, isActive: true, category: 'substitution' } }) : null;
      if (payload.rateOptionId && !option) throw new BadRequestException('Выберите действующий вариант ставки подмены этого объекта');
      const ratePolicy = option ? normalizeRatePolicy({
        ratePolicyType: option.ratePolicyType,
        ratePolicyBaseAmount: option.baseAmount,
        ratePolicyScheduleCode: option.scheduleCode,
        ratePolicyWeekdays: option.scheduleWeekdays,
        ratePolicyScheduleCycleStartDate: option.scheduleCycleStartDate,
        ratePolicyStandardShiftHours: option.standardShiftHours,
        ratePolicyNotes: option.notes,
      }, option.baseAmount) : null;
      if (status === 'planned' || status === 'active') {
        await this.scheduleService.assertSubstitutionIsFree({
          employeeId: employee.id,
          substituteEmployeeId: substituteEmployee.id,
          objectId: payload.objectId ?? null,
          startDate,
          endDate,
        }, tx);
      }

      const created = await tx.employeeSubstitution.create({
        data: {
          employeeId: employee.id,
          substituteEmployeeId: substituteEmployee.id,
          objectId: payload.objectId ?? null,
          rateOptionId: option?.id ?? null,
          ratePolicySnapshot: ratePolicy ? ratePolicy as unknown as Prisma.InputJsonObject : Prisma.DbNull,
          startDate,
          endDate,
          status,
          reason: payload.reason.trim(),
          comment: payload.comment?.trim() || null,
          createdByUserId: currentUser.id,
        },
      });
      await this.auditService.writeAuditEvent({
        entityType: 'employee',
        entityId: employee.id,
        actorUserId: currentUser.id,
        action: 'employee.substitution.created',
        newValues: {
          substitutionId: created.id,
          substituteEmployeeId: created.substituteEmployeeId,
          objectId: created.objectId,
          startDate: created.startDate.toISOString(),
          endDate: created.endDate?.toISOString() ?? null,
          status: created.status,
          rateOptionId: option?.id ?? null,
        },
      }, tx);
      return created;
    });
  }

  async assignEmployeeToObject(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: AssignEmployeeToObjectDto,
  ): Promise<EmployeeResponseDto> {
    this.assertAssignmentManageAccess(currentUser, employeeId);
    await this.assertObjectNotDenied(currentUser, payload.objectId);
    const startedAt = payload.startDate ? new Date(payload.startDate) : new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);
      const [employee, object, existingAssignment] = await Promise.all([
        tx.employee.findFirst({
          where: { id: employeeId, deletedAt: null },
          select: { id: true, employmentStatus: true },
        }),
        tx.object.findFirst({
          where: { id: payload.objectId, deletedAt: null },
          select: { id: true, name: true },
        }),
        tx.objectEmployeeAssignment.findUnique({
          where: {
            objectId_employeeId: { objectId: payload.objectId, employeeId },
          },
        }),
      ]);

      if (!employee) throw new NotFoundException('Employee not found');
      if (!object) throw new NotFoundException('Object not found');
      if (employee.employmentStatus !== 'active') {
        throw new ForbiddenException(
          'Only active employees can be assigned to object',
        );
      }
      if (existingAssignment?.isActive) {
        throw new ConflictException({
          code: 'EMPLOYEE_ALREADY_ASSIGNED_TO_OBJECT',
          message: 'Employee is already assigned to this object',
        });
      }

      const assignment = await tx.objectEmployeeAssignment.upsert({
        where: {
          objectId_employeeId: { objectId: object.id, employeeId },
        },
        update: { isActive: true, startDate: startedAt, endDate: null },
        create: {
          objectId: object.id,
          employeeId,
          isActive: true,
          startDate: startedAt,
        },
      });
      const historyId =
        await this.assignmentHistoryService.openObjectAssignmentHistory({
          employeeId,
          objectId: object.id,
          startedAt,
          actorUserId: currentUser.id,
          tx,
        });

      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employeeId,
          actorUserId: currentUser.id,
          action: 'employee.object_assignment.created',
          newValues: {
            assignmentId: assignment.id,
            historyId,
            objectId: object.id,
            startedAt: startedAt.toISOString(),
          },
        },
        tx,
      );
    });

    return this.getEmployeeById(currentUser, employeeId);
  }

  async removeEmployeeFromObject(
    currentUser: CurrentAuthUser,
    employeeId: string,
    objectId: string,
  ): Promise<EmployeeResponseDto> {
    this.assertAssignmentManageAccess(currentUser, employeeId);
    await this.assertObjectNotDenied(currentUser, objectId);
    const endedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      // Use the same employee -> actor -> child-row order as archive/restore.
      await tx.$queryRaw`
        SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "object_employee_assignments"
        WHERE "employeeId" = ${employeeId} AND "objectId" = ${objectId}
        FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new ConflictException({
          code: 'EMPLOYEE_ASSIGNMENT_NOT_ACTIVE',
          message: 'Employee assignment is not active',
        });
      }
      const existing = await tx.objectEmployeeAssignment.findUnique({
        where: { objectId_employeeId: { objectId, employeeId } },
      });
      if (!existing?.isActive) {
        throw new ConflictException({
          code: 'EMPLOYEE_ASSIGNMENT_NOT_ACTIVE',
          message: 'Employee assignment is not active',
        });
      }
      const result = await tx.objectEmployeeAssignment.updateMany({
        where: { id: existing.id, isActive: true },
        data: { isActive: false, endDate: endedAt },
      });
      if (result.count !== 1) {
        throw new ConflictException({
          code: 'EMPLOYEE_ASSIGNMENT_CONFLICT',
          message: 'Employee assignment was changed concurrently',
        });
      }
      const historyId =
        await this.assignmentHistoryService.closeObjectAssignmentHistory({
          employeeId,
          objectId,
          endedAt,
          actorUserId: currentUser.id,
          tx,
        });
      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employeeId,
          actorUserId: currentUser.id,
          action: 'employee.object_assignment.ended',
          oldValues: {
            assignmentId: existing.id,
            historyId,
            objectId,
            startDate: existing.startDate?.toISOString() ?? null,
          },
          newValues: { endedAt: endedAt.toISOString() },
        },
        tx,
      );
    });

    return this.getEmployeeById(currentUser, employeeId);
  }

  async deleteObjectAssignmentAsError(
    currentUser: CurrentAuthUser,
    employeeId: string,
    historyId: string,
    payload: DeleteEmployeeAssignmentAsErrorDto,
  ): Promise<EmployeeResponseDto | SavedWithoutAccess> {
    this.assertDeleteAssignmentAsErrorAccess(currentUser, employeeId);

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);
      const initialHistory =
        await tx.employeeObjectAssignmentHistory.findFirst({
          where: { id: historyId, employeeId },
        });
      if (!initialHistory) {
        throw new NotFoundException('Employee assignment history not found');
      }
      const permittedObject = await tx.object.findFirst({ where: { AND: [{ id: initialHistory.objectId }, employeeObjectDenyWhere(currentUser)] }, select: { id: true } });
      if (!permittedObject) throw new ForbiddenException('Assignment object access denied');

      let currentAssignment: Awaited<
        ReturnType<typeof tx.objectEmployeeAssignment.findUnique>
      > = null;
      await tx.$queryRaw`
        SELECT "id"
        FROM "object_employee_assignments"
        WHERE "employeeId" = ${employeeId}
          AND "objectId" = ${initialHistory.objectId}
        FOR UPDATE
      `;
      currentAssignment = await tx.objectEmployeeAssignment.findUnique({
        where: {
          objectId_employeeId: {
            employeeId,
            objectId: initialHistory.objectId,
          },
        },
      });

      await tx.$queryRaw`
        SELECT "id"
        FROM "employee_object_assignment_history"
        WHERE "id" = ${historyId}
        FOR UPDATE
      `;
      const history = await tx.employeeObjectAssignmentHistory.findFirst({
        where: { id: historyId, employeeId },
      });
      if (!history || history.endedAt?.getTime() !== initialHistory.endedAt?.getTime()) {
        throw new ConflictException({
          code: 'EMPLOYEE_ASSIGNMENT_CONFLICT',
          message: 'Employee assignment was changed concurrently',
        });
      }
      const assignmentMatchesHistory = this.assignmentMatchesHistory(
        currentAssignment,
        history,
      );
      if (
        !history.endedAt &&
        (!currentAssignment?.isActive || !assignmentMatchesHistory)
      ) {
        throw new ConflictException({
          code: 'EMPLOYEE_ASSIGNMENT_CONFLICT',
          message: 'Employee assignment was changed concurrently',
        });
      }

      const blockers = await this.getAssignmentOperationalBlockers(tx, {
        employeeId,
        objectId: history.objectId,
        startedAt: history.startedAt,
        endedAt: history.endedAt,
      });
      if (blockers.length > 0) {
        throw new ConflictException({
          code: 'ASSIGNMENT_HAS_OPERATIONAL_HISTORY',
          message:
            'Назначение уже использовалось в учёте. Удалить запись невозможно. Используйте завершение назначения.',
          blockers,
        });
      }

      if (
        currentAssignment &&
        ((!history.endedAt && assignmentMatchesHistory) ||
          (history.endedAt &&
            !currentAssignment.isActive &&
            assignmentMatchesHistory))
      ) {
        await tx.objectEmployeeAssignment.delete({
          where: { id: currentAssignment.id },
        });
      }
      await tx.employeeObjectAssignmentHistory.delete({
        where: { id: history.id },
      });
      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employeeId,
          actorUserId: currentUser.id,
          action: 'employee.object_assignment.deleted_as_error',
          oldValues: {
            employeeId,
            objectId: history.objectId,
            historyId: history.id,
            startedAt: history.startedAt.toISOString(),
            endedAt: history.endedAt?.toISOString() ?? null,
            currentAssignment: currentAssignment
              ? {
                  id: currentAssignment.id,
                  isActive: currentAssignment.isActive,
                  startDate: currentAssignment.startDate?.toISOString() ?? null,
                  endDate: currentAssignment.endDate?.toISOString() ?? null,
                }
              : null,
          },
          metadata: { reason: payload.reason },
        },
        tx,
      );
    });

    return projectCommittedWrite(this.prisma, currentUser, async () => {
      const subject = await loadAccessSubject(this.prisma, currentUser.id);
      if (!subject?.isActive) throw new ForbiddenException('Доступ к сотруднику изменился');
      return this.getEmployeeById({ ...currentUser, ...subject, isActive: true,
        roleCode: subject.roleCodes?.[0] ?? currentUser.roleCode,
        roleCodes: [...(subject.roleCodes ?? [])], permissionCodes: [...(subject.permissionCodes ?? [])] }, employeeId);
    });
  }

  async deleteEmployeePermanently(
    currentUser: CurrentAuthUser,
    employeeId: string,
    payload: DeleteEmployeePermanentlyDto,
  ): Promise<{ success: true }> {
    this.assertDeletePermanentlyAccess(currentUser, employeeId);

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE
      `;
      await lockActorAccessRevision(tx, currentUser);
      const employee = await tx.employee.findUnique({ where: { id: employeeId } });
      if (!employee) throw new NotFoundException('Employee not found');
      if (employee.version !== payload.expectedVersion) {
        this.throwVersionConflict();
      }

      const blockers = await this.getEmployeeDependencyBlockers(tx, employeeId);
      if (blockers.length > 0) {
        throw new ConflictException({
          code: 'EMPLOYEE_HAS_OPERATIONAL_HISTORY',
          message: 'Employee has operational history and cannot be deleted',
          blockers,
        });
      }

      await this.auditService.writeAuditEvent(
        {
          entityType: 'employee',
          entityId: employeeId,
          actorUserId: currentUser.id,
          action: 'employee.deleted_permanently',
          oldValues: this.buildEmployeeAuditSnapshot(employee),
          metadata: { reason: payload.reason },
        },
        tx,
      );
      await tx.employee.delete({ where: { id: employeeId } });
    });

    return { success: true };
  }

  private buildEmployeeListConditions(query: ListEmployeesQueryDto): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [];

    if (query.archiveState === 'active') {
      conditions.push(Prisma.sql`employee."deletedAt" IS NULL`);
    } else if (query.archiveState === 'archived') {
      conditions.push(Prisma.sql`employee."deletedAt" IS NOT NULL`);
    }

    if (query.search) {
      const pattern = `%${query.search}%`;
      conditions.push(
        Prisma.sql`(
          employee."fullName" ILIKE ${pattern}
          OR COALESCE(employee."phone", '') ILIKE ${pattern}
          OR array_to_string(employee."phones", ' ') ILIKE ${pattern}
        )`,
      );
    }

    if (query.objectId) {
      conditions.push(Prisma.sql`EXISTS (
        SELECT 1
        FROM "object_employee_assignments" assignment
        INNER JOIN "objects" object ON object."id" = assignment."objectId"
        WHERE assignment."employeeId" = employee."id"
          AND assignment."objectId" = ${query.objectId}
          AND assignment."isActive" = true
          AND object."deletedAt" IS NULL
      )`);
    }

    if (query.position) {
      conditions.push(Prisma.sql`employee."position" ILIKE ${query.position}`);
    }

    if (query.employmentStatus) {
      conditions.push(
        Prisma.sql`employee."employmentStatus" = ${query.employmentStatus}`,
      );
    }

    if (query.employeeType) {
      conditions.push(
        Prisma.sql`employee."employeeType" = ${query.employeeType}`,
      );
    }

    if (query.passportReceived !== undefined) {
      conditions.push(Prisma.sql`employee."passportReceived" = ${query.passportReceived}`);
    }
    if (query.contractReceived !== undefined) {
      conditions.push(Prisma.sql`employee."contractReceived" = ${query.contractReceived}`);
    }

    if (query.workScheduleCode) {
      conditions.push(
        Prisma.sql`employee."workScheduleCode" = ${query.workScheduleCode}`,
      );
    }

    if (query.workTimeSearch) {
      const pattern = `%${query.workTimeSearch}%`;
      conditions.push(
        Prisma.sql`COALESCE(employee."workTimeText", '') ILIKE ${pattern}`,
      );
    }

    if (query.birthMonth) {
      conditions.push(
        Prisma.sql`EXTRACT(MONTH FROM employee."birthDate") = ${query.birthMonth}`,
      );
    }

    if (query.hasActiveObjectAssignment !== undefined) {
      const activeAssignmentExists = Prisma.sql`EXISTS (
        SELECT 1
        FROM "object_employee_assignments" active_assignment
        INNER JOIN "objects" active_object
          ON active_object."id" = active_assignment."objectId"
        WHERE active_assignment."employeeId" = employee."id"
          AND active_assignment."isActive" = true
          AND active_object."deletedAt" IS NULL
      )`;
      conditions.push(
        query.hasActiveObjectAssignment
          ? activeAssignmentExists
          : Prisma.sql`NOT (${activeAssignmentExists})`,
      );
    }

    return conditions;
  }

  private getEmployeeSortColumn(
    sortBy: ListEmployeesQueryDto['sortBy'],
  ): Prisma.Sql {
    switch (sortBy) {
      case 'position':
        return Prisma.sql`employee."position"`;
      case 'employmentStatus':
        return Prisma.sql`employee."employmentStatus"`;
      case 'employeeType':
        return Prisma.sql`employee."employeeType"`;
      case 'birthDate':
        return Prisma.sql`employee."birthDate"`;
      case 'createdAt':
        return Prisma.sql`employee."createdAt"`;
      case 'updatedAt':
        return Prisma.sql`employee."updatedAt"`;
      case 'fullName':
      default:
        return Prisma.sql`employee."fullName"`;
    }
  }

  private assertViewAccess(currentUser: CurrentAuthUser, employeeId?: string): void {
    const legacy = canViewEmployeesHr(this.getPermissionCodes(currentUser));
    const allowed = employeeId ? employeeAction(currentUser, 'employees.view', legacy, employeeId)
      : !hasModuleDeny(currentUser, 'employees.view') && (legacy || currentUser.accessRules?.some(rule => rule.effect === 'allow' && rule.actionCode === 'employees.view'));
    if (!allowed) {
      throw new ForbiddenException('Employees registry access denied');
    }
  }

  private assertCreateAccess(currentUser: CurrentAuthUser, employeeId?: string): void {
    this.assertPermission(
      employeeAction(currentUser, 'employees.create', canCreateEmployee(this.getPermissionCodes(currentUser)), employeeId),
      'Employee creation denied',
    );
  }

  private assertEditAccess(currentUser: CurrentAuthUser, employeeId?: string): void {
    this.assertPermission(
      employeeAction(currentUser, 'employees.edit', canEditEmployee(this.getPermissionCodes(currentUser)), employeeId),
      'Employee editing denied',
    );
  }

  private assertArchiveAccess(currentUser: CurrentAuthUser, employeeId?: string): void {
    this.assertPermission(
      employeeAction(currentUser, 'employees.archive', canArchiveEmployee(this.getPermissionCodes(currentUser)), employeeId),
      'Employee archive denied',
    );
  }

  private assertRestoreAccess(currentUser: CurrentAuthUser, employeeId?: string): void {
    this.assertPermission(
      employeeAction(currentUser, 'employees.restore', canRestoreEmployee(this.getPermissionCodes(currentUser)), employeeId),
      'Employee restore denied',
    );
  }

  private assertAssignmentManageAccess(currentUser: CurrentAuthUser, employeeId?: string): void {
    this.assertPermission(
      employeeAction(currentUser, 'employees.assignments.manage', canManageEmployeeAssignments(this.getPermissionCodes(currentUser)), employeeId),
      'Employee assignment management denied',
    );
  }

  private assertDeleteAssignmentAsErrorAccess(
    currentUser: CurrentAuthUser,
    employeeId?: string,
  ): void {
    this.assertPermission(
      employeeAction(currentUser, 'employees.assignments.delete_as_error', canDeleteEmployeeAssignmentAsError(this.getPermissionCodes(currentUser)), employeeId),
      'Employee assignment deletion denied',
    );
  }

  private assertDeletePermanentlyAccess(currentUser: CurrentAuthUser, employeeId?: string): void {
    this.assertPermission(
      employeeAction(currentUser, 'employees.delete_permanently', canDeleteEmployeePermanently(this.getPermissionCodes(currentUser)), employeeId),
      'Permanent employee deletion denied',
    );
  }

  private assertPermission(allowed: boolean, message: string): void {
    if (!allowed) {
      throw new ForbiddenException(message);
    }
  }

  private async getAssignmentOperationalBlockers(
    tx: Prisma.TransactionClient,
    params: {
      employeeId: string;
      objectId: string;
      startedAt: Date;
      endedAt: Date | null;
    },
  ): Promise<Array<{ code: string; count: number }>> {
    const assignmentEnd = params.endedAt ?? new Date();
    const dateWhere = {
      gte: params.startedAt,
      lte: assignmentEnd,
    };
    const substitutionWhere: Prisma.EmployeeSubstitutionWhereInput = {
      objectId: params.objectId,
      OR: [
        { employeeId: params.employeeId },
        { substituteEmployeeId: params.employeeId },
      ],
      startDate: { lte: assignmentEnd },
      AND: [{ OR: [{ endDate: null }, { endDate: { gte: params.startedAt } }] }],
    };
    const [
      attendance,
      timesheetRowsResult,
      timesheetExceptionsResult,
      substitutions,
    ] =
      await Promise.all([
        tx.objectAttendanceFact.count({
          where: {
            employeeId: params.employeeId,
            objectId: params.objectId,
            operationDate: dateWhere,
          },
        }),
        tx.$queryRaw<Array<{ count: number }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "count"
          FROM "timesheet_employee_rows" AS "row"
          INNER JOIN "timesheet_months" AS "month"
            ON "month"."id" = "row"."timesheetMonthId"
          WHERE "row"."employeeId" = ${params.employeeId}
            AND "month"."objectId" = ${params.objectId}
            AND make_date("month"."year", "month"."month", 1)
              <= (${assignmentEnd}::timestamptz AT TIME ZONE 'UTC')::date
            AND (
              make_date("month"."year", "month"."month", 1)
              + INTERVAL '1 month - 1 day'
            )::date >= (${params.startedAt}::timestamptz AT TIME ZONE 'UTC')::date
        `),
        tx.$queryRaw<Array<{ count: number }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "count"
          FROM "timesheet_manual_exceptions"
          WHERE "employeeId" = ${params.employeeId}
            AND "objectId" = ${params.objectId}
            AND make_date("year", "month", "dayOfMonth")
              BETWEEN (${params.startedAt}::timestamptz AT TIME ZONE 'UTC')::date
                AND (${assignmentEnd}::timestamptz AT TIME ZONE 'UTC')::date
        `),
        tx.employeeSubstitution.count({ where: substitutionWhere }),
      ]);

    const timesheetRows = timesheetRowsResult[0]?.count ?? 0;
    const timesheetExceptions = timesheetExceptionsResult[0]?.count ?? 0;

    return [
      { code: 'attendance_facts', count: attendance },
      { code: 'timesheet_rows', count: timesheetRows },
      { code: 'timesheet_exceptions', count: timesheetExceptions },
      { code: 'substitutions', count: substitutions },
    ].filter((item) => item.count > 0);
  }

  private assignmentMatchesHistory(
    assignment: {
      startDate: Date | null;
      endDate: Date | null;
    } | null,
    history: {
      startedAt: Date;
      endedAt: Date | null;
    },
  ): boolean {
    if (!assignment) return false;

    return (
      this.timestampsMatch(assignment.startDate, history.startedAt) &&
      this.timestampsMatch(assignment.endDate, history.endedAt)
    );
  }

  private timestampsMatch(
    left: Date | null,
    right: Date | null,
  ): boolean {
    if (!left || !right) return left === right;
    return Math.abs(left.getTime() - right.getTime()) <= 1_000;
  }

  private async getEmployeeDependencyBlockers(
    tx: Prisma.TransactionClient,
    employeeId: string,
  ): Promise<Array<{ code: string; count: number }>> {
    const [
      assignments,
      assignmentHistory,
      availability,
      substitutionsPrimary,
      substitutionsReplacement,
      attendance,
      timesheetRows,
      timesheetExceptions,
    ] = await Promise.all([
      tx.objectEmployeeAssignment.count({ where: { employeeId } }),
      tx.employeeObjectAssignmentHistory.count({ where: { employeeId } }),
      tx.employeeAvailabilityWindow.count({ where: { employeeId } }),
      tx.employeeSubstitution.count({ where: { employeeId } }),
      tx.employeeSubstitution.count({
        where: { substituteEmployeeId: employeeId },
      }),
      tx.objectAttendanceFact.count({ where: { employeeId } }),
      tx.timesheetEmployeeRow.count({ where: { employeeId } }),
      tx.timesheetManualException.count({ where: { employeeId } }),
    ]);

    return [
      { code: 'object_assignments', count: assignments },
      { code: 'assignment_history', count: assignmentHistory },
      { code: 'availability_windows', count: availability },
      { code: 'substitutions_primary', count: substitutionsPrimary },
      { code: 'substitutions_replacement', count: substitutionsReplacement },
      { code: 'attendance_facts', count: attendance },
      { code: 'timesheet_rows', count: timesheetRows },
      { code: 'timesheet_exceptions', count: timesheetExceptions },
    ].filter((item) => item.count > 0);
  }

  private async ensureEmployeeExists(employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        deletedAt: null,
      },
      select: {
        id: true,
        employmentStatus: true,
      },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return employee;
  }

  private async assertObjectNotDenied(currentUser: CurrentAuthUser, objectId: string): Promise<void> {
    const object = await this.prisma.object.findFirst({ where: { AND: [{ id: objectId }, employeeObjectDenyWhere(currentUser)] }, select: { id: true } });
    if (!object) throw new ForbiddenException('Object access explicitly denied');
  }

  private getRoleCodes(currentUser: CurrentAuthUser): string[] {
    if (currentUser.roleCodes && currentUser.roleCodes.length > 0) {
      return currentUser.roleCodes;
    }

    return currentUser.roleCode ? [currentUser.roleCode] : [];
  }

  private getPermissionCodes(currentUser: CurrentAuthUser): string[] {
    return currentUser.permissionCodes ?? [];
  }

  private parseBirthDate(value: string | null | undefined): Date | null {
    if (!value) {
      return null;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException('birthDate must use YYYY-MM-DD format');
    }

    const parsed = new Date(`${value}T00:00:00.000Z`);

    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException('birthDate must be a valid calendar date');
    }

    const today = new Date();
    const todayDateOnly = Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate(),
    );

    if (parsed.getTime() > todayDateOnly) {
      throw new BadRequestException('birthDate cannot be in the future');
    }

    return parsed;
  }

  private normalizeWorkSchedule(params: {
    workScheduleCode: string | null;
    workScheduleCustom: string | null;
  }): {
    workScheduleCode: string | null;
    workScheduleCustom: string | null;
  } {
    if (params.workScheduleCode !== 'custom') {
      return {
        workScheduleCode: params.workScheduleCode,
        workScheduleCustom: null,
      };
    }

    const custom = params.workScheduleCustom?.trim();

    if (!custom) {
      throw new BadRequestException(
        'workScheduleCustom is required for custom schedule',
      );
    }

    return {
      workScheduleCode: 'custom',
      workScheduleCustom: custom,
    };
  }

  private formatDateOnly(value: Date | null): string | null {
    return value?.toISOString().slice(0, 10) ?? null;
  }

  private throwVersionConflict(): never {
    throw new ConflictException({
      code: 'EMPLOYEE_VERSION_CONFLICT',
      message: 'Employee was changed by another user',
    });
  }

  private mapDocumentState(employee: EmployeeDocumentState) {
    return {
      passportReceived: employee.passportReceived,
      passportReceivedAt: employee.passportReceivedAt?.toISOString() ?? null,
      passportReceivedByUserId: employee.passportReceivedByUserId,
      contractReceived: employee.contractReceived,
      contractReceivedAt: employee.contractReceivedAt?.toISOString() ?? null,
      contractReceivedByUserId: employee.contractReceivedByUserId,
    };
  }

  private buildDocumentChanges(
    payload: { passportReceived?: boolean; contractReceived?: boolean },
    actorUserId: string,
    existing?: EmployeeDocumentState,
  ): Partial<EmployeeDocumentState> {
    const changes: Partial<EmployeeDocumentState> = {};
    const changedAt = new Date();
    for (const field of ['passportReceived', 'contractReceived'] as const) {
      const value = payload[field];
      if (value !== undefined && value !== (existing?.[field] ?? false)) {
        changes[field] = value;
        changes[`${field}At`] = changedAt;
        changes[`${field}ByUserId`] = actorUserId;
      }
    }
    return changes;
  }

  private buildEmployeeAuditSnapshot(employee: EmployeeDocumentState & {
    fullName: string;
    phone: string | null;
    phones: string[];
    position: string | null;
    birthDate: Date | null;
    employeeType: string;
    workScheduleCode: string | null;
    workScheduleCustom: string | null;
    workTimeText: string | null;
    residenceAddress: string | null;
    shiftPreferences: string | null;
    baseDailyRate: number | null;
    notes: string | null;
    employmentStatus: string;
    version: number;
    createdAt: Date;
    updatedAt: Date;
    deletedAt: Date | null;
  }): Prisma.InputJsonValue {
    return {
      fullName: employee.fullName,
      phone: employee.phone,
      phones: employee.phones,
      position: employee.position,
      birthDate: this.formatDateOnly(employee.birthDate),
      employeeType: employee.employeeType,
      ...this.mapDocumentState(employee),
      workScheduleCode: employee.workScheduleCode,
      workScheduleCustom: employee.workScheduleCustom,
      workTimeText: employee.workTimeText,
      residenceAddress: employee.residenceAddress,
      shiftPreferences: employee.shiftPreferences,
      baseDailyRate: employee.baseDailyRate,
      notes: employee.notes,
      employmentStatus: employee.employmentStatus,
      version: employee.version,
      createdAt: employee.createdAt.toISOString(),
      updatedAt: employee.updatedAt.toISOString(),
      deletedAt: employee.deletedAt?.toISOString() ?? null,
    };
  }

  private getEmployeeDetailInclude(currentUser: CurrentAuthUser) {
    return {
      objectAssignments: {
        where: {
          object: {
            AND: [employeeObjectDenyWhere(currentUser)],
            deletedAt: null,
          },
        },
        include: {
          object: {
            select: this.getObjectVisibilitySelect(),
          },
          rateOption: {
            select: { name: true, baseAmount: true, ratePolicyType: true },
          },
        },
        orderBy: {
          updatedAt: 'desc' as const,
        },
      },
      objectAssignmentHistory: {
        where: { object: employeeObjectDenyWhere(currentUser) },
        include: {
          object: {
            select: this.getObjectVisibilitySelect(),
          },
        },
        orderBy: {
          startedAt: 'desc' as const,
        },
      },
      availabilityWindows: {
        orderBy: {
          startDate: 'desc' as const,
        },
      },
      substitutionsAsPrimary: {
        where: { AND: [{ OR: [{ objectId: null }, { object: employeeObjectDenyWhere(currentUser) }] }, { substituteEmployee: employeePolicyWhere(currentUser) }] },
        include: {
          substituteEmployee: {
            select: {
              id: true,
              fullName: true,
            },
          },
          object: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        orderBy: {
          startDate: 'desc' as const,
        },
      },
      substitutionsAsReplacement: {
        where: { AND: [{ OR: [{ objectId: null }, { object: employeeObjectDenyWhere(currentUser) }] }, { employee: employeePolicyWhere(currentUser) }] },
        include: {
          employee: {
            select: {
              id: true,
              fullName: true,
            },
          },
          object: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        orderBy: {
          startDate: 'desc' as const,
        },
      },
    };
  }

  private getObjectVisibilitySelect() {
    return {
      id: true,
      name: true,
      dailyRate: true,
      paymentType: true,
      monthlySalary: true,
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
    };
  }

  private canViewRates(
    currentUser: CurrentAuthUser,
    object: { id: string; createdByUserId: string; assignments: Array<{ userId: string; isActive?: boolean }> },
  ): boolean {
    return decideAccess(currentUser, 'objects.rates.read', canViewObjectCompensationRates({
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      object,
    }), { resourceType: 'object', resourceId: object.id, ownerUserId: object.createdByUserId, assignedUserIds: object.assignments.filter(a => a.isActive !== false).map(a => a.userId) });
  }

  /**
   * Effective pay of one assignment for display: catalog option, then an
   * individual policy, then the object default. Amount 0 means «not set».
   */
  private describeAssignmentCompensation(assignment: {
    ratePolicyType: string;
    ratePolicyBaseAmount: number | null;
    ratePolicyUpdatedAt: Date | null;
    rateOption: { name: string; baseAmount: number; ratePolicyType: string } | null;
    object: { paymentType: string; dailyRate: number; monthlySalary: number };
  }): EmployeeCompensationDto {
    if (assignment.rateOption) {
      return {
        source: 'rate_option',
        optionName: assignment.rateOption.name,
        amount: assignment.rateOption.baseAmount || null,
        unit: compensationUnit(assignment.rateOption.ratePolicyType),
      };
    }
    if (assignment.ratePolicyUpdatedAt && assignment.ratePolicyBaseAmount !== null) {
      return {
        source: 'individual',
        optionName: null,
        amount: assignment.ratePolicyBaseAmount || null,
        unit: compensationUnit(assignment.ratePolicyType),
      };
    }
    return describeObjectCompensation(assignment.object);
  }

  private canOpenObjectCard(
    currentUser: CurrentAuthUser,
    object: {
      createdByUserId: string;
      assignments: Array<{
        userId: string;
        isActive?: boolean;
      }>;
    },
  ): boolean {
    return canViewObjectBasicProfile({
      currentUserId: currentUser.id,
      roleCodes: this.getRoleCodes(currentUser),
      permissionCodes: this.getPermissionCodes(currentUser),
      object,
    });
  }

  private parseAvailabilityBoundary(
    rawValue: string,
    mode: (typeof EMPLOYEE_AVAILABILITY_MODES)[number],
    boundary: 'start' | 'end',
  ): Date {
    if (mode === 'timed') {
      return new Date(rawValue);
    }

    const [year, month, day] = rawValue.split('-').map((part) => Number(part));

    if (!year || !month || !day) {
      throw new BadRequestException('Invalid full-day availability date');
    }

    if (boundary === 'start') {
      return new Date(year, month - 1, day, 0, 0, 0, 0);
    }

    return new Date(year, month - 1, day, 23, 59, 59, 999);
  }

  private mapEmployee(
    employee: EmployeeDocumentState & {
      id: string;
      fullName: string;
      phone: string | null;
      phones: string[];
      position: string | null;
      birthDate: Date | null;
      employeeType: string;
      workScheduleCode: string | null;
      workScheduleCustom: string | null;
      workTimeText: string | null;
      residenceAddress: string | null;
      shiftPreferences: string | null;
      baseDailyRate: number | null;
      notes: string | null;
      employmentStatus: string;
      version: number;
      createdAt: Date;
      updatedAt: Date;
      deletedAt: Date | null;
      objectAssignments: Array<{
        id: string;
        isActive: boolean;
        startDate: Date | null;
        endDate: Date | null;
        ratePolicyType: string;
        ratePolicyBaseAmount: number | null;
        ratePolicyUpdatedAt: Date | null;
        rateOption: { name: string; baseAmount: number; ratePolicyType: string } | null;
        object: {
          id: string;
          name: string;
          dailyRate: number;
          paymentType: string;
          monthlySalary: number;
          createdByUserId: string;
          assignments: Array<{
            userId: string;
            isActive: boolean;
          }>;
        };
      }>;
      objectAssignmentHistory: Array<{
        id: string;
        startedAt: Date;
        endedAt: Date | null;
        object: {
          id: string;
          name: string;
          dailyRate: number;
          paymentType: string;
          monthlySalary: number;
          createdByUserId: string;
          assignments: Array<{
            userId: string;
            isActive: boolean;
          }>;
        };
      }>;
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
        object: { id: string; name: string } | null;
        substituteEmployee: { id: string; fullName: string };
      }>;
      substitutionsAsReplacement: Array<{
        id: string;
        startDate: Date;
        endDate: Date | null;
        status: string;
        reason: string;
        comment: string | null;
        object: { id: string; name: string } | null;
        employee: { id: string; fullName: string };
      }>;
    },
    currentUser: CurrentAuthUser,
    permanentDeleteBlockers: Array<{ code: string; count: number }>,
    activeAssignmentCount: number,
  ): EmployeeResponseDto {
    const permissionCodes = this.getPermissionCodes(currentUser);
    const canEdit = employeeAction(currentUser, 'employees.edit', canEditEmployee(permissionCodes), employee.id);
    const canManageAssignments = employeeAction(currentUser, 'employees.assignments.manage', canManageEmployeeAssignments(permissionCodes), employee.id);

    return {
      id: employee.id,
      fullName: employee.fullName,
      phone: employee.phone,
      phones: employeePhones(employee),
      position: employee.position,
      birthDate: this.formatDateOnly(employee.birthDate),
      employeeType: employee.employeeType,
      ...this.mapDocumentState(employee),
      passportReceivedByName: null,
      contractReceivedByName: null,
      workScheduleCode: employee.workScheduleCode,
      workScheduleCustom: employee.workScheduleCustom,
      workTimeText: employee.workTimeText,
      residenceAddress: employee.residenceAddress,
      shiftPreferences: employee.shiftPreferences,
      baseDailyRate: employee.baseDailyRate,
      notes: employee.notes,
      employmentStatus: employee.employmentStatus,
      version: employee.version,
      isArchived: employee.deletedAt !== null,
      deletedAt: employee.deletedAt?.toISOString() ?? null,
      createdAt: employee.createdAt.toISOString(),
      updatedAt: employee.updatedAt.toISOString(),
      currentObjectAssignments: employee.objectAssignments
        .filter((assignment) => assignment.isActive)
        .map((assignment) => ({
          assignmentId: assignment.id,
          historyId:
            employee.objectAssignmentHistory.find(
              (history) =>
                history.object.id === assignment.object.id && !history.endedAt,
            )?.id ?? null,
          objectId: assignment.object.id,
          objectName: assignment.object.name,
          objectDailyRate: this.canViewRates(currentUser, assignment.object) ? assignment.object.dailyRate : null,
          compensation: this.canViewRates(currentUser, assignment.object)
            ? this.describeAssignmentCompensation(assignment)
            : null,
          startDate: assignment.startDate?.toISOString() ?? null,
          endDate: assignment.endDate?.toISOString() ?? null,
          canOpenObjectCard: this.canOpenObjectCard(currentUser, assignment.object),
        })),
      objectAssignmentHistory: employee.objectAssignmentHistory.map((item) => ({
        id: item.id,
        objectId: item.object.id,
        objectName: item.object.name,
        objectDailyRate: this.canViewRates(currentUser, item.object) ? item.object.dailyRate : null,
        startedAt: item.startedAt.toISOString(),
        endedAt: item.endedAt?.toISOString() ?? null,
        canOpenObjectCard: this.canOpenObjectCard(currentUser, item.object),
        canDeleteAsError:
          employeeAction(currentUser, 'employees.assignments.delete_as_error', canDeleteEmployeeAssignmentAsError(permissionCodes), employee.id),
      })),
      availabilityWindows: employee.availabilityWindows.map((item) => ({
        id: item.id,
        startDate: item.startDate.toISOString(),
        endDate: item.endDate?.toISOString() ?? null,
        availabilityMode: item.availabilityMode,
        availabilityStatus: item.availabilityStatus,
        comment: item.comment,
      })),
      substitutions: [
        ...employee.substitutionsAsPrimary.map((item) => ({
          id: item.id,
          role: 'primary' as const,
          counterpartEmployeeId: item.substituteEmployee.id,
          counterpartEmployeeName: item.substituteEmployee.fullName,
          objectId: item.object?.id ?? null,
          objectName: item.object?.name ?? null,
          startDate: item.startDate.toISOString(),
          endDate: item.endDate?.toISOString() ?? null,
          status: item.status,
          reason: item.reason,
          comment: item.comment,
        })),
        ...employee.substitutionsAsReplacement.map((item) => ({
          id: item.id,
          role: 'replacement' as const,
          counterpartEmployeeId: item.employee.id,
          counterpartEmployeeName: item.employee.fullName,
          objectId: item.object?.id ?? null,
          objectName: item.object?.name ?? null,
          startDate: item.startDate.toISOString(),
          endDate: item.endDate?.toISOString() ?? null,
          status: item.status,
          reason: item.reason,
          comment: item.comment,
        })),
      ].sort((left, right) => (left.startDate < right.startDate ? 1 : -1)),
      capabilities: {
        canView: true,
        canEdit: canEdit && employee.deletedAt === null,
        canArchive:
          employeeAction(currentUser, 'employees.archive', canArchiveEmployee(permissionCodes), employee.id) && employee.deletedAt === null,
        canRestore:
          employeeAction(currentUser, 'employees.restore', canRestoreEmployee(permissionCodes), employee.id) && employee.deletedAt !== null,
        canDeletePermanently:
          employeeAction(currentUser, 'employees.delete_permanently', canDeleteEmployeePermanently(permissionCodes), employee.id),
        canDeleteAssignmentAsError:
          employeeAction(currentUser, 'employees.assignments.delete_as_error', canDeleteEmployeeAssignmentAsError(permissionCodes), employee.id),
        canManageStatus: canEdit && employee.deletedAt === null,
        canManageAvailability: employeeAction(currentUser, 'employees.availability.manage', canEditEmployee(permissionCodes), employee.id) && employee.deletedAt === null,
        canManageSubstitutions: employeeAction(currentUser, 'employees.substitutions.manage', canEditEmployee(permissionCodes), employee.id) && employee.deletedAt === null,
        canManageAssignments:
          canManageAssignments && employee.deletedAt === null,
      },
      lifecycleEligibility: {
        archive: {
          eligible:
            employee.deletedAt === null &&
            activeAssignmentCount === 0,
          blockers: activeAssignmentCount > 0
            ? [
                {
                  code: 'active_object_assignments',
                  count: activeAssignmentCount,
                },
              ]
            : [],
        },
        permanentDelete: {
          eligible: permanentDeleteBlockers.length === 0,
          blockers: permanentDeleteBlockers,
        },
      },
    };
  }
}
