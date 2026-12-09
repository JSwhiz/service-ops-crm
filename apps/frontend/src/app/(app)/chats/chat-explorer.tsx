'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { listChatMessages, searchChats } from '@/entities/chat/api/chat-client';
import type {
  ChatMessage,
  ChatSearchResponse,
} from '@/entities/chat/model/chat.types';
import { getUserDisplayName } from '@/shared/lib/display-name';
import { AttachmentPreviewList } from '@/shared/ui/media-entry/attachment-preview-list';
import type { AttachmentMessageContext } from '@/shared/ui/media-entry/file-viewer';
import { ChatIcon } from './chat-icon';
import { chatDayKey, chatDayLabel, chatListDate, chatTime } from './chat-display';
import styles from './chat-ui.module.css';
import pilot from './chat-telegram-pilot.module.css';
import { Button, IconButton } from '@/shared/ui/foundation';

type ExplorerTab = 'search' | 'media' | 'files';
type GetAttachmentContext = (message: ChatMessage, goToSource: () => void, updateReaction: (message: ChatMessage) => void) => AttachmentMessageContext | undefined;

function snippet(text: string, query: string): React.ReactNode {
  const at = text
    .toLocaleLowerCase('ru')
    .indexOf(query.toLocaleLowerCase('ru'));
  if (at < 0) return text;
  const start = Math.max(0, at - 50);
  return (
    <>
      {start > 0 ? '…' : ''}
      {text.slice(start, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length, at + query.length + 100)}
    </>
  );
}

function RoomSearch({
  roomId,
  canSearch = false,
  query,
  onQueryChange,
  onMessage,
}: {
  roomId: string;
  canSearch?: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onMessage: (id: string) => void;
}): React.JSX.Element {
  const [result, setResult] = useState<ChatSearchResponse>({
    rooms: [],
    messages: [],
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestVersion = useRef(0);
  const requestActive = useRef(false);
  useEffect(() => {
    const version = ++requestVersion.current;
    requestActive.current = canSearch === true;
    setResult({ rooms: [], messages: [] });
    setError('');
    if (canSearch !== true || query.trim().length < 2) {
      setBusy(false);
      return () => { requestActive.current = false; requestVersion.current++; };
    }
    setBusy(true);
    const timer = window.setTimeout(() => {
      if (!requestActive.current || requestVersion.current !== version) return;
      void searchChats(query, { roomId })
        .then((response) => {
          if (requestVersion.current === version) setResult(response);
        })
        .catch(() => {
          if (requestVersion.current === version)
            setError('Не удалось выполнить поиск. Попробуйте ещё раз.');
        })
        .finally(() => {
          if (requestVersion.current === version) setBusy(false);
        });
    }, 250);
    return () => {
      requestActive.current = false;
      window.clearTimeout(timer);
      requestVersion.current++;
    };
  }, [roomId, query, canSearch]);
  const loadMore = async (): Promise<void> => {
    if (canSearch !== true || !requestActive.current) return;
    const version = requestVersion.current;
    setBusy(true);
    setError('');
    try {
      const next = await searchChats(query, {
        roomId,
        before: result.nextCursor ?? undefined,
      });
      if (version === requestVersion.current)
        setResult((current) => ({
          ...next,
          messages: [...current.messages, ...next.messages],
        }));
    } catch {
      if (version === requestVersion.current)
        setError('Не удалось загрузить результаты. Повторите попытку.');
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  };
  return (
    <div className={styles.explorerBody}>
      <div className={styles.searchField} data-chat-part="search-field">
        <ChatIcon name="search" />
        <input
          autoFocus
          type="search"
          aria-label="Поиск сообщений в этом чате"
          placeholder="Текст сообщения"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
        {query ? (
          <Button
            aria-label="Очистить запрос"
            onClick={() => onQueryChange('')}
          >
            <ChatIcon name="close" />
          </Button>
        ) : null}
      </div>
      <div className={styles.resultList} data-chat-part="panel-results" aria-busy={busy}>
        {query.trim().length === 1 ? <p className={styles.hint}>Введите ещё один символ.</p> : null}
        {result.messages.map((message) => (
          <button
            type="button"
            className={styles.resultRow}
            key={message.id}
            onClick={() => onMessage(message.id)}
          >
            <span className={styles.resultMeta}>
              <strong>
                {message.author
                  ? getUserDisplayName(message.author)
                  : 'Система'}
              </strong>
              <time dateTime={message.createdAt} title={`${chatListDate(message.createdAt)} ${chatTime(message.createdAt)}`}>
                {chatListDate(message.createdAt)}
              </time>
            </span>
            <span>{snippet(message.text, query.trim())}</span>
          </button>
        ))}
        {!busy &&
        !error &&
        query.trim().length >= 2 &&
        result.messages.length === 0 ? (
          <p className={styles.hint}>В этом чате ничего не найдено.</p>
        ) : null}
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        {busy ? (
          <p className={styles.hint} role="status">
            Поиск…
          </p>
        ) : null}
        {result.nextCursor ? (
          <Button variant="ghost"
            disabled={busy}
            onClick={() => void loadMore()}
          >
            Ещё результаты
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function RoomAttachments({
  roomId,
  onMessage,
  media,
  getMessageContext,
}: {
  roomId: string;
  onMessage: (id: string) => void;
  media: boolean;
  getMessageContext?: GetAttachmentContext;
}): React.JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [before, setBefore] = useState<string>();
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [mediaQuery, setMediaQuery] = useState('');
  const filterQuery = media ? mediaQuery : query;
  const searchTerm = filterQuery.trim().toLocaleLowerCase('ru');
  const scopeHintId = useId();
  const version = useRef(0);
  useEffect(() => {
    const current = ++version.current;
    setBusy(true);
    void listChatMessages(roomId, { limit: 100 })
      .then((batch) => {
        if (current !== version.current) return;
        setMessages(batch);
        setBefore(batch[0]?.id);
        setHasMore(batch.length === 100);
      })
      .catch(() => {
        if (current === version.current)
          setError('Не удалось загрузить вложения.');
      })
      .finally(() => {
        if (current === version.current) setBusy(false);
      });
    return () => {
      version.current++;
    };
  }, [roomId]);
  const loadMore = async (): Promise<void> => {
    const current = version.current;
    setBusy(true);
    setError('');
    try {
      const batch = await listChatMessages(roomId, { limit: 100, before });
      if (current !== version.current) return;
      setMessages((previous) => [...batch, ...previous]);
      setBefore(batch[0]?.id);
      setHasMore(batch.length === 100);
    } catch {
      if (current === version.current)
        setError('Не удалось загрузить вложения.');
    } finally {
      if (current === version.current) setBusy(false);
    }
  };
  const entries = messages
    .flatMap((message) =>
      message.isDeleted
        ? []
        : message.attachments
            .filter((file) => {
              const isMedia =
                file.mimeType.startsWith('image/') ||
                file.mimeType.startsWith('video/');
              return (
                media === isMedia &&
                file.originalName
                  .toLocaleLowerCase('ru')
                  .includes(searchTerm)
              );
            })
            .map((file) => ({ file, message })),
    )
    .reverse();

  const grouped = new Map<string, { label: string; items: typeof entries }>();
  if (media) {
    for (const entry of entries) {
      const day = chatDayKey(entry.message.createdAt);
      const group = grouped.get(day);
      if (group) group.items.push(entry);
      else grouped.set(day, { label: chatDayLabel(entry.message.createdAt), items: [entry] });
    }
  }
  const galleryEntries = new Map(entries.map(entry => [entry.file.id, entry]));
  const galleryFiles = [...galleryEntries.values()].map(({ file }) => file);
  const renderEntry = ({ file, message }: (typeof entries)[number]): React.JSX.Element => (
    <div className={styles.attachmentEntry} key={`${message.id}:${file.id}`}>
      <AttachmentPreviewList
        files={[file]}
        chat
        galleryFiles={galleryFiles}
        getMessageContext={getMessageContext ? (activeFile) => {
          const source = activeFile.id === file.id ? message : galleryEntries.get(activeFile.id)?.message;
          return source ? getMessageContext(source, () => onMessage(source.id), (updated) => {
            setMessages(current => current.map(message => message.id === updated.id ? updated : message));
          }) : undefined;
        } : undefined}
        compactMetadata
        iconDownload
        getFileActions={media ? () => [{ key: 'jump', label: 'К сообщению', icon: <ChatIcon name="jump" />, onSelect: () => onMessage(message.id) }] : undefined}
        renderFileAction={!media ? () => (
          <IconButton aria-label={`К сообщению: ${file.originalName}`} title="К сообщению" onClick={() => onMessage(message.id)}>
            <ChatIcon name="jump" />
          </IconButton>
        ) : undefined}
      />
    </div>
  );
  return (
    <div className={styles.explorerBody}>
      <div className={styles.searchField} data-chat-part="search-field">
        <ChatIcon name="search" />
        <input
          type="search"
          aria-label="Найти вложение по имени"
          aria-describedby={hasMore ? scopeHintId : undefined}
          placeholder={media ? 'Название фото или видео' : 'Название файла'}
          value={filterQuery}
          onChange={(event) => (media ? setMediaQuery : setQuery)(event.target.value)}
        />
        {filterQuery ? <Button aria-label="Очистить поиск по вложениям" onClick={() => (media ? setMediaQuery : setQuery)('')}>
          <ChatIcon name="close" />
        </Button> : null}
      </div>
      {hasMore ? <p id={scopeHintId} className={styles.hint} hidden={!searchTerm}>После загрузки предыдущих сообщений поиск охватит больше вложений.</p> : null}
      <div className={styles.resultList} data-chat-part="panel-results" aria-busy={busy}>
        {media ? Array.from(grouped, ([day, { label, items }]) => (
          <section key={day} className={pilot.mediaGroup}>
            <h3>{label}</h3>
            <div className={pilot.mediaGrid}>{items.map(renderEntry)}</div>
          </section>
        )) : entries.map(renderEntry)}
        {!busy && entries.length === 0 ? (
          <p className={styles.hint}>
            {searchTerm
              ? hasMore ? 'В загруженных вложениях совпадений нет.' : 'Нет вложений с таким именем.'
              : hasMore ? 'В загруженных сообщениях вложений нет.' : media ? 'В этом чате пока нет фото и видео.' : 'В этом чате пока нет файлов.'}
          </p>
        ) : null}
        {busy ? (
          <p className={styles.hint} role="status">
            Загрузка вложений…
          </p>
        ) : null}
        {error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : null}
        {hasMore || error ? (
          <Button variant="ghost"
            disabled={busy}
            onClick={() => void loadMore()}
          >
            {error ? 'Повторить' : searchTerm ? 'Искать в более ранних сообщениях' : 'Загрузить предыдущие сообщения'}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function ChatPanelExplorer({ roomId, canSearch, tab, onMessage, getMessageContext }: {
  roomId: string;
  canSearch: boolean;
  tab: ExplorerTab;
  onMessage: (id: string) => void;
  getMessageContext?: GetAttachmentContext;
}): React.JSX.Element {
  const [query, setQuery] = useState('');
  return tab === 'search' ? (
    canSearch ? (
      <RoomSearch roomId={roomId} canSearch={canSearch} query={query} onQueryChange={setQuery} onMessage={onMessage} />
    ) : <p className={styles.hint}>Поиск в этом чате недоступен.</p>
  ) : (
    <RoomAttachments roomId={roomId} media={tab === 'media'} onMessage={onMessage} getMessageContext={getMessageContext} />
  );
}
