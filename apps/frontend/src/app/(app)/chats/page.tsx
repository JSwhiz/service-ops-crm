'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'next/navigation';

import {
  addChatParticipants,
  buildChatRealtimeUrl,
  clearChatHistory,
  closeChatRoom,
  createDirectChat,
  createGroupChat,
  deleteChatMessage,
  editChatMessage,
  forwardChatMessage,
  getChatMessage,
  getChatMessageWithRetry,
  hideChatRoom,
  leaveChatRoom,
  listChatRoomParticipants,
  listChatMessages,
  listChatMessagesAround,
  listUnreadChatMessages,
  listChatRooms,
  markChatRoomRead,
  renameChatRoom,
  removeChatParticipant,
  restoreAutomaticChatParticipant,
  searchChats,
  sendChatMessage,
  toggleChatMessageHeart,
  unhideChatRoom,
  updateChatPreferences,
} from '@/entities/chat/api/chat-client';
import type {
  ChatMessage,
  ChatRoom,
  ChatRoomParticipant,
  ChatSearchResponse,
} from '@/entities/chat/model/chat.types';
import { listChatParticipantCandidates } from '@/entities/user/api/user-client';
import type { SystemUserOption } from '@/entities/user/model/user.types';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { getAccessGeneration, getAccessSessionGeneration, isAccessGenerationCurrent } from '@/shared/auth/access-generation';
import { useOpenAccessRefresh } from '@/shared/auth/use-open-access-refresh';
import { AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';
import {
  getUserDisplayName,
  getUserSecondaryLabel,
} from '@/shared/lib/display-name';
import { AttachmentPreviewList, isAttachmentImage } from '@/shared/ui/media-entry/attachment-preview-list';
import type { AttachmentMessageContext } from '@/shared/ui/media-entry/file-viewer';
import { AttachmentThumbnail } from '@/shared/ui/media-entry/attachment-thumbnail';
import type { FilePreviewItem } from '@/entities/file/model/file.types';
import { AttachmentTrigger } from '@/shared/ui/media-entry/attachment-trigger';
import { getChatSystemTarget } from '@/shared/lib/safe-local-target';
import { PendingMediaList } from '@/shared/ui/media-entry/pending-media-list';
import { ChatIcon } from './chat-icon';
import { ChatPanelExplorer } from './chat-explorer';
import { ChatInfoPanel, type ChatInfoTab } from './chat-info-frame';
import { chatDayKey, chatDayLabel, chatTime, chatListDate, chatExcerpt, chatSystemText } from './chat-display';
import { classifyReactionTap, movedBeyondReactionTap, type ReactionTouch } from './chat-reaction-gesture';
import { ChatMembershipManagement } from './chat-membership-management';
import { Dialog, useConfirm, useReasonPrompt } from '@/shared/ui/overlays';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { ChatContextMenu } from './chat-message-menu';
import { ChatWallpaperDialog, useChatWallpaper } from './chat-wallpaper';
import { ChatMentionOptions, renderChatMentions, useChatMentions } from './chat-mentions';
import { AvatarPhotoDialog } from '@/shared/ui/user-avatar/avatar-photo-dialog';
import { avatarPhotoUrl } from '@/shared/ui/user-avatar/avatar-photo';
import { discardChatAttachment, uploadChatAttachment } from '@/entities/chat/api/chat-upload';
import { useChatDraft } from './use-chat-draft';
import styles from './chat-ui.module.css';
import pilotStyles from './chat-telegram-pilot.module.css';
import { Alert, Button, ButtonLink, IconButton, Surface } from '@/shared/ui/foundation';
import { SearchableSelect } from '@/shared/ui/searchable-select/searchable-select';
import { OverflowMenu } from '@/shared/ui/overflow-menu/overflow-menu';

type RealtimePayload = {
  type?: string;
  roomId?: string;
  payload?: unknown;
};

type ContextPoint = { x: number; y: number };

function roomAvatarUrl(room: ChatRoom): string | undefined {
  return avatarPhotoUrl(`/chats/rooms/${room.id}/avatar`, room.avatarUpdatedAt);
}

function getRealtimeMessageId(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || !('messageId' in payload)) {
    return null;
  }

  const messageId = (payload as { messageId?: unknown }).messageId;

  return typeof messageId === 'string' && messageId ? messageId : null;
}

function chatAttachmentReplyLabel(attachments: readonly FilePreviewItem[] = []): string {
  const [first] = attachments;
  if (!first) return 'Исходное сообщение';
  if (attachments.every(isAttachmentImage)) {
    return attachments.length === 1 ? 'Фото' : `Фото · ${attachments.length}`;
  }
  return attachments.length === 1 ? first.originalName : `Вложения · ${attachments.length}`;
}

function continuesChatSeries(previous: ChatMessage | undefined, next: ChatMessage | undefined, unreadId: string | null): boolean {
  if (!previous || !next || !previous.author || previous.author.id !== next.author?.id ||
    previous.isDeleted || next.isDeleted || previous.messageType !== 'user' ||
    next.messageType !== 'user' || next.id === unreadId) return false;
  return chatDayKey(previous.createdAt) === chatDayKey(next.createdAt) &&
    Date.parse(next.createdAt) - Date.parse(previous.createdAt) <= 5 * 60_000;
}

function canOpenMessageMenu(message: ChatMessage): boolean {
  const { canReply, canForward, canEdit, canDelete, canReact } = message.capabilities;
  return !message.isDeleted && Boolean(message.text || canReply || canForward || canEdit || canDelete || canReact);
}

type InitialScrollTarget = {
  messageId: string;
  target: 'message' | 'bottom';
  unreadMessageId: string | null;
};

type LoadMessagesOptions = {
  scheduleInitial?: boolean;
  roomSnapshot?: ChatRoom | null;
};

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : fallback;
}

function getRoomTypeLabel(room: ChatRoom): string {
  if (room.roomType === 'direct') {
    return 'Личный чат';
  }

  if (room.roomType === 'group') {
    return 'Группа';
  }

  return '';
}

function highlightSearch(value: string, query: string): React.ReactNode {
  const needle = query.trim().toLocaleLowerCase('ru');
  if (!needle) return value;
  const lower = value.toLocaleLowerCase('ru');
  const parts: React.ReactNode[] = [];
  let start = 0;
  let match = lower.indexOf(needle);
  while (match >= 0) {
    parts.push(value.slice(start, match));
    parts.push(
      <mark key={match}>{value.slice(match, match + needle.length)}</mark>,
    );
    start = match + needle.length;
    match = lower.indexOf(needle, start);
  }
  parts.push(value.slice(start));
  return parts;
}

function getRoomDisplayTitle(room: ChatRoom): string {
  return room.displayTitle || room.title;
}

function isAtBottom(element: HTMLDivElement): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight < 96;
}

function getFirstUnreadMessageId(
  room: ChatRoom | null,
  messages: ChatMessage[],
  currentUserId: string | undefined,
): string | null {
  if (!room?.lastReadAt || room.unreadCount <= 0) {
    return null;
  }

  const lastReadAt = Date.parse(room.lastReadAt);

  if (!Number.isFinite(lastReadAt)) {
    return null;
  }

  return (
    messages.find((message) => {
      const createdAt = Date.parse(message.createdAt);
      const isOwnMessage =
        message.author !== null && message.author.id === currentUserId;

      return (
        Number.isFinite(createdAt) && createdAt > lastReadAt && !isOwnMessage
      );
    })?.id ?? null
  );
}

function getInitialScrollTarget(
  room: ChatRoom | null,
  messages: ChatMessage[],
  currentUserId: string | undefined,
): InitialScrollTarget | null {
  const latestMessage = messages.at(-1);

  if (!latestMessage) {
    return null;
  }

  const unreadMessageId = getFirstUnreadMessageId(
    room,
    messages,
    currentUserId,
  );

  if (unreadMessageId) {
    return {
      messageId: unreadMessageId,
      target: 'message',
      unreadMessageId,
    };
  }

  return {
    messageId: latestMessage.id,
    target: 'bottom',
    unreadMessageId: null,
  };
}

function getInitialScrollRunId(
  roomId: string,
  room: ChatRoom | null,
  messages: ChatMessage[],
  target: InitialScrollTarget,
): string {
  return [
    roomId,
    room?.lastReadAt ?? 'no-read-marker',
    room?.unreadCount ?? 0,
    target.target,
    target.messageId,
    messages.length,
    messages.at(-1)?.id ?? 'empty',
  ].join(':');
}


function ParticipantPicker({
  candidates,
  selectedIds,
  onChange,
  placeholder,
}: {
  candidates: SystemUserOption[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  placeholder: string;
}): React.JSX.Element {
  const [query, setQuery] = useState('');
  const selectedIdSet = new Set(selectedIds);
  const selectedUsers = candidates.filter((candidate) =>
    selectedIdSet.has(candidate.id),
  );
  const normalizedQuery = query.trim().toLocaleLowerCase('ru-RU');
  const filteredCandidates = candidates
    .filter((candidate) => candidate.isActive)
    .filter((candidate) => {
      if (!normalizedQuery) {
        return true;
      }

      return `${candidate.fullName} ${candidate.login}`
        .toLocaleLowerCase('ru-RU')
        .includes(normalizedQuery);
    })
    .slice(0, 50);
  const candidateNameCounts = new Map<string, number>();
  for (const candidate of candidates) {
    const name = getUserDisplayName(candidate);
    candidateNameCounts.set(name, (candidateNameCounts.get(name) ?? 0) + 1);
  }

  const removeUser = (userId: string): void => {
    onChange(selectedIds.filter((selectedId) => selectedId !== userId));
  };

  const addUser = (userId: string): void => {
    onChange(Array.from(new Set([...selectedIds, userId])));
    setQuery('');
  };

  return (
    <div className={styles.participantPicker} data-chat-part="participant-picker">
      <div className={styles.participantPickerChips}>
        {selectedUsers.length === 0
          ? null
          : selectedUsers.map((participant) => (
              <span key={participant.id} className={styles.identityChip}>
                <span>
                  <strong>{getUserDisplayName(participant)}</strong>
                  {getUserSecondaryLabel(participant) ? (
                    <small>{getUserSecondaryLabel(participant)}</small>
                  ) : null}
                </span>
                <Button
                  aria-label={`Убрать ${getUserDisplayName(participant)}`}
                  onClick={() => removeUser(participant.id)}
                >
                  <ChatIcon name="close" />
                </Button>
              </span>
            ))}
      </div>

      <div className={styles.searchField}>
        <ChatIcon name="search" />
        <input
          aria-label={placeholder}
          data-dialog-initial-focus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={placeholder}
        />
      </div>

      {filteredCandidates.length > 0 ? (
        <div className={styles.participantPickerOptions} data-chat-part="participant-options" aria-label="Доступные участники">
          {filteredCandidates.map((candidate) => (
            <Button
              key={candidate.id}
              aria-pressed={selectedIdSet.has(candidate.id)}
              onClick={() =>
                selectedIdSet.has(candidate.id)
                  ? removeUser(candidate.id)
                  : addUser(candidate.id)
              }
            >
              <UserAvatar fullName={getUserDisplayName(candidate)} />
              <span>
                <strong>{getUserDisplayName(candidate)}</strong>
                {getUserSecondaryLabel(candidate) ||
                (candidateNameCounts.get(getUserDisplayName(candidate)) ?? 0) >
                  1 ? (
                  <small>
                    {getUserSecondaryLabel(candidate) ?? `@${candidate.login}`}
                  </small>
                ) : null}
              </span>
              <span className={styles.selectionCheck} aria-hidden="true">
                {selectedIdSet.has(candidate.id) ? '✓' : ''}
              </span>
            </Button>
          ))}
        </div>
      ) : <p className={styles.hint} role="status">Никого не найдено. Попробуйте другое имя или логин.</p>}
      {filteredCandidates.length === 50 ? <small className={styles.hint} data-chat-part="picker-count">Показаны первые 50. Найдите нужного человека по имени или логину.</small> : null}
    </div>
  );
}

export default function ChatsPage(): React.JSX.Element {
  const searchParams = useSearchParams();
  const requestedRoomId = searchParams.get('roomId');
  const requestedRoomCode = searchParams.get('room');
  const handledRoomLink = useRef<string | null>(null);
  const setRoomLocation = useCallback((roomId: string | null): void => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('roomId') === roomId && !url.searchParams.has('room')) return;
    handledRoomLink.current = roomId ? `id:${roomId}` : null;
    url.searchParams.delete('room');
    if (roomId) url.searchParams.set('roomId', roomId);
    else url.searchParams.delete('roomId');
    window.history.replaceState(null, '', url);
  }, []);
  const { user } = useAuth();
  const { settings: wallpapers, changeWallpaper } = useChatWallpaper(user?.id);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const [wallpaperRoomId, setWallpaperRoomId] = useState<string>();
  const [roomAvatarId, setRoomAvatarId] = useState<string | null>(null);
  const accessRevision = useAccessRevision();
  const memberRenderSession = getAccessSessionGeneration();
  const memberRenderGeneration = getAccessGeneration();
  useOpenAccessRefresh(Boolean(user));
  const [roomsRevision, setRoomsRevision] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const [askReason, reasonDialog] = useReasonPrompt();
  const canManageChats = user?.capabilities?.canManageChats ?? false;
  const canCreateDirectChat = user?.capabilities?.canCreateDirectChat ?? false;
  const canCreateGroupChat = user?.capabilities?.canCreateGroupChat ?? false;
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [archivedRooms, setArchivedRooms] = useState<ChatRoom[]>([]);
  const [archivedRoomsRevision, setArchivedRoomsRevision] = useState<string | null>(null);
  const roomAccessRef = useRef({ rooms, archivedRooms, accessRevision, roomsRevision, archivedRoomsRevision });
  roomAccessRef.current = { rooms, archivedRooms, accessRevision, roomsRevision, archivedRoomsRevision };
  const canUseRoom = (roomId: string, permission: 'canSearch' | 'canReadReceipts' | 'canForwardToRoom' | 'canManage' | 'canManageMembers'): boolean => {
    const current = roomAccessRef.current;
    return current.roomsRevision === current.accessRevision &&
      current.rooms.some((room) => room.id === roomId && room.capabilities[permission]);
  };
  const searchableRoomIds = roomsRevision === accessRevision
    ? rooms.filter((room) => room.capabilities.canSearch).map((room) => `${room.id}:${room.historyClearedAt ?? ''}`).sort() : [];
  const searchScope = JSON.stringify([accessRevision, searchableRoomIds]);
  const canSearchChats = searchableRoomIds.length > 0;
  const canManageRoomMembers = roomsRevision === accessRevision && rooms.some((room) => room.capabilities.canManageMembers);
  const canRestoreArchivedRoom = (roomId: string): boolean => {
    const current = roomAccessRef.current;
    return current.archivedRoomsRevision === current.accessRevision &&
      current.archivedRooms.some((room) => room.id === roomId && room.capabilities.canUnhide === true);
  };
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [focusedMessage, setFocusedMessage] = useState<{ roomId: string; messageId: string } | null>(null);
  const [openMessageActionsId, setOpenMessageActionsId] = useState<
    string | null
  >(null);
  const messageMenuPoint = useRef<ContextPoint>();
  const [roomContext, setRoomContext] = useState<{ roomId: string; point?: ContextPoint } | null>(null);
  const [roomActionPending, setRoomActionPending] = useState(false);
  const roomLongPressed = useRef<string | null>(null);
  const [openReactionUsersId, setOpenReactionUsersId] = useState<string | null>(
    null,
  );
  const [isRoomMenuOpen, setIsRoomMenuOpen] = useState(false);
  const [explorer, setExplorer] = useState<'search' | 'media' | 'files' | null>(
    null,
  );
  const [groupDetailsStep, setGroupDetailsStep] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [forwardQuery, setForwardQuery] = useState('');
  const [participantsQuery, setParticipantsQuery] = useState('');
  const [participants, setParticipants] = useState<SystemUserOption[]>([]);
  const [newRoomMode, setNewRoomMode] = useState<'direct' | 'group'>('direct');
  const [directTargetUserId, setDirectTargetUserId] = useState('');
  const [newRoomTitle, setNewRoomTitle] = useState('');
  const [newRoomParticipantIds, setNewRoomParticipantIds] = useState<string[]>(
    [],
  );
  const [renameTitle, setRenameTitle] = useState('');
  const [addParticipantIds, setAddParticipantIds] = useState<string[]>([]);
  const roomDraftContextRef = useRef<{ id: string; title: string } | null>(null);
  const [memberActionPending, setMemberActionPending] = useState(false);
  const { draft, setText, setFiles, setReplyingTo, clearSentDraft } = useChatDraft(user ? `${user.id}:${memberRenderSession}` : null, activeRoomId);
  const { text, files } = draft;
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [forwardingMessage, setForwardingMessage] =
    useState<(ChatMessage & { fromMedia?: boolean }) | null>(null);
  const [forwardTargetRoomId, setForwardTargetRoomId] = useState('');
  const [isForwarding, setIsForwarding] = useState(false);
  const forwardInFlight = useRef(false);
  const [isLoadingRooms, setIsLoadingRooms] = useState(true);
  const [isLoadingArchivedRooms, setIsLoadingArchivedRooms] = useState(false);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [hasNewerMessages, setHasNewerMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const sendInFlight = useRef(false);
  const uploadBatch = useRef<{
    roomId: string;
    entries: { file: File; id: string; abort: AbortController; discarded: boolean }[];
    abandoned: boolean;
    publishing: boolean;
  } | null>(null);
  const [attachmentProgress, setAttachmentProgress] = useState<Map<File, number | null>>(new Map());
  const [publishingAttachments, setPublishingAttachments] = useState(false);

  useEffect(() => () => {
    const batch = uploadBatch.current;
    if (!batch || batch.roomId !== activeRoomId || batch.publishing) return;
    batch.abandoned = true;
    for (const entry of batch.entries) entry.abort.abort();
  }, [activeRoomId, accessRevision, memberRenderSession]);
  const [isCreateRoomOpen, setIsCreateRoomOpen] = useState(false);
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const createPendingRef = useRef(false);
  const [isRoomSettingsOpen, setIsRoomSettingsOpen] = useState(false);
  const [isParticipantsPanelOpen, setIsParticipantsPanelOpen] = useState(false);
  const [lastInfoTab, setLastInfoTab] = useState<ChatInfoTab>('members');
  const [isAddParticipantsOpen, setIsAddParticipantsOpen] = useState(false);
  const [isMembershipManagementOpen, setIsMembershipManagementOpen] = useState(false);
  const canManageAllRoomMembers = (user?.roleCodes ?? (user?.roleCode ? [user.roleCode] : [])).some(role => ['founder', 'deputy_founder', 'director', 'corporate_director'].includes(role));
  const [isRoomListOpen, setIsRoomListOpen] = useState(true);
  const [isArchiveOpen, setIsArchiveOpen] = useState(false);
  const [hasNewMessagesBelow, setHasNewMessagesBelow] = useState(false);
  const [initialUnreadMessageId, setInitialUnreadMessageId] = useState<
    string | null
  >(null);
  const [roomParticipants, setRoomParticipants] = useState<
    ChatRoomParticipant[]
  >([]);
  const [isLoadingParticipants, setIsLoadingParticipants] = useState(false);
  const [participantsError, setParticipantsError] = useState<string | null>(null);
  const memberActionLock = useRef(false);
  const participantRequestSequence = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [storedSearchResults, setSearchResults] = useState<ChatSearchResponse>({
    rooms: [],
    messages: [],
  });
  const [searchResultsScope, setSearchResultsScope] = useState<string | null>(null);
  const searchResults = searchResultsScope === searchScope ? storedSearchResults : { rooms: [], messages: [] };
  const [isSearching, setIsSearching] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const messageListRef = useRef<HTMLDivElement | null>(null);
  const bottomSentinelRef = useRef<HTMLDivElement | null>(null);
  const composerFormRef = useRef<HTMLFormElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const fileDragDepthRef = useRef(0);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent): void => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        !activeRoomId ||
        document.querySelector('dialog[open]')
      )
        return;
      if (event.key.toLowerCase() === 'f') {
        if (memberActionLock.current || !canUseRoom(activeRoomId, 'canSearch')) return;
        event.preventDefault();
        setIsParticipantsPanelOpen(false);
        setExplorer('search');
        document
          .querySelector<HTMLInputElement>(
            '[aria-label="Поиск сообщений в этом чате"]',
          )
          ?.focus();
      } else if (
        event.shiftKey &&
        event.key.toLowerCase() === 'u' &&
        rooms.find((room) => room.id === activeRoomId)?.capabilities.canWrite
      ) {
        event.preventDefault();
        attachmentInputRef.current?.click();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [activeRoomId, rooms, accessRevision, roomsRevision]);
  const pendingScrollToBottomRef = useRef(false);
  const activeRoomIdRef = useRef<string | null>(null);
  const lastMarkedReadMessageIdRef = useRef<string | null>(null);
  const initialScrollRunIdRef = useRef<string | null>(null);
  const scheduledInitialScrollRunIdRef = useRef<string | null>(null);
  const initialScrollTimeoutsRef = useRef<number[]>([]);
  const openingRoomSnapshotRef = useRef<ChatRoom | null>(null);
  const isInitialScrollPendingRef = useRef(false);
  const isLoadingOlderMessagesRef = useRef(false);
  const isLatestWindowRef = useRef(true);
  const pendingSearchMessageRef = useRef<{
    roomId: string;
    messageId: string;
  } | null>(null);
  const highlightTimeoutRef = useRef<number | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const realtimeMessageRequestsRef = useRef(
    new Map<string, Promise<ChatMessage>>(),
  );
  const realtimeRefreshPromiseRef = useRef<Promise<void> | null>(null);
  const messageLongPressTimerRef = useRef<number | null>(null);
  const reactionTouch = useRef<ReactionTouch | null>(null);
  const lastReactionTap = useRef<ReactionTouch | null>(null);
  const pendingHearts = useRef(new Set<string>());

  // A completed request owns only the room and private form that started it.
  // Replacing a token also fences A→B→A and close/reopen transitions.
  const chatOperationRef = useRef({ roomId: activeRoomId, accessRevision });
  if (chatOperationRef.current.roomId !== activeRoomId || chatOperationRef.current.accessRevision !== accessRevision) {
    chatOperationRef.current = { roomId: activeRoomId, accessRevision };
  }
  const captureChatOperation = (): typeof chatOperationRef.current => chatOperationRef.current;
  const isCurrentChatOperation = (operation: ReturnType<typeof captureChatOperation>): boolean =>
    chatOperationRef.current === operation;

  const historyRequestRef = useRef<object | null>(null);
  const beginHistoryRequest = (roomId: string): (() => boolean) => {
    const operation = captureChatOperation();
    const generation = getAccessGeneration();
    const request = {};
    historyRequestRef.current = request;
    isLoadingOlderMessagesRef.current = false;
    setIsLoadingOlderMessages(false);
    setIsLoadingMessages(true);
    return () => operation.roomId === roomId && isCurrentChatOperation(operation) &&
      historyRequestRef.current === request && isAccessGenerationCurrent(generation);
  };

  const createIntentKey = JSON.stringify([isCreateRoomOpen, newRoomMode, directTargetUserId, newRoomTitle, newRoomParticipantIds]);
  const createIntentRef = useRef({ key: createIntentKey });
  if (createIntentRef.current.key !== createIntentKey) createIntentRef.current = { key: createIntentKey };
  const renameIntentKey = JSON.stringify([isRoomSettingsOpen, renameTitle]);
  const renameIntentRef = useRef({ key: renameIntentKey });
  if (renameIntentRef.current.key !== renameIntentKey) renameIntentRef.current = { key: renameIntentKey };
  const membersIntentKey = JSON.stringify([isParticipantsPanelOpen, addParticipantIds]);
  const membersIntentRef = useRef({ key: membersIntentKey });
  if (membersIntentRef.current.key !== membersIntentKey) membersIntentRef.current = { key: membersIntentKey };
  const editIntentKey = JSON.stringify([editingMessageId, editingText]);
  const editIntentRef = useRef({ key: editIntentKey });
  if (editIntentRef.current.key !== editIntentKey) editIntentRef.current = { key: editIntentKey };
  const forwardIntentKey = JSON.stringify([forwardingMessage?.id, forwardTargetRoomId, forwardQuery]);
  const forwardIntentRef = useRef({ key: forwardIntentKey });
  if (forwardIntentRef.current.key !== forwardIntentKey) forwardIntentRef.current = { key: forwardIntentKey };


  useEffect(() => {
    const textarea = composerTextareaRef.current;
    if (!textarea) return;

    textarea.style.height = '42px';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 128)}px`;
  }, [text]);

  const clearMessageLongPressTimer = (): void => {
    if (messageLongPressTimerRef.current !== null) {
      window.clearTimeout(messageLongPressTimerRef.current);
      messageLongPressTimerRef.current = null;
    }
  };

  useEffect(() => {
    const closeMenus = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        setOpenMessageActionsId(null);
        setRoomContext(null);
        setOpenReactionUsersId(null);
        setIsRoomMenuOpen(false);
      }
    };
    const closeMenusOutside = (event: PointerEvent): void => {
      const target = event.target;
      if (
        target instanceof Element &&
        !target.closest(
          '.chat-message-menu, [data-chat-message-popover], .chat-message__more, .chat-reaction-chip, .chat-room-menu, .chat-room-menu__trigger',
        )
      ) {
        setOpenMessageActionsId(null);
        setRoomContext(null);
        setOpenReactionUsersId(null);
        setIsRoomMenuOpen(false);
      }
    };

    window.addEventListener('keydown', closeMenus);
    window.addEventListener('pointerdown', closeMenusOutside);
    return () => {
      window.removeEventListener('keydown', closeMenus);
      window.removeEventListener('pointerdown', closeMenusOutside);
      clearMessageLongPressTimer();
    };
  }, []);

  const activeRoom = useMemo(
    () => rooms.find((room) => room.id === activeRoomId) ?? null,
    [rooms, activeRoomId],
  );
  const mentions = useChatMentions(activeRoom?.capabilities.canWrite && roomsRevision === accessRevision ? activeRoom.id : null,
    accessRevision, user?.id, text, setText);
  const contextRoom = roomContext ? rooms.find(room => room.id === roomContext.roomId) : undefined;
  const wallpaperRoom = wallpaperRoomId ? rooms.find(room => room.id === wallpaperRoomId) : undefined;
  const openWallpaper = (roomId?: string): void => {
    setRoomContext(null);
    setWallpaperRoomId(roomId);
    setWallpaperOpen(true);
  };
  const clearedAt = activeRoom?.historyClearedAt ?? null;
  const replyingTo = draft.replyingTo && (!clearedAt || draft.replyingTo.createdAt > clearedAt) ? draft.replyingTo : null;
  const historyView = useMemo(() => messages.filter(message =>
    message.chatRoomId === activeRoomId && (!clearedAt || message.createdAt > clearedAt),
  ), [activeRoomId, clearedAt, messages]);
  const visibleMessagesById = useMemo(
    () => new Map(historyView.map(message => [message.id, message] as const)),
    [historyView],
  );
  const previousHistory = useRef<{ roomId: string | null; clearedAt: string | null }>({ roomId: null, clearedAt: null });
  useEffect(() => {
    const previous = previousHistory.current;
    previousHistory.current = { roomId: activeRoomId, clearedAt };
    if (!clearedAt || previous.roomId !== activeRoomId || previous.clearedAt === clearedAt) return;
    setMessages(current => current.filter(message => message.createdAt > clearedAt));
    setReplyingTo(current => current && current.createdAt > clearedAt ? current : null);
    setForwardingMessage(current => current && current.createdAt > clearedAt ? current : null);
    setOpenMessageActionsId(null);
    setHasOlderMessages(false);
    setInitialUnreadMessageId(null);
  }, [activeRoomId, clearedAt]);

  const latestMessageId = historyView.at(-1)?.id ?? null;
  const menuMessages = useMemo(() => historyView.filter(canOpenMessageMenu), [historyView]);
  const tabStopMessageId = focusedMessage?.roomId === activeRoomId && menuMessages.some(message => message.id === focusedMessage?.messageId)
    ? focusedMessage?.messageId : menuMessages.at(-1)?.id;

  useEffect(() => {
    messagesRef.current = historyView;
  }, [historyView]);

  const clearInitialScrollTimers = useCallback((): void => {
    for (const timeoutId of initialScrollTimeoutsRef.current) {
      window.clearTimeout(timeoutId);
    }

    initialScrollTimeoutsRef.current = [];
    scheduledInitialScrollRunIdRef.current = null;
  }, []);

  const forceScrollMessagesToBottom = useCallback((): boolean => {
    const container = messageListRef.current;

    if (!container) {
      return false;
    }

    container.scrollTop = container.scrollHeight;
    setHasNewMessagesBelow(false);

    return true;
  }, []);

  const scrollMessagesToBottom = useCallback(
    (behavior: ScrollBehavior = 'auto'): void => {
      const container = messageListRef.current;

      if (!container) {
        return;
      }

      if (behavior === 'auto') {
        forceScrollMessagesToBottom();
        return;
      }

      container.scrollTo({
        top: container.scrollHeight,
        behavior,
      });
      setHasNewMessagesBelow(false);
    },
    [forceScrollMessagesToBottom],
  );

  const scrollToMessage = useCallback((messageId: string): boolean => {
    const container = messageListRef.current;

    if (!container) {
      return false;
    }

    const targetElement = Array.from(
      container.querySelectorAll<HTMLElement>('[data-message-id]'),
    ).find((element) => element.dataset.messageId === messageId);

    if (!targetElement) {
      return false;
    }

    targetElement.scrollIntoView({
      block: 'start',
      behavior: 'auto',
    });
    setHasNewMessagesBelow(false);

    return true;
  }, []);

  const scheduleInitialScroll = useCallback(
    (target: InitialScrollTarget, runId: string): void => {
      if (initialScrollRunIdRef.current === runId) {
        return;
      }

      clearInitialScrollTimers();
      isInitialScrollPendingRef.current = true;
      scheduledInitialScrollRunIdRef.current = runId;
      let isDone = false;

      if (target.target === 'bottom') {
        const runBottomCorrection = (isFinalAttempt: boolean): void => {
          if (isDone || scheduledInitialScrollRunIdRef.current !== runId) {
            return;
          }

          forceScrollMessagesToBottom();

          if (isFinalAttempt) {
            isDone = true;
            initialScrollRunIdRef.current = runId;
            isInitialScrollPendingRef.current = false;
            scheduledInitialScrollRunIdRef.current = null;
            initialScrollTimeoutsRef.current = [];
          }
        };

        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            runBottomCorrection(false);
          });
        });

        for (const delayMs of [60, 160]) {
          const timeoutId = window.setTimeout(() => {
            runBottomCorrection(false);
          }, delayMs);
          initialScrollTimeoutsRef.current.push(timeoutId);
        }

        const finalTimeoutId = window.setTimeout(() => {
          runBottomCorrection(true);
        }, 320);
        initialScrollTimeoutsRef.current.push(finalTimeoutId);
        return;
      }

      const finishMessageAttempts = (): void => {
        initialScrollRunIdRef.current = runId;
        isInitialScrollPendingRef.current = false;
        scheduledInitialScrollRunIdRef.current = null;
        clearInitialScrollTimers();
      };

      const attemptMessageScroll = (isFinalAttempt: boolean): void => {
        if (isDone || scheduledInitialScrollRunIdRef.current !== runId) {
          return;
        }

        if (scrollToMessage(target.messageId) || isFinalAttempt) {
          isDone = true;
          finishMessageAttempts();
          return;
        }
      };

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          attemptMessageScroll(false);
        });
      });

      for (const delayMs of [60, 160]) {
        const timeoutId = window.setTimeout(() => {
          attemptMessageScroll(false);
        }, delayMs);
        initialScrollTimeoutsRef.current.push(timeoutId);
      }

      const finalTimeoutId = window.setTimeout(() => {
        attemptMessageScroll(true);
      }, 320);
      initialScrollTimeoutsRef.current.push(finalTimeoutId);
    },
    [clearInitialScrollTimers, forceScrollMessagesToBottom, scrollToMessage],
  );

  const loadRooms = async (): Promise<ChatRoom[]> => {
    const revision = roomAccessRef.current.accessRevision;
    const nextRooms = await listChatRooms({ view: 'active' });
    if (roomAccessRef.current.accessRevision !== revision) return [];
    setRooms(nextRooms);
    setRoomsRevision(revision);

    return nextRooms;
  };

  const loadArchivedRooms = async (): Promise<ChatRoom[]> => {
    const revision = roomAccessRef.current.accessRevision;
    setIsLoadingArchivedRooms(true);

    try {
      const nextRooms = await listChatRooms({ view: 'archived' });
      if (roomAccessRef.current.accessRevision !== revision) return [];
      setArchivedRooms(nextRooms);
      setArchivedRoomsRevision(revision);
      return nextRooms;
    } finally {
      setIsLoadingArchivedRooms(false);
    }
  };

  const refreshRoomLists = async (): Promise<ChatRoom[]> => {
    const [nextRooms] = await Promise.all([loadRooms(), loadArchivedRooms()]);

    return nextRooms;
  };

  const loadMessages = async (
    roomId: string,
    options: LoadMessagesOptions = {},
  ): Promise<void> => {
    const isCurrent = beginHistoryRequest(roomId);

    try {
      const roomSnapshot =
        options.roomSnapshot ?? openingRoomSnapshotRef.current;
      const unreadWindow =
        options.scheduleInitial && (roomSnapshot?.unreadCount ?? 0) > 0
          ? await listUnreadChatMessages(roomId)
          : null;
      const nextMessages = unreadWindow
        ? unreadWindow.messages
        : await listChatMessages(roomId, { limit: 50 });
      if (!isCurrent()) return;
      setMessages(nextMessages);
      setHasOlderMessages(unreadWindow?.hasOlder ?? nextMessages.length === 50);
      setHasNewerMessages(unreadWindow?.hasNewer ?? false);
      isLatestWindowRef.current = unreadWindow?.isLatestWindow ?? true;

      if (options?.scheduleInitial) {
        const target = unreadWindow?.unreadMessageId
          ? {
              messageId: unreadWindow.unreadMessageId,
              target: 'message' as const,
              unreadMessageId: unreadWindow.unreadMessageId,
            }
          : getInitialScrollTarget(roomSnapshot, nextMessages, user?.id);

        setInitialUnreadMessageId(target?.unreadMessageId ?? null);

        if (target) {
          scheduleInitialScroll(
            target,
            getInitialScrollRunId(roomId, roomSnapshot, nextMessages, target),
          );
        } else {
          initialScrollRunIdRef.current = `${roomId}:empty`;
          isInitialScrollPendingRef.current = false;
        }
      }

      const latestLoadedMessageId = nextMessages.at(-1)?.id;
      if (isLatestWindowRef.current && latestLoadedMessageId) scheduleMarkLatestMessageRead(roomId, latestLoadedMessageId, isCurrent);
    } catch (loadError) {
      if (!isCurrent()) return;
      setError(getErrorMessage(loadError, 'Не удалось загрузить сообщения.'));
      setMessages([]);
      isInitialScrollPendingRef.current = false;
    } finally {
      if (isCurrent()) setIsLoadingMessages(false);
    }
  };

  const loadSearchMessageWindow = async (
    roomId: string,
    messageId: string,
    openingRoom = false,
  ): Promise<void> => {
    const isCurrent = beginHistoryRequest(roomId);

    try {
      const windowResult = await listChatMessagesAround(roomId, messageId);

      if (!isCurrent()) return;

      setMessages(windowResult.messages);
      setHasOlderMessages(windowResult.hasOlder);
      setHasNewerMessages(windowResult.hasNewer);
      isLatestWindowRef.current = windowResult.isLatestWindow;
      setInitialUnreadMessageId(null);
      const anchorMessageId = windowResult.anchorMessageId ?? messageId;
      scheduleInitialScroll(
        {
          messageId: anchorMessageId,
          target: 'message',
          unreadMessageId: null,
        },
        `${roomId}:search:${anchorMessageId}:${windowResult.messages.length}`,
      );
      setHighlightedMessageId(anchorMessageId);

      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }

      highlightTimeoutRef.current = window.setTimeout(() => {
        setHighlightedMessageId(null);
        highlightTimeoutRef.current = null;
      }, 3000);
    } catch (loadError) {
      if (!isCurrent()) return;
      setError(getErrorMessage(loadError, 'Не удалось открыть найденное сообщение.'));
      if (openingRoom) {
        setMessages([]);
        isInitialScrollPendingRef.current = false;
      }
    } finally {
      if (isCurrent()) setIsLoadingMessages(false);
    }
  };

  const loadLatestMessages = async (): Promise<void> => {
    const roomId = activeRoomIdRef.current;

    if (!roomId) {
      return;
    }

    const isCurrent = beginHistoryRequest(roomId);
    setError(null);

    try {
      const latestMessages = await listChatMessages(roomId, { limit: 50 });
      if (!isCurrent()) return;
      setMessages(latestMessages);
      setHasOlderMessages(latestMessages.length === 50);
      setHasNewerMessages(false);
      isLatestWindowRef.current = true;
      setHighlightedMessageId(null);
      setInitialUnreadMessageId(null);
      pendingScrollToBottomRef.current = true;
    } catch (loadError) {
      if (isCurrent()) setError(
        getErrorMessage(loadError, 'Не удалось загрузить последние сообщения.'),
      );
    } finally {
      if (isCurrent()) setIsLoadingMessages(false);
    }
  };

  const refreshActiveMessageWindow = (): Promise<void> => {
    if (realtimeRefreshPromiseRef.current) {
      return realtimeRefreshPromiseRef.current;
    }

    const roomId = activeRoomIdRef.current;

    if (!roomId) {
      return Promise.resolve();
    }

    const operation = captureChatOperation();
    const windowRequest = historyRequestRef.current;
    const generation = getAccessGeneration();
    const isCurrent = (): boolean => operation.roomId === roomId && isCurrentChatOperation(operation) &&
      windowRequest === historyRequestRef.current && isAccessGenerationCurrent(generation);

    const refreshPromise = (async (): Promise<void> => {
      const currentMessages = messagesRef.current;

      if (isLatestWindowRef.current) {
        const nextMessages = await listChatMessages(roomId, { limit: 50 });

        if (!isCurrent()) {
          return;
        }

        setMessages(nextMessages);
        setHasOlderMessages(nextMessages.length === 50);
        setHasNewerMessages(false);
        return;
      }

      const anchorMessage =
        currentMessages[Math.floor(currentMessages.length / 2)];

      if (!anchorMessage) {
        return;
      }

      const nextWindow = await listChatMessagesAround(roomId, anchorMessage.id);

      if (!isCurrent()) {
        return;
      }

      setMessages(nextWindow.messages);
      setHasOlderMessages(nextWindow.hasOlder);
      setHasNewerMessages(nextWindow.hasNewer);
      isLatestWindowRef.current = nextWindow.isLatestWindow;
    })().finally(() => {
      realtimeRefreshPromiseRef.current = null;
    });

    realtimeRefreshPromiseRef.current = refreshPromise;
    return refreshPromise;
  };

  const loadRealtimeMessage = (messageId: string): Promise<ChatMessage> => {
    const existingRequest = realtimeMessageRequestsRef.current.get(messageId);

    if (existingRequest) {
      return existingRequest;
    }

    const request = getChatMessageWithRetry(messageId).finally(() => {
      realtimeMessageRequestsRef.current.delete(messageId);
    });
    realtimeMessageRequestsRef.current.set(messageId, request);
    return request;
  };

  const loadOlderMessages = async (): Promise<void> => {
    const roomId = activeRoomIdRef.current;
    const firstMessageId = historyView.at(0)?.id;
    const container = messageListRef.current;

    if (
      !roomId ||
      !firstMessageId ||
      !container ||
      isLoadingMessages ||
      isLoadingOlderMessagesRef.current ||
      !hasOlderMessages
    ) {
      return;
    }

    const operation = captureChatOperation();
    const windowRequest = historyRequestRef.current;
    const generation = getAccessGeneration();
    const isCurrent = (): boolean => isCurrentChatOperation(operation) && windowRequest === historyRequestRef.current && isAccessGenerationCurrent(generation);
    const previousScrollHeight = container.scrollHeight;
    const previousScrollTop = container.scrollTop;
    isLoadingOlderMessagesRef.current = true;
    setIsLoadingOlderMessages(true);

    try {
      const olderMessages = await listChatMessages(roomId, {
        before: firstMessageId,
        limit: 50,
      });

      if (!isCurrent()) {
        return;
      }

      setHasOlderMessages(olderMessages.length === 50);
      setMessages((current) => {
        const currentIds = new Set(current.map((message) => message.id));
        return [
          ...olderMessages.filter((message) => !currentIds.has(message.id)),
          ...current,
        ];
      });
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const currentContainer = messageListRef.current;

          if (currentContainer && isCurrent()) {
            currentContainer.scrollTop =
              previousScrollTop +
              (currentContainer.scrollHeight - previousScrollHeight);
          }
        });
      });
    } catch (loadError) {
      if (isCurrent()) setError(
        getErrorMessage(
          loadError,
          'Не удалось загрузить предыдущие сообщения.',
        ),
      );
    } finally {
      if (isCurrent()) {
        isLoadingOlderMessagesRef.current = false;
        setIsLoadingOlderMessages(false);
      }
    }
  };

  const markRoomRead = async (
    roomId: string,
    messageId: string,
  ): Promise<void> => {
    if (activeRoomIdRef.current !== roomId || !canUseRoom(roomId, 'canReadReceipts')) {
      return;
    }

    if (lastMarkedReadMessageIdRef.current === messageId) {
      return;
    }

    const operation = captureChatOperation();
    const revision = roomAccessRef.current.accessRevision;
    const updatedRoom = await markChatRoomRead(roomId, {
      lastReadMessageId: messageId,
    });
    if (roomAccessRef.current.accessRevision !== revision || !canUseRoom(roomId, 'canReadReceipts')) return;

    if (isCurrentChatOperation(operation)) {
      lastMarkedReadMessageIdRef.current = messageId;
      setInitialUnreadMessageId(null);
    }

    setRooms((current) =>
      current.map((room) => (room.id === updatedRoom.id ? updatedRoom : room)),
    );

    setArchivedRooms((current) =>
      current.map((room) => (room.id === updatedRoom.id ? updatedRoom : room)),
    );
  };

  const scheduleMarkLatestMessageRead = (
    roomId: string,
    messageId: string,
    isCurrent: () => boolean,
  ): void => {
    const tryMarkRead = (attempt = 0): void => {
      if (!isCurrent() || activeRoomIdRef.current !== roomId) {
        return;
      }

      if (lastMarkedReadMessageIdRef.current === messageId) {
        return;
      }

      const container = messageListRef.current;

      if (!container) {
        return;
      }

      if (isInitialScrollPendingRef.current && attempt < 8) {
        window.setTimeout(() => tryMarkRead(attempt + 1), 80);
        return;
      }

      if (!isAtBottom(container)) {
        return;
      }

      void markRoomRead(roomId, messageId).catch(() => undefined);
    };

    window.setTimeout(() => tryMarkRead(), 360);
  };

  const resetActiveChatSelection = (): void => {
    clearInitialScrollTimers();

    openingRoomSnapshotRef.current = null;
    initialScrollRunIdRef.current = null;
    scheduledInitialScrollRunIdRef.current = null;
    lastMarkedReadMessageIdRef.current = null;
    activeRoomIdRef.current = null;
    isInitialScrollPendingRef.current = false;
    pendingScrollToBottomRef.current = false;

    setActiveRoomId(null);
    setIsRoomListOpen(true);
    setMessages([]);
    setIsLoadingMessages(false);
    setInitialUnreadMessageId(null);
    setHasNewMessagesBelow(false);
    setHasOlderMessages(false);
    isLoadingOlderMessagesRef.current = false;
    setIsLoadingOlderMessages(false);
    setRoomParticipants([]);
    setForwardingMessage(null);
    setForwardTargetRoomId('');
    setIsRoomSettingsOpen(false);
    setIsParticipantsPanelOpen(false);
    setExplorer(null);
    setLastInfoTab('members');
    setIsAddParticipantsOpen(false);
    setParticipantsQuery('');
  };

  const membershipSnapshotCurrent = (): boolean => memberRenderSession === getAccessSessionGeneration() && isAccessGenerationCurrent(memberRenderGeneration);

  const loadRoomParticipants = useCallback(async (roomId: string): Promise<void> => {
    const operation = chatOperationRef.current;
    if (operation.roomId !== roomId) return;
    const request = ++participantRequestSequence.current;
    const ownsOperation = (): boolean => chatOperationRef.current === operation && participantRequestSequence.current === request;
    const ownsPayload = (): boolean => ownsOperation() && memberRenderSession === getAccessSessionGeneration() && isAccessGenerationCurrent(memberRenderGeneration);
    if (!ownsPayload()) {
      setRoomParticipants([]); setIsLoadingParticipants(false);
      setParticipantsError('Доступ обновляется. Обновите список участников.');
      return;
    }
    setIsLoadingParticipants(true); setParticipantsError(null); setRoomParticipants([]);
    try {
      const nextParticipants = await listChatRoomParticipants(roomId);
      if (ownsPayload()) setRoomParticipants(nextParticipants);
      else if (ownsOperation()) setParticipantsError('Доступ обновился. Обновите список участников.');
    } catch (caught) {
      if (ownsPayload()) setParticipantsError(getErrorMessage(caught, 'Не удалось загрузить участников.'));
      else if (ownsOperation()) setParticipantsError('Доступ обновился. Обновите список участников.');
    } finally {
      // Loading ownership is not permission to accept the payload. Invalidation
      // must stop this request's spinner without ending a newer request's load.
      if (ownsOperation()) setIsLoadingParticipants(false);
    }
  }, [memberRenderSession, memberRenderGeneration]);

  useEffect(() => {
    if (isParticipantsPanelOpen && activeRoomId) void loadRoomParticipants(activeRoomId);
  }, [isParticipantsPanelOpen, activeRoomId, accessRevision, loadRoomParticipants]);

  useEffect(() => {
    let active = true;
    setIsLoadingRooms(true);
    setError(null);
    setMessages([]);
    setRoomParticipants([]);
    setArchivedRooms([]);
    setArchivedRoomsRevision(null);

    void refreshRoomLists()
      .catch((loadError) => {
        if (!active) return;
        setError(getErrorMessage(loadError, 'Не удалось загрузить чаты.'));
        setRooms([]);
        setArchivedRooms([]);
      })
      .finally(() => { if (active) setIsLoadingRooms(false); });
    return () => { active = false; };
  }, [accessRevision]);

  useEffect(() => () => clearInitialScrollTimers(), [clearInitialScrollTimers]);

  useEffect(
    () => () => {
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!canManageChats && !canCreateDirectChat && !canCreateGroupChat && !canManageRoomMembers) {
      setParticipants([]);
      return;
    }

    let active = true;
    void listChatParticipantCandidates()
      .then((items) => { if (active) setParticipants(items); })
      .catch(() => { if (active) setParticipants([]); });
    return () => { active = false; };
  }, [canManageChats, canCreateDirectChat, canCreateGroupChat, canManageRoomMembers, accessRevision]);

  useEffect(() => {
    if (!activeRoomId) {
      resetActiveChatSelection();
      return;
    }

    setError(null);
    activeRoomIdRef.current = activeRoomId;
    lastMarkedReadMessageIdRef.current = null;
    clearInitialScrollTimers();
    initialScrollRunIdRef.current = null;
    isInitialScrollPendingRef.current = false;
    pendingScrollToBottomRef.current = false;
    setInitialUnreadMessageId(null);
    setHasNewMessagesBelow(false);
    setHasNewerMessages(false);
    isLatestWindowRef.current = false;
    setIsRoomSettingsOpen(false);
    setIsParticipantsPanelOpen(false);
    setExplorer(null);
    setLastInfoTab('members');
    setIsAddParticipantsOpen(false);
    setParticipantsQuery('');
    setRoomParticipants([]);
    const roomSnapshot =
      openingRoomSnapshotRef.current?.id === activeRoomId
        ? openingRoomSnapshotRef.current
        : (rooms.find((room) => room.id === activeRoomId) ?? null);

    openingRoomSnapshotRef.current = roomSnapshot;

    const pendingSearchMessage = pendingSearchMessageRef.current;

    if (pendingSearchMessage?.roomId === activeRoomId) {
      pendingSearchMessageRef.current = null;
      void loadSearchMessageWindow(
        activeRoomId,
        pendingSearchMessage.messageId,
        true,
      );
      return;
    }

    void loadMessages(activeRoomId, {
      scheduleInitial: true,
      roomSnapshot,
    });
  }, [activeRoomId, clearInitialScrollTimers, accessRevision]);

  useEffect(() => {
    // A current-permission reload temporarily removes the DTO. Keep private
    // intent for the same room; the existing read boundary conceals its form.
    if (!activeRoom) return;
    const previous = roomDraftContextRef.current;
    roomDraftContextRef.current = { id: activeRoom.id, title: activeRoom.title };
    if (previous?.id === activeRoom.id) {
      setRenameTitle((current) => current === previous.title ? activeRoom.title : current);
      return;
    }
    setRenameTitle(activeRoom.title);
    setAddParticipantIds([]);
  }, [activeRoom]);

  useEffect(() => {
    const query = searchQuery.trim();

    if (query.length < 2 || !canSearchChats) {
      setSearchResults({ rooms: [], messages: [] });
      setIsSearching(false);
      return;
    }

    let isCancelled = false;
    setSearchResults({ rooms: [], messages: [] });
    setIsSearching(true);
    const timeoutId = window.setTimeout(() => {
      const current = roomAccessRef.current;
      if (current.roomsRevision !== current.accessRevision || !current.rooms.some((room) => room.capabilities.canSearch)) return;
      void searchChats(query)
        .then((results) => {
          if (!isCancelled) {
            setSearchResults(results);
            setSearchResultsScope(searchScope);
          }
        })
        .catch((searchError) => {
          if (!isCancelled) {
            setError(
              getErrorMessage(searchError, 'Не удалось выполнить поиск.'),
            );
          }
        })
        .finally(() => {
          if (!isCancelled) {
            setIsSearching(false);
          }
        });
    }, 250);

    return () => {
      isCancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [searchQuery, searchScope, canSearchChats]);

  useEffect(() => {
    if (!pendingScrollToBottomRef.current) {
      return;
    }

    pendingScrollToBottomRef.current = false;
    scrollMessagesToBottom('auto');
  }, [activeRoomId, messages.length]);

  useEffect(() => {
    const root = messageListRef.current;
    const sentinel = bottomSentinelRef.current;

    if (!root || !sentinel || !activeRoomId || !latestMessageId || !activeRoom?.capabilities.canReadReceipts || roomsRevision !== accessRevision) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const isBottomVisible = entries.some((entry) => entry.isIntersecting);

        if (!isBottomVisible) {
          return;
        }

        if (isInitialScrollPendingRef.current || !isLatestWindowRef.current) {
          return;
        }

        setHasNewMessagesBelow(false);
        void markRoomRead(activeRoomId, latestMessageId).catch(() => undefined);
      },
      {
        root,
        threshold: 0.9,
      },
    );

    observer.observe(sentinel);

    return () => {
      observer.disconnect();
    };
  }, [activeRoomId, latestMessageId, activeRoom?.capabilities.canReadReceipts, roomsRevision, accessRevision]);

  useEffect(() => {
    const socket = new WebSocket(buildChatRealtimeUrl());

    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as RealtimePayload;

        if (!payload.type?.startsWith('chat.')) {
          return;
        }

        if (
          payload.type === 'chat.room_updated' ||
          payload.type === 'chat.room_created' ||
          payload.type === 'chat.room_unhidden'
        ) {
          void refreshRoomLists().catch(() => undefined);
          return;
        }

        if (
          payload.type === 'chat.room_hidden' ||
          payload.type === 'chat.room_left' ||
          payload.type === 'chat.room_closed'
        ) {
          void refreshRoomLists()
            .then((nextRooms) => {
              if (
                payload.roomId === activeRoomIdRef.current &&
                !nextRooms.some((room) => room.id === payload.roomId)
              ) {
                resetActiveChatSelection();
              }
            })
            .catch(() => undefined);
          return;
        }

        if (
          payload.type === 'chat.message_created' ||
          payload.type === 'chat.message_updated'
        ) {
          void refreshRoomLists().catch(() => undefined);
        }

        if (payload.roomId && payload.roomId === activeRoomIdRef.current) {
          const isMessageCreated = payload.type === 'chat.message_created';
          const isMessageUpdated = payload.type === 'chat.message_updated';

          const messageId = getRealtimeMessageId(payload.payload);

          if ((isMessageCreated || isMessageUpdated) && messageId) {
            void loadRealtimeMessage(messageId)
              .then((incomingMessage) => {
                if (payload.roomId !== activeRoomIdRef.current) {
                  return;
                }

                if (isMessageCreated && !isLatestWindowRef.current) {
                  setHasNewerMessages(true);
                  setHasNewMessagesBelow(true);
                  return;
                }

                if (isMessageCreated) {
                  const shouldStickToBottom = messageListRef.current
                    ? isAtBottom(messageListRef.current)
                    : true;

                  pendingScrollToBottomRef.current = shouldStickToBottom;
                  setHasNewMessagesBelow(!shouldStickToBottom);
                }

                setMessages((current) => {
                  const exists = current.some(
                    (message) => message.id === incomingMessage.id,
                  );

                  if (isMessageUpdated) {
                    return current.map((message) =>
                      message.id === incomingMessage.id
                        ? incomingMessage
                        : message,
                    );
                  }

                  return exists ? current : [...current, incomingMessage];
                });
              })
              .catch(() => {
                void refreshActiveMessageWindow().catch(() => undefined);
              });
          }
        }
      } catch {
        // Ignore malformed realtime events.
      }
    };

    return () => {
      socket.close();
    };
  }, []);

  const handleSend = async (
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();

    if (!activeRoomId || sendInFlight.current) {
      return;
    }

    const roomId = activeRoomId;
    const revision = roomAccessRef.current.accessRevision;
    const operation = captureChatOperation();
    const accessSession = getAccessSessionGeneration();
    const isCurrentSend = (): boolean => {
      const current = roomAccessRef.current;
      return isCurrentChatOperation(operation) && activeRoomIdRef.current === roomId && current.accessRevision === revision &&
        current.roomsRevision === revision &&
        current.rooms.some((room) => room.id === roomId && room.capabilities.canWrite);
    };
    if (!isCurrentSend()) return;

    if (files.length > 10 || files.some(file => file.size > 25 * 1024 * 1024)) {
      setError('Можно отправить до 10 вложений, до 25 МБ каждое.');
      return;
    }
    sendInFlight.current = true;
    setIsSending(true);
    setError(null);
    const batch = files.length ? {
      roomId,
      publishing: false,
      abandoned: false,
      entries: files.map(file => ({ file, id: crypto.randomUUID(), abort: new AbortController(), discarded: false })),
    } : null;
    uploadBatch.current = batch;
    let sentFiles = files;

    try {
      let stagedUploadIds: string[] | undefined;
      if (batch) {
        setAttachmentProgress(new Map(files.map(file => [file, null])));
        // Two active transfers keep large albums from saturating the connection or holding ten request bodies at once.
        const upload = async (offset: number) => {
          for (let index = offset; index < batch.entries.length; index += 2) {
            const entry = batch.entries[index];
            if (!entry || entry.abort.signal.aborted) continue;
            try {
              await uploadChatAttachment({
                roomId, uploadId: entry.id, file: entry.file, signal: entry.abort.signal,
                onProgress: progress => setAttachmentProgress(current => {
                  if (!current.has(entry.file) || current.get(entry.file) === progress) return current;
                  return new Map(current).set(entry.file, progress);
                }),
              });
            } catch (error) {
              if (!entry.abort.signal.aborted) {
                for (const other of batch.entries) if (other !== entry) other.abort.abort();
                throw error;
              }
            }
          }
        };
        await Promise.all([upload(0), upload(1)]);
        if (batch.abandoned || !isCurrentSend()) return;
        const selected = batch.entries.filter(entry => !entry.abort.signal.aborted);
        if (!selected.length && !text.trim()) return;
        stagedUploadIds = selected.map(entry => entry.id);
        sentFiles = selected.map(entry => entry.file);
        batch.publishing = true;
        setPublishingAttachments(true);
      }
      pendingScrollToBottomRef.current = true;
      setHasNewMessagesBelow(false);
      const sentMessage = await sendChatMessage({
        roomId,
        text,
        files: batch ? undefined : files,
        stagedUploadIds,
        replyToMessageId: replyingTo?.id,
      });
      clearSentDraft(batch ? sentFiles : undefined);
      if (isCurrentSend()) {
        setMessages((current) =>
          current.some((message) => message.id === sentMessage.id)
            ? current
            : [...current, sentMessage],
        );
        void refreshRoomLists().catch(() => undefined);
      }
    } catch (sendError) {
      if (isCurrentSend()) setError(getErrorMessage(sendError, 'Не удалось отправить сообщение.'));
    } finally {
      if (batch) {
        for (const entry of batch.entries) {
          entry.abort.abort();
          if (!batch.publishing && !entry.discarded && getAccessSessionGeneration() === accessSession) {
            discardChatAttachment(roomId, entry.id);
          }
        }
      }
      uploadBatch.current = null;
      sendInFlight.current = false;
      setAttachmentProgress(new Map());
      setPublishingAttachments(false);
      setIsSending(false);
    }
  };

  const handleCreateRoom = async (
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (createPendingRef.current) return;

    if (newRoomMode === 'direct' && !directTargetUserId) {
      return;
    }

    if (
      newRoomMode === 'group' &&
      (!newRoomTitle.trim() || newRoomParticipantIds.length === 0)
    ) {
      return;
    }

    createPendingRef.current = true;
    setIsCreatingRoom(true);
    const operation = captureChatOperation();
    const intent = createIntentRef.current;
    setError(null);

    try {
      const created =
        newRoomMode === 'direct'
          ? await createDirectChat({ targetUserId: directTargetUserId })
          : await createGroupChat({
              title: newRoomTitle.trim(),
              participantUserIds: newRoomParticipantIds,
            });

      const nextRooms = await refreshRoomLists();
      if (!isCurrentChatOperation(operation) || createIntentRef.current !== intent) return;
      setDirectTargetUserId('');
      setNewRoomTitle('');
      setNewRoomParticipantIds([]);
      setIsCreateRoomOpen(false);
      setIsRoomListOpen(false);
      openingRoomSnapshotRef.current =
        nextRooms.find((room) => room.id === created.id) ?? created;
      initialScrollRunIdRef.current = null;
      setRoomLocation(created.id);
      setActiveRoomId(created.id);
    } catch (createError) {
      if (isCurrentChatOperation(operation) && createIntentRef.current === intent) setError(getErrorMessage(createError, 'Не удалось создать чат.'));
    } finally {
      createPendingRef.current = false;
      setIsCreatingRoom(false);
    }
  };

  const handleRenameRoom = async (
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();

    if (!activeRoom || !canUseRoom(activeRoom.id, 'canManage') || !renameTitle.trim()) {
      return;
    }

    const operation = captureChatOperation();
    const intent = renameIntentRef.current;
    setError(null);

    try {
      await renameChatRoom(activeRoom.id, { title: renameTitle.trim() });
      await refreshRoomLists();
      if (isCurrentChatOperation(operation) && renameIntentRef.current === intent) setIsRoomSettingsOpen(false);
    } catch (renameError) {
      if (isCurrentChatOperation(operation) && renameIntentRef.current === intent) setError(getErrorMessage(renameError, 'Не удалось переименовать чат.'));
    }
  };

  const handleAddParticipants = async (
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();

    if (!membershipSnapshotCurrent() || !activeRoom || !canUseRoom(activeRoom.id, 'canManageMembers') || memberActionPending || memberActionLock.current || addParticipantIds.length === 0) {
      return;
    }

    const operation = captureChatOperation();
    const intent = membersIntentRef.current;
    memberActionLock.current = true;
    setParticipantsError(null);
    setError(null);
    setMemberActionPending(true);
    try {
      await addChatParticipants(activeRoom.id, { userIds: addParticipantIds });
      await refreshRoomLists();
      if (!membershipSnapshotCurrent() || !isCurrentChatOperation(operation) || membersIntentRef.current !== intent) return;
      setAddParticipantIds([]);
      setIsAddParticipantsOpen(false);
      if (isParticipantsPanelOpen) {
        await loadRoomParticipants(activeRoom.id);
      }
    } catch (addError) {
      if (membershipSnapshotCurrent() && isCurrentChatOperation(operation) && membersIntentRef.current === intent) setParticipantsError(getErrorMessage(addError, 'Не удалось добавить участников.'));
    } finally {
      memberActionLock.current = false;
      setMemberActionPending(false);
    }
  };

  const handleRemoveParticipant = async (participant: ChatRoomParticipant): Promise<void> => {
    if (!membershipSnapshotCurrent() || !activeRoom || !canUseRoom(activeRoom.id, 'canManageMembers') || memberActionPending || memberActionLock.current) return;
    const operation = captureChatOperation();
    memberActionLock.current = true;
    setParticipantsError(null);
    setMemberActionPending(true);
    setError(null);
    try {
      const confirmed = await confirm({ title: 'Удалить участника?', consequence: `${getUserDisplayName(participant.user)} потеряет доступ к чату.`, confirmLabel: 'Удалить', tone: 'danger' });
      if (!membershipSnapshotCurrent() || !confirmed || !isCurrentChatOperation(operation) || !canUseRoom(activeRoom.id, 'canManageMembers')) return;
      await removeChatParticipant(activeRoom.id, participant.user.id);
      await refreshRoomLists();
      if (membershipSnapshotCurrent() && isCurrentChatOperation(operation)) await loadRoomParticipants(activeRoom.id);
    } catch (removeError) {
      if (membershipSnapshotCurrent() && isCurrentChatOperation(operation)) setParticipantsError(getErrorMessage(removeError, 'Не удалось удалить участника.'));
    } finally {
      memberActionLock.current = false;
      setMemberActionPending(false);
    }
  };

  const handleRestoreAutomaticParticipant = async (participant: ChatRoomParticipant): Promise<void> => {
    if (!membershipSnapshotCurrent() || !activeRoom || !canUseRoom(activeRoom.id, 'canManageMembers') || memberActionLock.current) return;
    const operation = captureChatOperation();
    memberActionLock.current = true;
    setMemberActionPending(true);
    setParticipantsError(null);
    try {
      const confirmed = await confirm({
        title: 'Вернуть участие по правилам?',
        consequence: participant.automaticEligible === false
          ? `${getUserDisplayName(participant.user)} сейчас не входит в состав по правилам комнаты. После отмены ручного решения доступ будет закрыт.`
          : `${getUserDisplayName(participant.user)} будет участвовать по текущим правилам комнаты. Ручное решение будет отменено.`,
        confirmLabel: 'Вернуть участие по правилам',
      });
      if (!membershipSnapshotCurrent() || !confirmed || !isCurrentChatOperation(operation) || !canUseRoom(activeRoom.id, 'canManageMembers')) return;
      await restoreAutomaticChatParticipant(activeRoom.id, participant.user.id);
      await refreshRoomLists();
      if (membershipSnapshotCurrent() && isCurrentChatOperation(operation)) await loadRoomParticipants(activeRoom.id);
    } catch (caught) {
      if (membershipSnapshotCurrent() && isCurrentChatOperation(operation)) setParticipantsError(getErrorMessage(caught, 'Не удалось вернуть автоматическое участие.'));
    } finally {
      memberActionLock.current = false;
      setMemberActionPending(false);
    }
  };

  const clearActiveRoomAfterRemoval = async (operation: ReturnType<typeof captureChatOperation>): Promise<void> => {
    await refreshRoomLists();
    if (isCurrentChatOperation(operation)) {
      setRoomLocation(null);
      resetActiveChatSelection();
    }
  };

  const handlePersonalRoomAction = async (room: ChatRoom, action: 'pin' | 'mute' | 'archive' | 'clear' | 'remove'): Promise<void> => {
    if (roomActionPending) return;
    const revision = accessRevision;
    const generation = getAccessGeneration();
    const findCurrent = (): ChatRoom | undefined => {
      const current = roomAccessRef.current;
      return current.roomsRevision === revision && current.accessRevision === revision && isAccessGenerationCurrent(generation)
        ? current.rooms.find(entry => entry.id === room.id) : undefined;
    };
    const clearing = action === 'clear' || action === 'remove';
    const removing = action === 'remove';
    setRoomContext(null);
    try {
      setRoomActionPending(true);
      if (clearing && !(await confirm({
        title: removing ? 'Удалить личный чат у себя?' : 'Очистить историю у себя?',
        consequence: 'Другие участники сохранят свою историю. В вашей переписке будут видны новые сообщения.',
        confirmLabel: removing ? 'Удалить у себя' : 'Очистить у себя',
        tone: 'danger',
      }))) return;
      const current = findCurrent();
      if (!current) return;
      setError(null);
      if (action === 'pin') await updateChatPreferences(room.id, { pinned: !current.pinnedAt });
      if (action === 'mute') await updateChatPreferences(room.id, { muted: !current.muted });
      if (action === 'archive' && current.capabilities.canHide) await hideChatRoom(room.id);
      if (clearing && current.capabilities.canClearHistory && (!removing || current.roomType === 'direct' && current.capabilities.canHide)) {
        await clearChatHistory(room.id, removing);
      }
      if (!isAccessGenerationCurrent(generation)) return;
      const next = await refreshRoomLists();
      if ((action === 'archive' || removing) && activeRoomIdRef.current === room.id && !next.some(entry => entry.id === room.id)) {
        setRoomLocation(null);
        resetActiveChatSelection();
      }
    } catch (actionError) {
      if (isAccessGenerationCurrent(generation)) setError(getErrorMessage(actionError, 'Не удалось сохранить изменение в чате.'));
    } finally { setRoomActionPending(false); }
  };

  const handleHideRoom = async (): Promise<void> => {
    if (!activeRoom) {
      return;
    }

    const operation = captureChatOperation();
    setError(null);

    try {
      await hideChatRoom(activeRoom.id);
      await clearActiveRoomAfterRemoval(operation);
    } catch (hideError) {
      if (isCurrentChatOperation(operation)) setError(getErrorMessage(hideError, 'Не удалось скрыть чат.'));
    }
  };

  const handleOpenArchivedRoom = async (roomId: string): Promise<void> => {
    if (!canRestoreArchivedRoom(roomId)) return;
    const operation = captureChatOperation();
    setError(null);

    try {
      const restoredRoom = await unhideChatRoom(roomId);
      const nextRooms = await refreshRoomLists();
      if (!isCurrentChatOperation(operation)) return;
      const roomSnapshot =
        nextRooms.find((room) => room.id === restoredRoom.id) ?? restoredRoom;

      openingRoomSnapshotRef.current = roomSnapshot;
      initialScrollRunIdRef.current = null;
      setRoomLocation(restoredRoom.id);
      setActiveRoomId(restoredRoom.id);
      setIsArchiveOpen(false);
      setIsRoomListOpen(false);
    } catch (unhideError) {
      if (isCurrentChatOperation(operation)) setError(
        getErrorMessage(unhideError, 'Не удалось вернуть чат из архива.'),
      );
    }
  };

  const handleUnhideRoom = async (roomId: string): Promise<void> => {
    if (!canRestoreArchivedRoom(roomId)) return;
    setError(null);

    try {
      await unhideChatRoom(roomId);
      await refreshRoomLists();
    } catch (unhideError) {
      setError(
        getErrorMessage(unhideError, 'Не удалось вернуть чат из архива.'),
      );
    }
  };

  const handleLeaveRoom = async (): Promise<void> => {
    if (!activeRoom) {
      return;
    }

    const operation = captureChatOperation();
    if (!(await confirm({
      title: 'Покинуть групповой чат?',
      consequence: 'Чат пропадёт из списка. Вернуться можно по приглашению администратора.',
      confirmLabel: 'Покинуть',
      tone: 'danger',
    }))) {
      return;
    }

    if (!isCurrentChatOperation(operation)) return;
    setError(null);

    try {
      await leaveChatRoom(activeRoom.id);
      await clearActiveRoomAfterRemoval(operation);
    } catch (leaveError) {
      if (isCurrentChatOperation(operation)) setError(getErrorMessage(leaveError, 'Не удалось покинуть чат.'));
    }
  };

  const handleCloseRoom = async (): Promise<void> => {
    if (!activeRoom) {
      return;
    }

    const operation = captureChatOperation();
    const reason = await askReason({
      title: 'Закрыть чат для всех?',
      description: 'Участники больше не смогут писать в этот чат.',
      reasonLabel: 'Причина закрытия',
      confirmLabel: 'Закрыть чат',
    });

    if (reason === null || !isCurrentChatOperation(operation)) {
      return;
    }

    setError(null);

    try {
      await closeChatRoom(activeRoom.id, {
        reason: reason.trim() || undefined,
      });
      await clearActiveRoomAfterRemoval(operation);
    } catch (closeError) {
      if (isCurrentChatOperation(operation)) setError(getErrorMessage(closeError, 'Не удалось закрыть чат.'));
    }
  };

  const handleEdit = async (message: ChatMessage): Promise<void> => {
    if (!editingText.trim() || roomAccessRef.current.roomsRevision !== roomAccessRef.current.accessRevision ||
      !messagesRef.current.some((current) => current.id === message.id && current.capabilities.canEdit)) {
      return;
    }

    const operation = captureChatOperation();
    const intent = editIntentRef.current;
    setError(null);

    try {
      const updatedMessage = await editChatMessage(message.id, {
        text: editingText.trim(),
      });
      if (!isCurrentChatOperation(operation)) return;
      if (editIntentRef.current === intent) {
        setEditingMessageId(null);
        setEditingText('');
      }
      setMessages((current) =>
        current.map((currentMessage) =>
          currentMessage.id === updatedMessage.id
            ? updatedMessage
            : currentMessage,
        ),
      );
      void refreshRoomLists().catch(() => undefined);
    } catch (editError) {
      if (isCurrentChatOperation(operation) && editIntentRef.current === intent) setError(getErrorMessage(editError, 'Не удалось изменить сообщение.'));
    }
  };

  const handleDeleteMessage = async (message: ChatMessage): Promise<void> => {
    const isOwnMessage = message.author?.id === user?.id;
    const confirmation = isOwnMessage
      ? 'Удалить сообщение для всех участников чата?'
      : 'Удалить чужое сообщение для всех участников как администратор?';

    if (!(await confirm({
      title: 'Удалить сообщение?',
      consequence: confirmation,
      confirmLabel: 'Удалить',
      tone: 'danger',
    }))) {
      return;
    }

    setError(null);

    try {
      const updatedMessage = await deleteChatMessage(message.id);
      setMessages((current) =>
        current.map((currentMessage) =>
          currentMessage.id === updatedMessage.id
            ? updatedMessage
            : currentMessage,
        ),
      );
      void refreshRoomLists().catch(() => undefined);
    } catch (deleteError) {
      setError(getErrorMessage(deleteError, 'Не удалось удалить сообщение.'));
    }
  };

  const handleForwardMessage = async (
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();

    if (forwardInFlight.current || !forwardingMessage || !forwardTargetRoomId || !canUseRoom(forwardTargetRoomId, 'canForwardToRoom') ||
      !canForwardMessage(forwardingMessage, messagesRef.current)) {
      return;
    }

    const operation = captureChatOperation();
    const intent = forwardIntentRef.current;
    forwardInFlight.current = true;
    setIsForwarding(true);
    setError(null);

    try {
      if (forwardingMessage.fromMedia) {
        const source = await getChatMessage(forwardingMessage.id);
        if (!isCurrentChatOperation(operation) || forwardIntentRef.current !== intent) return;
        if (!source.capabilities.canForward || source.isDeleted || source.chatRoomId !== operation.roomId) {
          setForwardingMessage(null);
          setForwardTargetRoomId('');
          setError('Нет права пересылать это сообщение.');
          return;
        }
      }
      const forwardedMessage = await forwardChatMessage(forwardingMessage.id, {
        targetRoomId: forwardTargetRoomId,
      });
      await refreshRoomLists();
      if (!isCurrentChatOperation(operation) || forwardIntentRef.current !== intent) return;
      if (forwardTargetRoomId === activeRoomIdRef.current) {
        setMessages((current) =>
          current.some((message) => message.id === forwardedMessage.id)
            ? current
            : [...current, forwardedMessage],
        );
        pendingScrollToBottomRef.current = true;
      }
      setForwardingMessage(null);
      setForwardTargetRoomId('');
    } catch (forwardError) {
      if (isCurrentChatOperation(operation) && forwardIntentRef.current === intent) setError(
        getErrorMessage(forwardError, 'Не удалось переслать сообщение.'),
      );
    } finally {
      forwardInFlight.current = false;
      setIsForwarding(false);
    }
  };

  const handleToggleHeart = async (message: ChatMessage): Promise<ChatMessage | undefined> => {
    if (!message.capabilities.canReact || message.isDeleted || message.chatRoomId !== activeRoomId ||
      roomsRevision !== accessRevision || pendingHearts.current.has(message.id)) return;
    const operation = captureChatOperation();
    pendingHearts.current.add(message.id);
    setError(null);

    try {
      const updatedMessage = await toggleChatMessageHeart(message.id);
      if (!isCurrentChatOperation(operation)) return;
      setMessages((current) =>
        current.map((currentMessage) =>
          currentMessage.id === updatedMessage.id
            ? updatedMessage
            : currentMessage,
        ),
      );
      return updatedMessage;
    } catch (reactionError) {
      if (isCurrentChatOperation(operation)) setError(getErrorMessage(reactionError, 'Не удалось изменить реакцию.'));
    } finally {
      pendingHearts.current.delete(message.id);
    }
  };

  const selectableParticipants = participants.filter(
    (participant) => participant.isActive,
  );
  const directParticipants = selectableParticipants.filter(
    (participant) => participant.id !== user?.id,
  );
  const roomParticipantUserIds = new Set(
    roomParticipants.filter((participant) => participant.membershipSource !== 'excluded').map((participant) => participant.user.id),
  );
  const addableParticipants = selectableParticipants.filter(
    (participant) => !roomParticipantUserIds.has(participant.id),
  );
  const isCreateRoomDisabled = isCreatingRoom || (
    newRoomMode === 'direct'
      ? !directTargetUserId
      : !newRoomTitle.trim() || newRoomParticipantIds.length === 0
  );
  const forwardTargetRooms = rooms.filter(
    (room) => room.id !== activeRoomId && roomsRevision === accessRevision && room.capabilities.canForwardToRoom,
  );
  function canForwardMessage(source: NonNullable<typeof forwardingMessage>, history: ChatMessage[]): boolean {
    if (source.chatRoomId !== activeRoomId || roomsRevision !== accessRevision) return false;
    const current = history.find(message => message.id === source.id);
    return current ? current.capabilities.canForward : Boolean(source.fromMedia && source.capabilities.canForward);
  }

  const openMessageForwarding = (message: ChatMessage, fromMedia = false): void => {
    setForwardingMessage({ ...message, fromMedia });
    setForwardQuery('');
    setForwardTargetRoomId(forwardTargetRooms.at(0)?.id ?? '');
    setOpenMessageActionsId(null);
  };

  const attachmentMessageContext = (message: ChatMessage, onSource: () => void, onReact: () => void, fromMedia = false): AttachmentMessageContext | undefined => {
    if (message.isDeleted || message.chatRoomId !== activeRoomId || roomsRevision !== accessRevision) return;
    const authorName = message.author ? getUserDisplayName(message.author) : 'Система';
    const photoUrl = message.author ? avatarPhotoUrl(`/chats/rooms/${message.chatRoomId}/participants/${message.author.id}/avatar`, message.author.avatarUpdatedAt) : undefined;
    return {
      attribution: <div>
        <UserAvatar fullName={authorName} decorative photoUrl={photoUrl} />
        <span><strong>{authorName}</strong><time dateTime={message.createdAt}>{chatDayLabel(message.createdAt)}, {chatTime(message.createdAt)}</time></span>
      </div>,
      onForward: message.capabilities.canForward ? () => openMessageForwarding(message, fromMedia) : undefined,
      forwardIcon: <ChatIcon name="forward" />,
      reaction: message.capabilities.canReact ? { active: message.myReactions.includes('heart'), onToggle: onReact, icon: <ChatIcon name="heart" /> } : undefined,
      onSource,
    };
  };
  const activeRoomTypeLabel = activeRoom ? getRoomTypeLabel(activeRoom) : '';
  const layoutClassName = `${styles.chatLayout}${
    isRoomListOpen ? ` ${styles.chatLayoutRoomListOpen}` : ''
  }`;
  const selectRoom = useCallback((roomId: string, updateLocation = true): void => {
    setExplorer(null);
    pendingSearchMessageRef.current = null;
    setHighlightedMessageId(null);
    openingRoomSnapshotRef.current =
      rooms.find((room) => room.id === roomId) ?? null;
    initialScrollRunIdRef.current = null;
    if (updateLocation) setRoomLocation(roomId);
    setActiveRoomId(roomId);
    setIsRoomListOpen(false);
  }, [rooms, setRoomLocation]);

  useEffect(() => {
    const link = requestedRoomId ? `id:${requestedRoomId}` : requestedRoomCode ? `code:${requestedRoomCode}` : null;
    if (handledRoomLink.current !== link) handledRoomLink.current = null;
    if (!link || handledRoomLink.current || roomsRevision !== accessRevision) return;
    const room = rooms.find((item) => requestedRoomId ? item.id === requestedRoomId : item.code === requestedRoomCode);
    if (!room) return;
    handledRoomLink.current = link;
    selectRoom(room.id, false);
  }, [accessRevision, requestedRoomCode, requestedRoomId, rooms, roomsRevision, selectRoom]);

  const openSearchMessage = (roomId: string, messageId: string): void => {
    setSearchQuery('');
    setIsRoomListOpen(false);
    setRoomLocation(roomId);

    if (activeRoomIdRef.current === roomId) {
      void loadSearchMessageWindow(roomId, messageId);
      return;
    }

    pendingSearchMessageRef.current = { roomId, messageId };
    openingRoomSnapshotRef.current =
      rooms.find((room) => room.id === roomId) ?? null;
    initialScrollRunIdRef.current = null;
    setActiveRoomId(roomId);
  };

  const openParticipantsPanel = (): void => {
    if (!activeRoom) {
      return;
    }

    setExplorer(null);
    setIsParticipantsPanelOpen(true);
  };

  const openChatInfo = (tab: ChatInfoTab | 'search'): void => {
    if (memberActionPending || !activeRoom) return;
    if (tab !== 'search') setLastInfoTab(tab);
    if (tab === 'members') openParticipantsPanel();
    else {
      setIsParticipantsPanelOpen(false);
      setExplorer(tab);
    }
  };

  const closeChatInfo = (): void => {
    setIsParticipantsPanelOpen(false);
    setExplorer(null);
  };

  const removePendingFile = (indexToRemove: number): void => {
    const batch = uploadBatch.current;
    if (batch?.roomId === activeRoomId) {
      if (batch.publishing) return;
      const entry = batch.entries.find(item => item.file === files[indexToRemove]);
      if (entry) {
        entry.abort.abort();
        entry.discarded = true;
        discardChatAttachment(batch.roomId, entry.id);
      }
    }
    setFiles((current) =>
      current.filter((_file, index) => index !== indexToRemove),
    );
  };

  const addPendingFiles = (incoming: File[]): void => {
    if (!activeRoom?.capabilities.canWrite || isSending) return;
    setFiles((current) => {
      const seen = new Set(
        current.map((file) => `${file.name}:${file.size}:${file.lastModified}`),
      );
      return [
        ...current,
        ...incoming.filter((file) => {
          const key = `${file.name}:${file.size}:${file.lastModified}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }),
      ];
    });
  };

  const handleTextKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
  ): void => {
    if (mentions.onKeyDown(event)) return;
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    ) {
      return;
    }

    event.preventDefault();
    composerFormRef.current?.requestSubmit();
  };

  const headerMenuItems = activeRoom ? (
    <>
      {activeRoom.capabilities.canSearch ? (
        <Button role="menuitem" disabled={memberActionPending} onClick={() => {
          setIsRoomMenuOpen(false);
          openChatInfo('search');
        }}>
          <ChatIcon name="search" />
          Поиск в переписке
        </Button>
      ) : null}
      <Button
        role="menuitem"
        onClick={() => {
          setIsRoomMenuOpen(false);
          openChatInfo(lastInfoTab);
        }}
      >
        <ChatIcon name="file" />
        Информация о чате
      </Button>
      {activeRoom.capabilities.canManage ? (
        <Button
          role="menuitem"
          onClick={() => {
            setIsRoomSettingsOpen((current) => !current);
            setIsRoomMenuOpen(false);
          }}
        >
          <ChatIcon name="edit" />
          Редактировать
        </Button>
      ) : null}
      {activeRoom.capabilities.canHide ? (
        <Button
          role="menuitem"
          onClick={() => {
            setIsRoomMenuOpen(false);
            void handleHideRoom();
          }}
        >
          <ChatIcon name="archive" />
          В архив
        </Button>
      ) : null}
      {activeRoom.capabilities.canLeave ? (
        <Button
          role="menuitem"
          onClick={() => {
            setIsRoomMenuOpen(false);
            void handleLeaveRoom();
          }}
        >
          <ChatIcon name="back" />
          Покинуть чат
        </Button>
      ) : null}
      {activeRoom.capabilities.canCloseGlobally ? (
        <button
          type="button"
          role="menuitem"
          className="is-danger"
          onClick={() => {
            setIsRoomMenuOpen(false);
            void handleCloseRoom();
          }}
        >
          <ChatIcon name="close" />
          Закрыть для всех
        </button>
      ) : null}
    </>
  ) : null;

  const createChatButton = canCreateDirectChat || canCreateGroupChat ? (
                <button
                  type="button"
                  className={styles.chatIconButton}
                  aria-label="Новый чат"
                  title="Новый чат"
                  onClick={() => {
                    setNewRoomMode(canCreateDirectChat ? 'direct' : 'group');
                    setGroupDetailsStep(false);
                    setIsCreateRoomOpen(true);
                  }}
                >
                  <ChatIcon name="compose" />
                </button>
              ) : null;

  const visibleRoomParticipants = roomParticipants.filter(person =>
    `${person.user.fullName} ${person.user.login}`.toLocaleLowerCase('ru').includes(participantsQuery.trim().toLocaleLowerCase('ru')),
  );
  const infoPanelTab = activeRoom
    ? explorer ?? (isParticipantsPanelOpen ? 'members' : null)
    : null;

  const renderParticipant = (participant: ChatRoomParticipant): React.ReactNode => {
    const name = getUserDisplayName(participant.user);
    const canManageMembers = activeRoom?.capabilities.canManageMembers;
    const canRemove = canManageMembers && participant.canRemove && participant.user.id !== user?.id;
    const canRestoreAutomatic = canManageMembers && participant.canRestoreAutomatic;
    const source = participant.membershipSource === 'excluded'
      ? 'Исключён вручную'
      : participant.membershipSource === 'automatic' ? 'По правилу комнаты' : 'Добавлен вручную';
    const admin = participant.roleInRoom === 'admin';
    return (
      <div className={styles.personRow} data-chat-part="info-person" key={participant.id}>
        <UserAvatar fullName={name} photoUrl={activeRoom && avatarPhotoUrl(`/chats/rooms/${activeRoom.id}/participants/${participant.user.id}/avatar`, participant.user.avatarUpdatedAt) || undefined} />
        <span>
          <span className={pilotStyles.participantName}>
            <strong>{name}</strong>
            {admin ? <span className={pilotStyles.participantAdmin}>Администратор</span> : null}
          </span>
          <small>{getUserSecondaryLabel(participant.user) ?? `@${participant.user.login}`}</small>
        </span>
        {activeRoom?.roomType === 'system_default' ? (
          <small className={styles.personRole} data-chat-part="membership-source">
            {source}
          </small>
        ) : null}
        <OverflowMenu
          triggerLabel={`Действия с участником: ${name}`}
          items={[
            ...(canRestoreAutomatic ? [{
              key: 'restore',
              label: 'Вернуть участие по правилам',
              disabled: memberActionPending,
              onSelect: () => void handleRestoreAutomaticParticipant(participant),
            }] : []),
            ...(canRemove ? [{
              key: 'remove',
              label: 'Исключить участника',
              tone: 'danger' as const,
              disabled: memberActionPending,
              onSelect: () => void handleRemoveParticipant(participant),
            }] : []),
          ]}
        />
      </div>
    );
  };

  const participantAddForm = (
    <form className={styles.dialogForm} onSubmit={handleAddParticipants} data-chat-part="info-add">
      <SearchableSelect label="Добавить пользователя" value="" disabled={memberActionPending}
        options={addableParticipants.filter(person => !addParticipantIds.includes(person.id)).map(person => ({ value: person.id, label: getUserDisplayName(person), description: person.login }))}
        onChange={id => { if (id) setAddParticipantIds(previous => [...new Set([...previous, id])]); }}
        placeholder="Найти пользователя" searchPlaceholder="Имя или логин" emptyText="Пользователи не найдены" />
      {addParticipantIds.map(id => { const person = participants.find(candidate => candidate.id === id); return <span className={styles.identityChip} key={id}>
        <span>{person ? getUserDisplayName(person) : 'Выбранный пользователь'}</span>
        <IconButton aria-label={`Убрать ${person ? getUserDisplayName(person) : 'пользователя'}`} disabled={memberActionPending} onClick={() => setAddParticipantIds(previous => previous.filter(value => value !== id))}><ChatIcon name="close" /></IconButton>
      </span>; })}
      <Button variant="primary" type="submit" disabled={memberActionPending || !addParticipantIds.length}>
        {memberActionPending ? 'Сохраняем…' : 'Добавить выбранных'}
      </Button>
      <p className={styles.hint}>Новые участники увидят сообщения с момента добавления.</p>
    </form>
  );

  const separateExcluded = activeRoom?.roomType === 'system_default';
  const excludedParticipants = separateExcluded ? visibleRoomParticipants.filter(person => person.membershipSource === 'excluded') : [];
  const participantList = separateExcluded ? visibleRoomParticipants.filter(person => person.membershipSource !== 'excluded') : visibleRoomParticipants;
  const participantSearch = (
    <div className={styles.searchField}>
      <ChatIcon name="search" />
      <input aria-label="Найти участника чата" placeholder="Найти участника" value={participantsQuery}
        onChange={event => setParticipantsQuery(event.target.value)} />
    </div>
  );
  const participantContent = activeRoom ? (
    <>
      {participantsError ? <Alert tone="danger">{participantsError}<Button disabled={isLoadingParticipants || memberActionPending} onClick={() => void loadRoomParticipants(activeRoom.id)}>Обновить участников</Button></Alert> : null}
      {activeRoom.capabilities.canManageMembers ? (
        <>
          <div className={pilotStyles.participantTools}>
            {participantSearch}
            <Button className={pilotStyles.addParticipants} variant="ghost" aria-expanded={isAddParticipantsOpen}
              disabled={memberActionPending} onClick={() => setIsAddParticipantsOpen(open => !open)}>
              <ChatIcon name="people" /> Добавить участников
            </Button>
          </div>
          {isAddParticipantsOpen ? participantAddForm : null}
        </>
      ) : participantSearch}
      {isLoadingParticipants ? <p className={styles.hint} role="status">Загрузка участников…</p> : (
        <div className={styles.peopleList} data-chat-part="info-people">
          {!participantsError && !visibleRoomParticipants.length ? (
            <p className={styles.hint} role="status">{participantsQuery.trim() ? 'Участники не найдены. Попробуйте другое имя или логин.' : 'Список участников пуст.'}</p>
          ) : null}
          {participantList.map(renderParticipant)}
          {excludedParticipants.length ? (
            <details className={pilotStyles.excludedParticipants}>
              <summary>Ручные исключения · {excludedParticipants.length}</summary>
              {excludedParticipants.map(renderParticipant)}
            </details>
          ) : null}
        </div>
      )}
    </>
  ) : null;

  return (
    <>
      <h1 className={styles.chatPageTitle}>Чаты</h1>
      {isMembershipManagementOpen && canManageAllRoomMembers ? <ChatMembershipManagement onClose={() => setIsMembershipManagementOpen(false)} /> : null}
      {roomsRevision !== accessRevision ? (
        error ? <Alert tone="danger" role="alert">{error}</Alert> : <p role="status">Загрузка чатов…</p>
      ) : null}
      <AccessSnapshotBoundary blocked={roomsRevision !== accessRevision}>
      {confirmDialog}
      {reasonDialog}
      {wallpaperOpen && (!wallpaperRoomId || wallpaperRoom) ? <ChatWallpaperDialog
        room={wallpaperRoom ? getRoomDisplayTitle(wallpaperRoom) : undefined}
        wallpaper={wallpaperRoomId ? wallpapers.rooms[wallpaperRoomId] ?? null : wallpapers.common}
        onChange={wallpaper => changeWallpaper(wallpaper, wallpaperRoomId)} onClose={() => setWallpaperOpen(false)} /> : null}
      {roomAvatarId && roomAvatarId === activeRoom?.id && activeRoom.roomType === 'group' && activeRoom.capabilities.canManage ? (
        <AvatarPhotoDialog key={activeRoom.id} path={`/chats/rooms/${activeRoom.id}/avatar`}
          title="Фото группы" name={getRoomDisplayTitle(activeRoom)} currentPhoto={roomAvatarUrl(activeRoom)}
          onClose={() => setRoomAvatarId(null)} onSaved={refreshRoomLists} />
      ) : null}
      {contextRoom && roomContext ? <ChatContextMenu kind="room" anchorId={contextRoom.id} point={roomContext.point}
        glass onClose={() => setRoomContext(null)}>
        <Button role="menuitem" onClick={() => void handlePersonalRoomAction(contextRoom, 'pin')}>
          <ChatIcon name="pin" />{contextRoom.pinnedAt ? 'Открепить' : 'Закрепить'}
        </Button>
        <Button role="menuitem" onClick={() => void handlePersonalRoomAction(contextRoom, 'mute')}>
          <ChatIcon name={contextRoom.muted ? 'bell' : 'mute'} />{contextRoom.muted ? 'Включить уведомления' : 'Выключить уведомления'}
        </Button>
        <Button role="menuitem" onClick={() => openWallpaper(contextRoom.id)}><ChatIcon name="gallery" />Обои этого чата</Button>
        {contextRoom.capabilities.canHide ? <Button role="menuitem" data-menu-section onClick={() => void handlePersonalRoomAction(contextRoom, 'archive')}>
          <ChatIcon name="archive" />В архив
        </Button> : null}
        {contextRoom.capabilities.canClearHistory ? <Button role="menuitem" onClick={() => void handlePersonalRoomAction(contextRoom, 'clear')}>
          <ChatIcon name="clear" />Очистить историю у себя
        </Button> : null}
        {contextRoom.roomType === 'direct' && contextRoom.capabilities.canHide && contextRoom.capabilities.canClearHistory ? (
          <Button role="menuitem" className="is-danger" onClick={() => void handlePersonalRoomAction(contextRoom, 'remove')}>
            <ChatIcon name="trash" />Удалить чат у себя
          </Button>
        ) : null}
      </ChatContextMenu> : null}

      <div className={`ui-stack ui-stack--lg chat-page-stack ${styles.workspace} ${pilotStyles.pilot}`}>
        {error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}

        <div className={layoutClassName} data-chat-part="layout" data-info-open={Boolean(infoPanelTab) || undefined} data-show-rooms={isRoomListOpen || undefined}>
          <Surface as="aside" padding="md" className="chat-room-panel" data-chat-part="rooms">
            {isArchiveOpen ? <div className={pilotStyles.archiveHeader}>
              <IconButton aria-label="Назад к списку чатов" onClick={() => setIsArchiveOpen(false)}><ChatIcon name="back" /></IconButton>
              <strong>Архив</strong>
            </div> : null}
            <div className={styles.chatSearchBox} data-chat-part="search" hidden={isArchiveOpen}>
              {createChatButton}
              <div data-chat-part="list-tools"><OverflowMenu triggerLabel="Действия со списком чатов" items={[
                ...(archivedRooms.length ? [{ key: 'archive', label: 'Архив', icon: <ChatIcon name="archive" />, onSelect: () => { setSearchQuery(''); setIsArchiveOpen(true); } }] : []),
                { key: 'wallpaper', label: 'Обои чатов', icon: <ChatIcon name="gallery" />, onSelect: () => openWallpaper() },
                ...(canManageAllRoomMembers ? [{ key: 'members', label: 'Состав чатов', icon: <ChatIcon name="people" />, onSelect: () => setIsMembershipManagementOpen(true) }] : []),
              ]} /></div>
              <div className={styles.searchField} data-chat-part="search-field">
                <ChatIcon name="search" />
                <input
                  type="search"
                  disabled={!canSearchChats}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Поиск в чатах"
                  aria-label="Поиск в чатах и сообщениях"
                  aria-busy={isSearching}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setSearchQuery('');
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      event.currentTarget
                        .closest('.chat-room-panel')
                        ?.querySelector<HTMLButtonElement>(
                          `.${styles.chatSearchResults} button`,
                        )
                        ?.focus();
                    }
                  }}
                />
                {searchQuery ? (
                  <Button
                    aria-label="Очистить поиск в чатах"
                    onClick={() => setSearchQuery('')}
                  >
                    <ChatIcon name="close" />
                  </Button>
                ) : null}
              </div>
            </div>
            {searchQuery.trim().length >= 2 ? (
              <div
                className={styles.chatSearchResults} data-chat-part="search-results"
                aria-label="Результаты поиска в чатах"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setSearchQuery('');
                    return;
                  }
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')
                    return;
                  event.preventDefault();
                  const items = Array.from(
                    event.currentTarget.querySelectorAll<HTMLButtonElement>(
                      'button',
                    ),
                  );
                  const index = items.indexOf(
                    document.activeElement as HTMLButtonElement,
                  );
                  items[
                    (index +
                      (event.key === 'ArrowDown' ? 1 : -1) +
                      items.length) %
                      items.length
                  ]?.focus();
                }}
              >
                {isSearching ? (
                  <div className="ui-text-muted">Поиск...</div>
                ) : searchResults.rooms.length === 0 &&
                  searchResults.messages.length === 0 ? (
                  <div className="ui-text-muted">Ничего не найдено.</div>
                ) : (
                  <>
                    {searchResults.rooms.length > 0 ? (
                      <div className={styles.chatSearchGroup}>
                        <strong>
                          Чаты <span>{searchResults.rooms.length}</span>
                        </strong>
                        {searchResults.rooms.map((room) => (
                          <Button
                            key={room.id}
                            onClick={() => {
                              selectRoom(room.id);
                              setSearchQuery('');
                            }}
                            data-chat-part="search-room"
                          >
                            <UserAvatar fullName={room.displayTitle || room.title} />
                            <span>
                              {highlightSearch(
                                room.displayTitle || room.title,
                                searchQuery,
                              )}
                            </span>
                            <small>
                              {room.lastMessagePreview ?? 'Без сообщений'}
                            </small>
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    {searchResults.messages.length > 0 ? (
                      <div className={styles.chatSearchGroup}>
                        <strong>
                          Сообщения <span>{searchResults.messages.length}</span>
                        </strong>
                        {searchResults.messages.map((message) => (
                          <Button
                            key={message.id}
                            onClick={() =>
                              openSearchMessage(message.roomId, message.id)
                            }
                            data-chat-part="search-message"
                          >
                            <span>
                              {message.room.displayTitle || message.room.title}
                            </span>
                            <small>
                              {message.author
                                ? getUserDisplayName(message.author)
                                : 'Система'}{' '}
                              · {chatListDate(message.createdAt)}
                            </small>
                            <small>
                              {highlightSearch(chatExcerpt(message.text ?? '', searchQuery), searchQuery)}
                            </small>
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
            <div
              className={styles.chatRoomList}
              data-chat-part="room-list"
              hidden={searchQuery.trim().length >= 2 || isArchiveOpen}
            >
              {isLoadingRooms ? (
                <div className="ui-text-muted">Загрузка чатов...</div>
              ) : rooms.length === 0 ? (
                <div className="ui-text-muted">Доступных чатов пока нет.</div>
              ) : (
                rooms.map((room) => (
                  <button
                    key={room.id}
                    data-chat-part="room"
                    data-room-id={room.id}
                    aria-pressed={room.id === activeRoomId}
                    aria-haspopup="menu"
                    className={`${styles.chatRoomItem}${
                      room.id === activeRoomId ? ` ${styles.chatRoomItemActive}` : ''
                    }`}
                    type="button"
                    onClick={() => {
                      if (roomLongPressed.current === room.id) { roomLongPressed.current = null; return; }
                      selectRoom(room.id);
                    }}
                    onContextMenu={event => {
                      event.preventDefault();
                      if (!roomActionPending) setRoomContext({ roomId: room.id, point: { x: event.clientX, y: event.clientY } });
                    }}
                    onKeyDown={event => {
                      if (roomActionPending || (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))) return;
                      event.preventDefault();
                      setRoomContext({ roomId: room.id });
                    }}
                    onTouchStart={() => {
                      roomLongPressed.current = null;
                      clearMessageLongPressTimer();
                      if (!roomActionPending) messageLongPressTimerRef.current = window.setTimeout(() => {
                        roomLongPressed.current = room.id;
                        setRoomContext({ roomId: room.id });
                      }, 480);
                    }}
                    onTouchEnd={clearMessageLongPressTimer}
                    onTouchMove={clearMessageLongPressTimer}
                    onTouchCancel={clearMessageLongPressTimer}
                  >
                    <UserAvatar fullName={getRoomDisplayTitle(room)} size="medium" decorative photoUrl={roomAvatarUrl(room)} />
                    <span className={styles.chatRoomItemMain} data-chat-part="room-summary">
                      <strong data-chat-part="room-title">{getRoomDisplayTitle(room)}</strong>
                      <span>
                        {room.lastMessagePreview ?? 'Сообщений пока нет'}
                      </span>
                    </span>
                    <span className={styles.chatRoomItemMeta} data-chat-part="room-meta">
                      <span>{chatListDate(room.lastMessageAt)}</span>
                      {(room.pinnedAt || room.muted) ? <span className={pilotStyles.roomMarkers}>
                        {room.pinnedAt ? <span title="Закреплён"><ChatIcon name="pin" /></span> : null}
                        {room.muted ? <span title="Без уведомлений"><ChatIcon name="mute" /></span> : null}
                      </span> : null}
                      {room.unreadCount > 0 ? (
                        <span className={styles.chatUnread} data-chat-part="unread">{room.unreadCount}</span>
                      ) : null}
                    </span>
                  </button>
                ))
              )}
            </div>

            {isArchiveOpen ? (
              <div className={styles.chatArchiveBlock} data-chat-part="archive" data-archive-open>
                <div className={`${styles.chatRoomList} ${styles.chatRoomListArchive}`}>
                  {isLoadingArchivedRooms ? (
                    <div className="ui-text-muted">Загрузка архива...</div>
                  ) : archivedRooms.length === 0 ? (
                    <div className="ui-text-muted">В архиве пока пусто.</div>
                  ) : (
                    archivedRooms.map((room) => (
                      <div
                        key={room.id}
                        className={`${styles.chatRoomItem} ${styles.chatRoomItemArchived}`}
                        data-chat-part="archive-room"
                      >
                        <button
                          type="button"
                          className={styles.chatRoomItemOpen}
                          disabled={archivedRoomsRevision !== accessRevision || room.capabilities.canUnhide !== true}
                          aria-label={room.capabilities.canUnhide ? `Вернуть и открыть «${getRoomDisplayTitle(room)}»` : undefined}
                          onClick={() => void handleOpenArchivedRoom(room.id)}
                        >
                          <UserAvatar fullName={getRoomDisplayTitle(room)} decorative photoUrl={roomAvatarUrl(room)} />
                          <span className={styles.chatRoomItemMain} data-chat-part="room-summary">
                            <strong data-chat-part="room-title">{getRoomDisplayTitle(room)}</strong>
                            <span>
                              {room.lastMessagePreview ?? 'Сообщений пока нет'}
                            </span>
                          </span>
                          <span className={styles.chatRoomItemMeta} data-chat-part="room-meta">
                            <span>{chatListDate(room.lastMessageAt)}</span>
                          </span>
                          {room.capabilities.canUnhide ? <span className={pilotStyles.archiveAction}>Вернуть и открыть</span> : null}
                        </button>
                        {room.capabilities.canUnhide ? <IconButton title="Вернуть в список" aria-label={`Вернуть в список: ${getRoomDisplayTitle(room)}`}
                            disabled={archivedRoomsRevision !== accessRevision} onClick={() => void handleUnhideRoom(room.id)}>
                            <ChatIcon name="back" />
                          </IconButton> : null}
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </Surface>

          <Surface as="section" padding="md"
            className={styles.chatMain}
            data-chat-part="conversation"
            data-chat-wallpaper={(activeRoomId ? wallpapers.rooms[activeRoomId] : undefined) ?? wallpapers.common}
            onDragEnter={(event) => {
              if (
                !event.dataTransfer.types.includes('Files') ||
                !activeRoom?.capabilities.canWrite ||
                isSending
              )
                return;
              event.preventDefault();
              fileDragDepthRef.current++;
              setIsDraggingFiles(true);
            }}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes('Files')) {
                event.preventDefault();
                event.dataTransfer.dropEffect =
                  activeRoom?.capabilities.canWrite && !isSending
                    ? 'copy'
                    : 'none';
              }
            }}
            onDragLeave={() => {
              fileDragDepthRef.current = Math.max(
                0,
                fileDragDepthRef.current - 1,
              );
              if (!fileDragDepthRef.current) setIsDraggingFiles(false);
            }}
            onDrop={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              fileDragDepthRef.current = 0;
              setIsDraggingFiles(false);
              addPendingFiles(Array.from(event.dataTransfer.files));
            }}
          >
            {isDraggingFiles ? (
              <div className={styles.dropZone}>
                <ChatIcon name="attach" />
                <strong>Добавить в сообщение</strong>
                <span>Отпустите файлы здесь</span>
              </div>
            ) : null}
            {activeRoom ? (
              <>
                <header className={styles.chatHeader} data-chat-part="header">
                  <div className={styles.chatHeaderMain}>
                    <button
                      type="button"
                      className={styles.chatBackButton}
                      data-chat-part="rooms-back"
                      aria-label="К списку чатов"
                      onClick={() => {
                        setRoomLocation(null);
                        setIsRoomListOpen(true);
                      }}
                    >
                      <ChatIcon name="back" />
                    </button>
                    <button
                      type="button"
                      className={styles.roomIdentity}
                      data-chat-part="identity"
                      aria-label={`Информация о чате «${getRoomDisplayTitle(activeRoom)}»`}
                      onClick={() => openChatInfo(lastInfoTab)}
                    >
                      <UserAvatar fullName={getRoomDisplayTitle(activeRoom)} size="medium" decorative photoUrl={roomAvatarUrl(activeRoom)} />
                      <span className="ui-section-title">
                        {getRoomDisplayTitle(activeRoom)}
                      </span>
                      <span className="ui-section-subtitle">
                        {activeRoomTypeLabel ? (
                          <span className={styles.chatRoomTypeBadge}>
                            {activeRoomTypeLabel}
                          </span>
                        ) : null}
                        <span>Участники: {activeRoom.participantCount}</span>
                      </span>
                    </button>
                  </div>
                  <div className={styles.chatHeaderActions}>
                    <button
                      type="button"
                      className={styles.chatIconButton}
                      data-chat-part="search-toggle"
                      aria-label="Поиск в этом чате"
                      disabled={!activeRoom.capabilities.canSearch || memberActionPending}
                      title="Поиск в этом чате (⌘/Ctrl+F)"
                      aria-expanded={infoPanelTab === 'search'}
                      onClick={() => openChatInfo('search')}
                    >
                      <ChatIcon name="search" />
                    </button>
                    <button
                      type="button"
                      className={styles.chatIconButton}
                      data-chat-part="info-toggle"
                      aria-label="О чате"
                      title="О чате"
                      aria-expanded={Boolean(infoPanelTab && infoPanelTab !== 'search')}
                      aria-controls={infoPanelTab ? 'chat-info-panel' : undefined}
                      disabled={memberActionPending}
                      onClick={() => {
                        if (infoPanelTab && infoPanelTab !== 'search') closeChatInfo();
                        else openChatInfo(lastInfoTab);
                      }}
                    >
                      <ChatIcon name="panel" />
                    </button>
                    {activeRoom.capabilities.canSearch ||
                    activeRoom.capabilities.canHide ||
                    activeRoom.capabilities.canLeave ||
                    activeRoom.capabilities.canCloseGlobally ||
                    activeRoom.capabilities.canManage ? (
                      <div className={styles.chatRoomMenuWrap}>
                        <button
                          type="button"
                          className="chat-room-menu__trigger"
                          data-header-id={activeRoom.id}
                          aria-label="Действия с чатом"
                          aria-haspopup="menu"
                          aria-expanded={isRoomMenuOpen}
                          onClick={() => setIsRoomMenuOpen((open) => !open)}
                        >
                          <ChatIcon name="more" />
                        </button>
                        {isRoomMenuOpen ? (
                          <ChatContextMenu kind="header" anchorId={activeRoom.id} glass onClose={() => setIsRoomMenuOpen(false)}>
                            {headerMenuItems}
                          </ChatContextMenu>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </header>

                {activeRoom.capabilities.canWrite ? <a href="#chat-composer-message" className={styles.composerSkipLink} onClick={event => {
                  event.preventDefault();
                  composerTextareaRef.current?.focus({ preventScroll: true });
                }}>К полю сообщения</a> : null}

                <div className={styles.chatMessageStage} data-chat-part="stage">
                  <div
                    ref={messageListRef}
                    className={styles.chatMessageList}
                    data-chat-part="messages"
                    onScroll={(event) => {
                      const container = event.currentTarget;

                      if (container.scrollTop < 80) {
                        void loadOlderMessages();
                      }

                      if (isAtBottom(container)) {
                        setHasNewMessagesBelow(false);
                      }
                    }}
                  >
                    {isLoadingOlderMessages ? (
                      <div className={styles.chatHistoryLoader}>
                        Загрузка предыдущих сообщений...
                      </div>
                    ) : null}
                    {isLoadingMessages ? (
                      <div className="ui-text-muted">Загрузка сообщений...</div>
                    ) : historyView.length === 0 ? (
                      <div className={styles.chatEmpty}>
                        Пока нет сообщений. Напишите текст или прикрепите файл.
                      </div>
                    ) : (
                      historyView.map((message, messageIndex) => {
                        const isOwn = message.author?.id === user?.id;
                        const isEditing = editingMessageId === message.id;
                        const hasMessageActions = canOpenMessageMenu(message);
                        const previous = historyView[messageIndex - 1];
                        const continues = continuesChatSeries(previous, message, initialUnreadMessageId);
                        const followed = continuesChatSeries(message, historyView[messageIndex + 1], initialUnreadMessageId);
                        const hasAttachments = !message.isDeleted && message.attachments.length > 0;
                        const photosOnly = hasAttachments && message.attachments.every(isAttachmentImage);
                        const moveTextBelowAttachments = hasAttachments && message.messageType !== 'system';
                        const singlePhoto = photosOnly && message.attachments.length === 1;
                        const showPhotoStamp = singlePhoto && !message.text && !isEditing;
                        const reply = message.replyTo;
                        const replySource = reply && !reply.isAccessRestricted && !reply.isDeleted ? visibleMessagesById.get(reply.id) : undefined;
                        const replyPhoto = replySource && !replySource.isDeleted ? replySource.attachments.find(isAttachmentImage) : undefined;
                        const replyExcerpt = reply
                          ? reply.isDeleted || replySource?.isDeleted
                            ? 'Сообщение удалено'
                            : reply.text || chatAttachmentReplyLabel(replySource?.attachments)
                          : 'Сообщение без текста';
                        const messageTime = <time dateTime={message.createdAt} title={new Date(message.createdAt).toLocaleString('ru-RU')}>{chatTime(message.createdAt)}</time>;
                        const messageStamp = (
                          <div className={showPhotoStamp ? pilotStyles.photoStamp : pilotStyles.messageStamp}>
                            {message.editedAt ? <span>изменено</span> : null}
                            {messageTime}
                          </div>
                        );
                        const messageText = message.text ? (
                          <p className={styles.chatMessageText}>
                            {message.messageType === 'system' ? chatSystemText(message.text, getChatSystemTarget(message.metadata)?.href ?? null) : renderChatMentions(message.text, user?.login)}
                            {!hasAttachments ? <span className={pilotStyles.inlineStamp}>
                              {message.editedAt ? 'изменено ' : ''}
                              {messageTime}
                            </span> : null}
                          </p>
                        ) : null;

                        return (
                          <React.Fragment key={message.id}>
                            {(!previous || chatDayKey(previous.createdAt) !== chatDayKey(message.createdAt)) ? (
                              <div className={pilotStyles.dayDivider}><time dateTime={message.createdAt}>{chatDayLabel(message.createdAt)}</time></div>
                            ) : null}
                            {initialUnreadMessageId === message.id ? (
                              <div className={styles.chatUnreadDivider}>
                                <span>Новые сообщения</span>
                              </div>
                            ) : null}
                            <article
                              data-message-id={message.id}
                              tabIndex={hasMessageActions ? message.id === tabStopMessageId ? 0 : -1 : undefined}
                              aria-haspopup={hasMessageActions ? 'menu' : undefined}
                              aria-keyshortcuts={hasMessageActions ? 'Shift+F10' : undefined}
                              onFocus={event => {
                                if (event.target === event.currentTarget) setFocusedMessage({ roomId: activeRoom.id, messageId: message.id });
                              }}
                              data-chat-highlighted={highlightedMessageId === message.id || undefined}
                              data-chat-tone={message.messageType === 'system' ? 'system' : isOwn ? 'own' : 'incoming'}
                              data-chat-continuation={continues || undefined}
                              data-chat-followed={followed || undefined}
                              data-chat-single-photo={singlePhoto && !isEditing || undefined}
                              data-chat-attachments={hasAttachments && !isEditing ? photosOnly ? 'photos' : 'files' : undefined}
                              data-chat-quick-reaction={message.capabilities.canReact && !isEditing || undefined}
                              className={`chat-message ${
                                message.messageType === 'system'
                                  ? styles.chatMessageSystem
                                  : isOwn
                                    ? styles.chatMessageOwn
                                    : ''
                              }${
                                highlightedMessageId === message.id
                                  ? ` ${styles.chatMessageHighlighted}`
                                  : ''
                              }`}
                              onContextMenu={(event) => {
                                if (window.getSelection()?.toString()) return;
                                if (!hasMessageActions || (event.target as Element).closest('.attachment-preview-stack')) return;
                                if (!message.isDeleted) {
                                  event.preventDefault();
                                  messageMenuPoint.current = { x: event.clientX, y: event.clientY };
                                  setRoomContext(null);
                                  setOpenMessageActionsId(message.id);
                                  setOpenReactionUsersId(null);
                                }
                              }}
                              onTouchStart={(event) => {
                                clearMessageLongPressTimer();
                                reactionTouch.current = null;
                                if (
                                  (event.target as HTMLElement).closest(
                                    'button, a, input, textarea, .attachment-preview-stack',
                                  )
                                ) {
                                  lastReactionTap.current = null;
                                  return;
                                }
                                const touch = event.touches[0];
                                if (message.capabilities.canReact && !isEditing && event.touches.length === 1 && touch) {
                                  reactionTouch.current = { id: message.id, x: touch.clientX, y: touch.clientY, at: performance.now() };
                                } else lastReactionTap.current = null;
                                if (hasMessageActions) {
                                  messageLongPressTimerRef.current =
                                    window.setTimeout(() => {
                                      if (window.getSelection()?.toString()) return;
                                      reactionTouch.current = null;
                                      lastReactionTap.current = null;
                                      messageMenuPoint.current = touch ? { x: touch.clientX, y: touch.clientY } : undefined;
                                      setRoomContext(null);
                                      setOpenMessageActionsId(message.id);
                                      setOpenReactionUsersId(null);
                                    }, 480);
                                }
                              }}
                              onTouchEnd={(event) => {
                                clearMessageLongPressTimer();
                                const start = reactionTouch.current;
                                reactionTouch.current = null;
                                const touch = event.changedTouches[0];
                                if (!start || !touch || event.touches.length || start.id !== message.id || window.getSelection()?.toString()) return;
                                const ended = { id: message.id, x: touch.clientX, y: touch.clientY, at: performance.now() };
                                const gesture = classifyReactionTap(start, ended, lastReactionTap.current);
                                lastReactionTap.current = gesture === 'first' ? ended : null;
                                if (gesture === 'double') void handleToggleHeart(message);
                              }}
                              onTouchMove={(event) => {
                                clearMessageLongPressTimer();
                                const touch = event.touches[0];
                                if (reactionTouch.current && touch && movedBeyondReactionTap(reactionTouch.current, { x: touch.clientX, y: touch.clientY })) {
                                  reactionTouch.current = null;
                                  lastReactionTap.current = null;
                                }
                              }}
                              onTouchCancel={() => {
                                clearMessageLongPressTimer();
                                reactionTouch.current = null;
                                lastReactionTap.current = null;
                              }}
                              onKeyDown={(event) => {
                                if (hasMessageActions && event.target === event.currentTarget && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                                  const index = menuMessages.findIndex(item => item.id === message.id);
                                  const next = menuMessages[index + (event.key === 'ArrowUp' ? -1 : 1)];
                                  if (next) {
                                    event.preventDefault();
                                    messageListRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(next.id)}"]`)?.focus();
                                  }
                                  return;
                                }
                                if (
                                  hasMessageActions && event.currentTarget === event.target &&
                                  (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
                                ) {
                                  event.preventDefault();
                                  messageMenuPoint.current = undefined;
                                  setOpenMessageActionsId(message.id);
                                }
                              }}
                            >
                              {!isOwn && activeRoom.roomType !== 'direct' ? (
                                <div className={pilotStyles.messageAuthor}>{message.messageType === 'system' ? 'Система' : getUserDisplayName(message.author)}</div>
                              ) : null}

                              {isEditing && !message.isDeleted ? (
                                <div className={styles.chatEditBox}>
                                  <textarea
                                    aria-label="Редактировать сообщение"
                                    value={editingText}
                                    onChange={(event) =>
                                      setEditingText(event.target.value)
                                    }
                                    rows={3}
                                  />
                                  <div className="ui-inline">
                                    <Button
                                      disabled={!message.capabilities.canEdit}
                                      onClick={() => void handleEdit(message)}
                                    >
                                      Сохранить
                                    </Button>
                                    <Button
                                      onClick={() => {
                                        setEditingMessageId(null);
                                        setEditingText('');
                                      }}
                                    >
                                      Отмена
                                    </Button>
                                  </div>
                                  {!message.capabilities.canEdit ? (
                                    <p className={styles.hint} role="status">Нет права изменять это сообщение.</p>
                                  ) : null}
                                </div>
                              ) : (
                                <>
                                  {message.replyTo ? (
                                    <div className={pilotStyles.replyPreview}>
                                      {replyPhoto ? <AttachmentThumbnail fileId={replyPhoto.id} /> : null}
                                      <strong>
                                        {message.replyTo.isAccessRestricted
                                          ? 'Недоступное сообщение'
                                          : message.replyTo.author
                                            ? getUserDisplayName(
                                                message.replyTo.author,
                                              )
                                            : 'Система'}
                                      </strong>
                                      {!message.replyTo.isAccessRestricted ? (
                                        <span>
                                          {replyExcerpt}
                                        </span>
                                      ) : null}
                                    </div>
                                  ) : null}
                                  {message.forwardedFrom ? (
                                    <div className={styles.chatForwardedLabel}>
                                      {message.forwardedFrom.isAccessRestricted
                                        ? 'Исходное сообщение недоступно'
                                        : `Переслано · ${
                                            message.forwardedFrom.author
                                              ? getUserDisplayName(
                                                  message.forwardedFrom.author,
                                                )
                                              : 'Пользователь'
                                          }`}
                                    </div>
                                  ) : null}
                                  {!moveTextBelowAttachments ? messageText : null}
                                  {message.messageType === 'system' ? (() => {
                                    const target = getChatSystemTarget(message.metadata);
                                    return target ? <ButtonLink variant="ghost" size="sm" href={target.href}>{target.label}</ButtonLink> : null;
                                  })() : null}
                                  {hasAttachments ? (
                                    <div className={pilotStyles.messageAttachments}>
                                      <AttachmentPreviewList files={message.attachments} chat chatMessage
                                        getMessageContext={() => attachmentMessageContext(message, () => openSearchMessage(message.chatRoomId, message.id), () => void handleToggleHeart(message))} />
                                      {showPhotoStamp ? messageStamp : null}
                                    </div>
                                  ) : null}
                                  {moveTextBelowAttachments ? messageText : null}
                                  {!message.isDeleted &&
                                  (message.reactionCounts.heart ?? 0) > 0 ? (
                                    <div className={styles.chatMessageFooter}>
                                        <div className={`${styles.chatReactionGroup} ${pilotStyles.reactionGroup}`}>
                                          {message.capabilities.canReact ? (
                                            <button type="button"
                                              className={`chat-reaction-chip ${pilotStyles.reactionChip}`}
                                              aria-pressed={message.myReactions.includes('heart')}
                                              aria-label={`${message.myReactions.includes('heart') ? 'Убрать' : 'Поставить'} реакцию «Сердце». Всего: ${message.reactionCounts.heart}`}
                                              onClick={() => void handleToggleHeart(message)}>
                                              <ChatIcon name="heart" />
                                              <span>{message.reactionCounts.heart}</span>
                                            </button>
                                          ) : null}
                                          <button
                                            type="button"
                                            className={`chat-reaction-chip${message.myReactions.includes('heart') ? ' is-active' : ''}${message.capabilities.canReact ? ` ${pilotStyles.reactionPeopleButton}` : ''}`}
                                            aria-expanded={
                                              openReactionUsersId === message.id
                                            }
                                            aria-label={`Сердце: ${message.reactionCounts.heart}. Показать, кто поставил реакцию`}
                                            onClick={() => {
                                              setOpenReactionUsersId(
                                                (current) =>
                                                  current === message.id
                                                    ? null
                                                    : message.id,
                                              );
                                              setOpenMessageActionsId(null);
                                            }}
                                          >
                                            {!message.capabilities.canReact ? <><ChatIcon name="heart" /><span>{message.reactionCounts.heart}</span></> : null}
                                            <span
                                              className={styles.chatReactionAvatars}
                                              aria-hidden="true"
                                            >
                                              {(
                                                message.reactionUsers.heart ??
                                                []
                                              )
                                                .slice(0, 3)
                                                .map((reactor) => (
                                                  <span
                                                    key={reactor.id}
                                                    title={reactor.fullName}
                                                  >
                                                    {reactor.fullName
                                                      .trim()
                                                      .charAt(0) || '?'}
                                                  </span>
                                                ))}
                                            </span>
                                            {message.capabilities.canReact && !message.reactionUsers.heart?.length ? <ChatIcon name="people" /> : null}
                                          </button>
                                          {openReactionUsersId ===
                                          message.id ? (
                                            <div
                                              className={styles.chatReactionPeople}
                                              role="status"
                                              aria-label="Поставили реакцию"
                                            >
                                              {(
                                                message.reactionUsers.heart ??
                                                []
                                              ).map((reactor) => (
                                                <span key={reactor.id}>
                                                  {reactor.fullName}
                                                </span>
                                              ))}
                                            </div>
                                          ) : null}
                                        </div>
                                    </div>
                                  ) : null}
                                </>
                              )}
                              {!showPhotoStamp && (!message.text || hasAttachments || isEditing) ? messageStamp : null}
                              {openMessageActionsId === message.id ? (
                                <ChatContextMenu
                                  glass
                                  anchorId={message.id}
                                  point={messageMenuPoint.current}
                                  onClose={() => setOpenMessageActionsId(null)}
                                  reactions={message.capabilities.canReact ? (
                                      <button type="button" role="menuitemcheckbox" aria-checked={message.myReactions.includes('heart')}
                                        aria-label={message.myReactions.includes('heart') ? 'Убрать реакцию «Сердце»' : 'Поставить реакцию «Сердце»'}
                                        onClick={() => { setOpenMessageActionsId(null); void handleToggleHeart(message); }}>
                                        <ChatIcon name="heart" />
                                      </button>
                                  ) : null}
                                >
                                  {message.capabilities.canReply ? (
                                    <Button
                                      role="menuitem"
                                      onClick={() => {
                                        setReplyingTo(message);
                                        setOpenMessageActionsId(null);
                                        composerFormRef.current
                                          ?.querySelector('textarea')
                                          ?.focus();
                                      }}
                                    >
                                      <ChatIcon name="reply" />
                                      Ответить
                                    </Button>
                                  ) : null}
                                  {message.text ? (
                                    <Button role="menuitem" onClick={() => {
                                      setOpenMessageActionsId(null);
                                      const source = message.text;
                                      if (source) void navigator.clipboard.writeText(source).catch(() => setError('Не удалось скопировать текст.'));
                                    }}><ChatIcon name="copy" />Копировать текст</Button>
                                  ) : null}
                                  {message.capabilities.canForward ? (
                                    <Button
                                      role="menuitem"
                                      onClick={() => openMessageForwarding(message)}
                                    >
                                      <ChatIcon name="forward" />
                                      Переслать
                                    </Button>
                                  ) : null}
                                  {message.capabilities.canEdit ? (
                                    <Button
                                      role="menuitem"
                                      onClick={() => {
                                        setEditingMessageId(message.id);
                                        setEditingText(message.text ?? '');
                                        setOpenMessageActionsId(null);
                                      }}
                                    >
                                      <ChatIcon name="edit" />
                                      Редактировать
                                    </Button>
                                  ) : null}
                                  {message.capabilities.canDelete ? (
                                    <button
                                      type="button"
                                      className="is-danger"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMessageActionsId(null);
                                        void handleDeleteMessage(message);
                                      }}
                                    >
                                      <ChatIcon name="trash" />
                                      Удалить
                                    </button>
                                  ) : null}
                                </ChatContextMenu>
                              ) : null}
                            </article>
                          </React.Fragment>
                        );
                      })
                    )}
                    <div
                      ref={bottomSentinelRef}
                      className={styles.chatBottomSentinel}
                      aria-hidden
                    />
                  </div>
                  {hasNewMessagesBelow ? (
                    <button
                      type="button"
                      className={styles.chatNewMessagesButton}
                      onClick={() => scrollMessagesToBottom('smooth')}
                    >
                      Новые сообщения ниже
                    </button>
                  ) : null}
                  {hasNewerMessages ? (
                    <button
                      type="button"
                      className={styles.chatLatestMessagesButton}
                      onClick={() => void loadLatestMessages()}
                    >
                      К последним сообщениям
                    </button>
                  ) : null}
                </div>

                {activeRoom.capabilities.canWrite ? (
                  <form
                    ref={composerFormRef}
                    className={styles.chatComposer}
                    data-chat-part="composer"
                    onSubmit={handleSend}
                  >
                    {replyingTo ? (
                      <div className={styles.chatComposerReply} data-chat-part="reply-draft">
                        <ChatIcon name="reply" />
                        <div>
                          <strong>
                            Ответ для{' '}
                            {replyingTo.author
                              ? getUserDisplayName(replyingTo.author)
                              : 'Система'}
                          </strong>
                          <span>
                            {replyingTo.text || chatAttachmentReplyLabel(replyingTo.attachments)}
                          </span>
                        </div>
                        <IconButton aria-label="Отменить ответ" title="Отменить ответ" onClick={() => {
                          setReplyingTo(null);
                          composerTextareaRef.current?.focus();
                        }}><ChatIcon name="close" /></IconButton>
                      </div>
                    ) : null}
                    {files.length > 0 ? (
                      <div className={styles.chatPendingFiles}>
                        <PendingMediaList
                          files={files}
                          onRemove={removePendingFile}
                          chat
                          uploadProgress={uploadBatch.current?.roomId === activeRoomId ? attachmentProgress : undefined}
                          publishing={publishingAttachments && uploadBatch.current?.roomId === activeRoomId}
                        />
                      </div>
                    ) : null}
                    <ChatMentionOptions roomId={activeRoom.id} mentions={mentions} inputRef={composerTextareaRef} />
                    <div className={styles.chatComposerInputRow} data-chat-part="composer-input">
                      <AttachmentTrigger
                        title="Прикрепить файл (⌘/Ctrl+Shift+U)"
                        onClick={() => attachmentInputRef.current?.click()}
                      />
                      <input
                        ref={attachmentInputRef}
                        hidden
                        type="file"
                        multiple
                        aria-label="Прикрепить фото или файл"
                        onChange={(event) => {
                          const selectedFiles = Array.from(
                            event.currentTarget.files ?? [],
                          );
                          addPendingFiles(selectedFiles);
                          event.currentTarget.value = '';
                        }}
                      />
                      <textarea
                        id="chat-composer-message"
                        ref={composerTextareaRef}
                        value={text}
                        onChange={event => {
                          setText(event.target.value);
                          mentions.setCaret(event.target.selectionStart);
                        }}
                        onSelect={event => mentions.setCaret(event.currentTarget.selectionStart)}
                        onBlur={mentions.close}
                        aria-autocomplete={mentions.options.length ? 'list' : undefined}
                        aria-controls={mentions.options.length ? mentions.id : undefined}
                        aria-activedescendant={mentions.options.length ? `${mentions.id}-${mentions.selectedIndex}` : undefined}
                        onKeyDown={handleTextKeyDown}
                        onPaste={(event) => {
                          const pastedFiles = Array.from(
                            event.clipboardData.items,
                          )
                            .filter((item) => item.kind === 'file')
                            .map((item) => item.getAsFile())
                            .filter((file): file is File => file !== null);
                          if (pastedFiles.length > 0) {
                            event.preventDefault();
                            addPendingFiles(pastedFiles);
                          }
                        }}
                        placeholder="Сообщение"
                        aria-label="Сообщение"
                        rows={1}
                      />
                      <Button variant="primary"
                        type="submit"
                        aria-label={
                          isSending
                            ? 'Отправка сообщения'
                            : 'Отправить сообщение'
                        }
                        title="Отправить сообщение (Enter)"
                        disabled={
                          isSending || (!text.trim() && files.length === 0)
                        }
                      >
                        <ChatIcon name="send" />
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className={styles.chatReadonlyNotice}>Только чтение</div>
                )}
              </>
            ) : (
              <div className={styles.chatEmpty} data-chat-part="empty">
                <ChatIcon name="people" />
                <strong>Выберите чат</strong>
                <span>Переписка откроется здесь.</span>
              </div>
            )}
          </Surface>
          {activeRoom && infoPanelTab ? (
            <ChatInfoPanel
              key={activeRoom.id}
              tab={infoPanelTab}
              busy={memberActionPending}
              onTabChange={openChatInfo}
              onClose={closeChatInfo}
              heading={(
                <div className={pilotStyles.panelIdentity}>
                  {activeRoom.roomType === 'group' && activeRoom.capabilities.canManage ? <button type="button" className={pilotStyles.avatarPicker}
                    aria-label="Изменить фото группы" title="Изменить фото группы" onClick={() => setRoomAvatarId(activeRoom.id)}>
                    <UserAvatar fullName={getRoomDisplayTitle(activeRoom)} size="medium" decorative photoUrl={roomAvatarUrl(activeRoom)} />
                    <span className={pilotStyles.avatarPickerIcon}><ChatIcon name="edit" /></span>
                  </button> : <UserAvatar fullName={getRoomDisplayTitle(activeRoom)} size="medium" decorative photoUrl={roomAvatarUrl(activeRoom)} />}
                  <div>
                    <strong>{getRoomDisplayTitle(activeRoom)}</strong>
                    <span>{infoPanelTab === 'search' ? 'Поиск в переписке' : `Участники: ${activeRoom.participantCount}`}</span>
                  </div>
                </div>
              )}
            >
              {infoPanelTab === 'members' ? participantContent : (
                <ChatPanelExplorer
                  key={clearedAt ?? activeRoom.id}
                  roomId={activeRoom.id}
                  canSearch={roomsRevision === accessRevision && activeRoom.capabilities.canSearch === true}
                  tab={infoPanelTab}
                  getMessageContext={(source, goToSource, updateReaction) => {
                    const message = messages.find(item => item.id === source.id) ?? source;
                    return attachmentMessageContext(message, goToSource, () => {
                      void handleToggleHeart(message).then(updated => { if (updated) updateReaction(updated); });
                    }, true);
                  }}
                  onMessage={(messageId) => {
                    closeChatInfo();
                    openSearchMessage(activeRoom.id, messageId);
                  }}
                />
              )}
            </ChatInfoPanel>
          ) : null}
        </div>

        {(canCreateDirectChat || canCreateGroupChat) && isCreateRoomOpen ? (
          <Dialog
            open
            onOpenChange={(open) => setIsCreateRoomOpen(open)}
            className={`${styles.dialog} ${pilotStyles.dialog}`}
            data-chat-dialog="create"
            title={
              newRoomMode === 'group' && groupDetailsStep
                ? 'Новая группа'
                : 'Новый чат'
            }
            footer={
              <div className={styles.dialogActions}>
                <span className={pilotStyles.selectionSummary} aria-live="polite">Выбрано: {newRoomMode === 'direct' ? Number(Boolean(directTargetUserId)) : newRoomParticipantIds.length}</span>
                {newRoomMode === 'group' && groupDetailsStep ? (
                  <Button
                    onClick={() => setGroupDetailsStep(false)}
                  >
                    Назад
                  </Button>
                ) : (
                  <Button
                    onClick={() => setIsCreateRoomOpen(false)}
                  >
                    Отмена
                  </Button>
                )}
                {newRoomMode === 'group' && !groupDetailsStep ? (
                  <Button key="chat-create-next" variant="primary"
                    type="button"
                    disabled={!newRoomParticipantIds.length}
                    onClick={(event) => { event.preventDefault(); setGroupDetailsStep(true); }}
                  >
                    Далее
                  </Button>
                ) : (
                  <Button key="chat-create-submit" variant="primary"
                    type="submit"
                    form="chat-create-form"
                    aria-busy={isCreatingRoom || undefined}
                    disabled={isCreateRoomDisabled}
                  >
                    {newRoomMode === 'direct'
                      ? 'Открыть чат'
                      : 'Создать группу'}
                  </Button>
                )}
              </div>
            }
          >
            <form
              id="chat-create-form"
              className={styles.dialogForm}
              onSubmit={handleCreateRoom}
            >
              {!(newRoomMode === 'group' && groupDetailsStep) ? (
                <div className={styles.tabs} role="group" aria-label="Тип чата">
                  {canCreateDirectChat ? (
                    <Button
                      aria-pressed={newRoomMode === 'direct'}
                      onClick={() => setNewRoomMode('direct')}
                    >
                      Личный чат
                    </Button>
                  ) : null}
                  {canCreateGroupChat ? (
                    <Button
                      aria-pressed={newRoomMode === 'group'}
                      onClick={() => setNewRoomMode('group')}
                    >
                      Группа
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {newRoomMode === 'direct' ? (
                <ParticipantPicker
                  candidates={directParticipants}
                  selectedIds={directTargetUserId ? [directTargetUserId] : []}
                  onChange={(ids) => setDirectTargetUserId(ids.at(-1) ?? '')}
                  placeholder="Найти собеседника"
                />
              ) : groupDetailsStep ? (
                <>
                  <label className={styles.field}>
                    <span>Название группы</span>
                    <input
                      autoFocus
                      value={newRoomTitle}
                      onChange={(event) => setNewRoomTitle(event.target.value)}
                      placeholder="Введите название"
                    />
                  </label>
                  <div className={styles.listHeading}>
                    Участники · {newRoomParticipantIds.length}
                  </div>
                  <div className={styles.peopleList} data-chat-part="create-selected">
                    {directParticipants
                      .filter((person) =>
                        newRoomParticipantIds.includes(person.id),
                      )
                      .map((person) => (
                        <div className={styles.personRow} key={person.id}>
                          <UserAvatar fullName={getUserDisplayName(person)} />
                          <span>
                            <strong>{getUserDisplayName(person)}</strong>
                            <small>{getUserSecondaryLabel(person)}</small>
                          </span>
                        </div>
                      ))}
                  </div>
                </>
              ) : (
                <ParticipantPicker
                  candidates={directParticipants}
                  selectedIds={newRoomParticipantIds}
                  onChange={setNewRoomParticipantIds}
                  placeholder="Добавить участников"
                />
              )}
              {error ? (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              ) : null}
            </form>
          </Dialog>
        ) : null}

        {activeRoom?.capabilities.canManage && isRoomSettingsOpen ? (
          <Dialog
            open
            onOpenChange={setIsRoomSettingsOpen}
            title="Редактировать чат"
            className={`${styles.dialog} ${pilotStyles.dialog}`}
            footer={
              <div className={styles.dialogActions}>
                <Button
                  onClick={() => setIsRoomSettingsOpen(false)}
                >
                  Отмена
                </Button>
                <Button variant="primary"
                  type="submit"
                  form="chat-rename-form"
                  disabled={!renameTitle.trim()}
                >
                  Сохранить
                </Button>
              </div>
            }
          >
            <form
              id="chat-rename-form"
              className={styles.dialogForm}
              onSubmit={handleRenameRoom}
            >
              <label className={styles.field}>
                <span>Название чата</span>
                <input
                  autoFocus
                  value={renameTitle}
                  onChange={(event) => setRenameTitle(event.target.value)}
                  aria-label="Название чата"
                  data-dialog-initial-focus
                />
              </label>
              {error ? (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              ) : null}
            </form>
          </Dialog>
        ) : null}

        {forwardingMessage ? (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) {
                setForwardingMessage(null);
                setForwardTargetRoomId('');
              }
            }}
            title="Переслать сообщение"
            className={`${styles.dialog} ${pilotStyles.dialog}`}
            footer={
              <div className={styles.dialogActions}>
                <Button
                  onClick={() => {
                    setForwardingMessage(null);
                    setForwardTargetRoomId('');
                  }}
                >
                  Отмена
                </Button>
                <Button variant="primary"
                  type="submit"
                  form="chat-forward-form"
                  disabled={isForwarding || !forwardTargetRooms.some((room) => room.id === forwardTargetRoomId) ||
                    !canForwardMessage(forwardingMessage, messages)}
                >
                  {isForwarding ? 'Пересылаем…' : 'Переслать'}
                </Button>
              </div>
            }
          >
            <form
              id="chat-forward-form"
              className={styles.dialogForm}
              onSubmit={handleForwardMessage}
            >
              <div className={styles.searchField}>
                <ChatIcon name="search" />
                <input
                  autoFocus
                  value={forwardQuery}
                  onChange={(event) => setForwardQuery(event.target.value)}
                  aria-label="Найти чат для пересылки"
                  data-dialog-initial-focus
                  placeholder="Кому переслать"
                />
              </div>
              <div className={styles.peopleList}>
                {forwardTargetRooms
                  .filter((room) =>
                    getRoomDisplayTitle(room)
                      .toLocaleLowerCase('ru')
                      .includes(forwardQuery.toLocaleLowerCase('ru')),
                  )
                  .map((room) => (
                    <button
                      type="button"
                      key={room.id}
                      className={styles.personRow}
                      aria-pressed={forwardTargetRoomId === room.id}
                      onClick={() => setForwardTargetRoomId(room.id)}
                    >
                      <UserAvatar fullName={getRoomDisplayTitle(room)} />
                      <strong data-chat-part="room-title">{getRoomDisplayTitle(room)}</strong>
                      <span
                        className={styles.selectionCheck}
                        aria-hidden="true"
                      >
                        {forwardTargetRoomId === room.id ? '✓' : ''}
                      </span>
                    </button>
                  ))}
              </div>
              {!canForwardMessage(forwardingMessage, messages) ? (
                <p className={styles.hint} role="status">Нет права пересылать это сообщение.</p>
              ) : null}
              {!forwardTargetRooms.length ? (
                <p className={styles.hint}>
                  Нет доступных чатов для пересылки.
                </p>
              ) : null}
              {error ? (
                <p role="alert" className={styles.error}>
                  {error}
                </p>
              ) : null}
            </form>
          </Dialog>
        ) : null}
      </div>
      </AccessSnapshotBoundary>
    </>
  );
}
