import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Put,
  Patch,
  Post,
  Query,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { AVATAR_SIZE_LIMIT } from '../../common/images/avatar-image';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

import { CHAT_ATTACHMENT_BYTE_LIMIT, CHAT_ATTACHMENT_LIMIT, ChatAttachmentStagingService } from './chat-attachment-staging.service';
import { ChatsService } from './chats.service';
import { AddChatParticipantsDto } from './dto/add-chat-participants.dto';
import { CloseChatRoomDto } from './dto/close-chat-room.dto';
import { ChatPersonalSettingsDto } from './dto/chat-personal-settings.dto';
import {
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
import type { ChatRoomCode, CurrentAuthUser, ChatMembershipMutationResponse } from './types/chat.types';

interface UploadedFilePayload {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

@UseGuards(JwtAuthGuard)
@Controller('chats')
export class ChatsController {
  constructor(
    private readonly chatsService: ChatsService,
    private readonly attachmentStaging: ChatAttachmentStagingService,
  ) {}

  @Get('search')
  search(
    @CurrentUser() user: CurrentAuthUser,
    @Query('q') query?: string,
    @Query('roomId') roomId?: string,
    @Query('before') before?: string,
  ): Promise<ChatSearchResponseDto> {
    return this.chatsService.search(user, query ?? '', { roomId, before });
  }

  @Get('rooms')
  listRooms(
    @CurrentUser() user: CurrentAuthUser,
    @Query('view') view?: string,
  ): Promise<ChatRoomResponseDto[]> {
    return this.chatsService.listRooms(user, view);
  }

  @Get('rooms/management')
  listRoomsForManagement(@CurrentUser() user: CurrentAuthUser, @Query('after') after?: string, @Query('q') q?: string, @Query('roomId') roomId?: string) {
    return this.chatsService.listRoomsForManagement(user, { after, q, roomId });
  }

  @Get('rooms/code/:code')
  getRoomByCode(
    @CurrentUser() user: CurrentAuthUser,
    @Param('code') code: ChatRoomCode,
  ): Promise<ChatRoomResponseDto> {
    return this.chatsService.getRoomByCode(user, code);
  }

  @Post('rooms')
  createRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Body() body: CreateChatRoomDto,
  ): Promise<ChatRoomResponseDto> {
    return this.chatsService.createRoom(user, body);
  }

  @Post('rooms/direct')
  createDirectRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Body() body: CreateDirectChatDto,
  ): Promise<ChatRoomResponseDto> {
    return this.chatsService.createDirectRoom(user, body);
  }

  @Post('rooms/group')
  createGroupRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Body() body: CreateChatRoomDto,
  ): Promise<ChatRoomResponseDto> {
    return this.chatsService.createGroupRoom(user, body);
  }

  @Patch('rooms/:roomId')
  renameRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Body() body: RenameChatRoomDto,
  ): Promise<ChatRoomResponseDto> {
    return this.chatsService.renameRoom(user, roomId, body);
  }

  @Post('rooms/:roomId/participants')
  addParticipants(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Body() body: AddChatParticipantsDto,
  ): Promise<ChatMembershipMutationResponse> {
    return this.chatsService.addParticipants(user, roomId, body);
  }

  @Delete('rooms/:roomId/participants/:userId')
  removeParticipant(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Param('userId') userId: string,
  ): Promise<ChatMembershipMutationResponse> {
    return this.chatsService.removeParticipant(user, roomId, userId);
  }

  @Post('rooms/:roomId/participants/:userId/automatic')
  restoreAutomaticParticipant(@CurrentUser() user: CurrentAuthUser, @Param('roomId') roomId: string, @Param('userId') userId: string): Promise<ChatMembershipMutationResponse> {
    return this.chatsService.restoreAutomaticParticipant(user, roomId, userId);
  }

  @Post('rooms/:roomId/hide')
  hideRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
  ): Promise<{ success: true }> {
    return this.chatsService.hideRoom(user, roomId);
  }

  @Post('rooms/:roomId/unhide')
  unhideRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
  ): Promise<ChatRoomResponseDto> {
    return this.chatsService.unhideRoom(user, roomId);
  }

  @Patch('rooms/:roomId/preferences')
  updatePersonalSettings(@CurrentUser() user: CurrentAuthUser, @Param('roomId') roomId: string, @Body() dto: ChatPersonalSettingsDto): Promise<ChatRoomResponseDto> {
    return this.chatsService.updatePersonalSettings(user, roomId, dto);
  }

  @Get('rooms/:roomId/avatar')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  getRoomAvatar(@CurrentUser() user: CurrentAuthUser, @Param('roomId') roomId: string) {
    return this.chatsService.getRoomAvatar(user, roomId);
  }

  @Get('rooms/:roomId/participants/:userId/avatar')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  getParticipantAvatar(@CurrentUser() user: CurrentAuthUser, @Param('roomId') roomId: string, @Param('userId') userId: string) {
    return this.chatsService.getParticipantAvatar(user, roomId, userId);
  }

  @Post('rooms/:roomId/avatar')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: AVATAR_SIZE_LIMIT } }))
  setRoomAvatar(@CurrentUser() user: CurrentAuthUser, @Param('roomId') roomId: string, @UploadedFile() file?: { buffer: Buffer }) {
    return this.chatsService.setRoomAvatar(user, roomId, file);
  }

  @Delete('rooms/:roomId/personal-history')
  clearPersonalHistory(@CurrentUser() user: CurrentAuthUser, @Param('roomId') roomId: string): Promise<{ success: true }> {
    return this.chatsService.clearPersonalHistory(user, roomId, false);
  }

  @Delete('rooms/:roomId/personal')
  removePersonalRoom(@CurrentUser() user: CurrentAuthUser, @Param('roomId') roomId: string): Promise<{ success: true }> {
    return this.chatsService.clearPersonalHistory(user, roomId, true);
  }

  @Post('rooms/:roomId/leave')
  leaveRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
  ): Promise<{ success: true }> {
    return this.chatsService.leaveRoom(user, roomId);
  }

  @Post('rooms/:roomId/close')
  closeRoom(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Body() body: CloseChatRoomDto,
  ): Promise<{ success: true }> {
    return this.chatsService.closeRoom(user, roomId, body);
  }

  @Get('rooms/:roomId/participants')
  listParticipants(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
  ): Promise<ChatRoomParticipantResponseDto[]> {
    return this.chatsService.listParticipants(user, roomId);
  }

  @Get('rooms/:roomId/messages')
  listMessages(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ): Promise<ChatMessageResponseDto[]> {
    return this.chatsService.listMessages(user, roomId, { before, limit });
  }

  @Get('rooms/:roomId/messages/window')
  listMessagesAround(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Query('around') around: string,
    @Query('limitBefore') limitBefore?: string,
    @Query('limitAfter') limitAfter?: string,
  ): Promise<ChatMessageWindowResponseDto> {
    return this.chatsService.listMessagesAround(user, roomId, {
      around,
      limitBefore,
      limitAfter,
    });
  }

  @Get('rooms/:roomId/messages/unread-window')
  listUnreadMessagesWindow(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
  ): Promise<ChatMessageWindowResponseDto> {
    return this.chatsService.listUnreadMessagesWindow(user, roomId);
  }

  @Get('messages/:messageId')
  getMessage(
    @CurrentUser() user: CurrentAuthUser,
    @Param('messageId') messageId: string,
  ): Promise<ChatMessageResponseDto> {
    return this.chatsService.getMessage(user, messageId);
  }

  @Put('rooms/:roomId/uploads/:uploadId')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: CHAT_ATTACHMENT_BYTE_LIMIT } }))
  async stageAttachment(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId', new ParseUUIDPipe()) roomId: string,
    @Param('uploadId', new ParseUUIDPipe({ version: '4' })) uploadId: string,
    @UploadedFile() file?: UploadedFilePayload,
  ): Promise<void> {
    if (!file) throw new BadRequestException('Добавьте файл для отправки.');
    await this.chatsService.stageMessageAttachment(user, roomId, uploadId, file);
  }

  @Delete('rooms/:roomId/uploads/:uploadId')
  async cancelAttachment(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId', new ParseUUIDPipe()) roomId: string,
    @Param('uploadId', new ParseUUIDPipe({ version: '4' })) uploadId: string,
  ): Promise<void> {
    await this.attachmentStaging.cancel(user.id, roomId, uploadId);
  }

  @Post('rooms/:roomId/messages')
  @UseInterceptors(
    FilesInterceptor('files', CHAT_ATTACHMENT_LIMIT, {
      limits: {
        fileSize: CHAT_ATTACHMENT_BYTE_LIMIT,
      },
    }),
  )
  sendMessage(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Body() body: SendChatMessageDto,
    @UploadedFiles() files: UploadedFilePayload[] | undefined,
  ): Promise<ChatMessageResponseDto> {
    return this.chatsService.sendMessage(user, roomId, body, files ?? []);
  }

  @Patch('messages/:messageId')
  editMessage(
    @CurrentUser() user: CurrentAuthUser,
    @Param('messageId') messageId: string,
    @Body() body: EditChatMessageDto,
  ): Promise<ChatMessageResponseDto> {
    return this.chatsService.editMessage(user, messageId, body);
  }

  @Post('messages/:messageId/delete')
  deleteMessage(
    @CurrentUser() user: CurrentAuthUser,
    @Param('messageId') messageId: string,
  ): Promise<ChatMessageResponseDto> {
    return this.chatsService.deleteMessage(user, messageId);
  }

  @Post('messages/:messageId/forward')
  forwardMessage(
    @CurrentUser() user: CurrentAuthUser,
    @Param('messageId') messageId: string,
    @Body() body: ForwardChatMessageDto,
  ): Promise<ChatMessageResponseDto> {
    return this.chatsService.forwardMessage(user, messageId, body);
  }

  @Post('messages/:messageId/reactions/heart')
  toggleHeartReaction(
    @CurrentUser() user: CurrentAuthUser,
    @Param('messageId') messageId: string,
  ): Promise<ChatMessageResponseDto> {
    return this.chatsService.toggleHeartReaction(user, messageId);
  }

  @Post('rooms/:roomId/read')
  markRead(
    @CurrentUser() user: CurrentAuthUser,
    @Param('roomId') roomId: string,
    @Body() body: MarkChatRoomReadDto,
  ): Promise<ChatRoomResponseDto> {
    return this.chatsService.markRead(user, roomId, body);
  }
}
