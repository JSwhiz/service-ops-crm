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
  closeChatRoom,
  createDirectChat,
  createGroupChat,
  deleteChatMessage,
  editChatMessage,
  forwardChatMessage,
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
import { AttachmentPreviewList } from '@/shared/ui/media-entry/attachment-preview-list';
import { AttachmentTrigger } from '@/shared/ui/media-entry/attachment-trigger';
import { getChatSystemTarget } from '@/shared/lib/safe-local-target';
import { PendingMediaList } from '@/shared/ui/media-entry/pending-media-list';
import { ChatIcon } from './chat-icon';
import { ChatExplorer } from './chat-explorer';
import { ChatInfoFrame } from './chat-info-frame';
import { chatDayKey, chatDayLabel, chatTime, chatListDate, chatExcerpt, chatSystemText } from './chat-display';
import { ChatMembershipManagement } from './chat-membership-management';
import { Dialog, useConfirm, useReasonPrompt } from '@/shared/ui/overlays';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { ChatMessageMenu } from './chat-message-menu';
import styles from './chat-ui.module.css';
import pilotStyles from './chat-telegram-pilot.module.css';
import { Alert, Button, ButtonLink, IconButton, Surface } from '@/shared/ui/foundation';
import { SearchableSelect } from '@/shared/ui/searchable-select/searchable-select';

type RealtimePayload = {
  type?: string;
  roomId?: string;
  payload?: unknown;
};

function getRealtimeMessageId(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || !('messageId' in payload)) {
    return null;
  }

  const messageId = (payload as { messageId?: unknown }).messageId;

  return typeof messageId === 'string' && messageId ? messageId : null;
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

type LoadedMessagesResult = {
  messages: ChatMessage[];
  isLatestWindow: boolean;
};

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : fallback;
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return 'нет активности';
  }

  return new Date(value).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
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
  const isTelegramPilot = process.env.NODE_ENV === 'development' && searchParams.get('appearance') === 'telegram';
  const requestedRoomId = searchParams.get('roomId');
  const requestedRoomCode = searchParams.get('room');
  const handledRoomLink = useRef<string | null>(null);
  const { user } = useAuth();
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
    ? rooms.filter((room) => room.capabilities.canSearch).map((room) => room.id).sort() : [];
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
  const [openMessageActionsId, setOpenMessageActionsId] = useState<
    string | null
  >(null);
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
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [forwardingMessage, setForwardingMessage] =
    useState<ChatMessage | null>(null);
  const [forwardTargetRoomId, setForwardTargetRoomId] = useState('');
  const [isLoadingRooms, setIsLoadingRooms] = useState(true);
  const [isLoadingArchivedRooms, setIsLoadingArchivedRooms] = useState(false);
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [hasNewerMessages, setHasNewerMessages] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isCreateRoomOpen, setIsCreateRoomOpen] = useState(false);
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const createPendingRef = useRef(false);
  const [isRoomSettingsOpen, setIsRoomSettingsOpen] = useState(false);
  const [isParticipantsPanelOpen, setIsParticipantsPanelOpen] = useState(false);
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
        if (!canUseRoom(activeRoomId, 'canSearch')) return;
        event.preventDefault();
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

  // A completed request owns only the room and private form that started it.
  // Replacing a token also fences A→B→A and close/reopen transitions.
  const chatOperationRef = useRef({ roomId: activeRoomId, accessRevision });
  if (chatOperationRef.current.roomId !== activeRoomId || chatOperationRef.current.accessRevision !== accessRevision) {
    chatOperationRef.current = { roomId: activeRoomId, accessRevision };
  }
  const captureChatOperation = (): typeof chatOperationRef.current => chatOperationRef.current;
  const isCurrentChatOperation = (operation: ReturnType<typeof captureChatOperation>): boolean =>
    chatOperationRef.current === operation;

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
      if (event.key === 'Escape') {
        setOpenMessageActionsId(null);
        setOpenReactionUsersId(null);
        setIsRoomMenuOpen(false);
      }
    };
    const closeMenusOutside = (event: PointerEvent): void => {
      const target = event.target;
      if (
        target instanceof Element &&
        !target.closest(
          '.chat-message-menu, .chat-message__more, .chat-reaction-chip, .chat-room-menu, .chat-room-menu__trigger',
        )
      ) {
        setOpenMessageActionsId(null);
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

  const latestMessageId = messages.at(-1)?.id ?? null;

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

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
  ): Promise<LoadedMessagesResult> => {
    setIsLoadingMessages(true);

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

      return {
        messages: nextMessages,
        isLatestWindow: isLatestWindowRef.current,
      };
    } finally {
      setIsLoadingMessages(false);
    }
  };

  const loadSearchMessageWindow = async (
    roomId: string,
    messageId: string,
  ): Promise<void> => {
    setIsLoadingMessages(true);

    try {
      const windowResult = await listChatMessagesAround(roomId, messageId);

      if (activeRoomIdRef.current !== roomId) {
        return;
      }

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
    } finally {
      setIsLoadingMessages(false);
    }
  };

  const loadLatestMessages = async (): Promise<void> => {
    const roomId = activeRoomIdRef.current;

    if (!roomId) {
      return;
    }

    setIsLoadingMessages(true);
    setError(null);

    try {
      const latestMessages = await listChatMessages(roomId, { limit: 50 });
      setMessages(latestMessages);
      setHasOlderMessages(latestMessages.length === 50);
      setHasNewerMessages(false);
      isLatestWindowRef.current = true;
      setHighlightedMessageId(null);
      setInitialUnreadMessageId(null);
      pendingScrollToBottomRef.current = true;
    } catch (loadError) {
      setError(
        getErrorMessage(loadError, 'Не удалось загрузить последние сообщения.'),
      );
    } finally {
      setIsLoadingMessages(false);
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

    const refreshPromise = (async (): Promise<void> => {
      const currentMessages = messagesRef.current;

      if (isLatestWindowRef.current) {
        const nextMessages = await listChatMessages(roomId, { limit: 50 });

        if (activeRoomIdRef.current !== roomId) {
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

      if (activeRoomIdRef.current !== roomId) {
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
    const firstMessageId = messages.at(0)?.id;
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

    const previousScrollHeight = container.scrollHeight;
    const previousScrollTop = container.scrollTop;
    isLoadingOlderMessagesRef.current = true;
    setIsLoadingOlderMessages(true);

    try {
      const olderMessages = await listChatMessages(roomId, {
        before: firstMessageId,
        limit: 50,
      });

      if (activeRoomIdRef.current !== roomId) {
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

          if (currentContainer && activeRoomIdRef.current === roomId) {
            currentContainer.scrollTop =
              previousScrollTop +
              (currentContainer.scrollHeight - previousScrollHeight);
          }
        });
      });
    } catch (loadError) {
      setError(
        getErrorMessage(
          loadError,
          'Не удалось загрузить предыдущие сообщения.',
        ),
      );
    } finally {
      isLoadingOlderMessagesRef.current = false;
      setIsLoadingOlderMessages(false);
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
  ): void => {
    const tryMarkRead = (attempt = 0): void => {
      if (activeRoomIdRef.current !== roomId) {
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
    setMessages([]);
    setInitialUnreadMessageId(null);
    setHasNewMessagesBelow(false);
    setHasOlderMessages(false);
    isLoadingOlderMessagesRef.current = false;
    setIsLoadingOlderMessages(false);
    setRoomParticipants([]);
    setReplyingTo(null);
    setForwardingMessage(null);
    setForwardTargetRoomId('');
    setIsRoomSettingsOpen(false);
    setIsParticipantsPanelOpen(false);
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
      ).catch((loadError) => {
        setError(
          getErrorMessage(loadError, 'Не удалось открыть найденное сообщение.'),
        );
        setMessages([]);
        isInitialScrollPendingRef.current = false;
      });
      return;
    }

    void loadMessages(activeRoomId, {
      scheduleInitial: true,
      roomSnapshot,
    })
      .then((result) => {
        const latestLoadedMessageId = result.messages.at(-1)?.id;

        if (result.isLatestWindow && latestLoadedMessageId) {
          scheduleMarkLatestMessageRead(activeRoomId, latestLoadedMessageId);
        }
      })
      .catch((loadError) => {
        setError(getErrorMessage(loadError, 'Не удалось загрузить сообщения.'));
        setMessages([]);
        isInitialScrollPendingRef.current = false;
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

    if (!activeRoomId || isSending) {
      return;
    }

    const roomId = activeRoomId;
    const revision = roomAccessRef.current.accessRevision;
    const isCurrentSend = (): boolean => {
      const current = roomAccessRef.current;
      return activeRoomIdRef.current === roomId && current.accessRevision === revision &&
        current.roomsRevision === revision &&
        current.rooms.some((room) => room.id === roomId && room.capabilities.canWrite);
    };
    if (!isCurrentSend()) return;

    setIsSending(true);
    setError(null);
    pendingScrollToBottomRef.current = true;
    setHasNewMessagesBelow(false);

    try {
      const sentMessage = await sendChatMessage({
        roomId,
        text,
        files,
        replyToMessageId: replyingTo?.id,
      });
      if (!isCurrentSend()) return;
      setText('');
      setFiles([]);
      setReplyingTo(null);
      setMessages((current) =>
        current.some((message) => message.id === sentMessage.id)
          ? current
          : [...current, sentMessage],
      );
      void refreshRoomLists().catch(() => undefined);
    } catch (sendError) {
      if (isCurrentSend()) setError(getErrorMessage(sendError, 'Не удалось отправить сообщение.'));
    } finally {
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
      const confirmed = await confirm({ title: 'Вернуть автоматическое участие?', consequence: `${getUserDisplayName(participant.user)} будет участвовать по текущим правилам комнаты. Ручное добавление или исключение отменится.`, confirmLabel: 'Вернуть автоматическое' });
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
    if (isCurrentChatOperation(operation)) resetActiveChatSelection();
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

    if (!forwardingMessage || !forwardTargetRoomId || !canUseRoom(forwardTargetRoomId, 'canForwardToRoom') ||
      !messagesRef.current.some((message) => message.id === forwardingMessage?.id && message.capabilities.canForward)) {
      return;
    }

    const operation = captureChatOperation();
    const intent = forwardIntentRef.current;
    setError(null);

    try {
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
    }
  };

  const handleToggleHeart = async (message: ChatMessage): Promise<void> => {
    setError(null);

    try {
      const updatedMessage = await toggleChatMessageHeart(message.id);
      setMessages((current) =>
        current.map((currentMessage) =>
          currentMessage.id === updatedMessage.id
            ? updatedMessage
            : currentMessage,
        ),
      );
    } catch (reactionError) {
      setError(getErrorMessage(reactionError, 'Не удалось изменить реакцию.'));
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
  const activeRoomTypeLabel = activeRoom ? getRoomTypeLabel(activeRoom) : '';
  const layoutClassName = `${styles.chatLayout}${
    isRoomListOpen ? ` ${styles.chatLayoutRoomListOpen}` : ''
  }`;
  const selectRoom = useCallback((roomId: string): void => {
    setExplorer(null);
    pendingSearchMessageRef.current = null;
    setHighlightedMessageId(null);
    openingRoomSnapshotRef.current =
      rooms.find((room) => room.id === roomId) ?? null;
    initialScrollRunIdRef.current = null;
    setActiveRoomId(roomId);
    setIsRoomListOpen(false);
  }, [rooms]);

  useEffect(() => {
    const link = requestedRoomId ? `id:${requestedRoomId}` : requestedRoomCode ? `code:${requestedRoomCode}` : null;
    if (handledRoomLink.current !== link) handledRoomLink.current = null;
    if (!link || handledRoomLink.current || roomsRevision !== accessRevision) return;
    const room = rooms.find((item) => requestedRoomId ? item.id === requestedRoomId : item.code === requestedRoomCode);
    if (!room) return;
    handledRoomLink.current = link;
    selectRoom(room.id);
  }, [accessRevision, requestedRoomCode, requestedRoomId, rooms, roomsRevision, selectRoom]);

  const openSearchMessage = (roomId: string, messageId: string): void => {
    setSearchQuery('');
    setIsRoomListOpen(false);

    if (activeRoomIdRef.current === roomId) {
      void loadSearchMessageWindow(roomId, messageId).catch((loadError) => {
        setError(
          getErrorMessage(loadError, 'Не удалось открыть найденное сообщение.'),
        );
      });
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

    setParticipantsQuery('');
    setIsParticipantsPanelOpen(true);
  };

  const removePendingFile = (indexToRemove: number): void => {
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
    `${person.user.fullName} ${person.user.login}`.toLocaleLowerCase('ru').includes(participantsQuery.toLocaleLowerCase('ru')),
  );

  const participantsPanel = activeRoom && isParticipantsPanelOpen ? (
          <ChatInfoFrame
            glass={isTelegramPilot}
            onOpenChange={setIsParticipantsPanelOpen}
            busy={memberActionPending}
            title="Информация о чате"
          >
            <div className={styles.roomSummary} data-chat-part="info-summary">
              <UserAvatar
                fullName={getRoomDisplayTitle(activeRoom)}
                size="large"
              />
              <strong>{getRoomDisplayTitle(activeRoom)}</strong>
              <span>Участники: {activeRoom.participantCount}</span>
            </div>
            <div className={styles.infoActions} data-chat-part="info-actions">
              <Button
                disabled={!activeRoom.capabilities.canSearch}
                onClick={() => {
                  setIsParticipantsPanelOpen(false);
                  setExplorer('search');
                }}
              >
                <ChatIcon name="search" />
                Поиск
              </Button>
              <Button
                onClick={() => {
                  setIsParticipantsPanelOpen(false);
                  setExplorer('media');
                }}
              >
                <ChatIcon name="gallery" />
                Медиа
              </Button>
              <Button
                onClick={() => {
                  setIsParticipantsPanelOpen(false);
                  setExplorer('files');
                }}
              >
                <ChatIcon name="file" />
                Файлы
              </Button>
            </div>
            <div className={styles.listHeading}>Участники</div>
            {activeRoom.roomType === 'system_default' ? <p className={styles.hint}>Автоматический состав дополняется вручную. Исключённый участник не вернётся при смене роли или назначения, пока не отменено исключение.</p> : null}
            {participantsError ? <Alert tone="danger">{participantsError}<Button disabled={isLoadingParticipants || memberActionPending} onClick={() => void loadRoomParticipants(activeRoom.id)}>Обновить участников</Button></Alert> : null}
            {(!isTelegramPilot || activeRoom.participantCount > 8 || participantsQuery) ? <div className={styles.searchField}>
              <ChatIcon name="search" />
              <input
                aria-label="Найти участника чата"
                placeholder="Найти участника"
                value={participantsQuery}
                onChange={(event) => setParticipantsQuery(event.target.value)}
              />
            </div> : null}
            {isLoadingParticipants ? (
              <p className={styles.hint}>Загрузка участников…</p>
            ) : (
              <div className={styles.peopleList} data-chat-part="info-people">
                {visibleRoomParticipants.length === 0 ? <p className={styles.hint} role="status">Участники не найдены. Попробуйте другое имя или логин.</p> : null}
                {visibleRoomParticipants.map((participant) => (
                    <div className={styles.personRow} data-chat-part="info-person" key={participant.id}>
                      <UserAvatar
                        fullName={getUserDisplayName(participant.user)}
                      />
                      <span>
                        <strong>{getUserDisplayName(participant.user)}</strong>
                        <small>{getUserSecondaryLabel(participant.user) ?? (isTelegramPilot ? `@${participant.user.login}` : null)}</small>
                      </span>
                      <small className={styles.personRole} data-chat-part="membership-source">
                        {participant.membershipSource === 'excluded' ? 'Исключён вручную' : participant.membershipSource === 'automatic' ? 'По правилу комнаты' : 'Добавлен вручную'}
                        {participant.roleInRoom === 'admin' ? ' · Администратор' : ''}
                      </small>
                      {participant.canRestoreAutomatic ? <Button size="sm" variant="ghost" disabled={memberActionPending} onClick={() => void handleRestoreAutomaticParticipant(participant)}>Вернуть автоматическое</Button> : null}
                      {activeRoom.capabilities.canManageMembers && participant.canRemove && participant.user.id !== user?.id ? (
                        <Button size="sm" variant="ghost" disabled={memberActionPending} onClick={() => void handleRemoveParticipant(participant)}>Удалить</Button>
                      ) : null}
                    </div>
                  ))}
              </div>
            )}
            {activeRoom.capabilities.canManageMembers ? (
              <form
                className={styles.dialogForm}
                onSubmit={handleAddParticipants}
                data-chat-part="info-add"
              >
                <div className={styles.listHeading}>Добавить участников</div>
                <SearchableSelect label="Добавить пользователя" value="" disabled={memberActionPending}
                  options={addableParticipants.filter(person => !addParticipantIds.includes(person.id)).map(person => ({ value: person.id, label: getUserDisplayName(person), description: person.login }))}
                  onChange={id => { if (id) setAddParticipantIds(previous => [...new Set([...previous, id])]); }}
                  placeholder="Найти пользователя" searchPlaceholder="Имя или логин" emptyText="Пользователи не найдены" />
                {addParticipantIds.map(id => { const person = participants.find(candidate => candidate.id === id); return <span className={styles.identityChip} key={id}>
                  <span>{person ? getUserDisplayName(person) : 'Выбранный пользователь'}</span>
                  <IconButton aria-label={`Убрать ${person ? getUserDisplayName(person) : 'пользователя'}`} disabled={memberActionPending} onClick={() => setAddParticipantIds(previous => previous.filter(value => value !== id))}><ChatIcon name="close" /></IconButton>
                </span>; })}
                <Button variant="primary"
                  type="submit"
                  disabled={memberActionPending || !addParticipantIds.length}
                >
                  Добавить выбранных
                </Button>
                <p className={styles.hint}>
                  Новые участники увидят сообщения с момента добавления.
                </p>
              </form>
            ) : null}
            {error ? (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            ) : null}
          </ChatInfoFrame>
        ) : null;

  const appearanceParams = new URLSearchParams(searchParams.toString());
  appearanceParams.delete('appearance');
  const standardAppearanceHref = `/chats${appearanceParams.size ? `?${appearanceParams}` : ''}`;
  appearanceParams.set('appearance', 'telegram');
  const telegramAppearanceHref = `/chats?${appearanceParams}`;

  return (
    <>
      <h1 className={styles.chatPageTitle}>Чаты</h1>
      {process.env.NODE_ENV === 'development' ? (
        <div className={pilotStyles.toolbar} aria-label="Оформление чатов">
          <span>Оформление чатов</span>
          {isTelegramPilot && canManageAllRoomMembers ? <Button size="sm" variant="ghost" onClick={() => setIsMembershipManagementOpen(true)}>Состав чатов</Button> : null}
          <div role="group" aria-label="Вариант оформления">
            <ButtonLink size="sm" variant="ghost" href={standardAppearanceHref} aria-current={!isTelegramPilot ? 'page' : undefined}>Обычный вид</ButtonLink>
            <ButtonLink size="sm" variant="ghost" href={telegramAppearanceHref} aria-current={isTelegramPilot ? 'page' : undefined}>Telegram Glass</ButtonLink>
          </div>
        </div>
      ) : null}
      {canManageAllRoomMembers && !isTelegramPilot ? <div><Button onClick={() => setIsMembershipManagementOpen(true)}>Состав чатов</Button></div> : null}
      {isMembershipManagementOpen && canManageAllRoomMembers ? <ChatMembershipManagement glass={isTelegramPilot} onClose={() => setIsMembershipManagementOpen(false)} /> : null}
      {roomsRevision !== accessRevision ? (
        error ? <Alert tone="danger" role="alert">{error}</Alert> : <p role="status">Загрузка чатов…</p>
      ) : null}
      <AccessSnapshotBoundary blocked={roomsRevision !== accessRevision}>
      {confirmDialog}
      {reasonDialog}

      <div className={`ui-stack ui-stack--lg chat-page-stack ${styles.workspace}${isTelegramPilot ? ` ${pilotStyles.pilot}` : ''}`}>
        {error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}

        <div className={layoutClassName} data-chat-part="layout" data-info-open={isTelegramPilot && Boolean(participantsPanel) || undefined}>
          <Surface as="aside" padding="md" className="chat-room-panel" data-chat-part="rooms">
            {!isTelegramPilot ? <div className={`ui-section-header ${styles.roomListHeader}`} data-chat-part="rooms-heading">
              <div className="ui-section-title">Чаты</div>
              {createChatButton}
            </div> : null}

            <div className={styles.chatSearchBox} data-chat-part="search">
              {isTelegramPilot ? createChatButton : null}
              <div className={styles.searchField}>
                <ChatIcon name="search" />
                <input
                  type="search"
                  disabled={!canSearchChats}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={isTelegramPilot ? "Поиск" : "Поиск в чатах и сообщениях"}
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
                            {isTelegramPilot ? <UserAvatar fullName={room.displayTitle || room.title} /> : null}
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
                              · {isTelegramPilot ? chatListDate(message.createdAt) : formatDateTime(message.createdAt)}
                            </small>
                            <small>
                              {highlightSearch(isTelegramPilot ? chatExcerpt(message.text ?? '', searchQuery) : message.text ?? '', searchQuery)}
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
              hidden={searchQuery.trim().length >= 2}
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
                    aria-pressed={room.id === activeRoomId}
                    className={`${styles.chatRoomItem}${
                      room.id === activeRoomId ? ` ${styles.chatRoomItemActive}` : ''
                    }`}
                    type="button"
                    onClick={() => selectRoom(room.id)}
                  >
                    <UserAvatar fullName={getRoomDisplayTitle(room)} size="medium" decorative />
                    <span className={styles.chatRoomItemMain} data-chat-part="room-summary">
                      <strong data-chat-part="room-title">{getRoomDisplayTitle(room)}</strong>
                      <span>
                        {room.lastMessagePreview ?? 'Сообщений пока нет'}
                      </span>
                    </span>
                    <span className={styles.chatRoomItemMeta} data-chat-part="room-meta">
                      <span>{isTelegramPilot ? chatListDate(room.lastMessageAt) : formatDateTime(room.lastMessageAt)}</span>
                      {room.unreadCount > 0 ? (
                        <span className={styles.chatUnread} data-chat-part="unread">{room.unreadCount}</span>
                      ) : null}
                    </span>
                  </button>
                ))
              )}
            </div>

            <div className={styles.chatArchiveBlock} data-chat-part="archive">
              <button
                type="button"
                className={styles.chatArchiveToggle}
                onClick={() => setIsArchiveOpen((current) => !current)}
              >
                <ChatIcon name="archive" />
                <span>Архив</span>
                <span>{archivedRooms.length}</span>
              </button>

              {isArchiveOpen ? (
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
                      >
                        <button
                          type="button"
                          className={styles.chatRoomItemOpen}
                          disabled={archivedRoomsRevision !== accessRevision || room.capabilities.canUnhide !== true}
                          onClick={() => void handleOpenArchivedRoom(room.id)}
                        >
                          <span className={styles.chatRoomItemMain} data-chat-part="room-summary">
                            <strong data-chat-part="room-title">{getRoomDisplayTitle(room)}</strong>
                            <span>
                              {room.lastMessagePreview ?? 'Сообщений пока нет'}
                            </span>
                          </span>
                          <span className={styles.chatRoomItemMeta} data-chat-part="room-meta">
                            <span>{isTelegramPilot ? chatListDate(room.lastMessageAt) : formatDateTime(room.lastMessageAt)}</span>
                          </span>
                        </button>
                        <Button variant="ghost" size="sm"
                          disabled={archivedRoomsRevision !== accessRevision || room.capabilities.canUnhide !== true}
                          onClick={() => void handleUnhideRoom(room.id)}
                        >
                          Вернуть
                        </Button>
                        {archivedRoomsRevision === accessRevision && room.capabilities.canUnhide !== true ? (
                          <span className="ui-text-muted">Нет права возвращать этот чат из архива.</span>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </div>
          </Surface>

          <Surface as="section" padding="md"
            className={styles.chatMain}
            data-chat-part="conversation"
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
            {activeRoom && explorer ? (
              <ChatExplorer
                key={activeRoom.id}
                roomId={activeRoom.id}
                roomTitle={getRoomDisplayTitle(activeRoom)}
                canSearch={roomsRevision === accessRevision && activeRoom.capabilities.canSearch === true}
                initialTab={explorer}
                onClose={() => setExplorer(null)}
                onMessage={(messageId) => {
                  setExplorer(null);
                  openSearchMessage(activeRoom.id, messageId);
                }}
              />
            ) : null}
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
                      aria-label="К списку чатов"
                      onClick={() => setIsRoomListOpen(true)}
                    >
                      <ChatIcon name="back" />
                    </button>
                    <button
                      type="button"
                      className={styles.roomIdentity}
                      data-chat-part="identity"
                      aria-label={`Участники: ${activeRoom.participantCount}`}
                      onClick={openParticipantsPanel}
                    >
                      {isTelegramPilot ? <UserAvatar fullName={getRoomDisplayTitle(activeRoom)} size="medium" decorative /> : null}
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
                      aria-label="Поиск в этом чате"
                      disabled={!activeRoom.capabilities.canSearch}
                      title="Поиск в этом чате (⌘/Ctrl+F)"
                      onClick={() => setExplorer('search')}
                    >
                      <ChatIcon name="search" />
                    </button>
                    <button
                      type="button"
                      className={styles.chatIconButton}
                      aria-label="Вложения чата"
                      title="Вложения чата"
                      onClick={() => setExplorer('media')}
                    >
                      <ChatIcon name="gallery" />
                    </button>
                    {activeRoom.capabilities.canHide ||
                    activeRoom.capabilities.canLeave ||
                    activeRoom.capabilities.canCloseGlobally ||
                    activeRoom.capabilities.canManage ? (
                      <div className={styles.chatRoomMenuWrap}>
                        <button
                          type="button"
                          className="chat-room-menu__trigger"
                          aria-label="Действия с чатом"
                          aria-haspopup="menu"
                          aria-expanded={isRoomMenuOpen}
                          onClick={() => setIsRoomMenuOpen((open) => !open)}
                        >
                          <ChatIcon name="more" />
                        </button>
                        {isRoomMenuOpen ? (
                          <div
                            className="chat-room-menu"
                            role="menu"
                            aria-label="Действия с чатом"
                          >
                            <Button
                              role="menuitem"
                              onClick={() => {
                                setIsRoomMenuOpen(false);
                                openParticipantsPanel();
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
                                Скрыть чат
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
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </header>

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
                    ) : messages.length === 0 ? (
                      <div className={styles.chatEmpty}>
                        Пока нет сообщений. Напишите текст или прикрепите файл.
                      </div>
                    ) : (
                      messages.map((message, messageIndex) => {
                        const isOwn = message.author?.id === user?.id;
                        const isEditing = editingMessageId === message.id;

                        return (
                          <React.Fragment key={message.id}>
                            {isTelegramPilot && (messageIndex === 0 || chatDayKey(messages[messageIndex - 1]?.createdAt ?? message.createdAt) !== chatDayKey(message.createdAt)) ? (
                              <div className={pilotStyles.dayDivider}><time dateTime={message.createdAt}>{chatDayLabel(message.createdAt)}</time></div>
                            ) : null}
                            {initialUnreadMessageId === message.id ? (
                              <div className={styles.chatUnreadDivider}>
                                <span>Новые сообщения</span>
                              </div>
                            ) : null}
                            <article
                              data-message-id={message.id}
                              data-chat-highlighted={highlightedMessageId === message.id || undefined}
                              data-chat-tone={message.messageType === 'system' ? 'system' : isOwn ? 'own' : 'incoming'}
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
                                if (isTelegramPilot && window.getSelection()?.toString()) return;
                                if (!message.isDeleted) {
                                  event.preventDefault();
                                  setOpenMessageActionsId(message.id);
                                  setOpenReactionUsersId(null);
                                }
                              }}
                              onTouchStart={(event) => {
                                clearMessageLongPressTimer();
                                if (
                                  (event.target as HTMLElement).closest(
                                    'button, a, input, textarea',
                                  )
                                )
                                  return;
                                if (!message.isDeleted) {
                                  messageLongPressTimerRef.current =
                                    window.setTimeout(() => {
                                      if (isTelegramPilot && window.getSelection()?.toString()) return;
                                      setOpenMessageActionsId(message.id);
                                      setOpenReactionUsersId(null);
                                    }, 480);
                                }
                              }}
                              onTouchEnd={clearMessageLongPressTimer}
                              onTouchMove={clearMessageLongPressTimer}
                              onTouchCancel={clearMessageLongPressTimer}
                              onKeyDown={(event) => {
                                if (
                                  event.key === 'ContextMenu' ||
                                  (event.shiftKey && event.key === 'F10')
                                ) {
                                  event.preventDefault();
                                  setOpenMessageActionsId(message.id);
                                }
                              }}
                            >
                              {isTelegramPilot ? (
                                !isOwn && activeRoom.roomType !== 'direct' ? <div className={pilotStyles.messageAuthor}>{message.messageType === 'system' ? 'Система' : getUserDisplayName(message.author)}</div> : null
                              ) : <div className={styles.chatMessageMeta} data-chat-part="message-meta">
                                <strong>
                                  {message.messageType === 'system'
                                    ? 'Система'
                                    : getUserDisplayName(message.author)}
                                </strong>
                                {message.author &&
                                getUserSecondaryLabel(message.author) ? (
                                  <span>
                                    {getUserSecondaryLabel(message.author)}
                                  </span>
                                ) : null}
                                <span>{formatDateTime(message.createdAt)}</span>
                                {message.editedAt ? (
                                  <span>изменено</span>
                                ) : null}
                              </div>}
                              {!message.isDeleted &&
                              (message.capabilities.canEdit ||
                                message.capabilities.canDelete ||
                                message.capabilities.canReply ||
                                message.capabilities.canForward ||
                                message.capabilities.canReact) ? (
                                <button
                                  type="button"
                                  className="chat-message__more"
                                  aria-label="Действия с сообщением"
                                  aria-haspopup="menu"
                                  aria-expanded={
                                    openMessageActionsId === message.id
                                  }
                                  onClick={() => {
                                    setOpenMessageActionsId((current) =>
                                      current === message.id
                                        ? null
                                        : message.id,
                                    );
                                    setOpenReactionUsersId(null);
                                  }}
                                >
                                  <ChatIcon name="more" />
                                </button>
                              ) : null}

                              {isEditing && !message.isDeleted ? (
                                <div className={styles.chatEditBox}>
                                  <textarea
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
                                    <div className={styles.chatReplyPreview}>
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
                                          {message.replyTo.text ||
                                            'Сообщение без текста'}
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
                                  {message.text ? (
                                    <p className={styles.chatMessageText}>
                                      {isTelegramPilot && message.messageType === 'system' ? chatSystemText(message.text, getChatSystemTarget(message.metadata)?.href ?? null) : message.text}
                                      {isTelegramPilot && !message.attachments.length ? <span className={pilotStyles.inlineStamp}>
                                        {message.editedAt ? 'изменено ' : ''}
                                        <time dateTime={message.createdAt} title={new Date(message.createdAt).toLocaleString('ru-RU')}>{chatTime(message.createdAt)}</time>
                                      </span> : null}
                                    </p>
                                  ) : null}
                                  {message.messageType === 'system' ? (() => {
                                    const target = getChatSystemTarget(message.metadata);
                                    return target ? <ButtonLink variant="ghost" size="sm" href={target.href}>{target.label}</ButtonLink> : null;
                                  })() : null}
                                  {!message.isDeleted &&
                                  message.attachments.length > 0 ? (
                                    <AttachmentPreviewList
                                      files={message.attachments}
                                      compactMetadata
                                    />
                                  ) : null}
                                  {!message.isDeleted &&
                                  (message.reactionCounts.heart ?? 0) > 0 ? (
                                    <div className={styles.chatMessageFooter}>
                                      {(message.reactionCounts.heart ?? 0) >
                                      0 ? (
                                        <div className={styles.chatReactionGroup}>
                                          <button
                                            type="button"
                                            className={`chat-reaction-chip${message.myReactions.includes('heart') ? ' is-active' : ''}`}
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
                                            <ChatIcon name="heart" />
                                            <span>
                                              {message.reactionCounts.heart}
                                            </span>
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
                                      ) : null}
                                    </div>
                                  ) : null}
                                </>
                              )}
                              {isTelegramPilot && (!message.text || message.attachments.length > 0 || isEditing) ? <div className={pilotStyles.messageStamp}>
                                {message.editedAt ? <span>изменено</span> : null}
                                <time dateTime={message.createdAt} title={new Date(message.createdAt).toLocaleString('ru-RU')}>{chatTime(message.createdAt)}</time>
                              </div> : null}
                              {openMessageActionsId === message.id ? (
                                <ChatMessageMenu
                                  glass={isTelegramPilot}
                                  messageId={message.id}
                                  onClose={() => setOpenMessageActionsId(null)}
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
                                  {message.capabilities.canForward ? (
                                    <Button
                                      role="menuitem"
                                      onClick={() => {
                                        setForwardingMessage(message);
                                        setForwardQuery('');
                                        setForwardTargetRoomId(
                                          forwardTargetRooms.at(0)?.id ?? '',
                                        );
                                        setOpenMessageActionsId(null);
                                      }}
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
                                  {message.capabilities.canReact ? (
                                    <Button
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMessageActionsId(null);
                                        void handleToggleHeart(message);
                                      }}
                                    >
                                      <ChatIcon name="heart" />
                                      {message.myReactions.includes('heart')
                                        ? 'Убрать реакцию'
                                        : 'Поставить реакцию'}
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
                                </ChatMessageMenu>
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
                      <div className={styles.chatComposerReply}>
                        <div>
                          <strong>
                            Ответ для{' '}
                            {replyingTo.author
                              ? getUserDisplayName(replyingTo.author)
                              : 'Система'}
                          </strong>
                          <span>
                            {replyingTo.text || 'Сообщение без текста'}
                          </span>
                        </div>
                        <Button variant="ghost" size="sm"

                          onClick={() => setReplyingTo(null)}
                        >
                          Отменить
                        </Button>
                      </div>
                    ) : null}
                    {files.length > 0 ? (
                      <div className={styles.chatPendingFiles}>
                        <PendingMediaList
                          files={files}
                          onRemove={removePendingFile}
                        />
                      </div>
                    ) : null}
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
                        ref={composerTextareaRef}
                        value={text}
                        onChange={(event) => setText(event.target.value)}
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
                  <div className={styles.chatReadonlyNotice}>
                    Нет права писать в этот чат.
                  </div>
                )}
              </>
            ) : (
              <div className={styles.chatEmpty}>Выберите чат слева.</div>
            )}
          </Surface>
          {isTelegramPilot ? participantsPanel : null}
        </div>

        {(canCreateDirectChat || canCreateGroupChat) && isCreateRoomOpen ? (
          <Dialog
            open
            onOpenChange={(open) => setIsCreateRoomOpen(open)}
            className={`${styles.dialog}${isTelegramPilot ? ` ${pilotStyles.dialog}` : ''}`}
            data-chat-dialog="create"
            title={
              newRoomMode === 'group' && groupDetailsStep
                ? 'Новая группа'
                : 'Новый чат'
            }
            footer={
              <div className={styles.dialogActions}>
                {isTelegramPilot ? <span className={pilotStyles.selectionSummary} aria-live="polite">Выбрано: {newRoomMode === 'direct' ? Number(Boolean(directTargetUserId)) : newRoomParticipantIds.length}</span> : null}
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
            className={`${styles.dialog}${isTelegramPilot ? ` ${pilotStyles.dialog}` : ''}`}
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

        {!isTelegramPilot ? participantsPanel : null}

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
            className={`${styles.dialog}${isTelegramPilot ? ` ${pilotStyles.dialog}` : ''}`}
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
                  disabled={!forwardTargetRooms.some((room) => room.id === forwardTargetRoomId) ||
                    !messages.some((message) => message.id === forwardingMessage?.id && message.capabilities.canForward)}
                >
                  Переслать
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
              {!messages.some((message) => message.id === forwardingMessage?.id && message.capabilities.canForward) ? (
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
