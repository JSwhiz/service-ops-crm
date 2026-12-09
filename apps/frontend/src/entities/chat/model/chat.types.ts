import type { AttachedFile } from '@/entities/file/model/file.types';

export type ChatRoomCode = 'objects' | 'one_time_orders' | 'leadership';

export interface ChatRoom {
  id: string;
  code: ChatRoomCode | null;
  title: string;
  displayTitle: string;
  roomType: string;
  visibilityType: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastReadAt: string | null;
  unreadCount: number;
  participantCount: number;
  pinnedAt?: string | null;
  muted?: boolean;
  historyClearedAt?: string | null;
  avatarUpdatedAt?: string | null;
  capabilities: {
    canWrite: boolean;
    canSearch: boolean;
    canReadReceipts: boolean;
    canClearHistory?: boolean;
    canForwardToRoom: boolean;
    canManage: boolean;
    canManageMembers: boolean;
    canHide: boolean;
    canUnhide?: boolean;
    canLeave: boolean;
    canCloseGlobally: boolean;
  };
}

export interface ChatUserSummary {
  id: string;
  login: string;
  fullName: string;
  avatarUpdatedAt?: string | null;
}

export interface ChatRoomParticipant {
  id: string;
  roleInRoom: 'admin' | 'member' | string;
  joinedAt: string;
  lastReadAt: string | null;
  leftAt: string | null;
  user: ChatUserSummary;
  membershipSource?: 'automatic' | 'manual' | 'excluded';
  automaticEligible?: boolean;
  canRemove?: boolean;
  canRestoreAutomatic?: boolean;
}

export interface ChatMessage {
  id: string;
  chatRoomId: string;
  messageType: 'user' | 'system';
  text: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  isDeleted: boolean;
  deletedBy: ChatUserSummary | null;
  deletedByKind: 'author' | 'manager' | null;
  replyTo: {
    id: string;
    text: string | null;
    author: ChatUserSummary | null;
    createdAt: string;
    isDeleted: boolean;
    isAccessRestricted: boolean;
  } | null;
  forwardedFrom: {
    id: string;
    text: string | null;
    author: ChatUserSummary | null;
    createdAt: string;
    isDeleted: boolean;
    isAccessRestricted: boolean;
  } | null;
  reactionCounts: Record<string, number>;
  reactionUsers: Record<string, Array<{ id: string; fullName: string }>>;
  myReactions: string[];
  author: ChatUserSummary | null;
  attachments: AttachedFile[];
  capabilities: {
    canEdit: boolean;
    canDelete: boolean;
    canReply: boolean;
    canForward: boolean;
    canReact: boolean;
  };
}

export interface ChatSearchResponse {
  nextCursor?: string | null;
  rooms: Array<{
    id: string;
    title: string;
    displayTitle: string;
    roomType: string;
    lastMessagePreview: string | null;
  }>;
  messages: Array<{
    id: string;
    roomId: string;
    text: string;
    createdAt: string;
    author: ChatUserSummary | null;
    room: {
      id: string;
      title: string;
      displayTitle: string;
    };
  }>;
}

export interface ChatMessageWindow {
  messages: ChatMessage[];
  hasOlder: boolean;
  hasNewer: boolean;
  anchorMessageId: string | null;
  unreadMessageId: string | null;
  isLatestWindow: boolean;
}

export type ChatMembershipMutationResponse = ChatRoom | import('@/shared/api/saved-without-access').SavedWithoutAccess;
export type ChatManagementRoom = Pick<ChatRoom, 'id' | 'title' | 'roomType' | 'visibilityType'>;

export type ChatManagementRoomsPage = { items: ChatManagementRoom[]; nextCursor: string | null };
