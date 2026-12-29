"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from 'next/link';
import { isSavedWithoutAccess } from '@/shared/api/saved-without-access';
import {
  createSpecificationCatalogItem,
  createSpecificationTemplate,
  listSpecificationCatalog,
  listSpecificationTemplates,
  updateSpecificationCatalogItem,
  updateSpecificationTemplate,
} from "@/entities/one-time-order/api/one-time-order-client";
import type {
  SpecificationCatalogItem,
  SpecificationTemplate,
} from "@/entities/one-time-order/api/one-time-order-client";
import { ApiError } from "@/shared/api/fetcher";
import { useAuth } from "@/shared/auth/use-auth";
import { useAccessRevision } from "@/shared/auth/use-access-revision";
import { AccessSnapshotBoundary } from "@/shared/auth/access-snapshot-boundary";
import {
  Alert,
  Button,
  EmptyState,
  Field,
  IconButton,
  LoadingState,
  Surface,
  Tooltip,
} from "@/shared/ui/foundation";
import { PencilIcon } from "@/shared/ui/icons/icons";
import { MediaActionIcon } from "@/shared/ui/app-shell/media-action-icon";
import { ConfirmDialog } from "@/shared/ui/overlays";
import { OrderNavigation } from '@/features/one-time-order-operations/ui/order-navigation';
import { workspaceOrders } from '@/shared/config/workspace';
import { PageTitle } from "@/shared/ui/page-title/page-title";
import styles from "./specification-catalog.module.css";

export default function SpecificationCatalogPage(): React.JSX.Element {
  const { user } = useAuth();
  const accessRevision = useAccessRevision();
  const canRead = user?.capabilities?.canReadSpecificationCatalog ?? false;
  const canCreate = user?.capabilities?.canCreateSpecificationCatalog ?? false;
  const canUpdate = user?.capabilities?.canUpdateSpecificationCatalog ?? false;
  const canArchive = user?.capabilities?.canArchiveSpecificationCatalog ?? false;
  const [loadedRevision, setLoadedRevision] = useState<string | null>(null);
  const [items, setItems] = useState<SpecificationCatalogItem[]>([]);
  const [templates, setTemplates] = useState<SpecificationTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [title, setTitle] = useState("");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState("");
  const [templateNameConflict, setTemplateNameConflict] = useState(false);
  const [templateItemIds, setTemplateItemIds] = useState<string[]>([]);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(
    null,
  );
  const [editingTemplateVersion, setEditingTemplateVersion] = useState<
    number | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<
    | { kind: "item"; item: SpecificationCatalogItem }
    | { kind: "template"; item: SpecificationTemplate }
    | null
  >(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const itemInputRef = useRef<HTMLInputElement>(null);
  const templateInputRef = useRef<HTMLInputElement>(null);
  const loadRequest = useRef(0);
  const mutationBusy = useRef(false);
  const terminal = useRef(false);
  const [savedWithoutAccess, setSavedWithoutAccess] = useState(false);
  const acknowledge = (): void => {
    terminal.current = true;
    loadRequest.current += 1;
    setItems([]); setTemplates([]); setArchiveTarget(null);
    setSavedWithoutAccess(true);
  };
  const latest = useRef({ canRead, canCreate, canUpdate, canArchive, accessRevision, loadedRevision, templates });
  latest.current = { canRead, canCreate, canUpdate, canArchive, accessRevision, loadedRevision, templates };
  type Mutation = "canCreate" | "canUpdate" | "canArchive";
  const canMutate = (permission: Mutation): boolean => {
    const current = latest.current;
    return current.canRead && current[permission] && current.loadedRevision === current.accessRevision;
  };

  const load = useCallback(async (): Promise<boolean> => {
    const revision = latest.current.accessRevision;
    if (terminal.current || !latest.current.canRead) return false;
    const requestId = ++loadRequest.current;
    const isCurrent = (): boolean => requestId === loadRequest.current &&
      !terminal.current && latest.current.canRead && latest.current.accessRevision === revision;
    setLoading(true);
    setLoadedRevision(null);
    try {
      const [catalog, savedTemplates] = await Promise.all([
        listSpecificationCatalog(), listSpecificationTemplates(),
      ]);
      if (!isCurrent()) return false;
      setItems(catalog);
      setTemplates(savedTemplates);
      setLoadedRevision(revision);
      return true;
    } catch {
      if (isCurrent()) setError("Не удалось загрузить каталог ТЗ.");
      return false;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);
  useEffect(() => {
    setError(null);
    if (canRead) void load();
    else {
      loadRequest.current += 1;
      setLoadedRevision(null);
      setLoading(false);
    }
    return () => {
      loadRequest.current += 1;
    };
  }, [canRead, accessRevision, load]);

  const run = async (permission: Mutation, operation: () => Promise<unknown>): Promise<void> => {
    if (!canMutate(permission) || mutationBusy.current) return;
    mutationBusy.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await operation();
      if (result !== null && typeof result === 'object' && isSavedWithoutAccess(result)) { acknowledge(); return; }
      await load();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "ACCESS_VERSION_CHANGED") {
        setError("Доступ изменился во время действия. Черновик сохранён. Перед повторной отправкой проверьте доступ и историю.");
      } else if (
        cause instanceof ApiError &&
        cause.code === "SPECIFICATION_TEMPLATE_NAME_CONFLICT"
      ) {
        setTemplateNameConflict(true);
      } else if (cause instanceof ApiError && cause.statusCode === 409) {
        await load();
        setError(
          "Шаблон уже изменён другим пользователем. Обновите каталог, отмените редактирование и откройте актуальный шаблон заново. Ваш текст пока сохранён в форме.",
        );
      } else
        setError(
          "Не удалось сохранить изменения. Проверьте данные и повторите попытку.",
        );
    } finally {
      mutationBusy.current = false;
      setBusy(false);
    }
  };

  if (savedWithoutAccess) return <div className={`ui-page ${styles.page}`}><Alert tone="success" role="status">Изменение сохранено. Подробности сейчас недоступны.</Alert><Link href="/one-time-orders">К разовым заказам</Link></div>;

  const term = workspaceOrders ? filter.trim().toLocaleLowerCase('ru-RU') : '';
  const shownItems = term ? items.filter(item => item.title.toLocaleLowerCase('ru-RU').includes(term)) : items;
  const shownTemplates = term ? templates.filter(template => template.name.toLocaleLowerCase('ru-RU').includes(term)) : templates;

  return (
    <div className={`ui-page ${styles.page}`} data-orders={workspaceOrders ? 'catalog' : undefined}>
      {workspaceOrders ? <div className="order-heading"><h1>Каталог ТЗ</h1></div>
        : <PageTitle title="Каталог технических заданий" />}
      {workspaceOrders && canRead && <OrderNavigation current="catalog" locked={Boolean(busy || title || templateName || templateItemIds.length)} />}
      {!canRead ? <Surface padding="md">У вас нет доступа к каталогу ТЗ.{title || templateName || templateItemIds.length ? ' Введённые данные сохранены в черновике.' : ''}</Surface> : null}
      {canRead && error ? (
        <Alert
          tone="danger"
          role="alert"
          action={
            <Button
              disabled={busy || loading || !canRead}
              onClick={() => {
                setLoading(true);
                setError(null);
                void load();
              }}
            >
              Обновить каталог
            </Button>
          }
        >
          {error}
        </Alert>
      ) : null}
      {canRead && loading ? (
        <LoadingState label="Загрузка каталога…" />
      ) : null}
      <AccessSnapshotBoundary blocked={!canRead || loadedRevision !== accessRevision}>
        {workspaceOrders && (
          <nav className={styles.find} aria-label="Поиск и разделы каталога">
            <input type="search" aria-label="Поиск по названию пункта или шаблона" placeholder="Найти пункт или шаблон"
              value={filter} onChange={event => setFilter(event.target.value)} />
            <a href="#spec-items">Пункты · {shownItems.length}</a>
            <a href="#spec-templates">Шаблоны · {shownTemplates.length}</a>
            {filter && <Button variant="ghost" onClick={() => setFilter('')}>Сбросить</Button>}
          </nav>
        )}
        <div className={`ui-stack ${styles.columns}`}>
          <Surface as="section" padding="md" className="ui-stack ui-stack--lg">
            <div>
              <h2 className="ui-section-title" id={workspaceOrders ? 'spec-items' : undefined} tabIndex={workspaceOrders ? -1 : undefined}>Пункты ТЗ</h2>
              <p className="ui-text-muted">
                Архивирование не меняет уже созданные заказы: их текстовые
                снимки сохраняются.
              </p>
            </div>
            <AccessSnapshotBoundary blocked={editingItemId ? !canUpdate : !canCreate}>
            <form
              className="ui-stack ui-stack--sm"
              onSubmit={(event) => {
                event.preventDefault();
                const permission = editingItemId ? "canUpdate" : "canCreate";
                if (!title.trim() || !canMutate(permission) || mutationBusy.current) return;
                const revision = latest.current.accessRevision;
                void run(permission, async () => {
                  const result = editingItemId
                    ? await updateSpecificationCatalogItem(editingItemId, {
                      title: title.trim(),
                    })
                    : await createSpecificationCatalogItem({
                      title: title.trim(),
                    });
                  if (isSavedWithoutAccess(result)) return result;
                  if (latest.current.accessRevision !== revision) return;
                  setTitle("");
                  setEditingItemId(null);
                });
              }}
            >
              <Field
                label={editingItemId ? "Изменить пункт" : "Новый пункт"}
                required
              >
                <input
                  ref={itemInputRef}
                  name="catalogItemTitle"
                  value={title}
                  disabled={busy}
                  maxLength={500}
                  onChange={(event) => setTitle(event.target.value)}
                  required
                />
              </Field>
              <div className="ui-inline">
                <Button
                  variant="primary"
                  type="submit"
                  pending={busy}
                  pendingLabel="Сохраняем…"
                >
                  {editingItemId ? "Сохранить пункт" : "Добавить пункт"}
                </Button>
                {editingItemId ? (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditingItemId(null);
                      setTitle("");
                    }}
                  >
                    Отмена
                  </Button>
                ) : null}
              </div>
            </form>
            </AccessSnapshotBoundary>
            {term && !shownItems.length ? <p role="status">Подходящих пунктов нет.</p> : items.length === 0 ? (
              <EmptyState
                title="Пунктов нет"
                description={canCreate ? "Добавьте первый пункт в общий каталог." : undefined}
              />
            ) : (
              <ul className={styles.list}>
                {shownItems.map((item) => (
                  <li
                    key={item.id}
                    className={item.isArchived ? styles.archived : undefined}
                  >
                    <span className={styles.itemText}>
                      {item.title}
                      {item.isArchived ? <small> · В архиве</small> : null}
                    </span>
                    <div className={styles.rowActions}>
                      {canUpdate ? <Tooltip label="Изменить пункт">
                        <IconButton
                          aria-label={`Изменить пункт: ${item.title}`}
                          disabled={busy}
                          onClick={() => {
                            if (!canMutate("canUpdate") || mutationBusy.current) return;
                            setEditingItemId(item.id);
                            setTitle(item.title);
                            itemInputRef.current?.focus();
                          }}
                        >
                          <PencilIcon />
                        </IconButton>
                      </Tooltip> : null}
                      {canArchive ? <Tooltip
                        label={
                          item.isArchived
                            ? "Восстановить пункт"
                            : "Архивировать пункт"
                        }
                      >
                        <IconButton
                          aria-label={`${item.isArchived ? "Восстановить" : "Архивировать"} пункт: ${item.title}`}
                          disabled={busy}
                          onClick={() => {
                            if (!canMutate("canArchive") || mutationBusy.current) return;
                            setArchiveError(null);
                            setArchiveTarget({ kind: "item", item });
                          }}
                        >
                          <MediaActionIcon
                            name={item.isArchived ? "replace" : "archive"}
                          />
                        </IconButton>
                      </Tooltip> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Surface>

          <Surface as="section" padding="md" className="ui-stack ui-stack--lg">
            <div>
              <h2 className="ui-section-title" id={workspaceOrders ? 'spec-templates' : undefined} tabIndex={workspaceOrders ? -1 : undefined}>Шаблоны</h2>
              <p className="ui-text-muted">
                В заказ можно включить оба шаблона и дополнить их отдельными
                пунктами.
              </p>
            </div>
            <AccessSnapshotBoundary blocked={editingTemplateId ? !canUpdate : !canCreate}>
            <form
              className="ui-stack ui-stack--md"
              onSubmit={(event) => {
                event.preventDefault();
                const permission = editingTemplateId ? "canUpdate" : "canCreate";
                if (!templateName.trim() || !canMutate(permission) || mutationBusy.current) return;
                if (editingTemplateId && (editingTemplateVersion === null ||
                  latest.current.templates.find(({ id }) => id === editingTemplateId)?.version !== editingTemplateVersion)) {
                  setError("Шаблон уже изменён. Ваш черновик сохранён; отмените редактирование и откройте актуальную версию.");
                  return;
                }
                const revision = latest.current.accessRevision;
                setTemplateNameConflict(false);
                void run(permission, async () => {
                  const payload = {
                    name: templateName.trim(),
                    items: templateItemIds.map((catalogItemId, sortOrder) => ({
                      catalogItemId,
                      sortOrder,
                    })),
                  };
                  const result = editingTemplateId && editingTemplateVersion !== null
                    ? await updateSpecificationTemplate(editingTemplateId, {
                      ...payload,
                      expectedVersion: editingTemplateVersion,
                    })
                    : await createSpecificationTemplate(payload);
                  if (isSavedWithoutAccess(result)) return result;
                  if (latest.current.accessRevision !== revision) return;
                  setEditingTemplateId(null);
                  setEditingTemplateVersion(null);
                  setTemplateName("");
                  setTemplateItemIds([]);
                });
              }}
            >
              <Field
                label={editingTemplateId ? "Название шаблона" : "Новый шаблон"}
                required
              >
                <input
                  ref={templateInputRef}
                  name="templateName"
                  value={templateName}
                  disabled={busy}
                  maxLength={120}
                  aria-invalid={templateNameConflict || undefined}
                  aria-describedby={templateNameConflict ? "template-name-conflict" : undefined}
                  onChange={(event) => {
                    setTemplateName(event.target.value);
                    setTemplateNameConflict(false);
                  }}
                  required
                />
              </Field>
              {templateNameConflict ? (
                <div id="template-name-conflict">
                  <Alert tone="danger" role="alert">
                    Шаблон с таким названием уже существует. Введите другое название.
                  </Alert>
                </div>
              ) : null}
              <div className={styles.templatePicker}>
                <strong>Пункты шаблона ({templateItemIds.length})</strong>
                {items
                  .filter((item) => !item.isArchived)
                  .map((item) => (
                    <label key={item.id}>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={templateItemIds.includes(item.id)}
                        onChange={() =>
                          setTemplateItemIds((current) =>
                            current.includes(item.id)
                              ? current.filter((id) => id !== item.id)
                              : [...current, item.id],
                          )
                        }
                      />{" "}
                      {item.title}
                    </label>
                  ))}
              </div>
              <div className="ui-inline">
                <Button
                  variant="primary"
                  type="submit"
                  pending={busy}
                  pendingLabel="Сохраняем…"
                >
                  {editingTemplateId ? "Сохранить шаблон" : "Создать шаблон"}
                </Button>
                {editingTemplateId ? (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setEditingTemplateId(null);
                      setEditingTemplateVersion(null);
                      setTemplateNameConflict(false);
                      setTemplateName("");
                      setTemplateItemIds([]);
                    }}
                  >
                    Отмена
                  </Button>
                ) : null}
              </div>
            </form>
            </AccessSnapshotBoundary>
            {term && !shownTemplates.length ? <p role="status">Подходящих шаблонов нет.</p> : templates.length === 0 ? (
              <EmptyState
                title="Шаблонов пока нет"
                description={canCreate ? "Выберите пункты и сохраните первый шаблон." : undefined}
              />
            ) : null}
            <ul className={styles.list}>
              {shownTemplates.map((template) => (
                <li
                  key={template.id}
                  className={template.isArchived ? styles.archived : undefined}
                >
                  <div className={styles.itemText}>
                    <strong>{template.name}</strong>
                    <small>
                      Пунктов: {template.items.length}
                      {template.isArchived ? " · В архиве" : ""}
                    </small>
                  </div>
                  <div className={styles.rowActions}>
                    {canUpdate ? <Tooltip label="Изменить шаблон">
                      <IconButton
                        aria-label={`Изменить шаблон: ${template.name}`}
                        disabled={busy}
                        onClick={() => {
                          if (!canMutate("canUpdate") || mutationBusy.current) return;
                          setEditingTemplateId(template.id);
                          setEditingTemplateVersion(template.version);
                          setTemplateNameConflict(false);
                          setTemplateName(template.name);
                          setTemplateItemIds(
                            template.items.map((item) => item.catalogItemId),
                          );
                          templateInputRef.current?.focus();
                        }}
                      >
                        <PencilIcon />
                      </IconButton>
                    </Tooltip> : null}
                    {canArchive ? <Tooltip
                      label={
                        template.isArchived
                          ? "Восстановить шаблон"
                          : "Архивировать шаблон"
                      }
                    >
                      <IconButton
                        aria-label={`${template.isArchived ? "Восстановить" : "Архивировать"} шаблон: ${template.name}`}
                        disabled={busy}
                        onClick={() => {
                          if (!canMutate("canArchive") || mutationBusy.current) return;
                          setArchiveError(null);
                          setArchiveTarget({
                            kind: "template",
                            item: template,
                          });
                        }}
                      >
                        <MediaActionIcon
                          name={template.isArchived ? "replace" : "archive"}
                        />
                      </IconButton>
                    </Tooltip> : null}
                  </div>
                </li>
              ))}
            </ul>
          </Surface>
        </div>
      <AccessSnapshotBoundary blocked={!canArchive}>
      <ConfirmDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setArchiveTarget(null);
        }}
        title={
          archiveTarget?.item.isArchived
            ? "Восстановить в каталоге?"
            : "Архивировать в каталоге?"
        }
        consequence={
          archiveTarget ? (
            <p>
              «
              {archiveTarget.kind === "item"
                ? archiveTarget.item.title
                : archiveTarget.item.name}
              »
              {archiveTarget.item.isArchived
                ? " снова появится в выборе для новых заказов."
                : " больше не будет доступен для нового выбора."}{" "}
              ТЗ уже созданных заказов сохранится без изменений.
            </p>
          ) : null
        }
        confirmLabel={
          archiveTarget?.item.isArchived ? "Восстановить" : "Архивировать"
        }
        pending={busy}
        error={archiveError}
        onConfirm={() => {
          if (!archiveTarget || !canMutate("canArchive") || mutationBusy.current) return;
          const target = archiveTarget;
          if (target.kind === "template" &&
            latest.current.templates.find(({ id }) => id === target.item.id)?.version !== target.item.version) {
            setArchiveError("Шаблон уже изменён. Закройте окно, обновите каталог и повторите действие.");
            return;
          }
          const revision = latest.current.accessRevision;
          mutationBusy.current = true;
          setBusy(true);
          setArchiveError(null);
          void (async () => {
            try {
              const result = target.kind === "item"
                ? await updateSpecificationCatalogItem(target.item.id, {
                  isArchived: !target.item.isArchived,
                })
                : await updateSpecificationTemplate(target.item.id, {
                  expectedVersion: target.item.version,
                  isArchived: !target.item.isArchived,
                });
              if (isSavedWithoutAccess(result)) { acknowledge(); return; }
              await load();
              if (latest.current.accessRevision === revision) setArchiveTarget(null);
            } catch (cause) {
              setArchiveError(
                cause instanceof ApiError && cause.code === "ACCESS_VERSION_CHANGED"
                  ? "Доступ изменился. Повторная запись не отправлялась. Проверьте доступ и историю."
                  : cause instanceof ApiError && cause.statusCode === 409
                  ? "Шаблон уже изменён. Закройте окно, обновите каталог и повторите действие."
                  : "Не удалось сохранить. Повторите попытку.",
              );
            } finally {
              mutationBusy.current = false;
              setBusy(false);
            }
          })();
        }}
      />
      </AccessSnapshotBoundary>
      </AccessSnapshotBoundary>
    </div>
  );
}
