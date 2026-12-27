'use client';

import { workspaceResources } from '@/shared/config/workspace';
import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';
import { getAccessGeneration, isAccessGenerationCurrent } from '@/shared/auth/access-generation';
import { ApiError } from '@/shared/api/fetcher';
import {
  getRubberMatAggregateRegistry, getRubberMatCatalog, getRubberMatCostHistory,
  matMoney, matSizeLabel, setRubberMatCost,
  type RubberMatAggregateRegistry, type RubberMatCatalog, type RubberMatCostChange, type RubberMatSize,
} from '@/entities/rubber-mat/api/rubber-mat-client';
import { Alert, Button, Field } from '@/shared/ui/foundation';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';
import { RegistryToolbar } from '@/shared/ui/registry-filters/registry-toolbar';
import { CreateNavigationLink } from '@/shared/create-navigation';
import styles from './rubber-mats.module.css';

export default function RubberMatsPage(): React.JSX.Element {
  const accessRevision = useAccessRevision();
  const accessGeneration = getAccessGeneration();
  const [catalogRevision, setCatalogRevision] = useState<string | null>(null);
  const [registryRevision, setRegistryRevision] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<RubberMatCatalog | null>(null);
  const [registry, setRegistry] = useState<RubberMatAggregateRegistry | null>(null);
  const [query, setQuery] = useState('');
  const [withMatsOnPage, setWithMatsOnPage] = useState(false);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [registryRetry, setRegistryRetry] = useState(0);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [registryError, setRegistryError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [costDrafts, setCostDrafts] = useState<Record<string, { value: string; version: number }>>({});
  const [history, setHistory] = useState<{ accessRevision: string; size: RubberMatSize; changes: RubberMatCostChange[] } | null>(null);

  useEffect(() => {
    let active = true;
    setCatalogError(null);
    void getRubberMatCatalog().then((result) => { if (active) { setCatalog(result); setCatalogRevision(accessRevision); } })
      .catch((caught: unknown) => { if (active) { setCatalog(null); setCatalogError(caught instanceof Error ? caught.message : 'Не удалось загрузить каталог'); } });
    return () => { active = false; };
  }, [revision, catalogRetry, accessRevision]);

  useEffect(() => {
    const onCreated = (): void => setRevision((value) => value + 1);
    window.addEventListener('rubber-mat-size-created', onCreated);
    return () => window.removeEventListener('rubber-mat-size-created', onCreated);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setRegistryError(null);
    const timer = window.setTimeout(() => {
      void getRubberMatAggregateRegistry(query, page, 20).then((result) => {
        if (active) { setRegistry(result); setRegistryRevision(accessRevision); }
      }).catch((caught: unknown) => { if (active) { setRegistry(null); setRegistryError(caught instanceof Error ? caught.message : 'Не удалось загрузить учёт ковров'); } })
        .finally(() => { if (active) setLoading(false); });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, page, revision, registryRetry, accessRevision]);
  useEffect(() => { setHistory(null); }, [accessRevision]);

  const catalogCurrent = catalogRevision === accessRevision && !catalogError && catalog !== null;
  const run = async (action: () => Promise<unknown>): Promise<void> => {
    if (busy || !catalogCurrent || !catalog?.canEditCost || !isAccessGenerationCurrent(accessGeneration)) return;
    setBusy(true); setError(null);
    try {
      await action();
      if (!isAccessGenerationCurrent(accessGeneration)) return;
      setRevision((value) => value + 1);
      setHistory(null);
    } catch (caught) {
      if (isAccessGenerationCurrent(accessGeneration)) {
        setError(caught instanceof Error ? caught.message : 'Не удалось сохранить изменения');
        if (caught instanceof ApiError && caught.statusCode === 403) { setCatalogRevision(null); setCatalogRetry((value) => value + 1); }
      }
    }
    finally { setBusy(false); }
  };

  const visibleRows = registry?.items.filter((row) => !withMatsOnPage || row.quantity > 0) ?? [];

  return <div className={styles.page}>
    {workspaceResources ? <div className="ws-registry-heading">
      <h1 className="ws-module-title">Ковры</h1>
      {catalogCurrent && catalog?.canManage && <CreateNavigationLink className="ui-button ui-button--primary"
        href="/rubber-mats/new" aria-label="Добавить размер ковра" title="Добавить размер ковра">+</CreateNavigationLink>}
    </div> : <p>Количество ковров на объектах и каталог стоимости замены.</p>}
    {error ? <Alert tone="danger" role="alert">{error}</Alert> : null}
    <div className={workspaceResources ? styles.columns : undefined} style={workspaceResources ? undefined : { display: 'contents' }}>
    <div className={workspaceResources ? styles.assignments : undefined} style={workspaceResources ? undefined : { display: 'contents' }}>
    {workspaceResources && <h2 className="ui-section-title">Размещение на объектах</h2>}
    {registryError ? <Alert tone="warning" action={<Button onClick={() => setRegistryRetry((value) => value + 1)}>Обновить учёт ковров</Button>}>{registryError} Учёт объектов недоступен; это не означает отсутствие ковров.</Alert> : registryRevision !== accessRevision ? <p role="status">Проверяем доступ к учёту ковров…</p> : null}
    <AccessSnapshotBoundary blocked={registryRevision !== accessRevision || !!registryError || !registry}>
    <div className="ui-inline"><Button size="sm" aria-pressed={withMatsOnPage} onClick={() => setWithMatsOnPage((current) => !current)}>Есть ковры · на текущей странице</Button><a href="#rubber-mat-catalog">Каталог размеров</a></div>
    {withMatsOnPage ? <p className="ui-text-muted">Показаны объекты с коврами только среди загруженных объектов этой страницы. Поиск и пагинация относятся ко всем доступным объектам.</p> : null}
    <RegistryToolbar layout={workspaceResources ? 'workspace' : 'default'} searchValue={query} searchLabel="Поиск объектов" searchPlaceholder="Название или адрес объекта" onSearchChange={(value) => { setQuery(value); setPage(1); }} activeFilters={[]} availableFilters={[]} />
    <DataTable data-list={workspaceResources ? 'mats' : undefined} label="Ковры на доступных объектах" frameClassName={styles.tableFrame}>
      <thead><tr><th>Объект</th><th>Количество ковров</th><th>Стоимость замены</th></tr></thead>
      <tbody>{loading ? <tr><td colSpan={3}>Загружаем учёт…</td></tr> : visibleRows.length === 0 ? <tr><td colSpan={3}>{withMatsOnPage ? 'На этой странице нет объектов с коврами.' : 'Объекты не найдены.'}</td></tr> : visibleRows.map((row) => <tr key={row.object.id}>
        <td><Link href={'/objects/' + row.object.id + '#rubber-mats'}>{row.object.name}</Link><small>{row.object.address}</small></td>
        <td data-column="Ковров">{row.quantity}</td><td data-column="Замена">{row.totalReplacementCost === null ? 'Не определена' : matMoney(row.totalReplacementCost)}{row.totalReplacementCost === null ? <small>Известная часть: {matMoney(row.knownReplacementCost)}</small> : null}</td>
      </tr>)}</tbody>
    </DataTable>
    <TablePagination page={page} totalPages={registry?.totalPages || 1} pending={loading} label="Страницы объектов с коврами" summary={'Объектов: ' + (registry?.total ?? 0)} onPageChange={setPage} />
    </AccessSnapshotBoundary>

    </div>
    <div className={workspaceResources ? styles.sizes : undefined} style={workspaceResources ? undefined : { display: 'contents' }}>
    {catalogError ? <Alert tone="warning" action={<Button onClick={() => setCatalogRetry((value) => value + 1)}>Обновить каталог размеров</Button>}>{catalogError} Каталог недоступен; учёт ковров на объектах проверяется независимо.</Alert> : catalogRevision !== accessRevision ? <p role="status">Проверяем доступ к каталогу размеров…</p> : null}
    <AccessSnapshotBoundary blocked={!catalogCurrent}>
    <div id="rubber-mat-catalog" className="ui-inline"><h2>Каталог размеров</h2>{!workspaceResources && catalog?.canManage ? <CreateNavigationLink className="ui-button ui-button--primary" href="/rubber-mats/new">Добавить размер</CreateNavigationLink> : null}</div>
    {workspaceResources ? <details><summary>Как указать стоимость</summary>
      <p>Пустая цена означает, что стоимость ещё не указана.</p></details>
      : <p>Новые размеры и цены вводятся явно. Пустая цена означает, что стоимость ещё не указана.</p>}
    <DataTable data-list={workspaceResources ? 'sizes' : undefined} label="Каталог размеров ковров" frameClassName={styles.tableFrame}>
      <thead><tr><th>Размер</th><th>Стоимость замены за ковёр</th><th>Действия</th></tr></thead>
      <tbody>{!catalog ? <tr><td colSpan={3}>{error ? 'Каталог не загружен.' : 'Загружаем каталог…'}</td></tr> : catalog.items.length === 0 ? <tr><td colSpan={3}>Размеры пока не добавлены.</td></tr> : catalog.items.map((size) => <tr key={size.id}>
        <td>{matSizeLabel(size)}</td><td data-column="Замена">{matMoney(size.replacementCost)}</td>
        <td><details hidden={workspaceResources && !catalog.canEditCost && !catalog.canReadHistory} className={workspaceResources ? styles.priceActions : undefined} open={workspaceResources ? undefined : true}>
          <summary hidden={!workspaceResources}>{catalog.canEditCost ? (costDrafts[size.id] ? 'Цена · черновик' : 'Стоимость') : catalog.canReadHistory ? 'История' : 'Просмотр'}</summary>
          {catalog.canEditCost ? <form className={styles.formGrid} onSubmit={(event) => {
          event.preventDefault();
          const draft = costDrafts[size.id];
          if (!draft || draft.version !== size.version) return;
          void run(async () => {
            await setRubberMatCost(size.id, { version: draft.version, replacementCost: draft.value.trim() || null });
            if (!isAccessGenerationCurrent(accessGeneration)) return;
            setCostDrafts((old) => { const next = { ...old }; delete next[size.id]; return next; });
          });
        }}>
          <Field label={'Стоимость замены ' + matSizeLabel(size) + ', ₽'} description={costDrafts[size.id]?.version !== undefined && costDrafts[size.id]?.version !== size.version ? 'Стоимость изменилась. Сравните с текущей ценой и введите новую стоимость.' : undefined}><input type="number" min="0" max="999999999999.99" step="0.01" value={costDrafts[size.id]?.value ?? size.replacementCost ?? ''} disabled={busy} onChange={(event) => setCostDrafts((old) => ({ ...old, [size.id]: { value: event.target.value, version: size.version } }))} /></Field>
          <Button type="submit" disabled={busy || costDrafts[size.id] === undefined || costDrafts[size.id]?.version !== size.version}>Сохранить</Button>
          {costDrafts[size.id] ? <Button variant="ghost" disabled={busy} onClick={() => setCostDrafts((old) => { const next = { ...old }; delete next[size.id]; return next; })}>Отменить ввод</Button> : null}
        </form> : null}
          {catalog.canReadHistory ? <Button variant="ghost" disabled={busy} onClick={async () => {
            if (busy || !catalogCurrent || !catalog.canReadHistory || !isAccessGenerationCurrent(accessGeneration)) return;
            setBusy(true); setError(null);
            try {
              const changes = await getRubberMatCostHistory(size.id);
              if (isAccessGenerationCurrent(accessGeneration)) setHistory({ accessRevision, size, changes });
            }
            catch (caught) {
              if (isAccessGenerationCurrent(accessGeneration)) {
                setHistory(null); setError(caught instanceof Error ? caught.message : 'Не удалось загрузить историю');
                if (caught instanceof ApiError && caught.statusCode === 403) { setCatalogRevision(null); setCatalogRetry((value) => value + 1); }
              }
            }
            finally { setBusy(false); }
          }}>История стоимости</Button> : null}
        </details></td>
      </tr>)}</tbody>
    </DataTable>
    {catalog?.canReadHistory && history?.accessRevision === accessRevision ? <section><h3>История стоимости: {matSizeLabel(history.size)}</h3><ol>{history.changes.length === 0 ? <li>Изменений пока нет.</li> : history.changes.map((change) => <li key={change.id}>{matMoney(change.beforeCost)} → {matMoney(change.afterCost)} · {change.actorName ?? 'Перенос прежних записей'} · {new Date(change.occurredAt).toLocaleString('ru-RU')}</li>)}</ol></section> : null}
    </AccessSnapshotBoundary>
    </div>
    </div>
  </div>;
}
