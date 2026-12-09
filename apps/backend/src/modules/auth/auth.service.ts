import { avatarResponse, readAvatarUpload } from '../../common/images/avatar-image';
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";

import {
  buildEmployeeGlobalCapabilities,
  canManageEmployeesHr,
} from "../employees/utils/employee-hr-access.util";
import { buildApprovalGlobalCapabilities } from "../approvals/utils/approval-capabilities.util";
import { buildAccountabilityGlobalCapabilities } from "../accountability/utils/accountability-capabilities.util";
import { buildInventoryGlobalCapabilities } from "../inventory/utils/inventory-capabilities.util";
import { buildEquipmentGlobalCapabilities } from "../equipment/utils/equipment-capabilities.util";
import { buildChatGlobalCapabilities } from "../chats/utils/chat-capabilities.util";
import { buildOneTimeOrderGlobalCapabilities } from "../one-time-orders/utils/one-time-order-capabilities.util";
import { buildCandidateGlobalCapabilities } from "../candidates/utils/candidate-access.util";
import { buildCounterpartyGlobalCapabilities } from "../counterparties/utils/counterparty-access.util";
import { canCreateObject } from "../objects/utils/object-access.util";
import { PrismaService } from "../prisma/prisma.service";
import { UsersService } from "../users-access/users.service";
import { AccessRule } from "../users-access/types/access-policy.type";
import { applyAccessCapabilities } from "../users-access/utils/auth-access-capabilities.util";
import { decideAccess } from "../users-access/utils/access-policy.util";

import { LoginDto } from "./dto/login.dto";
import { MeResponseDto } from "./dto/me-response.dto";
import { AuthRequestMeta } from "./types/auth-request-meta.type";
import { parseDurationToMs } from "./utils/duration.util";
import { verifyPassword } from "./utils/password-hash.util";

import { AuthSessionsService } from "./auth-sessions.service";

interface IssuedAuthSession {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  user: MeResponseDto;
}

interface PasswordCheckUserRecord {
  id: string;
  passwordHash: string | null;
}

interface SanitizedAuthUserRecord {
  avatarUpdatedAt?: Date | null;
  accessVersion?: number;
  accessRules?: AccessRule[];
  id: string;
  login: string;
  fullName: string;
  isActive: boolean;
  roleCodes: string[];
  permissionCodes: string[];
}

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly authSessionsService: AuthSessionsService,
    private readonly prisma: PrismaService,
  ) {}

  async login(
    payload: LoginDto,
    meta: AuthRequestMeta,
  ): Promise<IssuedAuthSession> {
    const user = await this.usersService.findByLogin(payload.login);

    if (!user || !user.isActive) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const hasValidPassword = await this.validatePassword(
      user,
      payload.password,
    );

    if (!hasValidPassword) {
      throw new UnauthorizedException("Invalid credentials");
    }

    const loginSubject = this.usersService.sanitizeUser(user);
    if (!decideAccess(loginSubject, 'auth.login', true, {resourceType:'user',resourceId:user.id,ownerUserId:user.id})) {
      throw new UnauthorizedException("User is not available");
    }

    const safeUser = await this.buildMeResponse(
      this.usersService.sanitizeUser(user),
    );

    return this.issueAuthSession(safeUser, meta);
  }

  async refresh(
    refreshToken: string,
    meta: AuthRequestMeta,
  ): Promise<IssuedAuthSession> {
    const existingSession =
      await this.authSessionsService.findActiveSessionByRawToken(refreshToken);

    if (!existingSession) {
      throw new UnauthorizedException("Invalid refresh token");
    }

    const user = await this.usersService.findById(existingSession.userId);

    if (!user || !user.isActive) {
      await this.authSessionsService.revokeSessionByRawToken(refreshToken);
      throw new UnauthorizedException("Invalid refresh token");
    }

    const refreshSubject = this.usersService.sanitizeUser(user);
    if (!decideAccess(refreshSubject, 'auth.refresh', true, {resourceType:'user',resourceId:user.id,ownerUserId:user.id})) {
      await this.authSessionsService.revokeSessionByRawToken(refreshToken);
      throw new UnauthorizedException("Invalid refresh token");
    }

    const safeUser = await this.buildMeResponse(
      this.usersService.sanitizeUser(user),
    );
    const accessToken = await this.signAccessToken(safeUser);
    const refreshExpiresAt = this.getRefreshExpiresAt();
    const rotatedSession = await this.authSessionsService.rotateSession(
      refreshToken,
      {
        actor: safeUser,
        expiresAt: refreshExpiresAt,
        meta,
      },
    );

    if (!rotatedSession) {
      throw new UnauthorizedException("Invalid refresh token");
    }

    return {
      accessToken,
      refreshToken: rotatedSession.rawToken,
      accessExpiresAt: this.getAccessExpiresAt(),
      refreshExpiresAt,
      user: safeUser,
    };
  }

  async assertIssuedSessionCurrent(session: IssuedAuthSession): Promise<void> {
    if (await this.hasCurrentAccessRevision(session.user)) return;
    await this.authSessionsService.revokeSessionByRawToken(session.refreshToken);
    throw new UnauthorizedException("Access changed. Sign in again.");
  }

  async getMe(userId: string, confirmLogin = false): Promise<MeResponseDto> {
    const user = await this.usersService.findById(userId);

    if (!user || !user.isActive) {
      throw new UnauthorizedException("User is not available");
    }

    const subject = this.usersService.sanitizeUser(user);
    const context = { resourceType: "user", resourceId: user.id, ownerUserId: user.id };
    if (!decideAccess(subject, 'auth.me', true, context) ||
      (confirmLogin && !decideAccess(subject, 'auth.login', true, context))) {
      throw new UnauthorizedException("User is not available");
    }

    const profile = await this.buildMeResponse(subject);
    if (!await this.hasCurrentAccessRevision(profile)) {
      throw new UnauthorizedException("Access changed. Check your permissions again.");
    }
    return profile;
  }

  async getProfileAvatar(userId: string) {
    await this.getMe(userId);
    return avatarResponse(await this.prisma.userAvatarImage.findUnique({ where: { userId } }));
  }

  async setProfileAvatar(userId: string, file?: { buffer: Buffer }): Promise<{ avatarUpdatedAt: string }> {
    const profile = await this.getMe(userId);
    const image = readAvatarUpload(file);
    const avatarUpdatedAt = new Date();
    await this.prisma.$transaction(async tx => {
      const updated = await tx.user.updateMany({
        where: { id: userId, isActive: true, deletedAt: null, accessVersion: profile.accessVersion },
        data: { avatarUpdatedAt },
      });
      if (!updated.count) throw new UnauthorizedException('User is not available');
      await tx.userAvatarImage.upsert({ where: { userId }, create: { userId, ...image }, update: image });
    });
    return { avatarUpdatedAt: avatarUpdatedAt.toISOString() };
  }

  async logout(refreshToken?: string): Promise<void> {
    if (!refreshToken) {
      return;
    }

    await this.authSessionsService.revokeSessionByRawToken(refreshToken);
  }

  private async hasCurrentAccessRevision(user: MeResponseDto): Promise<boolean> {
    const actor = await this.prisma.user.findFirst({
      where: { id: user.id, isActive: true, deletedAt: null },
      select: { accessVersion: true },
    });
    return actor?.accessVersion === user.accessVersion;
  }

  private async validatePassword(
    user: PasswordCheckUserRecord,
    rawPassword: string,
  ): Promise<boolean> {
    if (!user.passwordHash) {
      return false;
    }

    return verifyPassword(rawPassword, user.passwordHash);
  }

  private async issueAuthSession(
    user: MeResponseDto,
    meta: AuthRequestMeta,
  ): Promise<IssuedAuthSession> {
    const accessExpiresAt = this.getAccessExpiresAt();
    const refreshExpiresAt = this.getRefreshExpiresAt();
    const accessToken = await this.signAccessToken(user);
    const refreshSession = await this.authSessionsService.createSession({
      actor: user,
      expiresAt: refreshExpiresAt,
      meta,
    });

    return {
      accessToken,
      refreshToken: refreshSession.rawToken,
      accessExpiresAt,
      refreshExpiresAt,
      user,
    };
  }

  private async signAccessToken(user: MeResponseDto): Promise<string> {
    return this.jwtService.signAsync(this.buildJwtPayload(user));
  }

  private buildJwtPayload(user: MeResponseDto) {
    return {
      sub: user.id,
      login: user.login,
      roleCode: user.roleCode,
      roleCodes: user.roleCodes,
    };
  }

  private async buildMeResponse(
    user: SanitizedAuthUserRecord,
  ): Promise<MeResponseDto> {
    const [activeManagerAssignment, calendarManagerProfile, historicalOneTimeOrderReceipt] =
      await Promise.all([
        this.prisma.oneTimeOrderAssignment.findFirst({
          where: {
            userId: user.id,
            assignmentRoleCode: "one_time_manager",
            isActive: true,
          },
          select: { id: true },
        }),
        this.prisma.oneTimeOrderCalendarManager.findFirst({
          where: {
            userId: user.id,
            isVisible: true,
          },
          select: { id: true },
        }),
        this.prisma.accountabilityFunding.findFirst({
          where: {
            fundingType: "one_time_order_receipt",
            accountabilityAccount: {
              userId: user.id,
            },
          },
          select: { id: true },
        }),
      ]);
    const approvalCapabilities = buildApprovalGlobalCapabilities({
      roleCodes: user.roleCodes,
      permissionCodes: user.permissionCodes,
    });
    const accountabilityCapabilities = buildAccountabilityGlobalCapabilities({
      roleCodes: user.roleCodes,
      permissionCodes: user.permissionCodes,
      hasActiveOneTimeManagerAssignment: activeManagerAssignment !== null,
      hasHistoricalOneTimeOrderReceipt: historicalOneTimeOrderReceipt !== null,
      isActiveUser: user.isActive,
    });
    const inventoryCapabilities = buildInventoryGlobalCapabilities(
      user.roleCodes,
      user.permissionCodes,
    );
    const equipmentCapabilities = buildEquipmentGlobalCapabilities(
      user.roleCodes,
      user.permissionCodes,
    );
    const chatCapabilities = buildChatGlobalCapabilities(user.roleCodes);
    const oneTimeOrderCapabilities = buildOneTimeOrderGlobalCapabilities({
      roleCodes: user.roleCodes,
      permissionCodes: user.permissionCodes,
      isConfiguredCalendarManager: calendarManagerProfile !== null,
    });
    const employeeCapabilities = buildEmployeeGlobalCapabilities(
      user.permissionCodes,
    );
    const candidateCapabilities = buildCandidateGlobalCapabilities(
      user.permissionCodes,
    );
    const counterpartyCapabilities = buildCounterpartyGlobalCapabilities(
      user.permissionCodes,
    );

    return {
      id: user.id,
      login: user.login,
      fullName: user.fullName,
      avatarUpdatedAt: user.avatarUpdatedAt?.toISOString() ?? null,
      isActive: user.isActive,
      roleCode: user.roleCodes[0] ?? "unknown",
      roleCodes: user.roleCodes,
      accessVersion: user.accessVersion ?? 0,
      accessRules: user.accessRules ?? [],
      capabilities: applyAccessCapabilities(user, {
        canAccessCounterparties:
          counterpartyCapabilities.canAccessCounterparties,
        canManageCounterparties:
          counterpartyCapabilities.canManageCounterparties,
        canLinkCounterpartyObjects:
          counterpartyCapabilities.canLinkCounterpartyObjects,
        canAccessCandidates: candidateCapabilities.canAccessCandidates,
        canManageCandidates: candidateCapabilities.canManageCandidates,
        canRespondToCandidates: candidateCapabilities.canRespondToCandidates,
        canAccessApprovals: approvalCapabilities.canAccessApprovals,
        canResolveTaskResultApproval:
          approvalCapabilities.canResolveTaskResultApproval,
        canResolveInventoryApproval:
          approvalCapabilities.canResolveInventoryApproval,
        canResolveObjectChangeApproval:
          approvalCapabilities.canResolveObjectChangeApproval,
        canResolveAccountabilityApproval:
          approvalCapabilities.canResolveAccountabilityApproval,
        canResolveTimesheetApproval:
          approvalCapabilities.canResolveTimesheetApproval,
        canCreateObject: canCreateObject(user.roleCodes),
        canAccessOneTimeOrders: oneTimeOrderCapabilities.canAccessOneTimeOrders,
        canCreateOneTimeOrder: oneTimeOrderCapabilities.canCreateOneTimeOrder,
        canViewAllOneTimeOrderReviews:
          oneTimeOrderCapabilities.canViewAllOneTimeOrderReviews,
        canViewOneTimeOrderCalendar:
          oneTimeOrderCapabilities.canViewOneTimeOrderCalendar,
        canManageOwnOneTimeOrderAvailability:
          oneTimeOrderCapabilities.canManageOwnOneTimeOrderAvailability,
        canManageAnyOneTimeOrderAvailability:
          oneTimeOrderCapabilities.canManageAnyOneTimeOrderAvailability,
        canApproveOneTimeOrderAvailability:
          oneTimeOrderCapabilities.canApproveOneTimeOrderAvailability,
        canAccessEmployeesHr: employeeCapabilities.canAccessEmployeesHr,
        canReadWorkforceSubstitutions: false,
        canManageEmployeesHr: canManageEmployeesHr(user.permissionCodes),
        canCreateEmployee: employeeCapabilities.canCreateEmployee,
        canEditEmployee: employeeCapabilities.canEditEmployee,
        canArchiveEmployee: employeeCapabilities.canArchiveEmployee,
        canRestoreEmployee: employeeCapabilities.canRestoreEmployee,
        canDeleteEmployeePermanently:
          employeeCapabilities.canDeleteEmployeePermanently,
        canManageEmployeeAssignments:
          employeeCapabilities.canManageEmployeeAssignments,
        canDeleteEmployeeAssignmentAsError:
          employeeCapabilities.canDeleteEmployeeAssignmentAsError,
        canAccessAccountability:
          accountabilityCapabilities.canAccessAccountability,
        canViewOwnAccountability:
          accountabilityCapabilities.canViewOwnAccountability,
        canIssueAccountabilityFunds:
          accountabilityCapabilities.canIssueAccountabilityFunds,
        canReviewAccountability:
          accountabilityCapabilities.canReviewAccountability,
        canApproveAccountabilityClosure:
          accountabilityCapabilities.canApproveAccountabilityClosure,
        canRecordExternalReceipt:
          accountabilityCapabilities.canRecordExternalReceipt,
        canAccessInventory: inventoryCapabilities.canAccessInventory,
        canManageInventoryCatalog:
          inventoryCapabilities.canManageInventoryCatalog,
        canDeleteInventoryItem:
          inventoryCapabilities.canDeleteInventoryItem,
        canCreateInventoryMovement:
          inventoryCapabilities.canCreateInventoryMovement,
        canCreateInventoryReceipt:
          inventoryCapabilities.canCreateInventoryReceipt,
        canIssueInventoryToObject:
          inventoryCapabilities.canIssueInventoryToObject,
        canIssueInventoryToOneTimeOrder:
          inventoryCapabilities.canIssueInventoryToOneTimeOrder,
        canReturnInventory: inventoryCapabilities.canReturnInventory,
        canWriteoffInventory: inventoryCapabilities.canWriteoffInventory,
        canAdjustInventory: inventoryCapabilities.canAdjustInventory,
        canViewInventoryReports: inventoryCapabilities.canViewInventoryReports,
        canResolveInventoryMissingPhotoApproval:
          inventoryCapabilities.canResolveInventoryMissingPhotoApproval,
        canAccessEquipment: equipmentCapabilities.canAccessEquipment,
        canManageEquipmentCatalog:
          equipmentCapabilities.canManageEquipmentCatalog,
        canDeleteEquipmentUnit:
          equipmentCapabilities.canDeleteEquipmentUnit,
        canAssignEquipmentToObject:
          equipmentCapabilities.canAssignEquipmentToObject,
        canAssignEquipmentToOneTimeOrder:
          equipmentCapabilities.canAssignEquipmentToOneTimeOrder,
        canReturnEquipment: equipmentCapabilities.canReturnEquipment,
        canMoveEquipment: equipmentCapabilities.canMoveEquipment,
        canMarkEquipmentBroken: equipmentCapabilities.canMarkEquipmentBroken,
        canSendEquipmentToRepair:
          equipmentCapabilities.canSendEquipmentToRepair,
        canReturnEquipmentFromRepair:
          equipmentCapabilities.canReturnEquipmentFromRepair,
        canWriteoffEquipment: equipmentCapabilities.canWriteoffEquipment,
        canViewEquipmentHistory: equipmentCapabilities.canViewEquipmentHistory,
        canAccessChats: chatCapabilities.canAccessChats,
        canManageChats: chatCapabilities.canManageChats,
        canCreateDirectChat: chatCapabilities.canCreateDirectChat,
        canCreateGroupChat: chatCapabilities.canCreateGroupChat,
      }),
    };
  }

  private getAccessExpiresAt(): Date {
    return new Date(
      Date.now() +
        parseDurationToMs(this.getConfigValue("jwt.accessExpiresIn")),
    );
  }

  private getRefreshExpiresAt(): Date {
    return new Date(
      Date.now() +
        parseDurationToMs(this.getConfigValue("jwt.refreshExpiresIn")),
    );
  }

  private getConfigValue(key: string): string {
    const value = this.configService.get<string>(key);

    if (!value) {
      throw new Error(`Missing configuration value: ${key}`);
    }

    return value;
  }
}
