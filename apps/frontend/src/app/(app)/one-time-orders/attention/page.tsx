'use client';

import { workspaceOrders } from '@/shared/config/workspace';
import { OrderNavigation } from '@/features/one-time-order-operations/ui/order-navigation';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';

import {
  listOneTimeOrderAttention,
  type OneTimeOrderAttentionResponse,
} from '@/entities/one-time-order/api/one-time-order-attention-client';
import { formatOrderDeadline } from '@/entities/one-time-order/model/order-deadline';
import orderStyles from '@/entities/one-time-order/ui/one-time-order-ui.module.css';
import { getOneTimeOrderStatusLabel } from '@/shared/lib/one-time-order-presentation';
import { usePageSizeParam } from '@/shared/lib/use-page-size-param';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { Alert, BackLink, Badge, ButtonLink, LoadingState, Surface } from '@/shared/ui/foundation';
import { TablePagination } from '@/shared/ui/table-pagination/table-pagination';

const DEFAULT_PAGE_SIZE = 20;
const path = '/one-time-orders/attention';
const startDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
});

function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function attentionUrl(overdue: boolean, limit: number, page = 1): string {
  const query = new URLSearchParams();
  if (overdue) query.set('overdue', 'true');
  if (limit !== DEFAULT_PAGE_SIZE) query.set('limit', String(limit));
  if (page > 1) query.set('page', String(page));
  const suffix = query.toString();
  return suffix ? `${path}?${suffix}` : path;
}

function formatDate(value: string | null): string {
  return value ? startDateFormatter.format(new Date(`${value}T00:00:00.000Z`)) : 'Без даты';
}

type AttentionLoadResult =
  | { key: string; data: OneTimeOrderAttentionResponse; error?: never }
  | { key: string; error: string; data?: never };

export default function OneTimeOrderAttentionPage(): React.JSX.Element {
  const router = useRouter();
  const searchParams = useSearchParams();
  const page = parsePage(searchParams.get('page'));
  const overdue = searchParams.get('overdue') === 'true';
  const { pageSize, pageSizeOptions, setPageSize } = usePageSizeParam(DEFAULT_PAGE_SIZE);
  const requestKey = attentionUrl(overdue, pageSize, page);
  const [loadResult, setLoadResult] = useState<AttentionLoadResult | null>(null);
  const currentResult = loadResult?.key === requestKey ? loadResult : null;
  const result = currentResult?.data;
  const error = currentResult?.error;

  useEffect(() => {
    let active = true;
    void listOneTimeOrderAttention({ page, limit: pageSize, overdue: overdue || undefined })
      .then(data => { if (active) setLoadResult({ key: requestKey, data }); })
      .catch(caught => {
        if (!active) return;
        const message = caught instanceof Error ? caught.message : 'Не удалось загрузить разовые заказы.';
        setLoadResult({ key: requestKey, error: message });
      });
    return () => { active = false; };
  }, [overdue, page, pageSize, requestKey]);

  return (
    <div data-orders={workspaceOrders ? "attention" : undefined} className={`ui-page ${orderStyles.oneTimeOrderRegistry}`}>
      {!workspaceOrders && <BackLink href="/one-time-orders">Все разовые заказы</BackLink>}
      <Surface padding="md" className="ui-section-header registry-header">
        <div>
          <h1 className="ui-section-title">{overdue ? 'Просроченные разовые заказы' : 'Горящие заказы'}</h1>
          {result ? <div className="ui-text-muted">Найдено {result.total}</div> : null}
        </div>
        <ButtonLink href={attentionUrl(!overdue, pageSize)}>{overdue ? 'Все открытые' : 'Только просроченные'}</ButtonLink>
      </Surface>
      {workspaceOrders && <OrderNavigation current="attention" />}
      {error ? <Alert tone="warning">{error}</Alert> : !result ? <LoadingState label="Загружаем заказы…" /> : result.items.length === 0 ? (
        <div className="ui-empty-state">{overdue ? 'Просроченных заказов нет.' : 'Открытых разовых заказов нет.'}</div>
      ) : (
        <DataTable label="Таблица горящих разовых заказов" className="data-table" frameClassName="table-scroll">
          <thead>
            <tr>
              <th scope="col">Приоритет</th><th scope="col">Заказ</th><th scope="col">Плановый старт</th>
              <th scope="col">Срок (мск)</th><th scope="col">Статус</th><th scope="col">Объект / адрес</th>
              <th scope="col">Менеджеры</th><th scope="col" aria-label="Действие" />
            </tr>
          </thead>
          <tbody>
            {result.items.map(item => (
              <tr key={item.id}>
                <td data-label="Приоритет">
                  <Badge tone={item.isOverdue ? 'danger' : 'neutral'}>
                    {item.isOverdue ? 'Просрочен' : item.deadlineAt ? 'Срок не истёк' : 'Без срока'}
                  </Badge>
                </td>
                <td data-label="Заказ"><strong>{item.title}</strong></td>
                <td data-label="Старт">{formatDate(item.executionStartDate)}</td>
                <td data-label="Срок (МСК)">{item.deadlineAt ? <time dateTime={item.deadlineAt}>{formatOrderDeadline(item.deadlineAt)}</time> : '—'}</td>
                <td data-label="Статус">{getOneTimeOrderStatusLabel(item.status)}</td>
                <td data-label="Адрес">{item.linkedObject?.name ?? item.executionAddress}</td>
                <td data-label="Менеджеры">{item.managers.map(manager => manager.fullName || manager.login).join(', ') || '—'}</td>
                <td data-label=""><Link href={`/one-time-orders/${item.id}`}>Открыть</Link></td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      {result ? (
        <TablePagination
          page={result.page}
          totalPages={result.totalPages}
          label="Страницы заказов, требующих внимания"
          summary={result.total > 0
            ? `Показано ${(result.page - 1) * result.limit + 1}–${Math.min(result.page * result.limit, result.total)} из ${result.total}`
            : 'Заказов не найдено'}
          onPageChange={nextPage => router.replace(attentionUrl(overdue, pageSize, nextPage))}
          pageSize={pageSize}
          pageSizeOptions={pageSizeOptions}
          onPageSizeChange={setPageSize}
        />
      ) : null}
    </div>
  );
}
