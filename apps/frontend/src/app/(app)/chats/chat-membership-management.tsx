'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { addChatParticipants, listChatManagementRooms, listChatRoomParticipants, removeChatParticipant, restoreAutomaticChatParticipant } from '@/entities/chat/api/chat-client';
import type { ChatManagementRoom, ChatRoomParticipant } from '@/entities/chat/model/chat.types';
import { listChatParticipantCandidates } from '@/entities/user/api/user-client';
import type { SystemUserOption } from '@/entities/user/model/user.types';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { getAccessGeneration, getAccessSessionGeneration, isAccessGenerationCurrent } from '@/shared/auth/access-generation';
import { ApiError } from '@/shared/api/fetcher';
import { Alert, Button, EmptyState, LoadingState } from '@/shared/ui/foundation';
import { Drawer, useConfirm } from '@/shared/ui/overlays';
import { OverflowMenu } from '@/shared/ui/overflow-menu/overflow-menu';
import { SearchField } from '@/shared/ui/search-field/search-field';
import { SearchableSelect } from '@/shared/ui/searchable-select/searchable-select';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { getUserDisplayName } from '@/shared/lib/display-name';
import { ChatIcon } from './chat-icon';
import styles from './chat-membership-management.module.css';

/** Administrative roster only: never selects a conversation or fetches messages. */
export function ChatMembershipManagement({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { user } = useAuth();
  const revision = useAccessRevision();
  const session = getAccessSessionGeneration();
  const generation = getAccessGeneration();
  const [rooms, setRooms] = useState<ChatManagementRoom[]>([]);
  const [users, setUsers] = useState<SystemUserOption[]>([]);
  const [roomsAuthScope, setRoomsAuthScope] = useState<string>();
  const [roomId, setRoomId] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [roster, setRoster] = useState<ChatRoomParticipant[]>([]);
  const [rosterScope, setRosterScope] = useState<string>();
  const [filter, setFilter] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [confirm, confirmDialog] = useConfirm();
  const mounted = useRef(false);
  const mutationLock = useRef(false);
  const authScope = JSON.stringify([user?.id, revision]);
  const latestAuthScope = useRef(authScope);
  latestAuthScope.current = authScope;
  const scope = JSON.stringify([user?.id, revision, roomId]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const authCurrent = useCallback((): boolean => mounted.current && latestAuthScope.current === authScope && session === getAccessSessionGeneration() && isAccessGenerationCurrent(generation), [authScope, session, generation]);
  const current = useCallback((): boolean => authCurrent() && latestScope.current === scope, [authCurrent, scope]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    let active = true;
    setLoading(true); setError(null);
    void Promise.all([listChatManagementRooms(), listChatParticipantCandidates()]).then(([available, candidates]) => {
      if (!active) return;
      if (!authCurrent()) { setRooms([]); setUsers([]); setError('Доступ обновился. Обновите список чатов.'); return; }
      setRooms(available.items); setUsers(candidates); setRoomsAuthScope(authScope);
    }).catch(() => { if (active) setError(authCurrent() ? 'Не удалось загрузить список чатов. Проверьте доступ и обновите данные.' : 'Доступ обновился. Обновите список чатов.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authCurrent, authScope, reload]);

  useEffect(() => {
    let active = true;
    setRoster([]); setTargetUserId(''); setError(null);
    if (!roomId) { setRosterLoading(false); return; }
    setRosterLoading(true);
    void listChatRoomParticipants(roomId).then(rows => {
      if (!active) return;
      if (current()) { setRoster(rows); setRosterScope(scope); }
      else setError('Доступ обновился. Обновите список чатов.');
    })
      .catch(() => { if (active) setError('Состав недоступен. Обновите список чатов.'); })
      .finally(() => { if (active) setRosterLoading(false); });
    return () => { active = false; };
  }, [roomId, current, reload, scope]);

  const change = async (action: () => Promise<unknown>, confirmation?: { title: string; consequence: string; confirmLabel: string }): Promise<void> => {
    if (!current() || !roomId || mutationLock.current || loading || rosterLoading) return;
    mutationLock.current = true; setPending(true); setError(null); setNotice(null);
    let committed = false;
    try {
      if (confirmation && !await confirm(confirmation)) return;
      if (!current()) return;
      await action();
      committed = true; // ACK is an intentional success for an unjoined administrator.
      if (!current()) return;
      setNotice('Состав чата изменён.');
      setTargetUserId('');
      const available = await listChatManagementRooms({ roomId });
      if (!current()) return;
      setRooms(previous => [...previous.filter(room => room.id !== roomId), ...available.items]);
      if (!available.items.some(room => room.id === roomId)) { setRoomId(''); setRoster([]); return; }
      const updated = await listChatRoomParticipants(roomId);
      if (current()) { setRoster(updated); setTargetUserId(''); }
    } catch (caught) {
      if (current() && committed) { setNotice('Состав чата изменён. Обновить список сейчас не удалось.'); setRoster([]); setRoomId(''); }
      else if (current()) setError(caught instanceof ApiError && [403, 404].includes(caught.statusCode) ? 'Доступ к составу изменился. Обновите список чатов.' : 'Не удалось изменить состав. Повторите действие после проверки данных.');
    } finally {
      mutationLock.current = false;
      if (mounted.current) setPending(false);
    }
  };
  const selectedRoster = rosterScope === scope ? roster : [];
  const visibleRooms = roomsAuthScope === authScope ? rooms : [];
  const visibleUsers = roomsAuthScope === authScope ? users : [];
  const activeIds = new Set(selectedRoster.filter(person => person.membershipSource !== 'excluded').map(person => person.user.id));
  const search = filter.trim().toLocaleLowerCase('ru');
  const matching = selectedRoster.filter(person => `${getUserDisplayName(person.user)} ${person.user.login}`.toLocaleLowerCase('ru').includes(search));
  const excluded = matching.filter(person => person.membershipSource === 'excluded');
  const active = matching.filter(person => person.membershipSource !== 'excluded');

  const renderPerson = (person: ChatRoomParticipant): React.JSX.Element => {
    const name = getUserDisplayName(person.user);
    return <li className={styles.row} key={person.id}>
      <UserAvatar fullName={name} decorative size="small" />
      <div className={styles.person}>
        <strong>{name}</strong>
        <small>{person.membershipSource === 'excluded' ? 'Исключён вручную' : person.membershipSource === 'automatic' ? 'По правилу комнаты' : 'Добавлен вручную'}</small>
      </div>
      <OverflowMenu triggerLabel={`Действия с участником: ${name}`} items={[
        ...(person.canRestoreAutomatic ? [{ key: 'restore', label: 'Вернуть участие по правилам', icon: <ChatIcon name="back" />, disabled: pending,
          onSelect: () => void change(() => restoreAutomaticChatParticipant(roomId, person.user.id), {
            title: 'Вернуть автоматическое участие?', consequence: 'Ручное правило отменится. Доступ будет зависеть от текущей роли и назначений.', confirmLabel: 'Вернуть автоматическое',
          }) }] : []),
        ...(person.canRemove ? [{ key: 'remove', label: 'Исключить участника', icon: <ChatIcon name="trash" />, tone: 'danger' as const, disabled: pending,
          onSelect: () => void change(() => removeChatParticipant(roomId, person.user.id), {
            title: 'Исключить участника?', consequence: 'Участник потеряет доступ. Изменение роли или назначения не отменит ручное исключение.', confirmLabel: 'Исключить',
          }) }] : []),
      ]} />
    </li>;
  };

  return <Drawer open className={styles.drawer} title="Состав чатов" busy={pending} onOpenChange={open => { if (!open) onClose(); }}>
    {confirmDialog}
    <div className={styles.controls}>
      {loading ? <LoadingState label="Загрузка доступных чатов" /> : <SearchableSelect key={authScope} label="Чат" value={roomsAuthScope === authScope ? roomId : ''} disabled={pending} options={visibleRooms.map(room => ({ value: room.id, label: room.title, description: room.roomType === 'system_default' ? 'Системный чат' : 'Группа' }))} asyncSearch={async q => { if (!authCurrent()) return []; const page = await listChatManagementRooms({ q }); return authCurrent() ? page.items.map(room => ({ value: room.id, label: room.title, description: room.roomType === 'system_default' ? 'Системный чат' : 'Группа' })) : []; }} onChange={id => { setRoomId(id); setNotice(null); setFilter(''); setAddOpen(false); }} placeholder="Выберите чат" />}
      {error ? <Alert tone="danger">{error}<Button disabled={pending || loading} onClick={() => setReload(value => value + 1)}>Обновить список</Button></Alert> : null}
      {notice ? <Alert tone="success" role="status">{notice}</Alert> : null}
      {!loading && roomsAuthScope === authScope && !visibleRooms.length ? <EmptyState title="Доступных чатов нет" description="Для управления нужны действующие права руководящего круга и доступ к разделу." /> : null}
      {roomId && rosterScope === scope && !rosterLoading ? <>
        <div className={styles.toolbar}>
          <strong>Участники <span>{activeIds.size}</span></strong>
          <Button size="sm" variant="ghost" aria-expanded={addOpen} disabled={pending} onClick={() => setAddOpen(open => !open)}>
            <ChatIcon name={addOpen ? 'close' : 'people'} />{addOpen ? 'Закрыть выбор' : 'Добавить'}
          </Button>
        </div>
        {addOpen ? <form className={styles.add} onSubmit={event => {
          event.preventDefault();
          if (targetUserId) void change(() => addChatParticipants(roomId, { userIds: [targetUserId] }));
        }}>
          <SearchableSelect label="Новый участник" hideLabel value={targetUserId} disabled={pending} options={visibleUsers.filter(person => person.isActive && !activeIds.has(person.id)).map(person => ({ value: person.id, label: getUserDisplayName(person), description: person.login, searchText: person.login }))} onChange={setTargetUserId} placeholder="Имя или логин" />
          <Button size="sm" variant="primary" type="submit" disabled={pending || !targetUserId} pending={pending}>Добавить</Button>
        </form> : null}
        <SearchField value={filter} onChange={setFilter} label="Поиск по составу чата" placeholder="Найти участника" />
      </> : null}
    </div>
    <div className={styles.roster} data-chat-membership-roster>
      {rosterLoading ? <LoadingState label="Загрузка участников" /> : null}
      {!rosterLoading && roomId && rosterScope === scope ? <>
        {active.length ? <ul aria-label="Участники">{active.map(renderPerson)}</ul> : null}
        {!matching.length ? <p className={styles.empty}>{search ? 'Участники не найдены.' : 'Список участников пуст.'}</p> : null}
        {excluded.length ? <details className={styles.exclusions} key={roomId}>
          <summary>Ручные исключения · {excluded.length}</summary>
          <ul>{excluded.map(renderPerson)}</ul>
        </details> : null}
      </> : null}
    </div>
  </Drawer>;
}
