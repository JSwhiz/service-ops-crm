'use client';

import Link from 'next/link';
import React, { useCallback, useState } from 'react';

import type { OneTimeOrderSortField } from '@/entities/one-time-order/api/one-time-order-client';
import type { OneTimeOrderListItem } from '@/entities/one-time-order/model/one-time-order.types';
import { workspaceOrders } from '@/shared/config/workspace';
import { PeopleList } from '@/shared/ui/person-presentation/person-presentation';
import { getOneTimeOrderStatusLabel } from '@/shared/lib/one-time-order-presentation';
import { moscowDateKey } from '@/shared/ui/date-picker/date-input';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { OneTimeOrderPreviewDrawer } from './one-time-order-preview-drawer';
import { StatusBadge } from '@/shared/ui/foundation';
import { ChevronRightIcon } from '@/shared/ui/icons/icons';
import { SortableHeader } from '@/shared/ui/data-table/sortable-header';
import orderStyles from '@/entities/one-time-order/ui/one-time-order-ui.module.css';

export function OneTimeOrderListTable({
  items,
  sortBy,
  sortDirection,
  onSort,
}: {
  items: OneTimeOrderListItem[];
  sortBy: OneTimeOrderSortField;
  sortDirection: 'asc' | 'desc';
  onSort: (field: OneTimeOrderSortField) => void;
}): React.JSX.Element {
  const [previewItem, setPreviewItem] = useState<OneTimeOrderListItem | null>(null);
  const closePreview = useCallback(() => setPreviewItem(null), []);

  if (items.length === 0) {
    return <div className="ui-empty-state">Разовые заказы не найдены.</div>;
  }

  const currentYear = Number(moscowDateKey().slice(0, 4));
  return (
    <>
      <DataTable
        label="Таблица разовых заказов"
        className={orderStyles.oneTimeOrderRegistryTable}
        frameClassName={orderStyles.oneTimeOrderTableScroll}
      >
        <thead>
          <tr>
            <SortableHeader field="title" label="Заказ" sortBy={sortBy} sortDirection={sortDirection} onSort={onSort} />
            <SortableHeader field="executionStartDate" label="Даты" sortBy={sortBy} sortDirection={sortDirection} onSort={onSort} />
            <th scope="col">Адрес</th>
            <SortableHeader field="status" label="Статус" sortBy={sortBy} sortDirection={sortDirection} onSort={onSort} />
            <th scope="col">Менеджеры</th>
            <th scope="col">Объект</th>
            <th scope="col">ТЗ</th>
            <th scope="col">Задачи</th>
            <th scope="col" aria-label="Быстрый просмотр" />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => {
            const href = `/one-time-orders/${item.id}`;
            const executionDateMeta = getExecutionDateMeta(
              item.executionStartDate,
              item.executionEndDate,
              item.durationDays,
              currentYear,
            );

            return (
              <tr
                key={item.id}
                className={orderStyles.oneTimeOrderPreviewRow}
                tabIndex={0}
                aria-label={`Быстрый просмотр заказа ${item.title}`}
                onClick={(event) => {
                  if (event.target instanceof Element && event.target.closest('a, button, [role="button"]')) return;
                  setPreviewItem(item);
                }}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setPreviewItem(item);
                  }
                }}
              >
                <td data-label="Заказ" className={orderStyles.oneTimeOrderRegistryIdentity}>
                  <Link href={href} title={item.title} onClick={(event) => event.stopPropagation()}><strong>{item.title}</strong></Link>
                  {workspaceOrders && item.executionAddress && (
                    <span className="order-address" title={item.executionAddress}>{item.executionAddress}</span>
                  )}
                  <span className={orderStyles.oneTimeOrderTableMeta} title={[item.contact.name, item.contact.phone].filter(Boolean).join(' · ')}>
                    {item.contact.name}{item.contact.phone ? ` · ${item.contact.phone}` : ''}
                  </span>
                </td>
                <td data-label="Даты">
                  <span
                    className={orderStyles.oneTimeOrderExecutionDate}
                    title={formatExecutionRangeFull(
                      item.executionStartDate,
                      item.executionEndDate,
                    )}
                  >
                    {formatExecutionRange(
                      item.executionStartDate,
                      item.executionEndDate,
                    )}
                  </span>
                  {executionDateMeta ? (
                    <span className={orderStyles.oneTimeOrderTableMeta}>
                      {executionDateMeta}
                    </span>
                  ) : null}
                </td>
                <td data-label="Адрес" className={orderStyles.oneTimeOrderRegistryAddress} title={item.executionAddress}>
                  <span className={orderStyles.oneTimeOrderRegistryAddressContent}>{item.executionAddress || '—'}</span>
                </td>
                <td data-label="Статус">
                  <StatusBadge status={item.status}>
                    {getOneTimeOrderStatusLabel(item.status)}
                  </StatusBadge>
                </td>
                <td data-label="Менеджеры">
                  <PeopleList people={item.managers} label="Менеджеры заказа" />
                </td>
                <td data-label="Объект">
                  {item.linkedObject ? (
                    item.linkedObject.canOpenObjectCard ? (
                      <Link href={`/objects/${item.linkedObject.id}`} onClick={(event) => event.stopPropagation()}>
                        {item.linkedObject.name}
                      </Link>
                    ) : (
                      item.linkedObject.name
                    )
                  ) : (
                    '—'
                  )}
                </td>
                <td data-label="ТЗ">
                  {item.specificationProgress.total === 0 ? '—' : <span
                    className={orderStyles.oneTimeOrderSpecificationProgress}
                    data-complete={item.specificationProgress.completed >= item.specificationProgress.total}
                    title={`Выполнено пунктов ТЗ: ${item.specificationProgress.completed} из ${item.specificationProgress.total}`}
                  >{item.specificationProgress.completed} / {item.specificationProgress.total}</span>}
                </td>
                <td data-label="Задачи">{item.accessibleTaskCount}</td>
                <td data-label="">
                  <div className={`ui-action-group ${orderStyles.oneTimeOrderTableActions}`}>
                    <Link
                      href={href}
                      className={orderStyles.oneTimeOrderPreviewTrigger}
                      aria-label={`Открыть заказ ${item.title} полностью`}
                      title="Открыть полную карточку"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <ChevronRightIcon size={18} />
                    </Link>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      <OneTimeOrderPreviewDrawer item={previewItem} onClose={closePreview} />
    </>
  );
}

function formatExecutionRange(
  startDate: string | null,
  endDate: string | null,
): string {
  if (!startDate) return 'Без даты';
  if (!endDate || endDate === startDate) return formatCompactBusinessDate(startDate);

  const start = parseBusinessDate(startDate);
  const end = parseBusinessDate(endDate);
  if (start.year === end.year && start.month === end.month) {
    return `${start.day}–${end.day} ${formatMonth(start.month)}`;
  }
  if (start.year === end.year) {
    return `${formatDayAndMonth(start)} – ${formatDayAndMonth(end)}`;
  }
  return `${formatDayAndMonth(start)} – ${formatDayAndMonth(end)}`;
}

function formatExecutionRangeFull(startDate: string | null, endDate: string | null): string {
  if (!startDate) return 'Дата выполнения не указана';
  const start = formatFullBusinessDate(startDate);
  if (!endDate || endDate === startDate) return start;
  return `${start} – ${formatFullBusinessDate(endDate)}`;
}

function parseBusinessDate(value: string): { day: number; month: number; year: number } {
  const [year, month, day] = value.split('-').map(Number);
  return { day: day!, month: month!, year: year! };
}

function formatCompactBusinessDate(value: string): string {
  const date = parseBusinessDate(value);
  return formatDayAndMonth(date);
}

function getExecutionDateMeta(
  startDate: string | null,
  endDate: string | null,
  durationDays: number | null,
  currentYear: number,
): string {
  const years = startDate
    ? (() => {
        const startYear = parseBusinessDate(startDate).year;
        const endYear = endDate ? parseBusinessDate(endDate).year : startYear;
        if (startYear === currentYear && endYear === startYear) return '';
        return startYear === endYear ? String(startYear) : `${startYear}–${endYear}`;
      })()
    : '';
  return [years, durationDays ? `${durationDays} дн.` : ''].filter(Boolean).join(' · ');
}

function formatDayAndMonth(date: { day: number; month: number; year: number }): string {
  return `${date.day} ${formatMonth(date.month)}`;
}

function formatMonth(month: number): string {
  const monthLabels = [
    'янв.', 'февр.', 'мар.', 'апр.', 'мая', 'июн.',
    'июл.', 'авг.', 'сент.', 'окт.', 'нояб.', 'дек.',
  ];
  return monthLabels[month - 1] ?? '';
}

function formatFullBusinessDate(value: string): string {
  const { day, month, year } = parseBusinessDate(value);
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}
