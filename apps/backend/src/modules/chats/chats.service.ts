import { randomUUID } from 'node:crypto';
import { projectCommittedWrite } from '../../common/access/project-committed-write';
import { loadAccessSubject } from '../../common/access/notification-access';
import { applyMembershipOverrides, automaticRoomMembership, effectiveRoomMembership, resolveRoomMembership } from './utils/chat-membership.util';
import { ChatAttachmentStagingService, type ChatUploadFile } from './chat-attachment-staging.service';
import { chatHistoryStart } from './utils/chat-history-start';
import { chatMentionLogins } from './utils/chat-mentions';
import { avatarResponse, readAvatarUpload } from '../../common/images/avatar-image';
import { lockActorAccessRevision } from '../../common/access/lock-actor-access-revision';
import {chatMessageSourceWhere,hasChatSourceDeny} from '../../common/access/chat-message-source-access';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';

import { AuditService } from '../audit/audit.service';
import { IMAGE_THUMBNAIL_DERIVATIVE, INLINE_IMAGE_MIME_TYPES } from '../files/constants/file-preview.constants';
import { FilesService } from '../files/files.service';
import { normalizeChatAttachmentFilename } from '../files/utils/chat-attachment-filename';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { resourceAccessTarget } from '../../common/access/resource-access-context';
import { buildAccessWhere, decideAccess, type AccessContext } from '../users-access/utils/access-policy.util';

import { AddChatParticipantsDto } from './dto/add-chat-participants.dto';
import { CloseChatRoomDto } from './dto/close-chat-room.dto';
import { ChatPersonalSettingsDto } from './dto/chat-personal-settings.dto';
import {
  ChatAttachmentResponseDto,
  ChatMessageResponseDto,
  ChatMessageWindowResponseDto,
  ChatRoomParticipantResponseDto,
  ChatRoomResponseDto,
} from './dto/chat-response.dto';
import { CreateDirectChatDto } from './dto/create-direct-chat.dto';
import { CreateChatRoomDto } from './dto/create-chat-room.dto';
import { EditChatMessageDto } from './dto/edit-chat-message.dto';
import { ForwardChatMessageDto } from './dto/forward-chat-message.dto';
import { MarkChatRoomReadDto } from './dto/mark-chat-room-read.dto';
import { RenameChatRoomDto } from './dto/rename-chat-room.dto';
import { SendChatMessageDto } from './dto/send-chat-message.dto';
import { ChatSearchResponseDto } from './dto/chat-search-response.dto';
import { ChatRealtimeService } from './chat-realtime.service';
import {
  CHAT_MESSAGE_FILE_ENTITY_TYPE,
  DEFAULT_CHAT_ROOMS,
} from './constants/chat.constants';
import type {
  ChatParticipantRole,
  ChatMembershipMutationResponse,
  ChatRoomType,
  ChatRoomCode,
  ChatVisibilityType,
  CurrentAuthUser,
} from './types/chat.types';
import {
  CHAT_LEADERSHIP_ROLE_CODES,
  CHAT_OPERATIONAL_ROLE_CODES,
  CHAT_MANAGE_MEMBERS_PERMISSION_CODE,
  canCloseChatGlobally,
  canCreateDirectChat,
  canCreateGroupChat,
  canManageChats,
  isChatLeadership,
  isObjectsChatDenied,
} from './utils/chat-access.util';

const CHAT_MESSAGE_EDIT_WINDOW_MS = 30 * 60 * 1000;



type ChatRoomRecord = {
  id: string;
  code: string | null;
  title: string;
  roomType: string;
  visibilityType: string;
  directKey: string | null;
  createdByUserId: string | null;
  deletedByUserId: string | null;
  deletedAt: Date | null;
  deleteReason: string | null;
  lastMessageAt: Date | null;
  lastMessagePreview: string | null;
  avatarUpdatedAt?: Date | null;
};

type ChatParticipantRecord = {
  id: string;
  chatRoomId: string;
  userId: string;
  roleInRoom: string;
  joinedAt: Date;
  lastReadAt: Date | null;
  hiddenAt: Date | null;
  pinnedAt?: Date | null;
  muted?: boolean;
  historyClearedAt?: Date | null;
  removedAt?: Date | null;
  leftAt: Date | null;
  membershipOverride: string | null;
};

type ChatMessageRecord = {
  id: string;
  chatRoomId: string;
  authorUserId: string | null;
  messageType: string;
  text: string | null;
  metadata: Prisma.JsonValue | null;
  editedAt: Date | null;
  deletedAt: Date | null;
  deletedByUserId: string | null;
  deletedByKind: string | null;
  deleteReason: string | null;
  replyToMessageId: string | null;
  forwardedFromMessageId: string | null;
  createdAt: Date;
  updatedAt: Date;
  author: {
    id: string;
    login: string;
    fullName: string;
  } | null;
};

const chatAttachmentDerivatives = {
  where: { derivativeType: IMAGE_THUMBNAIL_DERIVATIVE },
  select: { width: true, height: true },
} satisfies Prisma.File$derivativesArgs;

type ChatFileAttachmentRecord = Prisma.FileAttachmentGetPayload<{
  include: {
    file: {
      include: {
        attachments: true;
        derivatives: typeof chatAttachmentDerivatives;
      };
    };
  };
}>;

type ChatMessageMapContext = {
  attachmentsByMessageId: Map<string, ChatAttachmentResponseDto[]>;
  reactionsByMessageId: Map<
    string,
    Array<{
      userId: string;
      reactionType: string;
      user: { id: string; fullName: string };
    }>
  >;
  deletedUsersById: Map<
    string,
    { id: string; login: string; fullName: string } | null
  >;
  canManageByRoomId: Map<string, boolean>;
  accessByRoomId: Map<string, AccessContext>;
  referencesByMessageId: Map<string, ChatMessageResponseDto['replyTo']>;
};

type ChatRoomsView = 'active' | 'archived';

@Injectable()
export class ChatsService implements OnModuleInit {
  private readonly logger = new Logger(ChatsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly filesService: FilesService,
    private readonly auditService: AuditService,
    private readonly realtimeService: ChatRealtimeService,
    private readonly notificationsService: NotificationsService,
    private readonly attachmentStaging: ChatAttachmentStagingService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureDefaultRooms();
  }

  async listRooms(
    currentUser: CurrentAuthUser,
    view: string = 'active',
  ): Promise<ChatRoomResponseDto[]> {
    await this.ensureDefaultRooms();

    if (view !== 'active' && view !== 'archived') {
      throw new BadRequestException('Unsupported chat rooms view');
    }

    const roomsView = view as ChatRoomsView;
    const rooms = await this.prisma.chatRoom.findMany({
      where: {
        deletedAt: null,
      },
      orderBy: [
        {
          lastMessageAt: 'desc',
        },
        {
          createdAt: 'asc',
        },
      ],
    });

    const visibleRooms: ChatRoomResponseDto[] = [];

    for (const room of rooms) {
      if (!(await this.canAccessRoom(currentUser, room))) {
        continue;
      }

      const participant = await this.ensureParticipantForAccessibleRoom(
        currentUser,
        room,
      );

      if (!this.shouldIncludeRoomInView(room, participant, roomsView)) {
        continue;
      }

      visibleRooms.push(await this.mapRoom(currentUser, room, participant));
    }

    return visibleRooms.sort((a, b) => {
      const byPin = roomsView === 'active' ? (b.pinnedAt ?? '').localeCompare(a.pinnedAt ?? '') : 0;
      return byPin || (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '');
    });
  }

  async search(
    currentUser: CurrentAuthUser,
    rawQuery: string,
    options: { roomId?: string; before?: string } = {},
  ): Promise<ChatSearchResponseDto> {
    if (!decideAccess(currentUser, 'chat.search', true)) throw new ForbiddenException('Поиск в чатах недоступен');
    const query = rawQuery.trim();

    if (query.length < 2) {
      return { rooms: [], messages: [] };
    }

    const normalizedQuery = query.toLocaleLowerCase('ru-RU');
    const candidates = (await this.listRooms(currentUser, 'active')).filter(
      (room) => !options.roomId || room.id === options.roomId,
    );
    // Resolve room-scoped search/message denies before any text query, cursor,
    // or result limit; listing a room alone does not allow reading its messages.
    const visibleRooms = candidates.filter((room) => room.capabilities.canSearch);
    const visibleRoomIds = visibleRooms.map((room) => room.id);
    const currentParticipants = visibleRoomIds.length
      ? await this.prisma.chatRoomParticipant.findMany({
          where: {
            chatRoomId: { in: visibleRoomIds },
            userId: currentUser.id,
            leftAt: null,
            hiddenAt: null,
          },
          select: {
            chatRoomId: true,
            joinedAt: true,
            historyClearedAt: true,
          },
        })
      : [];
    const participantMatches = visibleRoomIds.length
      ? await this.prisma.chatRoomParticipant.findMany({
          where: {
            chatRoomId: { in: visibleRoomIds },
            leftAt: null,
            chatRoom: { roomType: { in: ['direct', 'group'] } },
            user: {
              isActive: true,
              deletedAt: null,
              OR: [
                { fullName: { contains: query, mode: 'insensitive' } },
                { login: { contains: query, mode: 'insensitive' } },
              ],
            },
          },
          select: { chatRoomId: true },
        })
      : [];
    const participantMatchedRoomIds = new Set(
      participantMatches.map((participant) => participant.chatRoomId),
    );
    const rooms = visibleRooms
      .filter(
        (room) =>
          `${room.displayTitle} ${room.title}`
            .toLocaleLowerCase('ru-RU')
            .includes(normalizedQuery) ||
          participantMatchedRoomIds.has(room.id),
      )
      .slice(0, 20)
      .map((room) => ({
        id: room.id,
        title: room.title,
        displayTitle: room.displayTitle,
        roomType: room.roomType,
        lastMessagePreview: room.lastMessagePreview,
      }));

    const accessClauses = currentParticipants.map((participant) => ({
      chatRoomId: participant.chatRoomId,
      createdAt: { gte: chatHistoryStart(participant) },
    }));
    const cursor =
      options.before && accessClauses.length
        ? await this.prisma.chatMessage.findFirst({
            where: await chatMessageSourceWhere(this.prisma, currentUser, { id: options.before, OR: accessClauses, deletedAt: null }),
            select: { id: true, createdAt: true },
          })
        : null;
    if (options.before && !cursor) {
      throw new BadRequestException('Search cursor is invalid');
    }
    const messages = accessClauses.length
      ? await this.prisma.chatMessage.findMany({
          where: await chatMessageSourceWhere(this.prisma, currentUser, {
            OR: accessClauses,
            ...(cursor
              ? {
                  AND: [
                    {
                      OR: [
                        { createdAt: { lt: cursor.createdAt } },
                        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                      ],
                    },
                  ],
                }
              : {}),
            deletedAt: null,
            text: {
              contains: query,
              mode: 'insensitive',
            },
          }),
          include: {
            chatRoom: true,
            author: {
              select: {
                id: true,
                login: true,
                fullName: true,
              },
            },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 21,
        })
      : [];
    const messageResults = await Promise.all(
      messages.slice(0, 20).map(async (message) => ({
        id: message.id,
        roomId: message.chatRoomId,
        text: message.text ?? '',
        createdAt: message.createdAt.toISOString(),
        author: message.author
          ? {
              id: message.author.id,
              login: message.author.login,
              fullName: message.author.fullName,
            }
          : null,
        room: {
          id: message.chatRoom.id,
          title: message.chatRoom.title,
          displayTitle: await this.resolveRoomDisplayTitle(
            currentUser,
            message.chatRoom,
          ),
        },
      })),
    );

    return {
      rooms,
      messages: messageResults,
      nextCursor:
        messages.length > 20 ? (messageResults.at(-1)?.id ?? null) : null,
    };
  }

  async getRoomByCode(
    currentUser: CurrentAuthUser,
    code: ChatRoomCode,
  ): Promise<ChatRoomResponseDto> {
    await this.ensureDefaultRooms();

    const room = await this.prisma.chatRoom.findUnique({
      where: { code },
    });

    if (!room || !(await this.canAccessRoom(currentUser, room))) {
      throw new NotFoundException('Chat room not found');
    }

    const participant = await this.ensureParticipantForAccessibleRoom(
      currentUser,
      room,
    );

    return this.mapRoom(currentUser, room, participant);
  }

  async createRoom(
    currentUser: CurrentAuthUser,
    dto: CreateChatRoomDto,
  ): Promise<ChatRoomResponseDto> {
    return this.createGroupRoom(currentUser, dto);
  }

  async createDirectRoom(
    currentUser: CurrentAuthUser,
    dto: CreateDirectChatDto,
  ): Promise<ChatRoomResponseDto> {
    if (!decideAccess(currentUser, 'chat.room.direct', canCreateDirectChat(), { resourceType: 'chat_room', ownerUserId: currentUser.id })) {
      throw new ForbiddenException('Direct chat creation denied');
    }
    const targetUserId = dto.targetUserId.trim();
    if (!targetUserId || targetUserId === currentUser.id) {
      throw new BadRequestException('Direct chat target user is invalid');
    }
    if (!(await this.findActiveUser(targetUserId))) {
      throw new BadRequestException('Direct chat target user is not available');
    }
    const directKey = [currentUser.id, targetUserId].sort().join(':');
    const { room, wasCreated } = await this.prisma.$transaction(async (tx) => {
      await lockActorAccessRevision(tx, currentUser);
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${targetUserId} FOR SHARE`;
      const targetUser = await this.findActiveUser(targetUserId, tx);
      if (!targetUser) throw new BadRequestException('Direct chat target user is not available');
      // ON CONFLICT keeps the transaction usable when the opposite-side
      // request has already created this pair. Never continue an aborted TX.
      const inserted = await tx.chatRoom.createMany({ data: [{
        id: randomUUID(), title: `${currentUser.fullName} / ${targetUser.fullName}`,
        roomType: 'direct', visibilityType: 'explicit_members', directKey,
        createdByUserId: currentUser.id,
      }], skipDuplicates: true });
      const stored = await tx.chatRoom.findUniqueOrThrow({ where: { directKey } });
      await this.ensureDirectParticipant(stored.id, currentUser.id, true, tx);
      await this.ensureDirectParticipant(stored.id, targetUser.id, false, tx);
      if (inserted.count === 1) await this.auditService.writeAuditEvent({
        entityType: 'chat_room', entityId: stored.id, actorUserId: currentUser.id,
        action: 'chat.room.direct.created',
        newValues: { directKey, participantUserIds: [currentUser.id, targetUser.id] },
      }, tx);
      return { room: stored as ChatRoomRecord, wasCreated: inserted.count === 1 };
    });
    await this.publishRoomLifecycleEvent(room, wasCreated ? 'chat.room_created' : 'chat.room_updated',
      wasCreated ? [currentUser.id, targetUserId] : [currentUser.id]);
    const participant = await this.ensureParticipantForAccessibleRoom(currentUser, room);
    return this.mapRoom(currentUser, room, participant);
  }

  async createGroupRoom(
    currentUser: CurrentAuthUser,
    dto: CreateChatRoomDto,
  ): Promise<ChatRoomResponseDto> {
    if (!decideAccess(currentUser, 'chat.room.group', canCreateGroupChat(this.getRoleCodes(currentUser)), { resourceType: 'chat_room', ownerUserId: currentUser.id })) {
      throw new ForbiddenException('Group chat creation denied');
    }

    const title = dto.title.trim();

    if (!title) {
      throw new BadRequestException('Group chat title is required');
    }

    const participantIds = this.dedupeUserIds([
      currentUser.id,
      ...(dto.participantUserIds ?? []),
    ]);

    if (
      participantIds.filter((userId) => userId !== currentUser.id).length === 0
    ) {
      throw new BadRequestException('Group chat requires participants');
    }

    await this.assertActiveUsersExist(participantIds);

    const room = await this.prisma.$transaction(async (tx) => {
      await lockActorAccessRevision(tx, currentUser);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join([...participantIds].sort())}) ORDER BY "id" FOR SHARE`);
      await this.assertActiveUsersExist(participantIds, tx);
      const created = await tx.chatRoom.create({
      data: {
        title,
        roomType: 'group',
        visibilityType: 'explicit_members',
        createdByUserId: currentUser.id,
        participants: {
          create: participantIds.map((userId) => ({
            userId,
            roleInRoom: userId === currentUser.id ? 'admin' : 'member',
            joinedAt: new Date(),
          })),
        },
      },
    });

    await this.auditService.writeAuditEvent({
      entityType: 'chat_room',
      entityId: created.id,
      actorUserId: currentUser.id,
      action: 'chat.room.group.created',
      newValues: {
        title: created.title,
        participantUserIds: participantIds,
      },
    }, tx);
      return created;
    });

    await this.publishRoomLifecycleEvent(
      room,
      'chat.room_created',
      participantIds,
    );

    const participant = await this.ensureParticipantForAccessibleRoom(
      currentUser,
      room,
    );

    return this.mapRoom(currentUser, room, participant);
  }

  async renameRoom(
    currentUser: CurrentAuthUser,
    roomId: string,
    dto: RenameChatRoomDto,
  ): Promise<ChatRoomResponseDto> {
    const room = await this.getRoomRecord(roomId);
    await this.assertCanManageRoom(currentUser, room);
    if (!(await this.canAccessRoom(currentUser, room))) {
      throw new ForbiddenException('Chat room access denied');
    }
    this.assertRoomOpen(room);

    const { updated, participant } = await this.prisma.$transaction(async (tx) => {
      // Room lock coordinates remove/add/close; the member row lock also
      // coordinates the existing leave path's direct participant update.
      await tx.$queryRaw`SELECT "id" FROM "chat_rooms" WHERE "id" = ${room.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "chat_room_participants" WHERE "chatRoomId" = ${room.id} AND "userId" = ${currentUser.id} FOR UPDATE`;
      const current = await tx.chatRoom.findUniqueOrThrow({ where: { id: room.id } });
      this.assertRoomOpen(current);
      await this.assertCanManageRoom(currentUser, current, tx);
      if (!(await this.canAccessRoom(currentUser, current, tx))) {
        throw new ForbiddenException('Chat room access denied');
      }
      const existing = await tx.chatRoomParticipant.findUnique({ where: {
        chatRoomId_userId: { chatRoomId: room.id, userId: currentUser.id },
      } });
      if (current.visibilityType === 'explicit_members' && (!existing || existing.leftAt)) {
        throw new ForbiddenException('Chat participant not found');
      }
      const snapshotParticipant = existing ?? await tx.chatRoomParticipant.create({ data: {
        chatRoomId: room.id, userId: currentUser.id,
        roleInRoom: canManageChats(this.getRoleCodes(currentUser)) ? 'admin' : 'member',
        joinedAt: new Date(0),
      } });
      const changed = await tx.chatRoom.update({
        where: { id: room.id },
        data: { title: dto.title.trim() },
      });
      await this.auditService.writeAuditEvent({
        entityType: 'chat_room',
        entityId: room.id,
        actorUserId: currentUser.id,
        action: 'chat.room.renamed',
        oldValues: { title: current.title },
        newValues: { title: changed.title },
      }, tx);
      return { updated: changed, participant: snapshotParticipant };
    });

    await this.publishRoomUpdate(updated);

    return this.mapRoom(currentUser, updated, participant);
  }

  async addParticipants(currentUser: CurrentAuthUser, roomId: string, dto: AddChatParticipantsDto): Promise<ChatMembershipMutationResponse> {
    const room = await this.getRoomRecord(roomId);
    await this.assertCanManageMembers(currentUser, room);
    const userIds = this.dedupeUserIds(dto.userIds);
    if (!userIds.length) throw new BadRequestException('Выберите участников');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "chat_rooms" WHERE "id" = ${room.id} FOR UPDATE`;
      const actor = await this.currentMembershipAdministrator(currentUser, room.id, tx);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join([...userIds].sort())}) ORDER BY "id" FOR SHARE`);
      await this.assertActiveUsersExist(userIds, tx);
      const changed: Array<{ userId: string; previousOverride: string | null }> = [];
      for (const userId of userIds) {
        const existing = await tx.chatRoomParticipant.findUnique({ where: { chatRoomId_userId: { chatRoomId: room.id, userId } } });
        if (existing?.membershipOverride === 'include' && !existing.leftAt) continue;
        const rejoining = !existing || existing.leftAt !== null || existing.membershipOverride === 'exclude';
        await tx.chatRoomParticipant.upsert({
          where: { chatRoomId_userId: { chatRoomId: room.id, userId } },
          create: { chatRoomId: room.id, userId, membershipOverride: 'include', roleInRoom: 'member', joinedAt: new Date() },
          update: { membershipOverride: 'include', leftAt: null, ...(rejoining ? { joinedAt: new Date(), lastReadAt: null, hiddenAt: null } : {}) },
        });
        changed.push({ userId, previousOverride: existing?.membershipOverride ?? null });
      }
      if (changed.length) await this.auditService.writeAuditEvent({ entityType: 'chat_room', entityId: room.id, actorUserId: actor.id,
        action: 'chat.room.participants_added', newValues: { userIds: changed.map(row => row.userId), membershipOverride: 'include' }, oldValues: { participants: changed } }, tx);
    });
    await this.publishRoomUpdate(room);
    return this.membershipMutationResponse(currentUser, room);
  }

  async hideRoom(
    currentUser: CurrentAuthUser,
    roomId: string,
  ): Promise<{ success: true }> {
    const room = await this.getRoomRecord(roomId);
    await this.assertRoomAction(currentUser, room, 'chat.room.hide');
    this.assertRoomOpen(room);

    if (!this.isDirectOrGroupRoom(room)) {
      throw new BadRequestException('Only direct or group chats can be hidden');
    }

    const participant = await this.assertActiveManualParticipant(
      currentUser,
      room,
    );

    await this.prisma.chatRoomParticipant.update({
      where: {
        id: participant.id,
      },
      data: {
        hiddenAt: new Date(),
      },
    });

    await this.auditService.writeAuditEvent({
      entityType: 'chat_room',
      entityId: room.id,
      actorUserId: currentUser.id,
      action: 'chat.room.hidden',
    });

    await this.publishRoomLifecycleEvent(room, 'chat.room_hidden', [
      currentUser.id,
    ]);

    return { success: true };
  }

  async updatePersonalSettings(currentUser: CurrentAuthUser, roomId: string, dto: ChatPersonalSettingsDto): Promise<ChatRoomResponseDto> {
    const room = await this.getRoomRecord(roomId);
    if (!(await this.canAccessRoom(currentUser, room))) throw new ForbiddenException('Чат недоступен.');
    const participant = await this.ensureParticipantForAccessibleRoom(currentUser, room);
    const updated = await this.prisma.chatRoomParticipant.update({
      where: { id: participant.id },
      data: {
        ...(dto.pinned === undefined ? {} : { pinnedAt: dto.pinned ? participant.pinnedAt ?? new Date() : null }),
        ...(dto.muted === undefined ? {} : { muted: dto.muted }),
      },
    });
    await this.publishRoomLifecycleEvent(room, 'chat.room_updated', [currentUser.id]);
    return this.mapRoom(currentUser, room, updated);
  }

  async getRoomAvatar(currentUser: CurrentAuthUser, roomId: string) {
    const room = await this.getRoomRecord(roomId);
    if (!(await this.canAccessRoom(currentUser, room))) throw new ForbiddenException('Чат недоступен.');
    return avatarResponse(await this.prisma.chatRoomAvatarImage.findUnique({ where: { roomId } }));
  }

  async getParticipantAvatar(currentUser: CurrentAuthUser, roomId: string, userId: string) {
    const room = await this.getRoomRecord(roomId);
    if (!(await this.canAccessRoom(currentUser, room))) throw new ForbiddenException('Чат недоступен.');
    if (!(await this.loadRecipientUserIds(room)).includes(userId)) throw new NotFoundException('Участник не найден.');
    return avatarResponse(await this.prisma.userAvatarImage.findUnique({ where: { userId } }));
  }

  async setRoomAvatar(currentUser: CurrentAuthUser, roomId: string, file?: { buffer: Buffer }): Promise<{ avatarUpdatedAt: string }> {
    const image = readAvatarUpload(file);
    const avatarUpdatedAt = new Date();
    const updated = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "chat_rooms" WHERE "id" = ${roomId} FOR UPDATE`;
      const room = await tx.chatRoom.findUnique({ where: { id: roomId } });
      if (!room || room.roomType !== 'group') throw new NotFoundException('Группа не найдена.');
      await lockActorAccessRevision(tx, currentUser);
      this.assertRoomOpen(room);
      await this.assertCanManageRoom(currentUser, room, tx);
      if (!(await this.canAccessRoom(currentUser, room, tx))) throw new ForbiddenException('Чат недоступен.');
      const changed = await tx.chatRoom.update({ where: { id: roomId }, data: { avatarUpdatedAt } });
      await tx.chatRoomAvatarImage.upsert({ where: { roomId }, create: { roomId, ...image }, update: image });
      await this.auditService.writeAuditEvent({ entityType: 'chat_room', entityId: roomId, actorUserId: currentUser.id, action: 'chat.room.avatar_updated' }, tx);
      return changed;
    });
    await this.publishRoomUpdate(updated);
    return { avatarUpdatedAt: avatarUpdatedAt.toISOString() };
  }

  async clearPersonalHistory(currentUser: CurrentAuthUser, roomId: string, remove: boolean): Promise<{ success: true }> {
    const room = await this.getRoomRecord(roomId);
    const participant = await this.assertCanReadRoom(currentUser, room);
    if (remove) {
      if (room.roomType !== 'direct') throw new BadRequestException('Удалить у себя можно только личный чат.');
      await this.assertRoomAction(currentUser, room, 'chat.room.hide');
    }
    const now = new Date();
    await this.prisma.chatRoomParticipant.updateMany({
      where: { id: participant.id, OR: [{ historyClearedAt: null }, { historyClearedAt: { lt: now } }] },
      data: {
        historyClearedAt: now,
        ...(remove ? { removedAt: now, pinnedAt: null, hiddenAt: null } : {}),
      },
    });
    await this.publishRoomLifecycleEvent(room, remove ? 'chat.room_hidden' : 'chat.room_updated', [currentUser.id]);
    return { success: true };
  }

  async unhideRoom(
    currentUser: CurrentAuthUser,
    roomId: string,
  ): Promise<ChatRoomResponseDto> {
    const room = await this.getRoomRecord(roomId);
    await this.assertRoomAction(currentUser, room, 'chat.room.unhide');
    this.assertRoomOpen(room);
    if (!(await this.canAccessRoom(currentUser, room))) {
      throw new ForbiddenException('Chat room access denied');
    }

    if (!this.isDirectOrGroupRoom(room)) {
      throw new BadRequestException(
        'Only direct or group chats can be unhidden',
      );
    }

    const participant = await this.assertActiveManualParticipant(
      currentUser,
      room,
    );

    const updatedParticipant = await this.prisma.chatRoomParticipant.update({
      where: {
        id: participant.id,
      },
      data: {
        hiddenAt: null,
      },
    });

    await this.auditService.writeAuditEvent({
      entityType: 'chat_room',
      entityId: room.id,
      actorUserId: currentUser.id,
      action: 'chat.room.unhidden',
    });

    await this.publishRoomLifecycleEvent(room, 'chat.room_unhidden', [
      currentUser.id,
    ]);

    return this.mapRoom(currentUser, room, updatedParticipant);
  }

  async leaveRoom(
    currentUser: CurrentAuthUser,
    roomId: string,
  ): Promise<{ success: true }> {
    const room = await this.getRoomRecord(roomId);
    await this.assertRoomAction(currentUser, room, 'chat.room.leave');
    this.assertRoomOpen(room);

    if (room.roomType !== 'group') {
      throw new BadRequestException('Only group chats can be left');
    }

    const participant = await this.assertActiveManualParticipant(
      currentUser,
      room,
    );
    const recipientUserIds = await this.loadRecipientUserIds(room);

    await this.prisma.chatRoomParticipant.update({
      where: {
        id: participant.id,
      },
      data: {
        hiddenAt: null,
        leftAt: new Date(),
      },
    });

    await this.auditService.writeAuditEvent({
      entityType: 'chat_room',
      entityId: room.id,
      actorUserId: currentUser.id,
      action: 'chat.room.left',
    });

    await this.publishRoomLifecycleEvent(room, 'chat.room_left', [
      ...new Set([...recipientUserIds, currentUser.id]),
    ]);

    return { success: true };
  }

  async closeRoom(
    currentUser: CurrentAuthUser,
    roomId: string,
    dto: CloseChatRoomDto,
  ): Promise<{ success: true }> {
    const room = await this.getRoomRecord(roomId);
    this.assertRoomOpen(room);

    if (room.roomType !== 'group') {
      throw new BadRequestException('Only group chats can be closed globally');
    }

    if (!decideAccess(currentUser, 'chat.room.close_global', canCloseChatGlobally(currentUser.permissionCodes ?? []), await this.roomAccessContext(room))) {
      throw new ForbiddenException('Global chat close denied');
    }

    const recipientUserIds = await this.loadRecipientUserIds(room);
    const deleteReason = dto.reason?.trim() || null;

    await this.prisma.chatRoom.update({
      where: {
        id: room.id,
      },
      data: {
        deletedAt: new Date(),
        deletedByUserId: currentUser.id,
        deleteReason,
      },
    });

    await this.auditService.writeAuditEvent({
      entityType: 'chat_room',
      entityId: room.id,
      actorUserId: currentUser.id,
      action: 'chat.room.closed_globally',
      newValues: {
        reason: deleteReason,
      },
    });

    await this.publishRoomLifecycleEvent(
      room,
      'chat.room_closed',
      recipientUserIds,
    );

    return { success: true };
  }

  async listParticipants(currentUser: CurrentAuthUser, roomId: string): Promise<ChatRoomParticipantResponseDto[]> {
    const room = await this.getRoomRecord(roomId);
    const canManage = await this.canManageMembers(currentUser, room);
    const canReadMessages = await this.canAccessRoom(currentUser, room);
    if (!canManage) await this.assertCanReadRoom(currentUser, room);
    const stored = await this.prisma.chatRoomParticipant.findMany({ where: { chatRoomId: room.id } });
    const automaticIds = new Set(await this.loadAutomaticRecipientUserIds(room));
    const candidateIds = [...new Set([...automaticIds, ...stored.map(row => row.userId)])];
    const users = await this.prisma.user.findMany({ where: { id: { in: candidateIds }, isActive: true, deletedAt: null },
      select: { id: true, login: true, fullName: true, avatarUpdatedAt: true }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }] });
    const byUser = new Map(stored.map(row => [row.userId, row]));
    return users.flatMap(user => {
      const row = byUser.get(user.id) ?? null;
      const automatic = room.visibilityType !== 'explicit_members' && automaticIds.has(user.id);
      const included = effectiveRoomMembership(automatic, room.visibilityType === 'explicit_members', row);
      if (!included && !(canManage && row?.membershipOverride === 'exclude')) return [];
      const membershipSource: ChatRoomParticipantResponseDto['membershipSource'] = row?.membershipOverride === 'exclude' ? 'excluded' : row?.membershipOverride === 'include' || room.visibilityType === 'explicit_members' ? 'manual' : 'automatic';
      return [{ id: row?.id ?? `automatic:${room.id}:${user.id}`, roleInRoom: row?.roleInRoom ?? 'member',
        joinedAt: (row?.joinedAt ?? new Date(0)).toISOString(), lastReadAt: canReadMessages ? row?.lastReadAt?.toISOString() ?? null : null,
        leftAt: row?.leftAt?.toISOString() ?? null,
        user: { ...user, avatarUpdatedAt: included && canReadMessages ? user.avatarUpdatedAt?.toISOString() ?? null : null },
        membershipSource, automaticEligible: automatic,
        canRemove: canManage && included && user.id !== currentUser.id,
        canRestoreAutomatic: canManage && room.roomType === 'system_default' && !!row?.membershipOverride,
      }];
    });
  }

  async listMessages(
    currentUser: CurrentAuthUser,
    roomId: string,
    options: { before?: string; limit?: string } = {},
  ): Promise<ChatMessageResponseDto[]> {
    const room = await this.getRoomRecord(roomId);
    const participant = await this.assertCanReadRoom(currentUser, room);
    const requestedLimit = Number.parseInt(options.limit ?? '', 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(100, Math.max(1, requestedLimit))
      : 50;
    const beforeMessage = options.before
      ? await this.prisma.chatMessage.findFirst({
          where: await chatMessageSourceWhere(this.prisma, currentUser, {
            id: options.before,
            chatRoomId: room.id,
            createdAt: { gte: chatHistoryStart(participant) },
          }),
          select: {
            id: true,
            createdAt: true,
          },
        })
      : null;

    if (options.before && !beforeMessage) {
      throw new BadRequestException('Message cursor is invalid');
    }

    const messages = await this.prisma.chatMessage.findMany({
      where: await chatMessageSourceWhere(this.prisma, currentUser, {
        chatRoomId: room.id,
        createdAt: {
          gte: chatHistoryStart(participant),
        },
        ...(beforeMessage
          ? {
              OR: [
                { createdAt: { lt: beforeMessage.createdAt } },
                {
                  createdAt: beforeMessage.createdAt,
                  id: { lt: beforeMessage.id },
                },
              ],
            }
          : {}),
      }),
      include: {
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    messages.reverse();

    return this.mapMessages(currentUser, messages);
  }

  async listMessagesAround(
    currentUser: CurrentAuthUser,
    roomId: string,
    options: {
      around: string;
      limitBefore?: string;
      limitAfter?: string;
    },
  ): Promise<ChatMessageWindowResponseDto> {
    const room = await this.getRoomRecord(roomId);
    const participant = await this.assertCanReadRoom(currentUser, room);
    const anchor = await this.prisma.chatMessage.findFirst({
      where: await chatMessageSourceWhere(this.prisma, currentUser, {
        id: options.around,
        chatRoomId: room.id,
        createdAt: { gte: chatHistoryStart(participant) },
      }),
      include: {
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
    });

    if (!anchor) {
      throw new ForbiddenException('Chat message is not available');
    }

    const limitBefore = this.parseMessageWindowLimit(options.limitBefore, 25);
    const limitAfter = this.parseMessageWindowLimit(options.limitAfter, 24);
    const older = await this.prisma.chatMessage.findMany({
      where: await chatMessageSourceWhere(this.prisma, currentUser, {
        chatRoomId: room.id,
        createdAt: { gte: chatHistoryStart(participant) },
        OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: anchor.id } },
        ],
      }),
      include: {
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limitBefore + 1,
    });
    const newer = await this.prisma.chatMessage.findMany({
      where: await chatMessageSourceWhere(this.prisma, currentUser, {
        chatRoomId: room.id,
        OR: [
          { createdAt: { gt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { gt: anchor.id } },
        ],
      }),
      include: {
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limitAfter + 1,
    });
    const hasOlder = older.length > limitBefore;
    const hasNewer = newer.length > limitAfter;
    const windowMessages = [
      ...older.slice(0, limitBefore).reverse(),
      anchor,
      ...newer.slice(0, limitAfter),
    ];

    return {
      messages: await this.mapMessages(currentUser, windowMessages),
      hasOlder,
      hasNewer,
      anchorMessageId: anchor.id,
      unreadMessageId: null,
      isLatestWindow: !hasNewer,
    };
  }

  async listUnreadMessagesWindow(
    currentUser: CurrentAuthUser,
    roomId: string,
  ): Promise<ChatMessageWindowResponseDto> {
    const room = await this.getRoomRecord(roomId);
    const participant = await this.assertCanReadRoom(currentUser, room);
    const historyStart = chatHistoryStart(participant);
    const unreadThreshold = participant.lastReadAt && participant.lastReadAt > historyStart ? participant.lastReadAt : historyStart;
    const firstUnread = await this.prisma.chatMessage.findFirst({
      where: await chatMessageSourceWhere(this.prisma, currentUser, {
        chatRoomId: room.id,
        createdAt: {
          gt: unreadThreshold,
          gte: chatHistoryStart(participant),
        },
        OR: [{ authorUserId: { not: currentUser.id } }, { authorUserId: null }],
      }),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });

    if (firstUnread) {
      const windowResult = await this.listMessagesAround(currentUser, roomId, {
        around: firstUnread.id,
        limitBefore: '20',
        limitAfter: '50',
      });

      return {
        ...windowResult,
        unreadMessageId: firstUnread.id,
      };
    }

    const messages = await this.listMessages(currentUser, roomId, {
      limit: '50',
    });
    const totalVisibleMessages = await this.prisma.chatMessage.count({
      where: await chatMessageSourceWhere(this.prisma, currentUser, {
        chatRoomId: room.id,
        createdAt: { gte: chatHistoryStart(participant) },
      }),
    });

    return {
      messages,
      hasOlder: totalVisibleMessages > messages.length,
      hasNewer: false,
      anchorMessageId: messages.at(-1)?.id ?? null,
      unreadMessageId: null,
      isLatestWindow: true,
    };
  }

  async getMessage(
    currentUser: CurrentAuthUser,
    messageId: string,
  ): Promise<ChatMessageResponseDto> {
    const message = await this.prisma.chatMessage.findFirst({
      where: await chatMessageSourceWhere(this.prisma, currentUser, { id: messageId }),
      include: {
        chatRoom: true,
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
    });

    if (!message) {
      throw new NotFoundException('Chat message not found');
    }

    const participant = await this.assertCanReadRoom(
      currentUser,
      message.chatRoom,
    );

    if (message.createdAt < chatHistoryStart(participant)) {
      throw new ForbiddenException('Chat message is not available');
    }

    return this.mapMessage(currentUser, message);
  }

  async stageMessageAttachment(
    currentUser: CurrentAuthUser,
    roomId: string,
    uploadId: string,
    file: ChatUploadFile,
  ): Promise<void> {
    const room = await this.getRoomRecord(roomId);
    await this.assertCanWriteRoom(currentUser, room);
    await this.attachmentStaging.save(currentUser.id, room.id, uploadId, file);
  }

  async sendMessage(
    currentUser: CurrentAuthUser,
    roomId: string,
    dto: SendChatMessageDto,
    files: ChatUploadFile[] = [],
  ): Promise<ChatMessageResponseDto> {
    const room = await this.getRoomRecord(roomId);
    await this.assertCanWriteRoom(currentUser, room);

    const text = dto.text?.trim() || null;

    if (dto.stagedUploadIds?.length && files.length) {
      throw new BadRequestException('Use one attachment upload method per message');
    }

    if (!text && files.length === 0 && !dto.stagedUploadIds?.length) {
      throw new BadRequestException('Message text or attachment is required');
    }

    if (dto.replyToMessageId) {
      const participant = await this.assertCanReadRoom(currentUser, room);
      const replyTarget = await this.prisma.chatMessage.findUnique({
        where: { id: dto.replyToMessageId },
        select: {
          chatRoomId: true,
          createdAt: true,
          deletedAt: true,
          messageType: true,
        },
      });

      if (!replyTarget || replyTarget.chatRoomId !== room.id) {
        throw new BadRequestException('Reply target must belong to this room');
      }

      if (replyTarget.createdAt < chatHistoryStart(participant)) {
        throw new ForbiddenException('Reply target is not available');
      }

      if (replyTarget.deletedAt) {
        throw new ForbiddenException('Deleted message cannot be replied to');
      }

      if (replyTarget.messageType !== 'user') {
        throw new ForbiddenException('System message cannot be replied to');
      }
    }

    if (dto.stagedUploadIds?.length) {
      files = await this.attachmentStaging.take(currentUser.id, room.id, dto.stagedUploadIds);
    }

    const message = await this.prisma.chatMessage.create({
      data: {
        chatRoomId: room.id,
        authorUserId: currentUser.id,
        messageType: 'user',
        text,
        replyToMessageId: dto.replyToMessageId,
      },
      include: {
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
    });

    for (const file of files) {
      await this.filesService.upload(
        currentUser,
        {
          entityType: CHAT_MESSAGE_FILE_ENTITY_TYPE,
          entityId: message.id,
        },
        file,
      );
    }

    await this.updateRoomLastMessage(
      room.id,
      this.buildMessagePreview(text, files),
    );
    await this.revealHiddenActiveParticipants(room.id, message.createdAt);

    const mapped = await this.mapMessage(currentUser, message);
    await this.publishMessageEvent(room.id, 'chat.message_created', message.id);

    try {
      const mentions = chatMentionLogins(text);
      const eligibleUserIds = (await this.loadRecipientUserIds(room)).filter(id => id !== currentUser.id);
      const candidates = await this.prisma.user.findMany({
        where: {
          id: { in: eligibleUserIds },
          isActive: true,
          deletedAt: null,
        },
        select: {
          id: true,
          login: true,
          chatRoomParticipants: {
            where: { chatRoomId: room.id },
            select: { joinedAt: true, historyClearedAt: true, muted: true, hiddenAt: true, removedAt: true, leftAt: true },
          },
        },
      });
      const notificationRecipients = candidates.flatMap(candidate => {
        const mentioned = mentions.has(candidate.login.toLowerCase());
        const state = candidate.chatRoomParticipants[0];
        if (!state && !mentioned) return [];
        if (state && (state.muted || state.hiddenAt || state.removedAt || state.leftAt || message.createdAt < chatHistoryStart(state))) return [];
        return [{ userId: candidate.id, mentioned }];
      });
      for (const isMention of [true, false]) {
        const recipientUserIds = notificationRecipients.filter(({ mentioned }) => mentioned === isMention).map(({ userId }) => userId);
        if (!recipientUserIds.length) continue;
        await this.notificationsService.createForRecipients({
          recipientUserIds,
          type: 'chat.message_received',
          title: isMention ? 'Вас упомянули в чате' : 'Новое сообщение в чате',
          body: 'Откройте чат, чтобы прочитать сообщение.',
          entityType: 'chat_room',
          entityId: room.id,
          targetUrl: `/chats?roomId=${encodeURIComponent(room.id)}`,
          dedupeKey: `chat-message:${message.id}`,
        });
      }
    } catch (error) {
      this.logger.warn(
        `Could not create chat message notifications: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }

    return mapped;
  }

  async editMessage(
    currentUser: CurrentAuthUser,
    messageId: string,
    dto: EditChatMessageDto,
  ): Promise<ChatMessageResponseDto> {
    const message = await this.prisma.chatMessage.findFirst({
      where: { id: messageId },
      include: {
        chatRoom: true,
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
    });

    if (!message) {
      throw new NotFoundException('Chat message not found');
    }

    await this.assertCanReadRoom(currentUser, message.chatRoom);
    await this.assertRoomAction(currentUser, message.chatRoom, 'chat.messages.edit');
    this.assertRoomOpen(message.chatRoom);

    if (message.deletedAt) {
      throw new ForbiddenException('Deleted message cannot be edited');
    }

    if (
      message.messageType !== 'user' ||
      message.authorUserId !== currentUser.id
    ) {
      throw new ForbiddenException('Only message author can edit this message');
    }

    if (
      Date.now() - message.createdAt.getTime() >
      CHAT_MESSAGE_EDIT_WINDOW_MS
    ) {
      throw new ForbiddenException('Message edit window has expired');
    }

    const newText = dto.text.trim();
    const updated = await this.prisma.$transaction(async (transaction) => {
      await transaction.chatMessageEditHistory.create({
        data: {
          chatMessageId: message.id,
          editedByUserId: currentUser.id,
          oldText: message.text,
          newText,
        },
      });

      return transaction.chatMessage.update({
        where: { id: message.id },
        data: {
          text: newText,
          editedAt: new Date(),
        },
        include: {
          author: {
            select: {
              id: true,
              login: true,
              fullName: true,
            },
          },
        },
      });
    });

    const latestMessage = await this.prisma.chatMessage.findFirst({
      where: { chatRoomId: message.chatRoomId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });

    if (latestMessage?.id === message.id) {
      await this.prisma.chatRoom.update({
        where: { id: message.chatRoomId },
        data: {
          lastMessagePreview: this.buildMessagePreview(updated.text, []),
        },
      });
    }

    const mapped = await this.mapMessage(currentUser, updated);
    await this.publishMessageEvent(
      message.chatRoomId,
      'chat.message_updated',
      updated.id,
    );

    return mapped;
  }

  async deleteMessage(
    currentUser: CurrentAuthUser,
    messageId: string,
  ): Promise<ChatMessageResponseDto> {
    const message = await this.prisma.chatMessage.findFirst({
      where: { id: messageId },
      include: {
        chatRoom: true,
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
    });

    if (!message) {
      throw new NotFoundException('Chat message not found');
    }

    await this.assertCanReadRoom(currentUser, message.chatRoom);
    await this.assertRoomAction(currentUser, message.chatRoom, 'chat.messages.delete');
    this.assertRoomOpen(message.chatRoom);

    if (message.messageType !== 'user') {
      throw new ForbiddenException('System messages cannot be deleted');
    }

    if (
      message.authorUserId !== currentUser.id &&
      !(await this.canManageRoom(currentUser, message.chatRoom))
    ) {
      throw new ForbiddenException('Chat message delete denied');
    }

    const updated = message.deletedAt
      ? message
      : await this.prisma.chatMessage.update({
          where: { id: message.id },
          data: {
            deletedAt: new Date(),
            deletedByUserId: currentUser.id,
            deletedByKind:
              message.authorUserId === currentUser.id ? 'author' : 'manager',
          },
          include: {
            author: {
              select: {
                id: true,
                login: true,
                fullName: true,
              },
            },
          },
        });

    const latestMessage = await this.prisma.chatMessage.findFirst({
      where: { chatRoomId: message.chatRoomId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });

    if (latestMessage?.id === message.id) {
      const deletedPreview =
        updated.deletedByKind === 'author'
          ? 'Сообщение удалено автором'
          : 'Сообщение удалено администратором';
      await this.prisma.chatRoom.update({
        where: { id: message.chatRoomId },
        data: { lastMessagePreview: deletedPreview },
      });
    }

    const mapped = await this.mapMessage(currentUser, updated);
    await this.publishMessageEvent(
      message.chatRoomId,
      'chat.message_updated',
      updated.id,
    );

    return mapped;
  }

  async forwardMessage(
    currentUser: CurrentAuthUser,
    messageId: string,
    dto: ForwardChatMessageDto,
  ): Promise<ChatMessageResponseDto> {
    const sourceMessage = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: { chatRoom: true },
    });

    if (!sourceMessage) {
      throw new NotFoundException('Chat message not found');
    }

    const sourceParticipant = await this.assertCanReadRoom(
      currentUser,
      sourceMessage.chatRoom,
    );
    await this.assertRoomAction(currentUser, sourceMessage.chatRoom, 'chat.messages.forward');

    if (sourceMessage.createdAt < chatHistoryStart(sourceParticipant)) {
      throw new ForbiddenException('Chat message is not available');
    }

    if (sourceMessage.deletedAt) {
      throw new ForbiddenException('Deleted message cannot be forwarded');
    }

    if (sourceMessage.messageType !== 'user') {
      throw new ForbiddenException('Only user messages can be forwarded');
    }

    const targetRoom = await this.getRoomRecord(dto.targetRoomId);
    await this.assertRoomAction(currentUser, targetRoom, 'chat.messages.forward');
    await this.assertCanWriteRoom(currentUser, targetRoom);
    const sourceAttachments = await this.prisma.fileAttachment.findMany({
      where: {
        entityType: CHAT_MESSAGE_FILE_ENTITY_TYPE,
        entityId: sourceMessage.id,
        file: { deletedAt: null },
      },
      orderBy: { createdAt: 'asc' },
    });

    const forwardedMessage = await this.prisma.$transaction(
      async (transaction) => {
        const created = await transaction.chatMessage.create({
          data: {
            chatRoomId: targetRoom.id,
            authorUserId: currentUser.id,
            messageType: 'user',
            text: sourceMessage.text,
            forwardedFromMessageId: sourceMessage.id,
          },
          include: {
            author: {
              select: {
                id: true,
                login: true,
                fullName: true,
              },
            },
          },
        });

        for (const attachment of sourceAttachments) {
          await transaction.fileAttachment.create({
            data: {
              fileId: attachment.fileId,
              entityType: CHAT_MESSAGE_FILE_ENTITY_TYPE,
              entityId: created.id,
              fieldCode: attachment.fieldCode,
              uploadedByUserId: currentUser.id,
            },
          });
        }

        return created;
      },
    );

    await this.updateRoomLastMessage(
      targetRoom.id,
      this.buildMessagePreviewFromAttachmentCount(
        forwardedMessage.text,
        sourceAttachments.length,
      ),
    );
    await this.revealHiddenActiveParticipants(targetRoom.id, forwardedMessage.createdAt);

    const mapped = await this.mapMessage(currentUser, forwardedMessage);
    await this.publishMessageEvent(
      targetRoom.id,
      'chat.message_created',
      forwardedMessage.id,
    );

    return mapped;
  }

  async toggleHeartReaction(
    currentUser: CurrentAuthUser,
    messageId: string,
  ): Promise<ChatMessageResponseDto> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: {
        chatRoom: true,
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
    });

    if (!message) {
      throw new NotFoundException('Chat message not found');
    }

    const participant = await this.assertCanReadRoom(
      currentUser,
      message.chatRoom,
    );
    await this.assertRoomAction(currentUser, message.chatRoom, 'chat.messages.react');
    this.assertRoomOpen(message.chatRoom);

    if (message.createdAt < chatHistoryStart(participant)) {
      throw new ForbiddenException('Chat message is not available');
    }

    if (message.deletedAt) {
      throw new ForbiddenException('Deleted message cannot receive reactions');
    }

    if (message.messageType !== 'user') {
      throw new ForbiddenException('System message cannot receive reactions');
    }

    const uniqueKey = {
      chatMessageId_userId_reactionType: {
        chatMessageId: message.id,
        userId: currentUser.id,
        reactionType: 'heart',
      },
    };
    const existing = await this.prisma.chatMessageReaction.findUnique({
      where: uniqueKey,
      select: { id: true },
    });

    if (existing) {
      await this.prisma.chatMessageReaction.delete({
        where: { id: existing.id },
      });
    } else {
      await this.prisma.chatMessageReaction.create({
        data: {
          chatMessageId: message.id,
          userId: currentUser.id,
          reactionType: 'heart',
        },
      });
    }

    const mapped = await this.mapMessage(currentUser, message);
    await this.publishMessageEvent(
      message.chatRoomId,
      'chat.message_updated',
      message.id,
    );

    return mapped;
  }

  async markRead(
    currentUser: CurrentAuthUser,
    roomId: string,
    dto: MarkChatRoomReadDto,
  ): Promise<ChatRoomResponseDto> {
    const room = await this.getRoomRecord(roomId);
    await this.assertRoomAction(currentUser, room, 'chat.read_receipts');
    const participant = await this.assertCanReadRoom(currentUser, room);

    const message = await this.prisma.chatMessage.findFirst({
      where: {
        id: dto.lastReadMessageId,
        chatRoomId: room.id,
        createdAt: {
          gte: chatHistoryStart(participant),
        },
      },
      select: {
        createdAt: true,
      },
    });

    if (!message) {
      throw new NotFoundException('Chat message not found');
    }

    const lastReadAt =
      participant.lastReadAt && participant.lastReadAt > message.createdAt
        ? participant.lastReadAt
        : message.createdAt;

    const updatedParticipant = await this.prisma.chatRoomParticipant.update({
      where: {
        chatRoomId_userId: {
          chatRoomId: room.id,
          userId: currentUser.id,
        },
      },
      data: {
        lastReadAt,
      },
    });

    await this.realtimeService.publish({
      type: 'chat.room_read',
      roomId: room.id,
      recipientUserIds: [currentUser.id],
      payload: {
        roomId: room.id,
        lastReadAt: lastReadAt.toISOString(),
      },
    });

    return this.mapRoom(currentUser, room, updatedParticipant);
  }

  async createSystemMessage(
    roomCode: ChatRoomCode,
    text: string,
    metadata?: Record<string, unknown>,
    actorUserId?: string | null,
    systemEventKey?: string,
  ): Promise<void> {
    await this.ensureDefaultRooms();

    const room = await this.prisma.chatRoom.findUnique({
      where: { code: roomCode },
    });

    if (!room) {
      return;
    }

    const data = {
      ...(systemEventKey ? { systemEventKey } : {}),
      chatRoomId: room.id,
      authorUserId: null,
      messageType: 'system',
      text,
      metadata: metadata ? (metadata as Prisma.InputJsonObject) : undefined,
    } satisfies Prisma.ChatMessageUncheckedCreateInput;
    let message: { id: string; chatRoomId: string; text: string | null; metadata: Prisma.JsonValue | null; createdAt: Date };
    try {
      message = await this.prisma.chatMessage.create({ data });
    } catch (error: unknown) {
      if (!systemEventKey || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.prisma.chatMessage.findUnique({ where: { systemEventKey } });
      if (!existing) throw error;
      if (existing.chatRoomId !== room.id || existing.text !== text || !isDeepStrictEqual(existing.metadata ?? null, metadata ?? null)) {
        throw new ConflictException('systemEventKey already exists with a different message payload');
      }
      message = existing;
    }

    // Message insertion and delivery completion are deliberately separate: an
    // outbox retry must be able to finish these side effects after a crash.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "chat_messages" WHERE "id" = ${message.id} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "chat_rooms" WHERE "id" = ${room.id} FOR UPDATE`;
      const latestMessage = await tx.chatMessage.findFirst({
        where: { chatRoomId: room.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, createdAt: true },
      });
      // A delayed outbox retry must not roll room state back over a newer message.
      if (latestMessage?.id === message.id) {
        await tx.chatRoom.update({
          where: { id: room.id },
          data: { lastMessageAt: message.createdAt, lastMessagePreview: text },
        });
      }

      const auditMetadata: Prisma.InputJsonObject | undefined = systemEventKey ? { systemEventKey } : undefined;
      const existingAudit = systemEventKey
        ? await tx.auditEvent.findFirst({
            where: {
              entityType: 'chat_room',
              entityId: room.id,
              action: 'chat.system_message.created',
              metadata: { path: ['systemEventKey'], equals: systemEventKey },
            },
            select: { id: true, actorUserId: true, newValues: true },
          })
        : null;
      const auditNewValues: Prisma.InputJsonObject = {
        code: roomCode,
        text,
        metadata: metadata ? (metadata as Prisma.InputJsonObject) : null,
      };
      if (existingAudit) {
        if (existingAudit.actorUserId !== (actorUserId ?? null) || !isDeepStrictEqual(existingAudit.newValues, auditNewValues)) {
          throw new ConflictException('systemEventKey already has a different audit payload');
        }
      } else {
        await this.auditService.writeAuditEvent({
          entityType: 'chat_room',
          entityId: room.id,
          actorUserId: actorUserId ?? null,
          action: 'chat.system_message.created',
          newValues: auditNewValues,
          ...(auditMetadata ? { metadata: auditMetadata } : {}),
        }, tx);
      }
    });

    await this.publishMessageEvent(room.id, 'chat.message_created', message.id);
  }

  async canAccessChatMessage(
    currentUser: CurrentAuthUser,
    messageId: string,
    mode: 'read' | 'write',
  ): Promise<boolean> {
    const message = await this.prisma.chatMessage.findFirst({
      where: await chatMessageSourceWhere(this.prisma, currentUser, { id: messageId }),
      include: {
        chatRoom: true,
      },
    });

    if (!message) {
      throw new NotFoundException('Chat attachment target message not found');
    }

    if (message.deletedAt) {
      return false;
    }

    if (!(await this.canAccessRoom(currentUser, message.chatRoom))) {
      return false;
    }

    if (message.chatRoom.deletedAt) {
      return false;
    }

    if (mode === 'read') {
      const participant = await this.ensureParticipantForAccessibleRoom(
        currentUser,
        message.chatRoom,
      );

      return message.createdAt >= chatHistoryStart(participant);
    }

    return (
      message.authorUserId === currentUser.id ||
      canManageChats(this.getRoleCodes(currentUser))
    );
  }

  private async ensureDefaultRooms(): Promise<void> {
    for (const room of DEFAULT_CHAT_ROOMS) {
      const existing = await this.prisma.chatRoom.findUnique({
        where: { code: room.code },
        select: { roomType: true, visibilityType: true },
      });
      // Reading a correct room list must not rewrite updatedAt on every GET.
      // Preserve the legacy repair path only for missing/drifted defaults.
      if (existing?.roomType === 'system_default' && existing.visibilityType === room.visibilityType) continue;
      await this.prisma.chatRoom.upsert({
        where: { code: room.code },
        create: {
          code: room.code,
          title: room.title,
          roomType: 'system_default',
          visibilityType: room.visibilityType,
        },
        update: {
          visibilityType: room.visibilityType,
          roomType: 'system_default',
        },
      });
    }
  }

  private async getRoomRecord(roomId: string): Promise<ChatRoomRecord> {
    const room = await this.prisma.chatRoom.findFirst({
      where: { id: roomId },
    });

    if (!room) {
      throw new NotFoundException('Chat room not found');
    }

    return room;
  }

  private assertRoomOpen(room: ChatRoomRecord): void {
    if (room.deletedAt) {
      throw new ForbiddenException('Chat room is closed');
    }
  }

  private shouldIncludeRoomInView(
    room: ChatRoomRecord,
    participant: ChatParticipantRecord,
    view: ChatRoomsView,
  ): boolean {
    if (participant.leftAt || participant.removedAt) {
      return false;
    }

    if (view === 'archived') {
      return this.isDirectOrGroupRoom(room) && participant.hiddenAt !== null;
    }

    return room.roomType === 'system_default' || participant.hiddenAt === null;
  }

  private async assertCanReadRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
  ): Promise<ChatParticipantRecord> {
    if (!(await this.canAccessRoom(currentUser, room))) {
      throw new ForbiddenException('Chat room access denied');
    }
    await this.assertRoomAction(currentUser, room, 'chat.messages.read');

    return this.ensureParticipantForAccessibleRoom(currentUser, room);
  }

  private async assertCanWriteRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
  ): Promise<void> {
    if (!(await this.canWriteRoom(currentUser, room))) {
      throw new ForbiddenException('Chat message write denied');
    }
  }

  private async assertCanManageRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    if (!(await this.canManageRoom(currentUser, room, database))) {
      throw new ForbiddenException('Chat admin access denied');
    }
  }

  private async canAccessRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const context = await this.roomAccessContext(room, database);
    const membership = await resolveRoomMembership(database, currentUser, room);
    const invariantAllowed = currentUser.isActive && !room.deletedAt && membership.allowed;
    return decideAccess(currentUser, 'chat.read', membership.allowed, { ...context, invariantAllowed });
  }

  private async roomAccessContext(room: ChatRoomRecord, database: Prisma.TransactionClient = this.prisma): Promise<AccessContext> {
    const target = await resourceAccessTarget(database, 'chat_room', room.id);
    return { ...(target?.context ?? { resourceType: 'chat_room', resourceId: room.id }),
      parents: room.visibilityType === 'objects_scope' ? [{ actionCode: 'objects.access', context: {} }]
        : room.visibilityType === 'one_time_orders_scope' ? [{ actionCode: 'one_time_orders.access', context: {} }] : [],
    };
  }

  private async assertRoomAction(currentUser: CurrentAuthUser, room: ChatRoomRecord, actionCode: string): Promise<void> {
    if (!decideAccess(currentUser, actionCode, true, await this.roomAccessContext(room))) throw new ForbiddenException('Действие в чате недоступно');
  }

  private async canWriteRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
  ): Promise<boolean> {
    if (!currentUser.isActive || room.deletedAt || !(await this.canAccessRoom(currentUser, room)) ||
      !decideAccess(currentUser, 'chat.messages.create', true, await this.roomAccessContext(room))) {
      return false;
    }

    if (room.visibilityType === 'explicit_members') {
      return this.hasActiveParticipant(room.id, currentUser.id);
    }

    return this.canAccessRoom(currentUser, room);
  }

  private async canManageRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    return decideAccess(currentUser, 'chat.room.update', await this.canManageRoomLegacy(currentUser, room, database), {
      ...await this.roomAccessContext(room, database), invariantAllowed: !room.deletedAt,
    });
  }

  private async canManageRoomLegacy(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const roleCodes = this.getRoleCodes(currentUser);

    if (room.deletedAt) {
      return false;
    }

    if (canManageChats(roleCodes)) {
      return true;
    }

    if (room.visibilityType !== 'explicit_members') {
      return false;
    }

    const participant = await database.chatRoomParticipant.findUnique({
      where: {
        chatRoomId_userId: {
          chatRoomId: room.id,
          userId: currentUser.id,
        },
      },
      select: {
        roleInRoom: true,
        leftAt: true,
      },
    });

    return participant?.roleInRoom === 'admin' && participant.leftAt === null;
  }

  private async canManageMembers(currentUser: CurrentAuthUser, room: ChatRoomRecord, database: Prisma.TransactionClient = this.prisma): Promise<boolean> {
    if (!currentUser.isActive || room.deletedAt || room.roomType === 'direct') return false;
    const leadership = isChatLeadership(this.getRoleCodes(currentUser));
    // Roster administration is separate from message membership. This context
    // removes only that membership invariant, never the read/root/source denies.
    const context = { ...await this.roomAccessContext(room, database), invariantAllowed: true };
    if (!decideAccess(currentUser, 'chat.read', true, context)) return false;
    if (!leadership && (room.roomType !== 'group' || room.visibilityType !== 'explicit_members' || !await this.canAccessRoom(currentUser, room, database))) return false;
    return decideAccess(currentUser, 'chat.room.manage_members', leadership ||
      (currentUser.permissionCodes ?? []).includes(CHAT_MANAGE_MEMBERS_PERMISSION_CODE) || await this.canManageRoomLegacy(currentUser, room, database), context);
  }

  async listRoomsForManagement(currentUser: CurrentAuthUser, query: { after?: string; q?: string; roomId?: string } = {}): Promise<{ items: Array<{ id: string; title: string; roomType: string; visibilityType: string }>; nextCursor: string | null }> {
    if (!currentUser.isActive || !isChatLeadership(this.getRoleCodes(currentUser))) throw new ForbiddenException('Управление составом доступно руководящему кругу');
    const policy = (actionCode: string) => buildAccessWhere<Prisma.ChatRoomWhereInput>({ subject: currentUser, actionCode, invariantWhere: {}, legacyWhere: {},
      scopeWhere: rule => rule.scope === 'all' ? {} : rule.scope === 'selected' ? { id: { in: [...rule.selectedIds] } }
        : rule.scope === 'own' ? { createdByUserId: currentUser.id } : rule.scope === 'assigned' ? { participants: { some: { userId: currentUser.id, leftAt: null } } } : null,
    }) as Prisma.ChatRoomWhereInput;
    // Apply root/read/manage room scopes before the bounded page. A selected
    // grant is never evaluated once without the real room identity.
    const rooms = await this.prisma.chatRoom.findMany({ where: { AND: [
      { deletedAt: null, roomType: { in: ['group', 'system_default'] }, ...(query.roomId ? { id: query.roomId } : {}), ...(query.q?.trim() ? { title: { contains: query.q.trim().slice(0, 200), mode: 'insensitive' } } : {}) },
      policy('chat.read'), policy('chat.room.manage_members'),
    ] }, orderBy: { id: 'asc' }, take: 101, ...(query.after ? { cursor: { id: query.after }, skip: 1 } : {}) });
    const items: Array<{ id: string; title: string; roomType: string; visibilityType: string }> = [];
    for (const room of rooms.slice(0, 100)) if (await this.canManageMembers(currentUser, room)) items.push({ id: room.id, title: room.title, roomType: room.roomType, visibilityType: room.visibilityType });
    return { items, nextCursor: rooms.length > 100 ? rooms[99].id : null };
  }

  private async membershipMutationResponse(original: CurrentAuthUser, room: ChatRoomRecord): Promise<ChatMembershipMutationResponse> {
    // Called only after the real transaction resolves. A refused transaction
    // cannot become ACK; a nonmember administrator never gets a private DTO.
    return projectCommittedWrite(this.prisma, original, async () => {
      const subject = await loadAccessSubject(this.prisma, original.id);
      if (!subject?.isActive) throw new ForbiddenException('Доступ изменился');
      const actor: CurrentAuthUser = { ...original, ...subject, isActive: true, roleCodes: [...(subject.roleCodes ?? [])], permissionCodes: [...(subject.permissionCodes ?? [])] };
      if (!await this.canAccessRoom(actor, room)) throw new ForbiddenException('Чтение сообщений недоступно');
      return this.mapRoom(actor, room, await this.ensureParticipantForAccessibleRoom(actor, room));
    });
  }

  private async assertCanManageMembers(currentUser: CurrentAuthUser, room: ChatRoomRecord, database: Prisma.TransactionClient = this.prisma): Promise<void> {
    if (!(await this.canManageMembers(currentUser, room, database))) throw new ForbiddenException('Недостаточно прав для изменения состава чата');
  }

  private async currentMembershipAdministrator(original: CurrentAuthUser, roomId: string, tx: Prisma.TransactionClient): Promise<CurrentAuthUser> {
    await lockActorAccessRevision(tx, original);
    const subject = await loadAccessSubject(tx, original.id);
    if (!subject?.isActive) throw new ForbiddenException('Доступ к управлению участниками изменился');
    const actor: CurrentAuthUser = { ...original, ...subject, isActive: true, roleCodes: [...(subject.roleCodes ?? [])], permissionCodes: [...(subject.permissionCodes ?? [])] };
    const room = await tx.chatRoom.findUniqueOrThrow({ where: { id: roomId } });
    await this.assertCanManageMembers(actor, room, tx);
    return actor;
  }

  async removeParticipant(currentUser: CurrentAuthUser, roomId: string, userId: string): Promise<ChatMembershipMutationResponse> {
    const room = await this.getRoomRecord(roomId);
    await this.assertCanManageMembers(currentUser, room);
    if (userId === currentUser.id) throw new BadRequestException('Для выхода из чата используйте «Покинуть чат»');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "chat_rooms" WHERE "id" = ${room.id} FOR UPDATE`;
      const actor = await this.currentMembershipAdministrator(currentUser, room.id, tx);
      await this.assertActiveUsersExist([userId], tx);
      const target = await tx.chatRoomParticipant.findUnique({ where: { chatRoomId_userId: { chatRoomId: room.id, userId } } });
      if (!target) {
        const subject = await loadAccessSubject(tx, userId);
        if (!subject?.isActive || !await automaticRoomMembership(tx, subject, room)) throw new NotFoundException('Участник не найден');
      }
      if (target?.membershipOverride === 'exclude') return;
      await tx.chatRoomParticipant.upsert({
        where: { chatRoomId_userId: { chatRoomId: room.id, userId } },
        create: { chatRoomId: room.id, userId, membershipOverride: 'exclude', leftAt: new Date() },
        update: { membershipOverride: 'exclude', leftAt: new Date(), hiddenAt: null },
      });
      await this.auditService.writeAuditEvent({ entityType: 'chat_room', entityId: room.id, actorUserId: actor.id,
        action: 'chat.room.participant_removed', oldValues: { userId, membershipOverride: target?.membershipOverride ?? null }, newValues: { userId, membershipOverride: 'exclude' } }, tx);
    });
    await this.publishRoomLifecycleEvent(room, 'chat.room_left', [userId]);
    await this.publishRoomUpdate(room);
    return this.membershipMutationResponse(currentUser, room);
  }

  async restoreAutomaticParticipant(currentUser: CurrentAuthUser, roomId: string, userId: string): Promise<ChatMembershipMutationResponse> {
    const room = await this.getRoomRecord(roomId);
    await this.assertCanManageMembers(currentUser, room);
    if (room.roomType !== 'system_default') throw new BadRequestException('В этом чате нет автоматического состава');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "chat_rooms" WHERE "id" = ${room.id} FOR UPDATE`;
      const actor = await this.currentMembershipAdministrator(currentUser, room.id, tx);
      const target = await tx.chatRoomParticipant.findUnique({ where: { chatRoomId_userId: { chatRoomId: room.id, userId } } });
      if (!target?.membershipOverride) return;
      await tx.chatRoomParticipant.update({ where: { id: target.id }, data: { membershipOverride: null, leftAt: null, hiddenAt: null, joinedAt: new Date(), lastReadAt: null } });
      await this.auditService.writeAuditEvent({ entityType: 'chat_room', entityId: room.id, actorUserId: actor.id,
        action: 'chat.room.participant_automatic_restored', oldValues: { userId, membershipOverride: target.membershipOverride }, newValues: { userId, membershipOverride: null } }, tx);
    });
    await this.publishRoomUpdate(room);
    return this.membershipMutationResponse(currentUser, room);
  }

  private async ensureParticipantForAccessibleRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
  ): Promise<ChatParticipantRecord> {
    const existing = await this.prisma.chatRoomParticipant.findUnique({
      where: {
        chatRoomId_userId: {
          chatRoomId: room.id,
          userId: currentUser.id,
        },
      },
    });

    if (existing) {
      if (existing.membershipOverride === 'exclude') throw new ForbiddenException('Участие в чате исключено администратором');
      if (
        room.visibilityType === 'explicit_members' &&
        existing.leftAt !== null
      ) {
        throw new ForbiddenException('Chat participant has left this room');
      }

      return existing;
    }

    if (room.visibilityType === 'explicit_members') {
      throw new ForbiddenException('Chat participant not found');
    }

    const roleInRoom: ChatParticipantRole = canManageChats(
      this.getRoleCodes(currentUser),
    )
      ? 'admin'
      : 'member';

    try {
      return await this.prisma.chatRoomParticipant.create({
        data: {
          chatRoomId: room.id,
          userId: currentUser.id,
          roleInRoom,
          joinedAt: new Date(0),
        },
      });
    } catch (error) {
      const target = error instanceof Prisma.PrismaClientKnownRequestError
        && error.code === 'P2002'
        ? error.meta?.target
        : undefined;
      if (!Array.isArray(target) || target.length !== 2
        || !target.includes('chatRoomId') || !target.includes('userId')) {
        throw error;
      }

      // Another accessible-room read initialized this exact membership first.
      // Preserve its role and lifecycle/read state; never rejoin or reset it.
      const winner = await this.prisma.chatRoomParticipant.findUniqueOrThrow({
        where: { chatRoomId_userId: { chatRoomId: room.id, userId: currentUser.id } },
      });
      if (winner.membershipOverride === 'exclude' || (room.visibilityType === 'explicit_members' && winner.leftAt)) {
        throw new ForbiddenException('Участие в чате исключено администратором');
      }
      return winner;
    }
  }

  private async resolveRoomDisplayTitle(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
  ): Promise<string> {
    if (room.roomType !== 'direct') {
      return room.title;
    }

    const otherParticipant = await this.prisma.chatRoomParticipant.findFirst({
      where: {
        chatRoomId: room.id,
        userId: {
          not: currentUser.id,
        },
        leftAt: null,
        user: {
          isActive: true,
          deletedAt: null,
        },
      },
      select: {
        user: {
          select: {
            fullName: true,
            login: true,
          },
        },
      },
    });

    return (
      otherParticipant?.user.fullName?.trim() ||
      otherParticipant?.user.login ||
      room.title
    );
  }

  private async mapRoom(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
    participant: ChatParticipantRecord,
  ): Promise<ChatRoomResponseDto> {
    const accessContext = await this.roomAccessContext(room);
    const canSeeMessages = decideAccess(currentUser, 'chat.messages.read', true, accessContext);
    const canAccess = await this.canAccessRoom(currentUser, room);
    const canWrite = await this.canWriteRoom(currentUser, room);
    const participantCount = (await this.loadRecipientUserIds(room)).length;
    const historyStart = chatHistoryStart(participant);
    const unreadThreshold = participant.lastReadAt && participant.lastReadAt > historyStart ? participant.lastReadAt : historyStart;
    const unreadCount = await this.prisma.chatMessage.count({
      where: await chatMessageSourceWhere(this.prisma, currentUser, {
        chatRoomId: room.id,
        createdAt: {
          gt: unreadThreshold,
        },
        OR: [
          {
            authorUserId: {
              not: currentUser.id,
            },
          },
          {
            authorUserId: null,
          },
        ],
      }),
    });

    let recipientLastAt=room.lastMessageAt,recipientPreview=room.lastMessagePreview;
    if (hasChatSourceDeny(currentUser) || participant.historyClearedAt) {
      const latest=await this.prisma.chatMessage.findFirst({where:await chatMessageSourceWhere(this.prisma,currentUser,{chatRoomId:room.id, ...(participant.historyClearedAt ? { createdAt: { gte: chatHistoryStart(participant) } } : {})}),orderBy:[{createdAt:'desc'},{id:'desc'}]});
      recipientLastAt=latest?.createdAt??null;
      if(!latest)recipientPreview=null;
      else if(latest.deletedAt)recipientPreview=latest.deletedByKind==='author'?'Сообщение удалено автором':'Сообщение удалено администратором';
      else if(latest.messageType==='system')recipientPreview=latest.text;
      else recipientPreview=this.buildMessagePreviewFromAttachmentCount(latest.text,latest.text?0:await this.prisma.fileAttachment.count({where:{entityType:CHAT_MESSAGE_FILE_ENTITY_TYPE,entityId:latest.id}}));
    }
    return {
      id: room.id,
      code: room.code,
      title: room.title,
      displayTitle: await this.resolveRoomDisplayTitle(currentUser, room),
      roomType: room.roomType,
      visibilityType: room.visibilityType,
      lastMessageAt: recipientLastAt?.toISOString() ?? null,
      lastMessagePreview: canSeeMessages ? recipientPreview : null,
      lastReadAt: participant.lastReadAt?.toISOString() ?? null,
      unreadCount: canSeeMessages ? unreadCount : 0,
      participantCount,
      pinnedAt: participant.pinnedAt?.toISOString() ?? null,
      muted: participant.muted ?? false,
      historyClearedAt: participant.historyClearedAt?.toISOString() ?? null,
      avatarUpdatedAt: room.avatarUpdatedAt?.toISOString() ?? null,
      capabilities: {
        canWrite,
        canSearch: canAccess && canSeeMessages &&
          this.shouldIncludeRoomInView(room, participant, 'active') &&
          decideAccess(currentUser, 'chat.search', true) &&
          decideAccess(currentUser, 'chat.search', true, accessContext),
        canReadReceipts: canAccess && canSeeMessages &&
          decideAccess(currentUser, 'chat.read_receipts', true, accessContext),
        canClearHistory: canAccess && canSeeMessages,
        canForwardToRoom: canWrite &&
          decideAccess(currentUser, 'chat.messages.forward', true, accessContext),
        canManage: await this.canManageRoom(currentUser, room),
        canManageMembers: await this.canManageMembers(currentUser, room),
        canHide:
          decideAccess(currentUser, 'chat.room.hide', true, accessContext) &&
          this.isDirectOrGroupRoom(room) &&
          !room.deletedAt &&
          participant.leftAt === null,
        canUnhide:
          canAccess && decideAccess(currentUser, 'chat.room.unhide', true, accessContext) &&
          this.isDirectOrGroupRoom(room) && !room.deletedAt && participant.leftAt === null,
        canLeave:
          decideAccess(currentUser, 'chat.room.leave', true, accessContext) &&
          room.roomType === 'group' &&
          !room.deletedAt &&
          participant.leftAt === null,
        canCloseGlobally:
          room.roomType === 'group' &&
          !room.deletedAt &&
          decideAccess(currentUser, 'chat.room.close_global', canCloseChatGlobally(currentUser.permissionCodes ?? []), accessContext),
      },
    };
  }

  private async mapMessages(
    currentUser: CurrentAuthUser,
    messages: ChatMessageRecord[],
  ): Promise<ChatMessageResponseDto[]> {
    if (messages.length === 0) {
      return [];
    }

    const messageIds = messages.map((message) => message.id);
    const deletedUserIds = Array.from(
      new Set(
        messages
          .map((message) => message.deletedByUserId)
          .filter((userId): userId is string => !!userId),
      ),
    );
    const roomIds = Array.from(
      new Set(messages.map((message) => message.chatRoomId)),
    );
    const referenceIds = Array.from(
      new Set(
        messages
          .flatMap((message) => [
            message.replyToMessageId,
            message.forwardedFromMessageId,
          ])
          .filter((messageId): messageId is string => !!messageId),
      ),
    );
    const [attachments, reactions, deletedUsers, rooms, referenceEntries] =
      await Promise.all([
        this.prisma.fileAttachment.findMany({
          where: {
            entityType: CHAT_MESSAGE_FILE_ENTITY_TYPE,
            entityId: { in: messageIds },
            file: { deletedAt: null },
          },
          include: {
            file: {
              include: {
                derivatives: chatAttachmentDerivatives,
                attachments: {
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        }),
        this.prisma.chatMessageReaction.findMany({
          where: { chatMessageId: { in: messageIds } },
          select: {
            chatMessageId: true,
            userId: true,
            reactionType: true,
            user: { select: { id: true, fullName: true } },
          },
        }),
        deletedUserIds.length
          ? this.prisma.user.findMany({
              where: { id: { in: deletedUserIds } },
              select: {
                id: true,
                login: true,
                fullName: true,
              },
            })
          : [],
        this.prisma.chatRoom.findMany({
          where: { id: { in: roomIds } },
        }),
        Promise.all(
          referenceIds.map(
            async (referenceId) =>
              [
                referenceId,
                await this.loadMessageReferencePreview(
                  currentUser,
                  referenceId,
                ),
              ] as const,
          ),
        ),
      ]);
    const attachmentsByMessageId = new Map<string, ChatAttachmentResponseDto[]>();

    for (const messageId of messageIds) {
      attachmentsByMessageId.set(messageId, []);
    }

    for (const attachment of attachments) {
      const current = attachmentsByMessageId.get(attachment.entityId) ?? [];
      current.push(this.mapChatFileAttachment(attachment));
      attachmentsByMessageId.set(attachment.entityId, current);
    }

    const reactionsByMessageId = new Map<
      string,
      Array<{
        userId: string;
        reactionType: string;
        user: { id: string; fullName: string };
      }>
    >();

    for (const messageId of messageIds) {
      reactionsByMessageId.set(messageId, []);
    }

    for (const reaction of reactions) {
      const current = reactionsByMessageId.get(reaction.chatMessageId) ?? [];
      current.push({
        userId: reaction.userId,
        reactionType: reaction.reactionType,
        user: reaction.user,
      });
      reactionsByMessageId.set(reaction.chatMessageId, current);
    }

    const canManageEntries = await Promise.all(
      rooms.map(
        async (room) =>
          [
            room.id,
            currentUser.id
              ? await this.canManageRoom(currentUser, room)
              : false,
          ] as const,
      ),
    );
    const deletedUsersById = new Map<
      string,
      { id: string; login: string; fullName: string } | null
    >(deletedUserIds.map((userId) => [userId, null]));

    for (const user of deletedUsers) {
      deletedUsersById.set(user.id, user);
    }

    const context: ChatMessageMapContext = {
      attachmentsByMessageId,
      reactionsByMessageId,
      deletedUsersById,
      canManageByRoomId: new Map(canManageEntries),
      accessByRoomId: new Map(await Promise.all(rooms.map(async room => [room.id, await this.roomAccessContext(room)] as const))),
      referencesByMessageId: new Map(referenceEntries),
    };

    const mapped = await Promise.all(messages.map(message => this.mapMessage(currentUser, message, context)));
    await this.fillMissingImageDimensions(mapped);
    return mapped;
  }

  private async mapMessage(
    currentUser: CurrentAuthUser,
    message: ChatMessageRecord,
    context?: ChatMessageMapContext,
  ): Promise<ChatMessageResponseDto> {
    const accessContext = context?.accessByRoomId.get(message.chatRoomId) ?? await this.roomAccessContext(await this.getRoomRecord(message.chatRoomId));
    const isDeleted = message.deletedAt !== null;
    const loadedAttachments = isDeleted
      ? []
      : (context?.attachmentsByMessageId.get(message.id) ??
        (await this.loadMessageAttachments(message.id)));
    // A readable message does not override a file/root deny. Use the uploader
    // for own and the actual room membership for assigned, on both the single
    // and batched DTO paths, before exposing names or content URLs.
    const attachments = loadedAttachments.filter(file => this.canReadChatFileMetadata(
      currentUser, accessContext, file.id, file.uploadedByUserId ?? undefined,
    ));
    const metadata = await this.mapMessageMetadata(currentUser, accessContext, message.metadata);
    const canManageRoom =
      context?.canManageByRoomId.get(message.chatRoomId) ??
      (currentUser.id
        ? await this.canManageRoom(
            currentUser,
            await this.getRoomRecord(message.chatRoomId),
          )
        : false);
    const reactions =
      context?.reactionsByMessageId.get(message.id) ??
      (await this.prisma.chatMessageReaction.findMany({
        where: { chatMessageId: message.id },
        select: {
          userId: true,
          reactionType: true,
          user: { select: { id: true, fullName: true } },
        },
      }));
    const reactionCounts = reactions.reduce<Record<string, number>>(
      (counts, reaction) => {
        counts[reaction.reactionType] =
          (counts[reaction.reactionType] ?? 0) + 1;
        return counts;
      },
      {},
    );
    const reactionUsers = reactions.reduce<
      Record<string, Array<{ id: string; fullName: string }>>
    >((usersByType, reaction) => {
      const users = usersByType[reaction.reactionType] ?? [];
      users.push(reaction.user);
      usersByType[reaction.reactionType] = users;
      return usersByType;
    }, {});
    const deletedBy = message.deletedByUserId
      ? context?.deletedUsersById.has(message.deletedByUserId)
        ? (context.deletedUsersById.get(message.deletedByUserId) ?? null)
        : await this.prisma.user.findUnique({
            where: { id: message.deletedByUserId },
            select: {
              id: true,
              login: true,
              fullName: true,
            },
          })
      : null;
    const deletedByKind =
      message.deletedByKind === 'author' || message.deletedByKind === 'manager'
        ? message.deletedByKind
        : null;
    const deletedText =
      deletedByKind === 'author'
        ? 'Сообщение удалено автором'
        : deletedByKind === 'manager'
          ? 'Сообщение удалено администратором'
          : 'Сообщение удалено';

    const mapped: ChatMessageResponseDto = {
      id: message.id,
      chatRoomId: message.chatRoomId,
      messageType: message.messageType,
      text: isDeleted ? deletedText : message.text,
      metadata,
      createdAt: message.createdAt.toISOString(),
      updatedAt: message.updatedAt.toISOString(),
      editedAt: message.editedAt?.toISOString() ?? null,
      deletedAt: message.deletedAt?.toISOString() ?? null,
      isDeleted,
      deletedBy,
      deletedByKind,
      replyTo: message.replyToMessageId
        ? context?.referencesByMessageId.has(message.replyToMessageId)
          ? (context.referencesByMessageId.get(message.replyToMessageId) ??
            null)
          : await this.loadMessageReferencePreview(
              currentUser,
              message.replyToMessageId,
            )
        : null,
      forwardedFrom: message.forwardedFromMessageId
        ? context?.referencesByMessageId.has(message.forwardedFromMessageId)
          ? (context.referencesByMessageId.get(
              message.forwardedFromMessageId,
            ) ?? null)
          : await this.loadMessageReferencePreview(
              currentUser,
              message.forwardedFromMessageId,
            )
        : null,
      reactionCounts,
      reactionUsers,
      myReactions: currentUser.id
        ? reactions
            .filter((reaction) => reaction.userId === currentUser.id)
            .map((reaction) => reaction.reactionType)
        : [],
      author: message.author
        ? {
            id: message.author.id,
            login: message.author.login,
            fullName: message.author.fullName,
          }
        : null,
      attachments,
      capabilities: {
        canEdit:
          decideAccess(currentUser, 'chat.messages.edit', true, accessContext) &&
          !isDeleted &&
          message.messageType === 'user' &&
          message.authorUserId === currentUser.id &&
          Date.now() - message.createdAt.getTime() <=
            CHAT_MESSAGE_EDIT_WINDOW_MS,
        canDelete:
          decideAccess(currentUser, 'chat.messages.delete', true, accessContext) &&
          !isDeleted &&
          message.messageType === 'user' &&
          (message.authorUserId === currentUser.id || canManageRoom),
        canReply: !isDeleted && message.messageType === 'user' && decideAccess(currentUser, 'chat.messages.create', true, accessContext),
        canForward:
          decideAccess(currentUser, 'chat.messages.forward', true, accessContext) &&
          !isDeleted &&
          message.messageType === 'user' &&
          (!!message.text?.trim() || attachments.length > 0),
        canReact: !isDeleted && message.messageType === 'user' && decideAccess(currentUser, 'chat.messages.react', true, accessContext),
      },
    };
    if (!context) await this.fillMissingImageDimensions([mapped]);
    return mapped;
  }

  private async fillMissingImageDimensions(messages: ChatMessageResponseDto[]): Promise<void> {
    const missing = new Map<string, ChatAttachmentResponseDto>();
    for (const { attachments } of messages) {
      for (const file of attachments) {
        if (!file.imageDimensions && INLINE_IMAGE_MIME_TYPES.has(file.mimeType)) missing.set(file.id, file);
      }
    }
    if (!missing.size) return;

    // Only attachments already included in the authorized DTO reach storage.
    const dimensions = await this.filesService.resolveMissingChatImageDimensions([...missing.values()]);
    if (!dimensions.size) return;
    for (const message of messages) {
      message.attachments = message.attachments.map(file => {
        const size = dimensions.get(file.id);
        return size ? { ...file, imageDimensions: size } : file;
      });
    }
  }

  private async loadMessageAttachments(
    messageId: string,
  ): Promise<ChatAttachmentResponseDto[]> {
    const attachments = await this.prisma.fileAttachment.findMany({
      where: {
        entityType: CHAT_MESSAGE_FILE_ENTITY_TYPE,
        entityId: messageId,
        file: {
          deletedAt: null,
        },
      },
      include: {
        file: {
          include: {
            derivatives: chatAttachmentDerivatives,
            attachments: {
              orderBy: {
                createdAt: 'asc',
              },
            },
          },
        },
      },
      orderBy: {
        createdAt: 'asc',
      },
    });

    return attachments.map((attachment) =>
      this.mapChatFileAttachment(attachment),
    );
  }

  private canReadChatFileMetadata(
    currentUser: CurrentAuthUser,
    accessContext: AccessContext,
    fileId: string,
    uploadedByUserId?: string,
  ): boolean {
    return decideAccess(currentUser, 'files.read', true, {
      resourceType: 'file', resourceId: fileId, ownerUserId: uploadedByUserId,
      assignedUserIds: accessContext.assignedUserIds,
      parents: [{ actionCode: 'chat.messages.read', context: {
        ...accessContext, parents: [{ actionCode: 'chat.read', context: accessContext }],
      } }],
    });
  }

  private async mapMessageMetadata(
    currentUser: CurrentAuthUser,
    accessContext: AccessContext,
    value: Prisma.JsonValue | null,
  ): Promise<Record<string, unknown> | null> {
    const metadata = this.mapJsonObject(value);
    if (!metadata) return metadata;
    // Publication snapshots remain immutable in storage. Their known file
    // projections use the same file/root decision as ordinary chat attachments.
    const fileId = (entry: unknown): string | null => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const ref = entry as Record<string, unknown>;
      return typeof ref.fileId === 'string' ? ref.fileId
        : typeof ref.id === 'string' ? ref.id : null;
    };
    const diff = metadata.attachmentDiff && typeof metadata.attachmentDiff === 'object' && !Array.isArray(metadata.attachmentDiff)
      ? metadata.attachmentDiff as Record<string, unknown> : null;
    const lists = [metadata.attachmentSnapshot, diff?.removed, diff?.added].filter(Array.isArray) as unknown[][];
    const ids = [...new Set(lists.flatMap(entries => entries.map(fileId).filter((id): id is string => id !== null)))];
    if (!ids.length) return metadata;
    const owners = new Map((await this.prisma.file.findMany({
      where: { id: { in: ids } }, select: { id: true, uploadedByUserId: true },
    })).map(file => [file.id, file.uploadedByUserId]));
    const readable = (entry: unknown): boolean => {
      const id = fileId(entry);
      return id === null || this.canReadChatFileMetadata(currentUser, accessContext, id, owners.get(id) ?? undefined);
    };
    return {
      ...metadata,
      ...(Array.isArray(metadata.attachmentSnapshot) ? { attachmentSnapshot: metadata.attachmentSnapshot.filter(readable) } : {}),
      ...(diff ? { attachmentDiff: {
        ...diff,
        ...(Array.isArray(diff.removed) ? { removed: diff.removed.filter(readable) } : {}),
        ...(Array.isArray(diff.added) ? { added: diff.added.filter(readable) } : {}),
      } } : {}),
    };
  }

  private mapChatFileAttachment(
    attachment: ChatFileAttachmentRecord,
  ): ChatAttachmentResponseDto {
    const dimensions = attachment.file.derivatives[0];
    const imageDimensions = dimensions?.width && dimensions.height && dimensions.width > 0 && dimensions.height > 0
      ? { width: dimensions.width, height: dimensions.height }
      : undefined;
    return {
      ...(imageDimensions ? { imageDimensions } : {}),
      id: attachment.file.id,
      bucket: attachment.file.bucket,
      objectKey: attachment.file.objectKey,
      originalName: normalizeChatAttachmentFilename(attachment.file.originalName),
      mimeType: attachment.file.mimeType,
      sizeBytes: attachment.file.sizeBytes,
      uploadedByUserId: attachment.file.uploadedByUserId,
      createdAt: attachment.file.createdAt.toISOString(),
      url: `/api/v1/files/${attachment.file.id}/content`,
      // A file can be attached elsewhere too. This message grants no right to
      // discover those other rooms or domain links through its nested metadata.
      attachments: attachment.file.attachments.filter(item => item.id === attachment.id).map((item) => ({
        id: item.id,
        entityType: item.entityType,
        entityId: item.entityId,
        fieldCode: item.fieldCode,
        uploadedByUserId: item.uploadedByUserId,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  }

  private async loadMessageReferencePreview(
    currentUser: CurrentAuthUser,
    messageId: string | null,
  ): Promise<ChatMessageResponseDto['replyTo']> {
    if (!messageId) {
      return null;
    }

    const message = await this.prisma.chatMessage.findFirst({
      where: await chatMessageSourceWhere(this.prisma, currentUser, { id: messageId }),
      include: {
        chatRoom: true,
        author: {
          select: {
            id: true,
            login: true,
            fullName: true,
          },
        },
      },
    });

    if (!message) {
      return null;
    }

    const hasRoomAccess =
      currentUser.id !== '' &&
      (await this.canAccessRoom(currentUser, message.chatRoom));
    const participant = hasRoomAccess
      ? await this.ensureParticipantForAccessibleRoom(
          currentUser,
          message.chatRoom,
        )
      : null;
    const isAccessRestricted =
      !participant ||
      participant.leftAt !== null ||
      message.createdAt < chatHistoryStart(participant);

    if (isAccessRestricted) {
      return {
        id: message.id,
        text: null,
        author: null,
        createdAt: message.createdAt.toISOString(),
        isDeleted: false,
        isAccessRestricted: true,
      };
    }

    return {
      id: message.id,
      text: message.deletedAt ? 'Сообщение удалено' : message.text,
      author: message.author
        ? {
            id: message.author.id,
            login: message.author.login,
            fullName: message.author.fullName,
          }
        : null,
      createdAt: message.createdAt.toISOString(),
      isDeleted: message.deletedAt !== null,
      isAccessRestricted: false,
    };
  }

  private async publishMessageEvent(
    roomId: string,
    type: 'chat.message_created' | 'chat.message_updated',
    messageId: string,
  ): Promise<void> {
    const room = await this.getRoomRecord(roomId);
    const recipientUserIds = await this.loadRecipientUserIds(room);

    await this.realtimeService.publish({
      type,
      roomId,
      recipientUserIds,
      payload: { messageId },
    });

    await this.publishRoomUpdate(room);
  }

  private async publishRoomLifecycleEvent(
    room: ChatRoomRecord,
    type:
      | 'chat.room_created'
      | 'chat.room_updated'
      | 'chat.room_hidden'
      | 'chat.room_unhidden'
      | 'chat.room_left'
      | 'chat.room_closed',
    recipientUserIds: string[],
  ): Promise<void> {
    await this.realtimeService.publish({
      type,
      roomId: room.id,
      recipientUserIds: Array.from(new Set(recipientUserIds)),
      payload: {
        roomId: room.id,
      },
    });
  }

  private async publishRoomUpdate(room: ChatRoomRecord): Promise<void> {
    const recipientUserIds = await this.loadRecipientUserIds(room);

    await this.realtimeService.publish({
      type: 'chat.room_updated',
      roomId: room.id,
      recipientUserIds,
      payload: {
        roomId: room.id,
      },
    });
  }

  private async loadRecipientUserIds(room: ChatRoomRecord): Promise<string[]> {
    const automatic = await this.loadAutomaticRecipientUserIds(room);
    const overrides = await this.prisma.chatRoomParticipant.findMany({ where: { chatRoomId: room.id,
      membershipOverride: { not: null }, user: { isActive: true, deletedAt: null } }, select: { userId: true, membershipOverride: true, leftAt: true } });
    const userIds = applyMembershipOverrides(automatic, overrides);
    return (await this.prisma.user.findMany({ where: { id: { in: userIds }, isActive: true, deletedAt: null }, select: { id: true } })).map(user => user.id);
  }

  private async loadAutomaticRecipientUserIds(room: ChatRoomRecord): Promise<string[]> {
    switch (room.visibilityType as ChatVisibilityType) {
      case 'leadership_only':
        return this.loadUserIdsByRoles(CHAT_LEADERSHIP_ROLE_CODES);
      case 'objects_scope':
        return this.loadOperationalObjectChatUserIds();
      case 'one_time_orders_scope':
        return this.loadOperationalOrderChatUserIds();
      case 'explicit_members': {
        const participants = await this.prisma.chatRoomParticipant.findMany({
          where: {
            chatRoomId: room.id,
            leftAt: null,
            user: {
              isActive: true,
              deletedAt: null,
            },
          },
          select: { userId: true },
        });
        return participants.map((participant) => participant.userId);
      }
    }
  }

  private async updateRoomLastMessage(
    roomId: string,
    preview: string,
  ): Promise<void> {
    await this.prisma.chatRoom.update({
      where: { id: roomId },
      data: {
        lastMessageAt: new Date(),
        lastMessagePreview: preview,
      },
    });
  }

  private buildMessagePreview(
    text: string | null,
    files: ChatUploadFile[],
  ): string {
    return this.buildMessagePreviewFromAttachmentCount(text, files.length);
  }

  private parseMessageWindowLimit(
    rawValue: string | undefined,
    fallback: number,
  ): number {
    const parsed = Number.parseInt(rawValue ?? '', 10);
    return Number.isFinite(parsed)
      ? Math.min(50, Math.max(1, parsed))
      : fallback;
  }

  private buildMessagePreviewFromAttachmentCount(
    text: string | null,
    attachmentCount: number,
  ): string {
    if (text) {
      return text.length > 160 ? `${text.slice(0, 157)}...` : text;
    }

    if (attachmentCount > 0) {
      return attachmentCount === 1
        ? 'Вложение'
        : `Вложения: ${attachmentCount}`;
    }

    return 'Сообщение';
  }

  private async hasActiveParticipant(
    roomId: string,
    userId: string,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const participant = await database.chatRoomParticipant.findUnique({
      where: {
        chatRoomId_userId: {
          chatRoomId: roomId,
          userId,
        },
      },
      select: {
        id: true,
        leftAt: true,
      },
    });

    return !!participant && participant.leftAt === null;
  }

  private async assertActiveManualParticipant(
    currentUser: CurrentAuthUser,
    room: ChatRoomRecord,
  ): Promise<ChatParticipantRecord> {
    if (room.visibilityType !== 'explicit_members') {
      throw new BadRequestException(
        'Action is available only for manual rooms',
      );
    }

    const participant = (await this.prisma.chatRoomParticipant.findUnique({
      where: {
        chatRoomId_userId: {
          chatRoomId: room.id,
          userId: currentUser.id,
        },
      },
    })) as ChatParticipantRecord | null;

    if (!participant || participant.leftAt) {
      throw new ForbiddenException('Active chat participant required');
    }

    return participant;
  }

  private async ensureDirectParticipant(
    roomId: string,
    userId: string,
    shouldUnhide: boolean,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await database.chatRoomParticipant.upsert({
      where: {
        chatRoomId_userId: {
          chatRoomId: roomId,
          userId,
        },
      },
      create: {
        chatRoomId: roomId,
        userId,
        roleInRoom: 'member',
        joinedAt: new Date(),
      },
      update: {
        roleInRoom: 'member',
        leftAt: null,
        ...(shouldUnhide ? { hiddenAt: null, removedAt: null } : {}),
      },
    });
  }

  private async revealHiddenActiveParticipants(roomId: string, messageCreatedAt: Date): Promise<void> {
    await this.prisma.chatRoomParticipant.updateMany({
      where: {
        chatRoomId: roomId,
        OR: [{ hiddenAt: { lt: messageCreatedAt }, muted: false }, { removedAt: { lt: messageCreatedAt } }],
        leftAt: null,
      },
      data: {
        hiddenAt: null,
        removedAt: null,
      },
    });
  }

  private async hasActiveObjectAssignment(userId: string, database: Prisma.TransactionClient = this.prisma): Promise<boolean> {
    const count = await database.objectAssignment.count({
      where: {
        userId,
        isActive: true,
      },
    });

    return count > 0;
  }

  private async hasActiveOneTimeOrderManagerAssignment(
    userId: string,
    database: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const count = await database.oneTimeOrderAssignment.count({
      where: {
        userId,
        isActive: true,
        assignmentRoleCode: 'one_time_manager',
      },
    });

    return count > 0;
  }

  private async loadUserIdsByRoles(
    roleCodes: readonly string[],
  ): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        roles: {
          some: {
            role: {
              code: {
                in: [...roleCodes],
              },
            },
          },
        },
      },
      select: { id: true },
    });

    return users.map((user) => user.id);
  }

  private async loadOperationalObjectChatUserIds(): Promise<string[]> {
    const [roleUsers, assignedUsers] = await Promise.all([
      this.loadUserIdsByRoles(CHAT_OPERATIONAL_ROLE_CODES),
      this.prisma.objectAssignment.findMany({
        where: { isActive: true },
        distinct: ['userId'],
        select: { userId: true },
      }),
    ]);

    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set([...roleUsers, ...assignedUsers.map((item) => item.userId)])] }, isActive: true, deletedAt: null },
      select: { id: true, roles: { select: { role: { select: { code: true } } } } },
    });
    return users.filter((user) => !isObjectsChatDenied(user.roles.map(({ role }) => role.code))).map(({ id }) => id);
  }

  private async loadOperationalOrderChatUserIds(): Promise<string[]> {
    const [roleUsers, assignedUsers] = await Promise.all([
      this.loadUserIdsByRoles(CHAT_OPERATIONAL_ROLE_CODES),
      this.prisma.oneTimeOrderAssignment.findMany({
        where: {
          isActive: true,
          assignmentRoleCode: 'one_time_manager',
        },
        distinct: ['userId'],
        select: { userId: true },
      }),
    ]);

    return Array.from(
      new Set([...roleUsers, ...assignedUsers.map((item) => item.userId)]),
    );
  }

  private async findActiveUser(userId: string, database: Prisma.TransactionClient = this.prisma): Promise<{
    id: string;
    fullName: string;
  } | null> {
    return database.user.findFirst({
      where: {
        id: userId,
        isActive: true,
        deletedAt: null,
      },
      select: {
        id: true,
        fullName: true,
      },
    });
  }

  private async assertActiveUsersExist(userIds: string[], database: Prisma.TransactionClient = this.prisma): Promise<void> {
    if (userIds.length === 0) {
      return;
    }

    const existingUsers = await database.user.findMany({
      where: {
        id: {
          in: userIds,
        },
        isActive: true,
        deletedAt: null,
      },
      select: { id: true },
    });
    const existingUserIds = new Set(existingUsers.map((user) => user.id));
    const missingUserIds = userIds.filter(
      (userId) => !existingUserIds.has(userId),
    );

    if (missingUserIds.length > 0) {
      throw new BadRequestException(
        'Some chat participants are not active users',
      );
    }
  }

  private dedupeUserIds(userIds: string[]): string[] {
    return Array.from(
      new Set(userIds.map((userId) => userId.trim()).filter(Boolean)),
    );
  }

  private isDirectOrGroupRoom(room: ChatRoomRecord): boolean {
    return (['direct', 'group'] as ChatRoomType[]).includes(
      room.roomType as ChatRoomType,
    );
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'P2002'
    );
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

  private mapJsonObject(
    value: Prisma.JsonValue | null,
  ): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }

    return value as Record<string, unknown>;
  }
}
