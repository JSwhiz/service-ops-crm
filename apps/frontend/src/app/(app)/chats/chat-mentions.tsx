'use client';

import React, { useEffect, useId, useState } from 'react';
import { listChatRoomParticipants } from '@/entities/chat/api/chat-client';
import type { ChatUserSummary } from '@/entities/chat/model/chat.types';
import { getUserDisplayName } from '@/shared/lib/display-name';
import { avatarPhotoUrl } from '@/shared/ui/user-avatar/avatar-photo';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import styles from './chat-telegram-pilot.module.css';

function mentionAtCaret(text: string, caret: number) {
  const match = /(?:^|[^\p{L}\p{N}\p{M}_.@-])@([\p{L}\p{N}\p{M}_.-]*)$/u.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[1] ?? '';
  const tokenAfterCaret = /^[\p{L}\p{N}\p{M}_.-]*/u.exec(text.slice(caret))?.[0] ?? '';
  return { query: query.toLowerCase(), start: caret - query.length - 1, end: caret + tokenAfterCaret.length };
}

export function useChatMentions(roomId: string | null, revision: string, userId: string | undefined, text: string, setText: (text: string) => void) {
  const id = useId();
  const scope = `${roomId ?? ''}:${revision}`;
  const [caret, setCaret] = useState<{ scope: string; index: number } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [snapshot, setSnapshot] = useState<{ scope: string; users: ChatUserSummary[] } | null>(null);
  const token = caret?.scope === scope ? mentionAtCaret(text, caret.index) : null;
  const open = Boolean(token && roomId);

  useEffect(() => {
    if (!roomId || !open) return;
    let active = true;
    void listChatRoomParticipants(roomId).then(participants => {
      if (!active) return;
      setSnapshot({ scope, users: participants
        .filter(person => person.membershipSource !== 'excluded' && !person.leftAt && person.user.id !== userId)
        .map(person => person.user) });
    }).catch(() => { if (active) setSnapshot(null); });
    return () => { active = false; };
  }, [open, roomId, scope, userId]);

  const options = token && snapshot?.scope === scope ? snapshot.users.filter(user =>
    `${user.fullName} ${user.login}`.toLowerCase().includes(token.query),
  ).slice(0, 7) : [];
  const selectedIndex = Math.min(activeIndex, Math.max(0, options.length - 1));
  const select = (user: ChatUserSummary, input: HTMLTextAreaElement | null): void => {
    if (!token || !input) return;
    const insert = `@${user.login} `;
    const nextCaret = token.start + insert.length;
    setText(text.slice(0, token.start) + insert + text.slice(token.end).replace(/^ /, ''));
    setCaret(null);
    window.requestAnimationFrame(() => { input.focus({ preventScroll: true }); input.setSelectionRange(nextCaret, nextCaret); });
  };
  return {
    id,
    options,
    selectedIndex,
    select,
    setCaret(index: number) {
      if (!roomId) return;
      if (caret?.index !== index || caret.scope !== scope) setActiveIndex(0);
      setCaret({ scope, index });
    },
    close() { setCaret(null); },
    onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
      if (!options.length || event.nativeEvent.isComposing) return false;
      if (event.key === 'Escape') { setCaret(null); event.preventDefault(); return true; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((selectedIndex + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        return true;
      }
      const selected = options[selectedIndex];
      if (selected && (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey))) {
        event.preventDefault();
        select(selected, event.currentTarget);
        return true;
      }
      return false;
    },
  };
}

export function ChatMentionOptions({ roomId, mentions, inputRef }: {
  roomId: string;
  mentions: ReturnType<typeof useChatMentions>;
  inputRef: React.RefObject<HTMLTextAreaElement>;
}): React.JSX.Element | null {
  if (!mentions.options.length) return null;
  return <ul className={styles.mentionOptions} id={mentions.id} role="listbox" aria-label="Упомянуть участника">
    {mentions.options.map((user, index) => <li key={user.id} id={`${mentions.id}-${index}`} role="option"
      aria-selected={index === mentions.selectedIndex}
      onMouseDown={event => event.preventDefault()}
      onClick={() => mentions.select(user, inputRef.current)}>
      <UserAvatar fullName={getUserDisplayName(user)} decorative size="small"
        photoUrl={avatarPhotoUrl(`/chats/rooms/${roomId}/participants/${user.id}/avatar`, user.avatarUpdatedAt)} />
      <span><strong>{getUserDisplayName(user)}</strong><small>@{user.login}</small></span>
    </li>)}
  </ul>;
}

export function renderChatMentions(text: string, login?: string): React.ReactNode {
  const parts = text.split(/((?:^|(?<=[^\p{L}\p{N}\p{M}_.@-]))@[\p{L}\p{N}_][\p{L}\p{N}\p{M}_-]*(?:\.[\p{L}\p{N}_-]+)*)/gu);
  return parts.map((part, index) => index % 2 === 0 ? part
    : <strong key={index} data-chat-mention={part.slice(1).toLowerCase() === login?.toLowerCase() ? 'self' : 'user'}>{part}</strong>);
}
