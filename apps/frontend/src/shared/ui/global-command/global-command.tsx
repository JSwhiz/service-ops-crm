'use client';

import { useRouter } from 'next/navigation';
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

import {
  globalSearch,
  resolveGlobalSearchRecent,
  type GlobalSearchEntityType,
} from '@/shared/api/global-search';
import { workspaceShell } from '@/shared/config/workspace';
import { useAuth } from '@/shared/auth/use-auth';
import { useOpenAccessRefresh } from '@/shared/auth/use-open-access-refresh';
import { useCreateNavigation } from '@/shared/create-navigation';
import { ApiError } from '@/shared/api/fetcher';

import {
  COMMAND_GROUP_ORDER,
  CREATE_GROUP_ORDER,
  type CommandGroup,
  type CommandItem,
  resolveGlobalActions,
  resolveGlobalNavigation,
} from './global-command-registry';
import {
  isResolvableRecent,
  readRecentRefs,
  recordRecentCommand,
} from './global-command-recent';
import { NavigationIcon } from '../app-shell/app-sidebar';
import { IconButton } from '@/shared/ui/foundation';
import { ArrowRightIcon, CloseIcon, PlusIcon, SearchIcon } from '@/shared/ui/icons/icons';
import { useActionMenu } from '@/shared/ui/overflow-menu/use-action-menu';

const SEARCH_DEBOUNCE_MS = 220;
const SEARCH_LIMIT_PER_DOMAIN = 5;

const SEARCH_GROUP_BY_TYPE: Record<GlobalSearchEntityType, CommandGroup> = {
  object: 'Объекты',
  one_time_order: 'Разовые заказы',
  task: 'Задачи',
  employee: 'Сотрудники',
  candidate: 'Кандидаты',
  counterparty: 'Контрагенты',
  inventory_item: 'Расходники',
  equipment_unit: 'Оборудование',
};

function createMenuLabel(label: string): string {
  const short = label.replace(/^(Создать|Добавить)\s+/u, '');
  return short ? short.charAt(0).toLocaleUpperCase('ru') + short.slice(1) : label;
}

function toCommandItem(item: {
  id: string;
  type: GlobalSearchEntityType;
  label: string;
  description: string | null;
  href: string;
}): CommandItem {
  return {
    id: `${item.type}-${item.id}`,
    group: SEARCH_GROUP_BY_TYPE[item.type],
    label: item.label,
    description: item.description ?? undefined,
    href: item.href,
    kind: 'entity',
  };
}

export function GlobalCommandPalette({ open, onOpenChange, returnFocusRef, onRun }: {
  onRun?: (resume: () => void) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusRef: React.RefObject<HTMLButtonElement>;
}): React.JSX.Element | null {
  const router = useRouter();
  const createNavigation = useCreateNavigation();
  const { user } = useAuth();
  const canSearch = user?.capabilities?.canAccessSearch !== false;
  useOpenAccessRefresh(open && canSearch);
  const navigation = useMemo(() => resolveGlobalNavigation(user, workspaceShell), [user]);
  const actions = useMemo(() => resolveGlobalActions(user), [user]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null | undefined>(undefined);
  const resultsId = useId();
  const recentRequestRef = useRef(0);
  const [category, setCategory] = useState<'all' | CommandItem['kind']>('all');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [searchResult, setSearchResult] = useState<{ query: string; items: CommandItem[]; failed: boolean } | null>(null);
  const [recent, setRecent] = useState<CommandItem[]>([]);
  const [recentError, setRecentError] = useState('');
  const [searchAttempt, setSearchAttempt] = useState(0);
  const normalized = query.trim();
  const normalizedLower = normalized.toLocaleLowerCase('ru');
  const currentResult = searchResult?.query === normalized ? searchResult : null;
  const loading = normalized.length >= 2 && !currentResult;
  const searchFailed = currentResult?.failed ?? false;

  useEffect(() => {
    if (open && canSearch) {
      const active = document.activeElement;
      restoreFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setCategory('all');
      setQuery('');
      setSearchResult(null);
      setRecent([]);
      setRecentError('');
      setActiveIndex(0);
      const frame = window.requestAnimationFrame(() => inputRef.current?.focus());

      const history = readRecentRefs(user?.id);
      const refs = workspaceShell ? history.filter(isResolvableRecent) : history;
      const requestId = ++recentRequestRef.current;
      if (refs.length > 0) {
        void resolveGlobalSearchRecent(refs)
          .then((items) => {
            if (requestId !== recentRequestRef.current) return;
            setRecentError('');
            setRecent(items.map((item) => ({ ...toCommandItem(item), group: 'Недавние' })));
          })
          .catch((error: unknown) => {
            if (requestId !== recentRequestRef.current) return;
            setRecent([]);
            setRecentError(error instanceof ApiError && error.statusCode === 403
              ? 'Недавние просмотры недоступны с текущими правами.'
              : 'Не удалось загрузить недавние просмотры. Откройте поиск ещё раз.');
          });
      }
      return () => window.cancelAnimationFrame(frame);
    }

    recentRequestRef.current += 1;
    const target = restoreFocusRef.current;
    if (target !== undefined && document.activeElement === document.body) {
      (target?.isConnected ? target : returnFocusRef.current)?.focus({ preventScroll: true });
    }
    restoreFocusRef.current = undefined;
  }, [canSearch, open, returnFocusRef, user?.id, user?.accessVersion]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onOpenChange(false);
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open || !canSearch || normalized.length < 2) return;
    let active = true;
    const timeout = window.setTimeout(() => {
      void globalSearch(normalized, SEARCH_LIMIT_PER_DOMAIN)
        .then((response) => {
          if (active) setSearchResult({ query: normalized, items: response.items.map(toCommandItem), failed: false });
        })
        .catch(() => {
          if (active) setSearchResult({ query: normalized, items: [], failed: true });
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [canSearch, normalized, open, searchAttempt, user?.accessVersion]);

  const staticMatches = useMemo(() => {
    if (!normalizedLower) return [];
    return [...actions, ...navigation].filter((item) =>
      `${item.label} ${item.description ?? ''} ${item.keywords ?? ''}`
        .toLocaleLowerCase('ru')
        .includes(normalizedLower),
    );
  }, [actions, navigation, normalizedLower]);

  const rawItems = useMemo<CommandItem[]>(() => {
    if (!normalized) {
      return [...recent, ...actions, ...(workspaceShell ? navigation : navigation.slice(0, 6))];
    }
    const matches = [...(currentResult?.items ?? []), ...staticMatches];
    if (!workspaceShell) return matches;
    // Keep an exact section match first when remote results arrive.
    const exact = staticMatches.find(item => item.kind === 'navigation' && item.label.toLocaleLowerCase('ru') === normalizedLower);
    return exact ? [exact, ...matches.filter(item => item !== exact)] : matches;
  }, [actions, currentResult, navigation, normalized, normalizedLower, recent, staticMatches]);

  const grouped = useMemo(() => {
    const groupOrder = workspaceShell && !normalized
      ? (['Недавние', 'Навигация', 'Действия'] as const) : normalized
      ? Array.from(new Set(rawItems.map((item) => item.group)))
      : COMMAND_GROUP_ORDER;

    return groupOrder
      .map((group) => ({
        group,
        items: rawItems.filter(item => item.group === group && (category === 'all' || item.kind === category)),
      }))
      .filter((section) => section.items.length > 0);
  }, [normalized, rawItems, category]);

  const orderedItems = useMemo(
    () => grouped.flatMap((section) => section.items),
    [grouped],
  );

  const selectedIndex = Math.min(activeIndex, Math.max(0, orderedItems.length - 1));

  useEffect(() => {
    const active = dialogRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${selectedIndex}"]`,
    );
    active?.scrollIntoView({ block: 'nearest' });
  }, [orderedItems, selectedIndex]);

  const run = (item: CommandItem): void => {
    recordRecentCommand(user?.id, item);
    const navigate = () => {
      if (item.kind === 'action') {
        returnFocusRef.current?.focus({ preventScroll: true });
        createNavigation.open(item.href);
      } else if (!workspaceShell || item.href !== (item.kind === 'navigation' ? location.pathname : location.pathname + location.search + location.hash)) {
        router.push(item.href);
      }
    };
    if (onRun) onRun(navigate);
    else {
      onOpenChange(false);
      navigate();
    }
  };

  if (!open || !canSearch) return null;

  let flatIndex = -1;
  return (
    <div className="command-backdrop" role="presentation" onMouseDown={() => onOpenChange(false)}>
      <section
        ref={dialogRef}
        className="command-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Глобальный поиск и команды"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Tab') return;
          const focusable = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>('input, button:not([disabled]):not([tabindex="-1"])'),
          );
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (!first || !last) return;
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <div className="command-search">
          <SearchIcon />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              const next = event.target.value;
              if (next.trim() !== normalized) {
                setSearchResult(null);
                setActiveIndex(0);
              }
              setQuery(next);
            }}
            autoComplete="off"
            placeholder={workspaceShell ? 'Раздел, запись или действие…' : 'Найти объект, заказ, человека, контрагента, расходник или оборудование…'}
            aria-label="Поиск"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={orderedItems.length > 0}
            aria-controls={resultsId}
            aria-activedescendant={orderedItems[selectedIndex] ? `${resultsId}-${selectedIndex}` : undefined}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActiveIndex(Math.min(selectedIndex + 1, Math.max(0, orderedItems.length - 1)));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActiveIndex(Math.max(0, selectedIndex - 1));
              } else if (event.key === 'Enter' && orderedItems[selectedIndex]) {
                event.preventDefault();
                run(orderedItems[selectedIndex]);
              }
            }}
          />
          <IconButton className="command-close" aria-label="Закрыть поиск" onClick={() => onOpenChange(false)}><CloseIcon /></IconButton>
        </div>

        {workspaceShell && <div className="ops-scopes ws-search-modes" role="group" aria-label="Категория поиска">
          {([['all', 'Все'], ['navigation', 'Разделы'], ['entity', 'Записи'], ['action', 'Создать']] as const).map(([key, label]) =>
            (key !== 'action' || actions.length > 0) && <button type="button" key={key} aria-pressed={category === key}
              onClick={() => { setCategory(key); setActiveIndex(0); inputRef.current?.focus(); }}>{label}</button>)}
        </div>}
        {workspaceShell && !normalized && category === 'entity' && !orderedItems.length &&
          <div className="command-status" role="status">Введите название или имя для поиска записей</div>}
        {!normalized && recentError ? <div className="command-status" role="status">{recentError}</div> : null}
        {loading ? <div className="command-status" role="status">Ищем…</div> : null}
        {searchFailed ? <div className="command-status command-error">
          <span role="alert">Не удалось загрузить результаты поиска.</span>
          <button type="button" className="ui-button" onClick={() => {
            inputRef.current?.focus();
            setSearchResult(null);
            setSearchAttempt((value) => value + 1);
          }}>Повторить</button>
        </div> : null}
        {!loading && !searchFailed && normalized && orderedItems.length === 0 ? (
          <div className="command-empty" role="status">
            <strong>{normalized.length < 2 ? 'Введите хотя бы два символа' : 'Ничего не найдено'}</strong>
            <span>Попробуйте название, ФИО, телефон или команду.</span>
          </div>
        ) : null}
        <div className="command-results" id={resultsId} role="listbox" aria-label="Результаты поиска" aria-busy={loading}>

          {grouped.map((section) => (
            <div className="command-group" key={section.group} role="group" aria-label={section.group}>
              <div className="command-group__title" aria-hidden="true">{section.group}</div>
              {section.items.map((item) => {
                flatIndex += 1;
                const index = flatIndex;
                return (
                  <button
                    type="button"
                    role="option"
                    tabIndex={-1}
                    id={`${resultsId}-${index}`}
                    aria-selected={selectedIndex === index}
                    data-command-index={index}
                    className={`command-item${selectedIndex === index ? ' is-active' : ''}`}
                    key={`${section.group}-${item.id}`}
                    onMouseMove={() => setActiveIndex(index)}
                    onClick={() => run(item)}
                  >
                    <span className={`command-item__icon command-item__icon--${item.kind}`} aria-hidden="true">
                      {item.kind === 'action' ? <PlusIcon /> : item.kind === 'navigation' ? workspaceShell ? <NavigationIcon item={item} unread={0} /> : <ArrowRightIcon /> : <SearchIcon />}
                    </span>
                    <span className="command-item__copy">
                      <strong>{item.label}</strong>
                      {item.description ? <small>{item.description}</small> : null}
                    </span>
                    <span className="command-item__enter" aria-hidden="true">↵</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <footer className="command-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> выбор</span>
          <span><kbd>↵</kbd> открыть</span>
          <span><kbd>Esc</kbd> закрыть</span>
        </footer>
      </section>
    </div>
  );
}

export function GlobalCreateMenu({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }): React.JSX.Element | null {
  const createNavigation = useCreateNavigation();
  const { user } = useAuth();
  const actions = useMemo(() => resolveGlobalActions(user), [user]);
  const groupedActions = useMemo(
    () =>
      CREATE_GROUP_ORDER.map((group) => ({
        group,
        items: actions.filter((item) => (item.createGroup ?? 'Основное') === group),
      })).filter((section) => section.items.length > 0),
    [actions],
  );
  const menu = useActionMenu(open && actions.length > 0, onOpenChange);

  if (actions.length === 0) return null;

  return (
    <div className="global-create" ref={menu.rootRef}>
      <button type="button" className="global-create__trigger" ref={menu.triggerRef} aria-label="Создать" title="Создать"
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menu.menuId : undefined}
        onKeyDown={menu.onTriggerKeyDown} onClick={() => onOpenChange(!open)}><PlusIcon />{workspaceShell && <span>Создать</span>}</button>
      {open ? (
        <div className="global-create__menu" role="menu" aria-label="Создать" id={menu.menuId} ref={menu.menuRef}
          onKeyDown={menu.onMenuKeyDown} onBlur={menu.onMenuBlur}>
          {groupedActions.map((section) => (
            <div className="global-create__section" key={section.group} role="group" aria-label={section.group}>
              <div className="global-create__label" aria-hidden="true">{section.group}</div>
              {section.items.map((item) => (
                <button type="button" role="menuitem" tabIndex={-1} key={item.id} onClick={() => {
                  menu.triggerRef.current?.focus({ preventScroll: true });
                  onOpenChange(false);
                  createNavigation.open(item.href);
                }}>
                  <span className="global-create__item-icon"><PlusIcon /></span>
                  <span><strong>{createMenuLabel(item.label)}</strong><small>{item.description}</small></span>
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function GlobalCommandTrigger({ onClick, triggerRef }: {
  onClick: () => void;
  triggerRef: React.RefObject<HTMLButtonElement>;
}): React.JSX.Element {
  return <button type="button" ref={triggerRef} className="global-command-trigger" onClick={onClick}
    aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K" aria-label="Глобальный поиск, Cmd или Ctrl + K"><SearchIcon /><span>{workspaceShell ? 'Поиск по CRM' : 'Поиск'}</span><kbd>⌘K</kbd></button>;
}
