'use client';

import { useRef, useState, type SetStateAction } from 'react';
import type { ChatMessage } from '@/entities/chat/model/chat.types';

type ChatDraft = {
  text: string;
  files: File[];
  replyingTo: ChatMessage | null;
};

const emptyDraft: ChatDraft = { text: '', files: [], replyingTo: null };

export function useChatDraft(accountScope: string | null, roomId: string | null) {
  const accountRef = useRef(accountScope);
  accountRef.current = accountScope;
  const [snapshot, setSnapshot] = useState<{ scope: string; rooms: Map<string, ChatDraft> } | null>(null);
  const draft = accountScope && roomId && snapshot?.scope === accountScope
    ? snapshot.rooms.get(roomId) ?? emptyDraft : emptyDraft;

  const update = (transform: (current: ChatDraft) => ChatDraft): void => {
    if (!accountScope || !roomId || accountRef.current !== accountScope) return;
    setSnapshot(previous => {
      if (accountRef.current !== accountScope) return previous;
      const rooms = previous?.scope === accountScope ? previous.rooms : undefined;
      const current = rooms?.get(roomId) ?? emptyDraft;
      const next = transform(current);
      if (next === current) return previous;
      const updated = new Map(rooms);
      if (!next.text && !next.files.length && !next.replyingTo) updated.delete(roomId);
      else updated.set(roomId, next);
      return { scope: accountScope, rooms: updated };
    });
  };

  function updateField<K extends keyof ChatDraft>(key: K, value: SetStateAction<ChatDraft[K]>): void {
    update(current => {
      const next = typeof value === 'function' ? value(current[key]) : value;
      return Object.is(current[key], next) ? current : { ...current, [key]: next };
    });
  }

  return {
    draft,
    setText: (value: string) => updateField('text', value),
    setFiles: (value: SetStateAction<File[]>) => updateField('files', value),
    setReplyingTo: (value: SetStateAction<ChatMessage | null>) => updateField('replyingTo', value),
    clearSentDraft: (sentFiles?: File[]) => update(current => {
      if (current === draft) return emptyDraft;
      if (!sentFiles) return current;
      return {
        text: current.text === draft.text ? '' : current.text,
        replyingTo: current.replyingTo === draft.replyingTo ? null : current.replyingTo,
        files: current.files.filter(file => !sentFiles.includes(file)),
      };
    }),
  };
}
