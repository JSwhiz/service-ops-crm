'use client';

import { workspaceObjectDetail } from '@/shared/config/workspace';

import Link from 'next/link';
import { objectDesignation } from '@/entities/object/lib/object-designation';
import React from 'react';

import type { ServiceObject } from '@/entities/object/model/object.types';
import { windowCleaningSummary } from '@/entities/object/lib/window-cleaning';
import {
  getUserDisplayName,
  getUserSecondaryLabel,
} from '@/shared/lib/display-name';
import { ButtonLink, StatusBadge, Surface } from '@/shared/ui/foundation';
import { PencilIcon } from '@/shared/ui/icons/icons';
import styles from './object-summary-card.module.css';

interface ObjectSummaryCardProps {
  item: ServiceObject;
}

function getStatusLabel(status: string): string {
  switch (status) {
    case 'active': return 'Активный';
    case 'frozen': return 'Заморожен';
    case 'archived': return 'Архивный';
    default: return status;
  }
}

function getSeasonLabel(seasonMode: string | null): string {
  switch (seasonMode) {
    case 'summer': return 'Летний';
    case 'winter': return 'Зимний';
    case null: return 'Без сезонности';
    default: return seasonMode;
  }
}

export function ObjectSummaryCard({ item }: ObjectSummaryCardProps): React.JSX.Element {
  const editLabel = item.capabilities.canEdit ? 'Редактировать' : 'Условия оплаты';
  const allowEdit = item.capabilities.canEdit || item.capabilities.canManageCompensationRates === true;

  return (
    <Surface padding="md" className={`hero-card object-summary ${styles.summary}`}>
      {workspaceObjectDetail && (
        <svg aria-hidden="true" className="object-summary__mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 20V7l8-4 8 4v13M8 20v-5h8v5M8 9h.01M12 9h.01M16 9h.01M8 12h.01M12 12h.01M16 12h.01" />
        </svg>
      )}
      <div className="object-summary__top">
        <div className="object-summary__identity">
          <div className="object-summary__title-row">
            <h1 className="hero-title">{item.name}</h1>
            {workspaceObjectDetail && objectDesignation(item) ? <span className="object-code" title="Краткое обозначение">{item.internalName}</span> : null}
            <StatusBadge status={item.status}>{getStatusLabel(item.status)}</StatusBadge>
          </div>
          {!workspaceObjectDetail && objectDesignation(item) ? (
            <div className="object-summary__internal-name">
              <span>Краткое обозначение</span>
              <strong>{item.internalName}</strong>
            </div>
          ) : null}
        </div>

        <div className="ui-inline object-summary__actions">
          {allowEdit ? (
            <ButtonLink href={`/objects/${item.id}/edit`} title={editLabel} aria-label={editLabel}>
              {workspaceObjectDetail && item.capabilities.canEdit ? (
                <><PencilIcon aria-hidden="true" /><span>{editLabel}</span></>
              ) : editLabel}
            </ButtonLink>
          ) : null}
          {!workspaceObjectDetail && item.capabilities.canViewOperationalSections ? <ButtonLink variant="ghost" href="#today">К работе на сегодня</ButtonLink> : null}
          <ButtonLink variant="ghost" href={`/objects/${item.id}/history`}>{workspaceObjectDetail ? 'Журнал' : 'Журнал изменений'}</ButtonLink>
        </div>
      </div>

      <p className={styles.compactAddress}>{item.address || 'Адрес не указан'}{item.responsible ? <> · Ответственный: {getUserDisplayName(item.responsible)}</> : null}</p>
    </Surface>
  );
}

export function ObjectSummaryDetails({ item }: ObjectSummaryCardProps): React.JSX.Element {
  return (
    <Surface padding="md" className={styles.details}>
      <h3 className="ui-section-title">Сведения об объекте</h3>
      <div className={`ui-detail-grid object-summary__facts ${styles.facts}`}>
        <div className="ui-detail-field">
          <div className="ui-detail-label">Контрагент</div>
          <div className="ui-detail-value">
            {item.counterpartyAccessRestricted ? 'Связанный контрагент недоступен' : item.counterparty ? (
              item.counterparty.canOpenCounterparty ? (
                <Link href={`/counterparties/${item.counterparty.id}`}>{item.counterparty.name}</Link>
              ) : item.counterparty.name
            ) : 'Не привязан'}
            {!item.counterpartyAccessRestricted && item.counterparty?.legalName ? (
              <span className="identity-secondary">{item.counterparty.legalName}</span>
            ) : null}
          </div>
        </div>
        <div className="ui-detail-field">
          <div className="ui-detail-label">Ответственный</div>
          <div className="ui-detail-value">
            {item.responsible ? getUserDisplayName(item.responsible) : 'Не назначен'}
            {item.responsible && getUserSecondaryLabel(item.responsible) ? (
              <span className="identity-secondary">{getUserSecondaryLabel(item.responsible)}</span>
            ) : null}
          </div>
        </div>
        <div className="ui-detail-field">
          <div className="ui-detail-label">Сезонность и оплата</div>
          <div className="ui-detail-value">
            {getSeasonLabel(item.seasonMode)}
            <span className="identity-secondary">
              {item.capabilities.canViewCompensationRates === false ? 'Условия оплаты скрыты' : (() => {
                // Be tolerant of an API process that has not yet been restarted
                // after seasonal-rate deployment. Older responses omit the new
                // fields; the object card must still render using legacy rates.
                const paymentType = item.seasonMode === 'summer'
                  ? item.summerPaymentType ?? item.paymentType
                  : item.seasonMode === 'winter'
                    ? item.winterPaymentType ?? item.paymentType
                    : item.paymentType;
                const amount = item.seasonMode === 'summer'
                  ? paymentType === 'monthly'
                    ? item.summerMonthlySalary ?? item.monthlySalary
                    : item.summerDailyRate ?? item.dailyRate
                  : item.seasonMode === 'winter'
                    ? paymentType === 'monthly'
                      ? item.winterMonthlySalary ?? item.monthlySalary
                      : item.winterDailyRate ?? item.dailyRate
                    : paymentType === 'monthly' ? item.monthlySalary : item.dailyRate;
                if (amount == null) return 'Условия оплаты не заданы';
                return paymentType === 'monthly'
                  ? `${amount.toLocaleString('ru-RU')} ₽ / месяц`
                  : `${amount.toLocaleString('ru-RU')} ₽ / выход`;
              })()}
            </span>
          </div>
        </div>
      </div>

      <details className={styles.instructions}>
        <summary>Инструкции и особенности объекта</summary>
      <div className="object-summary__season-profile">
        <div>
          <span>Мытьё окон</span>
          <strong>{windowCleaningSummary(item)}</strong>
        </div>
        <div>
          <span>Зима</span>
          <strong>{item.winterTractorMode === 'with_removal'
            ? 'Трактор с вывозом'
            : item.winterTractorMode === 'without_removal'
              ? 'Трактор без вывоза'
              : 'Трактор не нужен'}</strong>
        </div>
      </div>

      {item.engineeringRequired ? (
        <div className="object-summary__season-profile">
          <div>
            <span>Дополнительные работы</span>
            <strong>Инженерка</strong>
          </div>
        </div>
      ) : null}

      {item.notes || item.instructionSteps.length > 0 ? (
        <div className="object-summary__note">
          {item.instructionSteps.length > 0 ? (
            <>
              <div className="ui-detail-label">Постоянные инструкции</div>
              <ol>{item.instructionSteps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol>
            </>
          ) : null}
          {item.notes ? <><div className="ui-detail-label">Что важно знать об объекте</div><div className="ui-detail-value">{item.notes}</div></> : null}
        </div>
      ) : null}
      </details>
    </Surface>
  );
}
