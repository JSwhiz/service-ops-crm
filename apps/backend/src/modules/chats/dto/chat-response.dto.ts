import { FileResponseDto } from '../../files/dto/file-response.dto';

export class ChatAttachmentResponseDto extends FileResponseDto {
  imageDimensions?: { width: number; height: number };
}

export class ChatUserSummaryDto {
  id!: string;
  login!: string;
  fullName!: string;
  avatarUpdatedAt?: string | null;
}

export class ChatRoomResponseDto {
  id!: string;
  code!: string | null;
  title!: string;
  displayTitle!: string;
  roomType!: string;
  visibilityType!: string;
  lastMessageAt!: string | null;
  lastMessagePreview!: string | null;
  lastReadAt!: string | null;
  unreadCount!: number;
  participantCount!: number;
  pinnedAt?: string | null;
  muted?: boolean;
  historyClearedAt?: string | null;
  avatarUpdatedAt?: string | null;
  capabilities!: {
    canWrite: boolean;
    canSearch: boolean;
    canReadReceipts: boolean;
    canClearHistory?: boolean;
    canForwardToRoom: boolean;
    canManage: boolean;
    canManageMembers: boolean;
    canHide: boolean;
    canUnhide: boolean;
    canLeave: boolean;
    canCloseGlobally: boolean;
  };
}

export class ChatRoomParticipantResponseDto {
  id!: string;
  roleInRoom!: string;
  joinedAt!: string;
  lastReadAt!: string | null;
  leftAt!: string | null;
  user!: ChatUserSummaryDto;
  membershipSource!: 'automatic' | 'manual' | 'excluded';
  automaticEligible!: boolean;
  canRemove!: boolean;
  canRestoreAutomatic!: boolean;
}

export class ChatMessageReplyPreviewDto {
  id!: string;
  text!: string | null;
  author!: ChatUserSummaryDto | null;
  createdAt!: string;
  isDeleted!: boolean;
  isAccessRestricted!: boolean;
}

export class ChatMessageResponseDto {
  id!: string;
  chatRoomId!: string;
  messageType!: string;
  text!: string | null;
  metadata!: Record<string, unknown> | null;
  createdAt!: string;
  updatedAt!: string;
  editedAt!: string | null;
  deletedAt!: string | null;
  isDeleted!: boolean;
  deletedBy!: ChatUserSummaryDto | null;
  deletedByKind!: 'author' | 'manager' | null;
  replyTo!: ChatMessageReplyPreviewDto | null;
  forwardedFrom!: ChatMessageReplyPreviewDto | null;
  reactionCounts!: Record<string, number>;
  reactionUsers!: Record<string, Array<{ id: string; fullName: string }>>;
  myReactions!: string[];
  author!: ChatUserSummaryDto | null;
  attachments!: ChatAttachmentResponseDto[];
  capabilities!: {
    canEdit: boolean;
    canDelete: boolean;
    canReply: boolean;
    canForward: boolean;
    canReact: boolean;
  };
}

export class ChatMessageWindowResponseDto {
  messages!: ChatMessageResponseDto[];
  hasOlder!: boolean;
  hasNewer!: boolean;
  anchorMessageId!: string | null;
  unreadMessageId!: string | null;
  isLatestWindow!: boolean;
}
