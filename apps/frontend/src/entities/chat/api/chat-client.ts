import { committedWrite, fetcher } from '@/shared/api/fetcher';
import { appConfig } from '@/shared/config/app-config';

import type {
  ChatMessage,
  ChatMessageWindow,
  ChatRoom,
  ChatMembershipMutationResponse,
  ChatManagementRoomsPage,
  ChatRoomCode,
  ChatRoomParticipant,
  ChatSearchResponse,
} from '../model/chat.types';

export type { ChatMessage, ChatRoom, ChatRoomCode } from '../model/chat.types';

export async function listChatRooms(params?: {
  view?: 'active' | 'archived';
}): Promise<ChatRoom[]> {
  const searchParams = new URLSearchParams();

  if (params?.view) {
    searchParams.set('view', params.view);
  }

  const query = searchParams.toString();

  return fetcher<ChatRoom[]>(`/chats/rooms${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
}

export async function searchChats(
  query: string,
  options: { roomId?: string; before?: string } = {},
): Promise<ChatSearchResponse> {
  const searchParams = new URLSearchParams({ q: query });
  if (options.roomId) searchParams.set('roomId', options.roomId);
  if (options.before) searchParams.set('before', options.before);

  return fetcher<ChatSearchResponse>(
    `/chats/search?${searchParams.toString()}`,
    {
      method: 'GET',
    },
  );
}

export async function getChatRoomByCode(code: ChatRoomCode): Promise<ChatRoom> {
  return fetcher<ChatRoom>(`/chats/rooms/code/${code}`, {
    method: 'GET',
  });
}

export async function createChatRoom(payload: {
  title: string;
  participantUserIds?: string[];
}): Promise<ChatRoom> {
  return fetcher<ChatRoom>('/chats/rooms', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createDirectChat(payload: {
  targetUserId: string;
}): Promise<ChatRoom> {
  return fetcher<ChatRoom>('/chats/rooms/direct', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function createGroupChat(payload: {
  title: string;
  participantUserIds: string[];
}): Promise<ChatRoom> {
  return fetcher<ChatRoom>('/chats/rooms/group', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function renameChatRoom(
  roomId: string,
  payload: { title: string },
): Promise<ChatRoom> {
  return fetcher<ChatRoom>(`/chats/rooms/${roomId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function addChatParticipants(
  roomId: string,
  payload: { userIds: string[] },
): Promise<ChatMembershipMutationResponse> {
  return committedWrite<ChatRoom>(`/chats/rooms/${roomId}/participants`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function hideChatRoom(roomId: string): Promise<{ success: true }> {
  return fetcher<{ success: true }>(`/chats/rooms/${roomId}/hide`, {
    method: 'POST',
  });
}

export function updateChatPreferences(roomId: string, preferences: { pinned?: boolean; muted?: boolean }) {
  return committedWrite<ChatRoom>(`/chats/rooms/${roomId}/preferences`, {
    method: 'PATCH', body: JSON.stringify(preferences),
  });
}

export function clearChatHistory(roomId: string, remove: boolean) {
  return committedWrite<{ success: true }>(`/chats/rooms/${roomId}/${remove ? 'personal' : 'personal-history'}`, { method: 'DELETE' });
}

export async function removeChatParticipant(roomId: string, userId: string): Promise<ChatMembershipMutationResponse> {
  return committedWrite<ChatRoom>(`/chats/rooms/${roomId}/participants/${userId}`, { method: 'DELETE' });
}

export async function unhideChatRoom(roomId: string): Promise<ChatRoom> {
  return fetcher<ChatRoom>(`/chats/rooms/${roomId}/unhide`, {
    method: 'POST',
  });
}

export async function leaveChatRoom(
  roomId: string,
): Promise<{ success: true }> {
  return fetcher<{ success: true }>(`/chats/rooms/${roomId}/leave`, {
    method: 'POST',
  });
}

export async function closeChatRoom(
  roomId: string,
  payload: { reason?: string },
): Promise<{ success: true }> {
  return fetcher<{ success: true }>(`/chats/rooms/${roomId}/close`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listChatRoomParticipants(
  roomId: string,
): Promise<ChatRoomParticipant[]> {
  return fetcher<ChatRoomParticipant[]>(`/chats/rooms/${roomId}/participants`, {
    method: 'GET',
  });
}

export async function listChatMessages(
  roomId: string,
  params: { before?: string; limit?: number } = {},
): Promise<ChatMessage[]> {
  const searchParams = new URLSearchParams();

  if (params.before) {
    searchParams.set('before', params.before);
  }

  if (params.limit) {
    searchParams.set('limit', String(params.limit));
  }

  const query = searchParams.toString();

  return fetcher<ChatMessage[]>(
    `/chats/rooms/${roomId}/messages${query ? `?${query}` : ''}`,
    {
      method: 'GET',
    },
  );
}

export async function listChatMessagesAround(
  roomId: string,
  messageId: string,
): Promise<ChatMessageWindow> {
  const searchParams = new URLSearchParams({ around: messageId });

  return fetcher<ChatMessageWindow>(
    `/chats/rooms/${roomId}/messages/window?${searchParams.toString()}`,
    { method: 'GET' },
  );
}

export async function listUnreadChatMessages(
  roomId: string,
): Promise<ChatMessageWindow> {
  return fetcher<ChatMessageWindow>(
    `/chats/rooms/${roomId}/messages/unread-window`,
    { method: 'GET' },
  );
}

export async function getChatMessage(messageId: string): Promise<ChatMessage> {
  return fetcher<ChatMessage>(`/chats/messages/${messageId}`, {
    method: 'GET',
  });
}

const CHAT_REALTIME_RETRY_DELAYS_MS = [120, 360] as const;

export async function getChatMessageWithRetry(
  messageId: string,
): Promise<ChatMessage> {
  let lastError: unknown;

  for (
    let attempt = 0;
    attempt <= CHAT_REALTIME_RETRY_DELAYS_MS.length;
    attempt += 1
  ) {
    try {
      return await getChatMessage(messageId);
    } catch (error) {
      lastError = error;
      const delayMs = CHAT_REALTIME_RETRY_DELAYS_MS[attempt];

      if (delayMs === undefined) {
        break;
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, delayMs);
      });
    }
  }

  throw lastError;
}

export async function sendChatMessage(params: {
  roomId: string;
  text?: string;
  files?: File[];
  stagedUploadIds?: string[];
  replyToMessageId?: string;
}): Promise<ChatMessage> {
  const formData = new FormData();

  if (params.text?.trim()) {
    formData.set('text', params.text.trim());
  }

  for (const file of params.files ?? []) {
    formData.append('files', file);
  }

  if (params.stagedUploadIds?.length) {
    formData.set('stagedUploadIds', params.stagedUploadIds.join(','));
  }

  if (params.replyToMessageId) {
    formData.set('replyToMessageId', params.replyToMessageId);
  }

  return fetcher<ChatMessage>(`/chats/rooms/${params.roomId}/messages`, {
    method: 'POST',
    body: formData,
  });
}

export async function editChatMessage(
  messageId: string,
  payload: { text: string },
): Promise<ChatMessage> {
  return fetcher<ChatMessage>(`/chats/messages/${messageId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deleteChatMessage(
  messageId: string,
): Promise<ChatMessage> {
  return fetcher<ChatMessage>(`/chats/messages/${messageId}/delete`, {
    method: 'POST',
  });
}

export async function forwardChatMessage(
  messageId: string,
  payload: { targetRoomId: string },
): Promise<ChatMessage> {
  return fetcher<ChatMessage>(`/chats/messages/${messageId}/forward`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function toggleChatMessageHeart(
  messageId: string,
): Promise<ChatMessage> {
  return fetcher<ChatMessage>(`/chats/messages/${messageId}/reactions/heart`, {
    method: 'POST',
  });
}

export async function markChatRoomRead(
  roomId: string,
  payload: { lastReadMessageId: string },
): Promise<ChatRoom> {
  return fetcher<ChatRoom>(`/chats/rooms/${roomId}/read`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function buildChatRealtimeUrl(): string {
  const url = new URL(appConfig.apiUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/$/, '')}/chats/realtime`;

  return url.toString();
}

export async function restoreAutomaticChatParticipant(roomId: string, userId: string): Promise<ChatMembershipMutationResponse> {
  return committedWrite<ChatRoom>(`/chats/rooms/${roomId}/participants/${userId}/automatic`, { method: 'POST' });
}

export function listChatManagementRooms(params: { after?: string; q?: string; roomId?: string } = {}): Promise<ChatManagementRoomsPage> {
  const query = new URLSearchParams();
  if (params.after) query.set('after', params.after);
  if (params.q) query.set('q', params.q);
  if (params.roomId) query.set('roomId', params.roomId);
  return fetcher(`/chats/rooms/management${query.size ? `?${query}` : ''}`, { method: 'GET' });
}
