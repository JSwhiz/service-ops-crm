'use client';

import React, { useEffect, useRef, useState } from 'react';

import { usePopoverPlacement } from '@/shared/ui/searchable-select/use-popover-placement';
import { useWorkspaceLayer } from '@/shared/ui/app-shell/use-workspace-layer';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { Dialog } from '@/shared/ui/overlays';
import { Select } from '@/shared/ui/searchable-select/select';
import { DatePicker } from '@/shared/ui/date-picker/date-picker';
import { SearchField } from '@/shared/ui/search-field/search-field';

import styles from './registry-toolbar.module.css';

import { ChevronDownIcon, FilterIcon, PlusIcon } from '@/shared/ui/icons/icons';

export interface RegistryFilterOption {
  value: string;
  label: string;
}

export interface ActiveRegistryFilter {
  id: string;
  label: string;
  value: string;
  options: ReadonlyArray<RegistryFilterOption>;
  onChange: (value: string) => void;
  onRemove: () => void;
  customControl?: React.ReactNode;
}

export interface AvailableRegistryFilter {
  id: string;
  label: string;
  options: ReadonlyArray<RegistryFilterOption>;
  onAdd: (value: string) => void;
}

interface RegistryToolbarProps {
  layout?: 'default' | 'workspace';
  inlineOnMobile?: boolean;
  showSearch?: boolean;
  searchValue: string;
  searchLabel: string;
  searchPlaceholder: string;
  onSearchChange: (value: string) => void;
  activeFilters: ReadonlyArray<ActiveRegistryFilter>;
  availableFilters: ReadonlyArray<AvailableRegistryFilter>;
  actions?: React.ReactNode;
}

export function RegistryToolbar({
  layout = 'default',
  inlineOnMobile = false,
  showSearch = true,
  searchValue,
  searchLabel,
  searchPlaceholder,
  onSearchChange,
  activeFilters,
  availableFilters,
  actions,
}: RegistryToolbarProps): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverAnchorRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [openFilterId, setOpenFilterId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const revision = useAccessRevision();
  const sheet = useWorkspaceLayer(revision, layout !== 'workspace');
  const [mobile, setMobile] = useState(false);
  const inlineAdd = mobile && inlineOnMobile;
  const menuOpen = Boolean(openFilterId) || addMenuOpen;

  useEffect(() => {
    if (layout !== 'workspace') return;
    const narrow = window.matchMedia('(max-width: 760px)');
    const update = () => setMobile(narrow.matches);
    update();
    narrow.addEventListener('change', update);
    return () => narrow.removeEventListener('change', update);
  }, [layout]);

  const closeMenu = (apply?: () => void) => {
    setAddMenuOpen(false);
    setOpenFilterId(null);
    // A filter can replace the route. Apply it on the registry history
    // entry after closing the temporary sheet, or Back restores the old query.
    if (sheet.layer === 'filters') sheet.close(apply);
    else apply?.();
  };

  const menu = (content: React.ReactNode, title: string) => mobile ? (
    <Dialog open={sheet.layer === 'filters'} title={title} onOpenChange={() => closeMenu()}
      className={styles.sheet}>
      {content}
    </Dialog>
  ) : content;
  const popoverPlacement = usePopoverPlacement(menuOpen && !mobile, popoverAnchorRef, popoverRef, 420);
  const popoverStyle = {
    '--registry-menu-max-height': `${popoverPlacement.availableHeight}px`,
  } as React.CSSProperties;

  useEffect(() => {
    if (!openFilterId && !addMenuOpen) return;
    if (mobile && !(inlineAdd && addMenuOpen)) {
      // Browser Back dismisses the layer without changing the current query.
      if (sheet.layer !== 'filters') {
        setOpenFilterId(null);
        setAddMenuOpen(false);
      }
      return;
    }
    if (sheet.layer === 'filters') {
      sheet.close();
      setOpenFilterId(null);
      setAddMenuOpen(false);
      return;
    }

    const handlePointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpenFilterId(null);
        setAddMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        if (layout === 'workspace') popoverAnchorRef.current?.querySelector('button')?.focus();
        setOpenFilterId(null);
        setAddMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [addMenuOpen, openFilterId, layout, mobile, inlineAdd, sheet.layer, sheet.close]);

  return (
    <div className={styles.toolbar} data-layout={layout} data-search={showSearch ? 'true' : 'false'} ref={rootRef}>
      {showSearch ? (
        <SearchField
          className={layout === 'workspace' ? styles.quickSearch : undefined}
          value={searchValue}
          onChange={onSearchChange}
          placeholder={searchPlaceholder}
          label={searchLabel}
        />
      ) : null}

      <div className={styles.filters} aria-label="Фильтры списка">
        {activeFilters.map((filter) => {
          const selectedLabel = filter.options.find((option) => option.value === filter.value)?.label ?? filter.value;
          const isOpen = openFilterId === filter.id;

          return (
            <div
              className={styles.filterControl}
              key={filter.id}
              ref={isOpen ? popoverAnchorRef : undefined}
            >
              {filter.customControl ? (
                <div className={styles.customFilterControl}>{filter.customControl}</div>
              ) : <button
                type="button"
                className={styles.filterTrigger}
                aria-haspopup={mobile ? 'dialog' : 'listbox'}
                aria-expanded={isOpen}
                onClick={() => {
                  setAddMenuOpen(false);
                  setOpenFilterId(isOpen ? null : filter.id);
                  if (mobile && !isOpen) sheet.open('filters');
                }}
              >
                <span className={styles.filterCopy}>
                  <span className={styles.filterLabel}>{filter.label}</span>
                  <strong>{selectedLabel}</strong>
                </span>
                <ChevronDownIcon />
              </button>}
              <button
                type="button"
                className={styles.filterRemove}
                aria-label={`Удалить фильтр «${filter.label}»`}
                title="Удалить фильтр"
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.currentTarget.blur();
                  setOpenFilterId(null);
                  filter.onRemove();
                }}
              >
                ×
              </button>
              {isOpen ? menu(
                <div
                  className={styles.filterDropdown}
                  role="listbox"
                  aria-label={filter.label}
                  data-placement={popoverPlacement.placement}
                  ref={popoverRef}
                  style={popoverStyle}
                >
                  <div className={styles.dropdownLabel}>{filter.label}</div>
                  {filter.options.map((option) => {
                    const selected = option.value === filter.value;
                    return (
                      <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={styles.filterOption}
                        data-selected={selected ? 'true' : 'false'}
                        key={option.value}
                        onClick={() => {
                          closeMenu(() => filter.onChange(option.value));
                        }}
                      >
                        <span>{option.label}</span>
                        {selected ? <span className={styles.filterCheck} aria-hidden="true">✓</span> : null}
                      </button>
                    );
                  })}
                </div>, filter.label,
              ) : null}
            </div>
          );
        })}

        {availableFilters.length > 0 ? <div className={styles.addFilterRoot} ref={addMenuOpen ? popoverAnchorRef : undefined}>
          <button
            type="button"
            className={styles.addFilterButton}
            title={layout === 'workspace' ? 'Фильтр' : undefined}
            disabled={availableFilters.length === 0}
            aria-haspopup={inlineAdd ? undefined : mobile ? 'dialog' : 'menu'}
            aria-expanded={addMenuOpen}
            onClick={() => {
              setOpenFilterId(null);
              setAddMenuOpen((value) => !value);
              if (mobile && !inlineAdd && !addMenuOpen) sheet.open('filters');
            }}
          >
            {layout === 'workspace' ? <FilterIcon /> : <PlusIcon />}
            <span>{layout === 'workspace' ? 'Фильтр' : availableFilters.length > 0 ? 'Добавить фильтр' : 'Все фильтры добавлены'}</span>
          </button>

          {addMenuOpen && !inlineAdd && availableFilters.length > 0 ? menu(
            <div
              className={styles.addFilterMenu}
              role="menu"
              data-placement={popoverPlacement.placement}
              ref={popoverRef}
              style={popoverStyle}
            >
              {availableFilters.map((filter) => (
                <div className={styles.addFilterSection} key={filter.id}>
                  <div className={styles.dropdownLabel}>{filter.label}</div>
                  {filter.options.map((option) => (
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.addFilterOption}
                      key={option.value}
                      onClick={() => {
                        closeMenu(() => filter.onAdd(option.value));
                      }}
                    >
                      <span className={styles.addFilterOptionIcon}><PlusIcon /></span>
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>, 'Фильтры',
          ) : null}
        </div> : null}
        {inlineAdd && addMenuOpen && availableFilters.length > 0 && (
          <div className={styles.inlineConditions} role="group" aria-label="Добавить условие">
            {availableFilters.map(filter => {
              const single = filter.options.length === 1 ? filter.options[0] : null;
              return (
                <div key={filter.id}>
                  {single ? (
                    <button type="button" className={styles.filterOption}
                      onClick={() => closeMenu(() => filter.onAdd(single.value))}>
                      {single.label}
                    </button>
                  ) : (
                    <>
                      <span className={styles.filterLabel}>{filter.label}</span>
                      <Select value="" placeholder="Все" aria-label={filter.label}
                        onChange={event => closeMenu(() => filter.onAdd(event.target.value))}>
                        {filter.options.map(option => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </Select>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
    </div>
  );
}

/** «с … — по …» control for a period filter (use as `customControl`). */
export function RegistryDateRange({
  label,
  from,
  to,
  onFromChange,
  onToChange,
}: {
  label?: string;
  from: string;
  to: string;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <div className={styles.dateRange}>
      {label ? <span className={styles.filterLabel}>{label}</span> : null}
      <DatePicker aria-label={`${label ?? 'Период'}: с`} placeholder="с" displayFormat="short" max={to || undefined} value={from} onChange={onFromChange} />
      <span className={styles.dateDash} aria-hidden="true">—</span>
      <DatePicker aria-label={`${label ?? 'Период'}: по`} placeholder="по" displayFormat="short" min={from || undefined} value={to} onChange={onToChange} />
    </div>
  );
}
