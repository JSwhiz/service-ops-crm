'use client';

import { workspaceSystem } from '@/shared/config/workspace';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getAccessCatalog, getUserAccess, listAccessUsers } from '@/entities/user-access/api/user-access-client';
import type { AccessDetail, AccessCatalog, AccessPage, AccessUser, AccessSaveNoticeContext } from '@/entities/user-access/model/user-access.types';
import { getAccessSessionGeneration } from '@/shared/auth/access-generation';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { getUserRoleLabel } from '@/shared/lib/display-name';
import { Alert, Button, ButtonLink, EmptyState, LoadingState, PageHeader, Surface } from '@/shared/ui/foundation';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { Select } from '@/shared/ui/searchable-select/select';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { RegistryToolbar } from '@/shared/ui/registry-filters/registry-toolbar';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';
import { accessError, effectiveLabel } from './access-presentation';
import { UserAccessDialog } from './user-access-dialog';
import styles from './user-access.module.css';

/** Guard precedes every admin consumer, including catalog loading. */
export function UserAccessAdmin(): React.JSX.Element {
  const { user, isLoading, capabilitiesRefreshError, refreshUser } = useAuth();
  const [savedNotice, setSavedNotice] = useState<AccessSaveNoticeContext | null>(null);
  const currentActor = useRef(user?.id);
  currentActor.current = user?.id;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const onSavedWithoutAccess = useCallback((context: AccessSaveNoticeContext): void => {
    if (!mounted.current || context.actorId !== currentActor.current || context.sessionGeneration !== getAccessSessionGeneration()) return;
    setSavedNotice(context);
    const params = new URLSearchParams(window.location.search);
    params.delete('user'); params.delete('accessTab');
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params}` : ''}${window.location.hash}`);
  }, []);
  if (savedNotice?.actorId === user?.id && savedNotice?.sessionGeneration === getAccessSessionGeneration()) return <div className="ui-page">
    <PageHeader title="Пользователи и доступы" />
    <Alert tone="success" role="status">Изменение сохранено. Подробности прав сейчас недоступны. Повторно сохранять изменение не нужно.</Alert>
    <ButtonLink href="/dashboard">На рабочий стол</ButtonLink>
  </div>;
  if (isLoading) return <LoadingState label="Проверка доступа…" />;
  const founder = user?.roleCode === 'founder' || user?.roleCodes.includes('founder');
  if (!founder || !user?.capabilities?.canManageUserAccess) return <div className="ui-page">
    <PageHeader title="Пользователи и доступы" />
    <EmptyState title="Доступ закрыт" description="Управление доступами разрешено только учредителю с действующим правом администрирования." action={<ButtonLink href="/dashboard">На рабочий стол</ButtonLink>} />
  </div>;
  return <AccessRegistry key={user.id} onSavedWithoutAccess={onSavedWithoutAccess}
    suspended={!!capabilitiesRefreshError} retry={() => void refreshUser({ force: true }).catch(() => undefined)} />;
}

function AccessRegistry({ onSavedWithoutAccess, suspended, retry }: { suspended: boolean; retry: () => void; onSavedWithoutAccess: (context: AccessSaveNoticeContext) => void }): React.JSX.Element {
  const accessRevision = useAccessRevision();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [catalog, setCatalog] = useState<AccessCatalog | null>(null);
  const [data, setData] = useState<AccessPage<AccessUser> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [wide, setWide] = useState(false);
  const [registryRevision, setRegistryRevision] = useState<typeof accessRevision | null>(null);
  const [previewId, setPreviewId] = useState('');
  useEffect(() => {
    if (!workspaceSystem) return;
    const match = window.matchMedia('(min-width: 1000px)');
    const sync = () => setWide(match.matches);
    sync();
    match.addEventListener('change', sync);
    return () => match.removeEventListener('change', sync);
  }, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const close = useCallback(() => {
    setSelectedId(null);
    const params = new URLSearchParams(window.location.search);
    params.delete('user'); params.delete('accessTab');
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params}` : ''}${window.location.hash}`);
  }, []);
  const saved = useCallback(() => setRefresh((value) => value + 1), []);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search);
    setQuery(initial.get('q') ?? '');
    setSelectedId(initial.get('user'));
    setPreviewId(initial.get('user') ?? '');
    const initialPage = Number(initial.get('page') ?? 1);
    setPage(Number.isSafeInteger(initialPage) && initialPage > 0 ? initialPage : 1);
    const restore = (): void => {
      const params = new URLSearchParams(window.location.search);
      setQuery(params.get('q') ?? '');
      const value = Number(params.get('page') ?? 1);
      setPage(Number.isSafeInteger(value) && value > 0 ? value : 1);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useEffect(() => {
    if (suspended) return;
    let active = true;
    const controller = new AbortController();
    setBusy(true); setError('');
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      if (query) params.set('q', query); else params.delete('q');
      if (page > 1) params.set('page', String(page)); else params.delete('page');
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params}` : ''}${window.location.hash}`);
      void Promise.all([getAccessCatalog(controller.signal), listAccessUsers(query, (page - 1) * 30, 30, controller.signal)])
        .then(([nextCatalog, result]) => {
          if (!active) return;
          setCatalog(nextCatalog); setData(result); setRegistryRevision(accessRevision);
          if (page > 1 && !result.items.length) setPage(Math.max(1, Math.ceil(result.total / 30)));
        })
        .catch((cause: unknown) => { if (active) setError(accessError(cause)); })
        .finally(() => { if (active) setBusy(false); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); controller.abort(); };
  }, [query, page, refresh, accessRevision, suspended]);

  const openEditor = (item: AccessUser, tab: AccessTab = 'rights') => {
    setSelectedId(item.id);
    setPreviewId(item.id);
    const params = new URLSearchParams(window.location.search);
    params.set('user', item.id);
    params.set('accessTab', tab);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}${window.location.hash}`);
  };
  const current = data?.items.find(item => item.id === previewId) ?? data?.items[0];
  return <div className="ui-page">
    <PageHeader title="Пользователи и доступы" description={workspaceSystem ? undefined : "Персональные правила, действующие источники доступа и история изменений пользователей CRM."} />
    {suspended ? <Alert tone="warning" action={<Button onClick={retry}>Повторить проверку</Button>}>Не удалось проверить доступ.</Alert> :
    <div className={wide ? 'ws-directory' : undefined} style={wide ? undefined : { display: 'contents' }}>
    <div style={wide ? undefined : { display: 'contents' }}>
    <RegistryToolbar layout={workspaceSystem ? 'workspace' : 'default'} searchValue={query} searchLabel="Поиск пользователей по ФИО или логину" searchPlaceholder="ФИО или логин…" onSearchChange={(value) => { setQuery(value); setPage(1); }} activeFilters={[]} availableFilters={[]} />
    {error ? <Alert tone="danger" role="alert" action={<Button onClick={saved}>Повторить загрузку</Button>}>{error}</Alert> : null}
    {(!data || registryRevision !== accessRevision) && busy ? <LoadingState label="Загрузка пользователей…" /> : null}
    {data && !error && registryRevision === accessRevision ? <Surface padding="none" className={workspaceSystem ? 'ws-user-picker' : undefined} aria-busy={busy}>
      {data.items.length ? wide ? (
        <nav className="ws-users" aria-label="Пользователи CRM">
          {data.items.map(item => <button key={item.id} type="button" disabled={busy || !!error}
            aria-current={current?.id === item.id || undefined} onClick={() => setPreviewId(item.id)}>
            <span aria-hidden="true">{(item.fullName || item.login).trim().slice(0, 1)}</span>
            <span>{item.fullName || item.login}<small>{item.roleCodes.map(getUserRoleLabel).join(', ') || 'Роли не назначены'}{!item.isActive && ' · Неактивен'}</small></span>
          </button>)}
        </nav>
      ) : workspaceSystem ? (
        <Select aria-label="Пользователь" value={current?.id ?? ''} disabled={busy}
          onChange={event => setPreviewId(event.target.value)}>
          {data.items.map(item => <option key={item.id} value={item.id}>{item.fullName ? `${item.fullName} · ${item.login}` : item.login}{item.isActive ? '' : ' · Неактивен'}</option>)}
        </Select>
      ) : <DataTable label="Пользователи CRM">
        <thead><tr><th scope="col">Пользователь</th><th scope="col">Роли</th><th scope="col">Активность</th><th scope="col">Действие</th></tr></thead>
        <tbody>{data.items.map((item) => <tr key={item.id} data-editing={workspaceSystem && selectedId === item.id || undefined}>
          <td><strong className={styles.fullName}>{item.fullName || 'Имя не указано'}</strong><span className={styles.login}>{item.login}</span></td>
          <td>{item.roleCodes.map(getUserRoleLabel).join(', ') || 'Роли не назначены'}</td>
          <td>{item.isActive ? 'Активен' : 'Неактивен'}</td>
          <td><Button size="sm" disabled={busy || !catalog} onClick={() => openEditor(item)} aria-label={`Открыть права: ${item.fullName || item.login}`}>Права и доступы</Button></td>
        </tr>)}</tbody>
      </DataTable> : <EmptyState title={query ? 'Пользователи не найдены' : 'Пользователей нет'} description={query ? 'Проверьте ФИО или логин.' : 'Доступные пользователи появятся в этом списке.'} action={query ? <Button onClick={() => { setQuery(''); setPage(1); }}>Сбросить поиск</Button> : undefined} />}
      <TablePagination page={page} totalPages={Math.ceil(data.total / 30)} onPageChange={setPage} pending={busy} label="Страницы пользователей" summary={`Пользователей: ${data.total}`} />
    </Surface> : null}
    </div>
    {workspaceSystem && registryRevision === accessRevision && !busy && !error && !selectedId && catalog && current &&
      <AccessSummary key={JSON.stringify([current.id, accessRevision, refresh])} item={current} catalog={catalog} edit={tab => openEditor(current, tab)} />}
    </div>}
    {selectedId && catalog ? <UserAccessDialog key={selectedId} userId={selectedId} catalog={catalog} onClose={close} onSaved={saved} onSavedWithoutAccess={onSavedWithoutAccess} /> : null}
  </div>;
}


type AccessTab = 'rights' | 'assignments' | 'history';

function AccessSummary({ item, catalog, edit }: { item: AccessUser; catalog: AccessCatalog; edit: (tab: AccessTab) => void }) {
  const [query, setQuery] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState('all');
  const [detail, setDetail] = useState<AccessDetail | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void getUserAccess(item.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setDetail(result);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(accessError(cause));
    });
    return () => controller.abort();
  }, [item.id, attempt]);
  const effective = new Map(detail?.effective.map(row => [row.actionCode, row]));
  const match = query.trim().toLocaleLowerCase('ru');
  const actions = catalog.actions.filter(action => {
    const row = effective.get(action.code);
    if (scope === 'allowed' && row?.allowed !== true) return false;
    if (scope === 'denied' && row?.allowed !== false) return false;
    if (scope === 'partial' && row?.allowed !== null) return false;
    return [action.name, action.description, action.code].join(' ').toLocaleLowerCase('ru').includes(match);
  });
  return <section className="ws-rights" aria-label="Действующие права">
    <div className="ui-section-header">
      <div className="ws-access-identity">
        <UserAvatar fullName={item.fullName || item.login} size="small" variant="soft" decorative />
        <div><h2 className="ui-section-title">{item.fullName || item.login}</h2>
        <small>{item.roleCodes.map(getUserRoleLabel).join(', ') || 'Роли не назначены'}</small>
        <small>{item.login} · {item.isActive ? 'Активен' : 'Неактивен'}</small>
        </div>
      </div>
    </div>
    <div className="ops-scopes" role="group" aria-label="Открыть подробности">
      <button type="button" onClick={() => edit('rights')}>Настроить права</button>
      <button type="button" onClick={() => edit('assignments')}>Назначения</button>
      <button type="button" onClick={() => edit('history')}>История</button>
    </div>
    {error ? <Alert tone="danger" action={<Button onClick={() => { setError(''); setAttempt(value => value + 1); }}>Повторить</Button>}>{error}</Alert> : !detail ? <LoadingState label="Загрузка прав…" /> : <>
      <div className="ws-access-filters">
        <input type="search" aria-label="Поиск действия" placeholder="Найти действие" value={query} onChange={event => setQuery(event.target.value)} />
        <Select value={scope} aria-label="Результат проверки права" onChange={event => setScope(event.target.value)}>
          <option value="all">Все права</option>
          <option value="allowed">Разрешено</option>
          <option value="partial">Зависит от записи</option>
          <option value="denied">Запрещено</option>
        </Select>
      </div>
      {!actions.length && <EmptyState title="Права не найдены" action={query || scope !== 'all'
        ? <Button onClick={() => { setScope('all'); setQuery(''); }}>Сбросить условия</Button> : undefined} />}
      <dl>
        {actions.map(action => <div key={action.code}>
          <dt>{action.name}{action.description !== action.name && <small>{action.description}</small>}</dt>
          <dd>{effectiveLabel(effective.get(action.code))}</dd>
        </div>)}
      </dl>
    </>}
  </section>;
}
