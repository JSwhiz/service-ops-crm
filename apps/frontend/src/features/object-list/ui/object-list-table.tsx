'use client';

import Link from 'next/link';
import { objectDesignation } from '@/entities/object/lib/object-designation';
import React, { useEffect, useState } from 'react';

import type {
  ObjectRegistrySignal,
  ObjectSortField,
} from '@/entities/object/api/object-client';
import { classifyObjectRegistrySignal } from '@/entities/object/lib/object-registry-signal';
import type { ObjectAssignedUser, ServiceObject } from '@/entities/object/model/object.types';
import { ObjectPreviewDrawer } from '@/features/object-registry/ui/object-preview-drawer';
import { getUserDisplayName } from '@/shared/lib/display-name';
import { DataTable } from '@/shared/ui/data-table/data-table';

import styles from './object-list-table.module.css';
import { workspaceRegistry, useRegistryPhone } from './workspace';
import { ChevronRightIcon, PreviewIcon } from '@/shared/ui/icons/icons';
import { Button, IconButton } from '@/shared/ui/foundation';
import { SearchableSelect } from '@/shared/ui/searchable-select/searchable-select';
import { SortableHeader } from '@/shared/ui/data-table/sortable-header';
import { PeopleList, PersonName } from '@/shared/ui/person-presentation/person-presentation';

interface ObjectListTableProps {
  items: ServiceObject[];
  signals: Map<string, ObjectRegistrySignal> | undefined;
  signalState: 'loading' | 'ready' | 'error';
  sortBy: ObjectSortField;
  sortDirection: 'asc' | 'desc';
  onSort: (field: ObjectSortField) => void;
  onSortChange: (field: ObjectSortField, direction: 'asc' | 'desc') => void;
  registryKey: string;
}

const shortDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const fullDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

function getStatusLabel(status: string): string {
  if (status === 'active') return 'Активный';
  if (status === 'frozen') return 'Заморожен';
  if (status === 'archived') return 'Архив';
  return status;
}

function getEmployeeLabel(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return 'сотрудник';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'сотрудника';
  return 'сотрудников';
}

function renderManagers(items: ObjectAssignedUser[]): React.JSX.Element {
  if (!items.length) return <span className={styles.secondary}>—</span>;

  return <PeopleList people={items} label="Менеджеры объекта" />;
}

const ATTENDANCE_LABELS = {
  unavailable: 'Присутствие недоступно', not_required: 'Отметка не требуется',
  submitted: 'Присутствие отмечено', expected: 'Ожидается отметка', missing: 'Нет отметки',
};

const REPORT_LABELS = {
  unavailable: 'Отчёт недоступен', expected: 'Ожидается отчёт', missing: 'Нет отчёта',
  draft: 'Черновик отчёта', submitted: 'Отчёт отправлен', draft_after_submission: 'Отчёт отправлен · есть правки',
};

function renderTodaySignal(signal: ObjectRegistrySignal, now: Date): React.JSX.Element {
  const { attendance, report, reportNeedsAttention } = classifyObjectRegistrySignal(signal, now);
  return (
    <span className={styles.signals} data-state={
      attendance === 'missing' || reportNeedsAttention ? 'due'
        : (attendance === 'submitted' || attendance === 'not_required') && report === 'submitted' ? 'done' : undefined
    }>
      <span className={styles.todaySignal} data-attention={attendance === 'missing'}>{ATTENDANCE_LABELS[attendance]}</span>
      <span className={styles.todaySignal} data-attention={reportNeedsAttention}>{REPORT_LABELS[report]}</span>
    </span>
  );
}

function ObjectStatus({ status, className }: { status: string; className?: string }): React.JSX.Element {
  return <span className={[styles.status, className].filter(Boolean).join(' ')} data-status={status}>
    <span className={styles.statusDot} aria-hidden="true" />{getStatusLabel(status)}
  </span>;
}

const COMPACT_SORT_OPTIONS = [
  ['updatedAt:desc', 'Сначала обновлённые'], ['updatedAt:asc', 'Сначала давно обновлённые'],
  ['name:asc', 'Название А–Я'], ['name:desc', 'Название Я–А'],
  ['status:asc', 'Статус А–Я'], ['status:desc', 'Статус Я–А'],
  ['internalName:asc', 'Обозначение А–Я'], ['internalName:desc', 'Обозначение Я–А'],
  ['createdAt:desc', 'Сначала новые'], ['createdAt:asc', 'Сначала старые'],
] as const;

const sortOptions = COMPACT_SORT_OPTIONS.map(([value, label]) => ({ value, label }));

export function ObjectSort({
  sortBy, sortDirection, onSortChange,
}: Pick<ObjectListTableProps, 'sortBy' | 'sortDirection' | 'onSortChange'>): React.JSX.Element {
  return (
    <SearchableSelect
      label="Сортировка"
      hideLabel
      clearable={false}
      searchable={false}
      value={`${sortBy}:${sortDirection}`}
      options={sortOptions}
      onChange={value => {
        const option = COMPACT_SORT_OPTIONS.find(([key]) => key === value);
        if (!option) return;
        const [field, direction] = option[0].split(':') as [ObjectSortField, 'asc' | 'desc'];
        onSortChange(field, direction);
      }}
    />
  );
}

export function ObjectListTable({
  items,
  signals,
  signalState,
  sortBy,
  sortDirection,
  onSort,
  onSortChange,
  registryKey,
}: ObjectListTableProps): React.JSX.Element {
  const phone = useRegistryPhone();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewItem = items.find(item => item.id === previewId) ?? null;

  useEffect(() => {
    const syncPreview = (): void => {
      const state = window.history.state;
      const id = state?.objectRegistryPreviewKey === registryKey ? state?.objectRegistryPreviewId ?? null : null;
      setPreviewId(id);
    };
    syncPreview();
    window.addEventListener('popstate', syncPreview);
    return () => window.removeEventListener('popstate', syncPreview);
  }, [registryKey]);

  const openPreview = (id: string, button: HTMLButtonElement): void => {
    button.focus({ preventScroll: true });
    const state = window.history.state;
    if (state?.objectRegistryPreviewId === id && state.objectRegistryPreviewKey === registryKey) return;
    const next = { ...state, objectRegistryPreviewId: id, objectRegistryPreviewKey: registryKey };
    window.history.pushState(next, '', window.location.href);
    setPreviewId(id);
  };

  const closePreview = (): void => {
    const state = window.history.state;
    setPreviewId(null);
    if (state?.objectRegistryPreviewKey === registryKey && state.objectRegistryPreviewId === previewId) window.history.back();
  };

  const unavailableSignal = signalState === 'loading' ? 'Проверяем…' : 'Нет данных';
  const now = new Date();

  if (!items.length) {
    return <div className="ui-empty-state">Объекты не найдены.</div>;
  }

  const previewButton = (item: ServiceObject) => (
    <IconButton aria-label={`Быстрый просмотр объекта ${item.name}`} aria-expanded={previewId === item.id}
      aria-haspopup="dialog" title="Быстрый просмотр"
      onClick={(event) => openPreview(item.id, event.currentTarget)}>
      {workspaceRegistry ? <PreviewIcon size={18} /> : <ChevronRightIcon />}
    </IconButton>
  );

  return (
    <div className={styles.workspace} data-pilot={workspaceRegistry || undefined}>
      {!workspaceRegistry && <div className={styles.compactSort}>
        <ObjectSort sortBy={sortBy} sortDirection={sortDirection} onSortChange={onSortChange} />
      </div>}
      <div className={styles.listPane}>
        {!phone && <DataTable
          label="Таблица объектов"
          className={`object-registry-table ${styles.table}`}
          frameClassName={`object-table-scroll ${styles.desktopTable}`}
        >
            <thead>
              <tr>
                <SortableHeader field="name" label="Объект" sortBy={sortBy} sortDirection={sortDirection} onSort={onSort} />
                <th scope="col">Сегодня</th>
                <SortableHeader className={styles.statusCell} field="status" label="Статус" sortBy={sortBy} sortDirection={sortDirection} onSort={onSort} />
                <th scope="col">Ответственный</th>
                <th className={styles.teamCell} scope="col">Команда</th>
                <th scope="col" className={styles.managerCell}>Менеджеры</th>
                <SortableHeader className={styles.updatedCell} field="updatedAt" label="Обновлён" sortBy={sortBy} sortDirection={sortDirection} onSort={onSort} />
                <th className={styles.previewCell} scope="col" aria-label="Быстрый просмотр" />
              </tr>
            </thead>

            <tbody>
              {items.map((item) => {
                const designation = workspaceRegistry ? objectDesignation(item) : item.internalName;
                const href = `/objects/${item.id}`;
                const today = signals?.get(item.id);
                const responsibleName = item.responsible ? getUserDisplayName(item.responsible) : null;
                const updatedAt = new Date(item.updatedAt);
                return (
                  <tr key={item.id} className={styles.row} data-selected={previewId === item.id}>
                    <td className={styles.objectCell}>
                      <Link href={href} title={workspaceRegistry ? item.name : undefined} className={styles.objectLink}>{item.name}</Link>
                      <div className={styles.primaryMeta} title={[designation, item.address].filter(Boolean).join(' · ')}>
                        {designation ? <span className={styles.internalName}>{designation}</span> : null}
                        {designation && item.address ? <span className={styles.metaSeparator} aria-hidden="true">·</span> : null}
                        <span className={styles.addressText}>{item.address || 'Адрес не указан'}</span>
                      </div>
                      <ObjectStatus status={item.status} className={styles.compactStatus} />
                    </td>
                    <td>
                      {item.capabilities.canViewOperationalSections ? (
                        today ? renderTodaySignal(today, now) : <span className={styles.secondary}>{unavailableSignal}</span>
                      ) : <span className={styles.secondary}>—</span>}
                    </td>
                    <td className={styles.statusCell}><ObjectStatus status={item.status} /></td>
                    <td>
                      {responsibleName ? (
                        <PersonName person={item.responsible!} compact />
                      ) : (
                        <span className={styles.attention}>Не назначен</span>
                      )}
                    </td>
                    <td className={styles.teamCell}>
                      {item.capabilities.canViewEmployees === false ? 'Недоступна' : <>
                        <strong>{item.employees.length}</strong>
                        <span className={styles.secondary} aria-label={getEmployeeLabel(item.employees.length)}>чел.</span>
                      </>}
                    </td>
                    <td className={styles.managerCell}>{renderManagers(item.managers)}</td>
                    <td className={styles.updatedCell} title={fullDateFormatter.format(updatedAt)}>
                      {shortDateFormatter.format(updatedAt)}
                    </td>
                    <td className={styles.previewCell}>
                      {previewButton(item)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
        </DataTable>}

        {(!workspaceRegistry || phone) && <div className={styles.mobileList} role="list" aria-label="Список объектов">
          {items.map((item) => {
            const designation = workspaceRegistry ? objectDesignation(item) : item.internalName;
            const today = signals?.get(item.id);
            const responsibleName = item.responsible ? getUserDisplayName(item.responsible) : 'Не назначен';

            return (
              <article className={styles.mobileItem} role="listitem" key={`mobile-${item.id}`}>
                <div className={styles.mobileTopline}>
                  <div className={styles.mobileIdentity}>
                    <strong>{workspaceRegistry ? <Link className={styles.objectLink} href={`/objects/${item.id}`}>{item.name}</Link> : item.name}</strong>
                    <span>{[designation, item.address].filter(Boolean).join(' · ') || 'Адрес не указан'}</span>
                  </div>
                  {workspaceRegistry ? previewButton(item) : <span className={styles.status} data-status={item.status}>
                    <span className={styles.statusDot} aria-hidden="true" />
                    {getStatusLabel(item.status)}
                  </span>}
                </div>
                <div className={styles.mobileFacts}>
                  {workspaceRegistry && <ObjectStatus status={item.status} />}
                  <span className={styles.responsible}><span>Ответственный</span><strong>{responsibleName}</strong></span>
                  <span><span>Команда</span><strong>{item.capabilities.canViewEmployees === false ? 'Недоступна' : `${item.employees.length} ${getEmployeeLabel(item.employees.length)}`}</strong></span>
                  {item.capabilities.canViewOperationalSections ? (
                    <span><span>Сегодня</span><strong>{today ? renderTodaySignal(today, now) : unavailableSignal}</strong></span>
                  ) : null}
                </div>
                {!workspaceRegistry && <div className={styles.mobileActions}>
                  <Button aria-haspopup="dialog" aria-expanded={previewId === item.id} onClick={(event) => openPreview(item.id, event.currentTarget)}>Быстрый просмотр</Button>
                  <Link href={`/objects/${item.id}`}>Открыть карточку</Link>
                </div>}
              </article>
            );
          })}
        </div>}
      </div>
      <ObjectPreviewDrawer item={previewItem} onClose={closePreview} />
    </div>
  );
}
