import { workspaceOrders } from '@/shared/config/workspace';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React from 'react';

import type { OneTimeOrderItem } from '@/entities/one-time-order/model/one-time-order.types';
import { getOneTimeOrderStatusLabel } from '@/shared/lib/one-time-order-presentation';
import { BackLink, Button, EntityHeader, StatusBadge, Surface } from '@/shared/ui/foundation';
import { OverflowMenu } from '@/shared/ui/overflow-menu/overflow-menu';
import { useCreateNavigation } from '@/shared/create-navigation';
import styles from './one-time-order-summary-card.module.css';

export function OneTimeOrderSummaryCard({
  item,
  overview,
  onReport,
  onEdit,
  onComplete,
  onReopen,
  isEditing = false,
}: {
  item: OneTimeOrderItem;
  overview?: boolean;
  onReport?: () => void;
  onEdit?: () => void;
  onComplete?: () => void;
  onReopen?: () => void;
  isEditing?: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const createNavigation = useCreateNavigation();
  const status = <StatusBadge status={item.status}>{getOneTimeOrderStatusLabel(item.status)}</StatusBadge>;
  return (
    <Surface as="section" padding="md" className={`hero-card ${styles.summary}`}>
      {workspaceOrders && !isEditing && <BackLink href="/one-time-orders">Разовые заказы</BackLink>}
      <EntityHeader
        title={item.title}
        status={status}
        metadata={item.executionAddress || 'Адрес выполнения не указан'}
        actions={(
          <div className="ui-inline one-time-order-summary__actions">
            {onReport && !isEditing ? (
              <Button variant="primary" onClick={onReport}>Отчёт за день</Button>
            ) : workspaceOrders && !isEditing && item.capabilities.canReadAttendance === true ? (
              <Link className="ui-button ui-button--primary" href={`/one-time-orders/${item.id}/workforce#attendance`}>Выходы</Link>
            ) : null}
            {onComplete && item.capabilities.canComplete ? (
              <Button variant={workspaceOrders ? 'default' : 'primary'} onClick={onComplete}>{workspaceOrders ? 'Завершить' : 'Завершить заказ'}</Button>
            ) : null}
            {onReopen && item.capabilities.canReopen ? (
              <Button variant="primary" onClick={onReopen}>Возобновить работу</Button>
            ) : null}
            {onEdit && item.capabilities.canEditOperationalFields && (!workspaceOrders || isEditing) ? (
              <Button onClick={onEdit}>{isEditing ? 'Закрыть редактирование' : 'Редактировать'}</Button>
            ) : null}
            {item.capabilities.canCopy || (workspaceOrders && !isEditing && onEdit && item.capabilities.canEditOperationalFields) ? (
              <OverflowMenu
                triggerLabel="Действия с заказом"
                items={[
                  ...(workspaceOrders && !isEditing && onEdit && item.capabilities.canEditOperationalFields
                    ? [{ key: 'edit', label: 'Редактировать', onSelect: onEdit }] : []),
                  ...(item.capabilities.canCopy ? [{
                  key: 'copy',
                  label: 'Скопировать заказ',
                  onSelect: () => {
                    const destination = `/one-time-orders/new?copyFrom=${encodeURIComponent(item.id)}`;
                    if (!createNavigation.open(destination)) router.push(destination);
                  },
                }] : []),
                ]}
              />
            ) : null}
          </div>
        )}
      />
      {!overview && (workspaceOrders && !isEditing
        ? <details className="order-context"><summary>Период и контакт</summary><OrderFacts item={item} /></details>
        : <OrderFacts item={item} />)}
    </Surface>
  );
}

export function OrderFacts({ item }: { item: OneTimeOrderItem }) {
  const executionDate = item.executionDate ? new Date(item.executionDate).toLocaleDateString('ru-RU') : 'Не назначена';
  const period = workspaceOrders && item.executionStartDate
    ? [item.executionStartDate, item.executionEndDate !== item.executionStartDate ? item.executionEndDate : null]
        .filter(Boolean).map(date => date?.slice(0, 10).split('-').reverse().join('.')).join(' – ')
    : executionDate;
  const facts = [
    {
      label: 'Дата исполнения',
      value: period,
    },
    {
      label: 'Контакт',
      value: item.contactPhone ? `${item.contactName} · ${item.contactPhone}` : item.contactName,
    },
    {
      label: 'Сумма заказа',
      value: item.agreedSum !== null ? `${item.agreedSum.toLocaleString('ru-RU')} ₽` : 'Не указана',
    },
    {
      label: 'Объект',
      value: item.linkedObject
        ? item.linkedObject.canOpenObjectCard
          ? <Link href={`/objects/${item.linkedObject.id}`}>{item.linkedObject.name}</Link>
          : `${item.linkedObject.name} (без доступа к карточке)`
        : 'Не привязан',
    },
  ];

  const visibleFacts = workspaceOrders && item.capabilities.canReadFinance === false
    ? facts.filter(fact => fact.label !== 'Сумма заказа')
    : facts;
  return (
    <div className={`ui-detail-grid ${styles.facts}`}>
      {visibleFacts.map((fact) => (
        <div className="ui-detail-field" key={fact.label}>
          <div className="ui-detail-label">{fact.label}</div>
          <div className={`ui-detail-value ${styles.factValue}`}>{fact.value}</div>
        </div>
      ))}
    </div>
  );

}
