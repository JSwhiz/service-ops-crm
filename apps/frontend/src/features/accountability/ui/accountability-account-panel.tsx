'use client';

import { ledgerSearch, ledgerTime } from '../model/ledger-display';
import { moscowDateKey } from '@/shared/ui/date-picker/date-input';
import { Dialog } from '@/shared/ui/overlays/overlays';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { OverflowMenu } from '@/shared/ui/overflow-menu/overflow-menu';
import { PlusIcon, SearchIcon, ArrowRightIcon, ChevronRightIcon } from '@/shared/ui/icons/icons';
import { workspaceFinance } from '@/shared/config/workspace';
import React, { useContext, useMemo, useRef, useState } from 'react';
import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';
import Link from 'next/link';

import type {
  AccountabilityAccountView,
  AccountabilityClosureItem,
  AccountabilityExpenseItem,
} from '@/entities/accountability/model/accountability.types';
import {
  getAccountabilityAccountStatusLabel,
  getAccountabilityClosureStatusLabel,
  getAccountabilityExpenseCategoryLabel,
  getAccountabilityExpenseStatusLabel,
  getAccountabilityFundingTypeLabel,
} from '@/shared/lib/accountability-presentation';
import { getUserDisplayName, getUserSecondaryLabel } from '@/shared/lib/display-name';
import { AttachmentPreviewList } from '@/shared/ui/media-entry/attachment-preview-list';
import { RegistryToolbar } from '@/shared/ui/registry-filters/registry-toolbar';
import type { ActiveRegistryFilter, AvailableRegistryFilter } from '@/shared/ui/registry-filters/registry-toolbar';
import { WorkspaceTabs } from '@/shared/ui/workspace-tabs/workspace-tabs';

import { getExpenseMoneyBreakdown } from '../model/expense-money-breakdown';
import { AccountabilityExpenseForm } from './accountability-expense-form';
import { DatePicker } from '@/shared/ui/date-picker/date-picker';
import { Alert, Button, EmptyState, Stack, StatusBadge, Surface } from '@/shared/ui/foundation';
import accountabilityStyles from '@/features/accountability/ui/accountability-ui.module.css';

function formatMoney(value: number, compact = workspaceFinance): string {
  return `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: compact && Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })} ₽`;
}

export function AccountabilityAccountPanel({
  title,
  view,
  isOwnView,
  section,
  onSectionChange,
  operationId,
  movementContent,
  onOpenReceipt,
  visible = true,
  onOpenFunding,
  idPrefix,
  onSaveExpense,
  onSubmitExpense,
  onApproveExpense,
  onRejectExpense,
  onRequestClosure,
  onReverseExternalReceipt,
}: {
  title: string;
  view: AccountabilityAccountView;
  isOwnView: boolean;
  section: 'overview' | 'movements' | 'expenses' | 'reconciliation';
  operationId?: string | null;
  onSectionChange: (section: 'overview' | 'movements' | 'expenses' | 'reconciliation', operation?: string) => void;
  onOpenFunding?: () => void;
  visible?: boolean;
  onOpenReceipt?: () => void;
  movementContent?: React.ReactNode;
  idPrefix: string;
  onSaveExpense: (payload: {
    expenseId?: string;
    clientRequestId?: string;
    amount: number;
    description: string;
    files: File[];
    submitAfterSave: boolean;
  }) => Promise<void>;
  onSubmitExpense: (expenseId: string) => Promise<void>;
  onApproveExpense: (expenseId: string) => Promise<void>;
  onRejectExpense: (expenseId: string, comment: string) => Promise<void>;
  onRequestClosure: () => Promise<void>;
  onReverseExternalReceipt: (fundingId: string, reason: string) => Promise<void>;
}): React.JSX.Element {
  const actionLock = useRef(false);
  const [actionPending, setActionPending] = useState(false);
  const runAction = async (action: () => Promise<void>) => {
    if (actionLock.current || accessBlocked || rejectPending) return;
    actionLock.current = true;
    setActionPending(true);
    try {
      await action();
    } finally {
      actionLock.current = false;
      setActionPending(false);
    }
  };
  const [reviewClosure, setReviewClosure] = useState(false);
  const [showTotals, setShowTotals] = useState(false);
  const [createRequest, setCreateRequest] = useState(0);
  const [editingExpense, setEditingExpense] =
    useState<AccountabilityExpenseItem | null>(null);
  const [rejectingExpenseId, setRejectingExpenseId] = useState<string | null>(
    null,
  );
  const [expenseRejectComment, setExpenseRejectComment] = useState('');
  const [rejectPending, setRejectPending] = useState(false);
  const rejectionLock = useRef(false);
  const accessBlocked = useContext(AccessSnapshotBlockedContext);
  const [reversingFundingId, setReversingFundingId] = useState<string | null>(null);
  const [fundingReversalReason, setFundingReversalReason] = useState('');
  const [orderFilter, setOrderFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [periodFilterActive, setPeriodFilterActive] = useState(false);
  const latestClosure = view.closures[0] ?? null;
  const liveEditingExpense = editingExpense
    ? view.expenses.find((expense) => expense.id === editingExpense.id)
    : null;

  const orderIds = useMemo(
    () =>
      [...new Set(
        [...view.fundings, ...view.expenses]
          .map((entry) => entry.oneTimeOrderId)
          .filter((id): id is string => Boolean(id)),
      )],
    [view.expenses, view.fundings],
  );
  const activeOrderFilter = orderIds.includes(orderFilter) ? orderFilter : '';
  const orderFilterOptions = orderIds.map((orderId) => ({
    value: orderId,
    label: `Разовый заказ · ${orderId.slice(0, 8)}`,
  }));
  const activeLedgerFilters = ([
    activeOrderFilter ? {
      id: 'order',
      label: 'Разовый заказ',
      value: activeOrderFilter,
      options: orderFilterOptions,
      onChange: setOrderFilter,
      onRemove: () => setOrderFilter(''),
    } : null,
    periodFilterActive ? {
      id: 'period',
      label: 'Период',
      value: dateFrom || dateTo ? `${dateFrom || '…'} — ${dateTo || '…'}` : 'Любые даты',
      options: [],
      onChange: () => undefined,
      onRemove: () => {
        setDateFrom('');
        setDateTo('');
        setPeriodFilterActive(false);
      },
      customControl: (
        <div className="registry-date-range">
          <DatePicker aria-label="Дата с" max={dateTo || undefined} value={dateFrom} onChange={(nextValue) => setDateFrom(nextValue)} />
          <span>—</span>
          <DatePicker aria-label="Дата по" min={dateFrom || undefined} value={dateTo} onChange={(nextValue) => setDateTo(nextValue)} />
        </div>
      ),
    } : null,
  ].filter(Boolean) as ActiveRegistryFilter[]);
  const availableLedgerFilters = ([
    !activeOrderFilter && orderFilterOptions.length > 0 ? {
      id: 'order',
      label: 'Разовый заказ',
      options: orderFilterOptions,
      onAdd: setOrderFilter,
    } : null,
    !periodFilterActive ? {
      id: 'period',
      label: 'Период',
      options: [{ value: 'period', label: 'Выбрать даты' }],
      onAdd: () => setPeriodFilterActive(true),
    } : null,
  ].filter(Boolean) as AvailableRegistryFilter[]);
  const isWithinDates = (value: string): boolean => {
    if (!dateFrom && !dateTo) return true;
    const date = value.length === 10 ? value : moscowDateKey(new Date(value));
    return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
  };
  const filteredFundings = useMemo(
    () =>
      view.fundings.filter(
        (funding) =>
          (!activeOrderFilter ||
            funding.oneTimeOrderId === activeOrderFilter) &&
          isWithinDates(funding.issuedAt),
      ),
    [activeOrderFilter, dateFrom, dateTo, view.fundings],
  );
  const filteredExpenses = useMemo(
    () =>
      view.expenses.filter(
        (expense) =>
          (!activeOrderFilter ||
            expense.oneTimeOrderId === activeOrderFilter) &&
          isWithinDates(expense.expenseDate ?? expense.createdAt),
      ),
    [activeOrderFilter, dateFrom, dateTo, view.expenses],
  );
  const { confirmedPayouts, submittedAmount, draftAmount } = useMemo(
    () => getExpenseMoneyBreakdown(view.expenses), [view.expenses],
  );
  const overviewCards = workspaceFinance ? [
    { label: 'Остаток на счёте', value: formatMoney(view.summary.currentBalance) },
    { label: 'Расходы на проверке', value: formatMoney(submittedAmount) },
    { label: 'После одобрения', value: formatMoney(view.summary.forecastBalance) },
  ] : [
    { label: 'Поступило', value: formatMoney(view.summary.totalCredits) },
    { label: 'Остаток', value: formatMoney(view.summary.currentBalance) },
    { label: 'Прогноз', value: formatMoney(view.summary.forecastBalance) },
  ];
  const otherExpenses = Math.round(
    (view.summary.totalApprovedExpenses + view.summary.totalReconciledExpenses - confirmedPayouts) * 100,
  ) / 100;
  const secondaryTotals = workspaceFinance ? [
    { label: 'Поступления и выдачи', value: formatMoney(view.summary.totalCredits) },
    { label: 'Списания и сторно', value: formatMoney(-view.summary.totalDebits || 0) },
    { label: 'Выплаты сотрудникам', value: formatMoney(-confirmedPayouts || 0) },
    { label: 'Другие расходы', value: formatMoney(-otherExpenses || 0) },
    { label: 'Остаток на счёте', value: formatMoney(view.summary.currentBalance) },
    { label: 'На проверке', value: formatMoney(-submittedAmount || 0) },
    { label: 'После одобрения', value: formatMoney(view.summary.forecastBalance) },
  ] : [
    { label: 'Выплачено сотрудникам', value: formatMoney(confirmedPayouts) },
    { label: 'Прочие подтверждённые расходы', value: formatMoney(otherExpenses) },
    { label: 'На проверке', value: formatMoney(submittedAmount) },
    { label: 'Черновики', value: formatMoney(draftAmount) },
  ];
  const details = (
    <div className="ui-detail-grid">
      <div className="ui-detail-field"><div className="ui-detail-label">Поступило всего</div><div className="ui-detail-value">{formatMoney(view.summary.totalFunding)}</div></div>
      <div className="ui-detail-field"><div className="ui-detail-label">Всего учтено в расходах</div><div className="ui-detail-value">{formatMoney(view.summary.totalRecordedExpenses)}</div></div>
      <div className="ui-detail-field"><div className="ui-detail-label">Подтверждено</div><div className="ui-detail-value">{formatMoney(view.summary.totalApprovedExpenses)}</div></div>
      <div className="ui-detail-field"><div className="ui-detail-label">Отклонено</div><div className="ui-detail-value">{formatMoney(view.summary.totalRejectedExpenses)}</div></div>
      <div className="ui-detail-field"><div className="ui-detail-label">Сверено</div><div className="ui-detail-value">{formatMoney(view.summary.totalReconciledExpenses)}</div></div>
    </div>
  );
  const secondary = (
    <dl className={accountabilityStyles.moneySecondary} data-calculation={workspaceFinance || undefined}>
      {secondaryTotals.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
    </dl>
  );
  const accountSections = useMemo(
    () => [
      { value: 'overview', label: 'Обзор' },
      { value: 'movements', label: 'Движения' },
      ...(!isOwnView || view.capabilities.canCreateExpense || view.expenses.length > 0
        ? [{ value: 'expenses', label: 'Расходы' }]
        : []),
      ...(!isOwnView || view.capabilities.canRequestClosure || view.closures.length > 0
        ? [{ value: 'reconciliation', label: 'Сверка и закрытие' }]
        : []),
    ],
    [isOwnView, view.capabilities.canCreateExpense, view.capabilities.canRequestClosure, view.closures.length, view.expenses.length],
  );
  const links = (
          <div data-money-links={workspaceFinance || undefined} className={accountabilityStyles.accountabilityOverviewMeta}>
            {workspaceFinance && view.account.id && <Button variant="ghost" onClick={() => onSectionChange('movements')}>Движения по счёту →</Button>}
            {workspaceFinance && accountSections.some(item => item.value === 'expenses') ? (
              <Button variant="ghost" onClick={() => onSectionChange('expenses')}>
                Расходы · {view.summary.draftExpensesCount} в черновиках · {view.summary.submittedExpensesCount} на проверке
              </Button>
            ) : <>
              <span>Черновики расходов: <strong>{view.summary.draftExpensesCount}</strong></span>
              <span>На проверке: <strong>{view.summary.submittedExpensesCount}</strong></span>
            </>}
            <span>Последняя сверка: <strong>{latestClosure
              ? getAccountabilityClosureStatusLabel(latestClosure.status)
              : 'не проводилась'}</strong></span>
          </div>
  );
  const activeSection = accountSections.some((item) => item.value === section)
    ? section
    : 'overview';

  // Only select from the authorized view. A stale link must never fall back to another operation.
  const selectedExpense = Boolean(operationId) && activeSection === 'expenses';
  const selectedFunding = Boolean(operationId) && activeSection === 'movements';
  const expenses = selectedExpense ? view.expenses.filter(row => row.id === operationId) : filteredExpenses;
  const fundings = selectedFunding ? view.fundings.filter(row => row.id === operationId) : filteredFundings;
  const rejectingVisible = expenses.some(row => row.id === rejectingExpenseId);
  const showAll = (kind: 'expenses' | 'movements') => {
    setOrderFilter('');
    setDateFrom('');
    setDateTo('');
    setPeriodFilterActive(false);
    onSectionChange(kind);
  };
  const compact = workspaceFinance && activeSection === 'overview';
  const displayName = getUserDisplayName(view.account.user);
  const expenseAction = isOwnView && view.capabilities.canCreateExpense ? (
    <Button
      variant="primary"
      icon={workspaceFinance ? <PlusIcon size={17} /> : undefined}
      aria-label={workspaceFinance && !editingExpense ? 'Добавить расход' : undefined}
      onClick={() => {
        onSectionChange('expenses');
        setCreateRequest((current) => current + 1);
      }}
    >
      {editingExpense ? 'Продолжить редактирование' : workspaceFinance ? 'Расход' : 'Добавить расход'}
    </Button>
  ) : null;
  const balanceLabel = view.account.id ? displayName + ' · ' + formatMoney(view.summary.currentBalance) : displayName;
  const reconcileAction = isOwnView && view.capabilities.canRequestClosure ? (
    <div className="ui-inline">
      <Button aria-label="Отправить на сверку" disabled={actionPending} onClick={() => workspaceFinance ? setReviewClosure(true) : void runAction(onRequestClosure)}>
        {workspaceFinance ? 'Сверить' : 'Отправить на сверку'}
      </Button>
      {workspaceFinance && (
        <Dialog
          className="ledger-sheet"
          open={visible && compact && reviewClosure && !accessBlocked}
          onOpenChange={setReviewClosure}
          title="Сверка"
          footer={<div className="ui-inline">
            <Button variant="ghost" onClick={() => setReviewClosure(false)}>Отмена</Button>
            <Button variant="primary" disabled={accessBlocked} onClick={() => {
              setReviewClosure(false);
              void runAction(onRequestClosure);
            }}>Отправить на сверку</Button>
          </div>}
        >
          <strong>{balanceLabel}</strong>
          <p>До решения по сверке операции по счёту будут приостановлены.</p>
        </Dialog>
      )}
    </div>
  ) : null;

  return (
    <div data-ledger={workspaceFinance || undefined} className={`ui-stack ui-stack--lg ${accountabilityStyles.accountabilityAccountPanel}`}>
      <Surface padding="md" className="hero-card accountability-account-overview" style={{ display: 'grid', gap: 16 }}>
        {compact ? <div className="ledger-person">
          <UserAvatar fullName={displayName} variant="soft" decorative />
          <strong title={displayName}>{isOwnView ? 'Мой счёт' : displayName}</strong>
          <button type="button" aria-label="Как рассчитывается остаток" className="ledger-info"
            aria-expanded={showTotals} aria-controls={idPrefix + '-totals'} onClick={() => setShowTotals(value => !value)}>
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <circle cx="10" cy="10" r="8" /><path d="M10 9v5M10 5.5v1.8" />
            </svg>
          </button>
          {view.account.status !== 'active' && <StatusBadge status={view.account.status ?? 'archived'}>
            {getAccountabilityAccountStatusLabel(view.account.status)}
          </StatusBadge>}
          <OverflowMenu triggerLabel="Разделы подотчёта" items={accountSections.slice(1).map(item => ({
            key: item.value, label: item.label, onSelect: () => onSectionChange(item.value as typeof section),
          }))} />
        </div> : <div className="ui-section-header">
          <div>
            {!workspaceFinance && <div className="hero-title">{title}</div>}
            <div className="hero-meta">
              {[getUserDisplayName(view.account.user), getUserSecondaryLabel(view.account.user)]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
          {workspaceFinance && view.account.id && activeSection !== 'overview' &&
            <div className="ledger-balance">Остаток <strong>{formatMoney(view.summary.currentBalance)}</strong></div>}
          <StatusBadge
            status={view.account.status ?? 'archived'}
          >
            {getAccountabilityAccountStatusLabel(view.account.status)}
          </StatusBadge>
        </div>}

        {view.account.status === 'closing_requested' ? (
          <Surface padding="sm" style={{ background: 'var(--ui-warning-subtle)' }}>
            Новые расходы и новые выдачи денег временно заблокированы, пока идет
            сверка.
          </Surface>
        ) : null}

        {view.account.id || compact ? null : (
          <div className="ui-text-muted">Подотчёт ещё не открыт. Отсутствие счёта не означает нулевой остаток.</div>
        )}
      </Surface>

      {!compact && <WorkspaceTabs
        items={accountSections}
        value={activeSection}
        onChange={(value) => onSectionChange(value as typeof section)}
        label="Разделы подотчёта"
        idPrefix={idPrefix}
      />}

      <section
        className={accountabilityStyles.accountabilitySectionPanel}
        role={compact ? 'region' : 'tabpanel'}
        id={`${idPrefix}-panel-overview`}
        aria-label={compact ? 'Обзор счёта' : undefined}
        aria-labelledby={compact ? undefined : `${idPrefix}-tab-overview`}
        hidden={activeSection !== 'overview'}
      >
        <Surface padding="md" style={{ display: 'grid', gap: 16 }}>
          {!workspaceFinance && expenseAction}
          {!view.account.id ? <EmptyState title="Подотчёт пока не открыт" description={view.capabilities.canIssueFunding ? 'Выберите «Выдать», чтобы открыть счёт получателю.' : view.capabilities.canRecordExternalReceipt ? 'Для начала работы перейдите в «Движения» и укажите внешнее поступление.' : 'Обратитесь к пользователю с правом выдачи подотчётных средств.'} /> : <div data-money={workspaceFinance || undefined} className={accountabilityStyles.moneySummary}>
            <dl className={accountabilityStyles.moneyPrimary}>
              {overviewCards.map((card) => <div data-balance={workspaceFinance && card.label === 'Остаток на счёте' || undefined} key={card.label}><dt>{card.label}</dt><dd>{card.value}</dd></div>)}
            </dl>
            {!workspaceFinance && secondary}
          </div>}
          {!workspaceFinance && <div className="ui-text-muted">Остаток — подтверждённые операции. Прогноз — с расходами на проверке.</div>}
          {!workspaceFinance && links}
          {workspaceFinance && (expenseAction || movementContent || onOpenFunding || reconcileAction) && (
            <div className="ledger-actions">
              {expenseAction}
              {movementContent && <Button variant="ghost" onClick={() => {
                onOpenReceipt?.();
                onSectionChange('movements');
              }}
                icon={<ArrowRightIcon size={16} style={{ transform: 'rotate(135deg)' }} />}>Поступление</Button>}
              {onOpenFunding && <Button variant="ghost" onClick={onOpenFunding}
                icon={<ArrowRightIcon size={16} style={{ transform: 'rotate(-45deg)' }} />}>Выдать</Button>}
              {reconcileAction}
            </div>
          )}
          <details id={idPrefix + '-totals'} className={accountabilityStyles.accountabilitySecondaryTotals}
            hidden={workspaceFinance && !showTotals} open={workspaceFinance ? showTotals : undefined}>
            <summary hidden={workspaceFinance}>Как считаются суммы и другие итоги</summary>
            {workspaceFinance && <h3 className="ui-section-title">Как сложился остаток</h3>}
            {workspaceFinance && view.account.id && secondary}
            {workspaceFinance && <>
              <p>Черновики ({formatMoney(draftAmount)}) и отклонённые расходы не списываются.
                В выплатах учтены только подтверждённые расходы, независимо от начислений табеля.</p>
              {links}
              <details>
                <summary>Все итоги и реквизиты счёта</summary>
                <div>{displayName} · {getUserSecondaryLabel(view.account.user)} · {getAccountabilityAccountStatusLabel(view.account.status)}</div>
                {details}
              </details>
            </>}
            {!workspaceFinance && <>
              <p>Черновики не уменьшают прогноз. Выплаты учитываются после подтверждения или сверки. Начисления табеля не являются выплатой.</p>
              {details}
            </>}
          </details>
          {!workspaceFinance && reconcileAction}
        </Surface>
        {workspaceFinance && view.account.id && activeSection === 'overview' && (
          <AccountHistory onSectionChange={onSectionChange} key={view.account.id} fundings={view.fundings} expenses={view.expenses} />
        )}
      </section>

      <section
        className={`${accountabilityStyles.accountabilitySectionPanel} ui-stack ui-stack--lg`}
        role="tabpanel"
        id={`${idPrefix}-panel-movements`}
        aria-labelledby={`${idPrefix}-tab-movements`}
        hidden={activeSection !== 'movements'}
      >
        {movementContent}
      {!selectedFunding && activeSection === 'movements' && (view.fundings.length > 0 || view.expenses.length > 0) ? (
        <Surface as="section" padding="md" tone="subtle" className={accountabilityStyles.accountabilityLedgerFilters}>
          {!workspaceFinance && <>
            <div className="ui-section-title">Фильтры финансовой истории</div>
            <div className="ui-section-subtitle">Отбор применяется к поступлениям и расходам ниже.</div>
          </>}
          <RegistryToolbar layout={workspaceFinance ? 'workspace' : 'default'} showSearch={false} searchValue="" searchLabel="" searchPlaceholder="" onSearchChange={() => undefined} activeFilters={activeLedgerFilters} availableFilters={availableLedgerFilters} />
        </Surface>
      ) : null}

      {activeSection === 'movements' ? (
      <Surface padding="md" style={{ display: 'grid', gap: 16 }}>
        <div className="ui-section-header" data-operation={selectedFunding || undefined}>
          <div className="ui-section-title">{selectedFunding ? 'Движение' : 'Движения средств'}</div>
          {selectedFunding && <Button variant="ghost" onClick={() => showAll('movements')}>← Все движения</Button>}
        </div>

        {fundings.length === 0 ? (
          <div className="ui-text-muted" role="status">{selectedFunding ? 'Операция недоступна на этом счёте.' : 'Движений по выбранным фильтрам нет.'}</div>
        ) : (
          <div className="record-list">
            {fundings.map((funding) => (
              <Surface padding="sm" key={funding.id}>
                <div className="ui-section-header" style={{ paddingBottom: 0 }}>
                  <div>
                    <strong>
                      {funding.entryDirection === 'debit' ? '−' : '+'}
                      {formatMoney(funding.amount)}
                    </strong>
                    <div className="ui-text-muted">
                      {getAccountabilityFundingTypeLabel(funding.fundingType)}
                    </div>
                  </div>
                  <div className="ui-text-muted">
                    {ledgerTime(funding.issuedAt)}
                  </div>
                </div>
                <div className="ui-text-muted" style={{ marginTop: 6 }}>
                  Зафиксировал: {getUserDisplayName(funding.recordedBy ?? funding.issuedBy)}
                  {funding.oneTimeOrderId ? (
                    <> · <Link href={`/one-time-orders/${funding.oneTimeOrderId}`}>Открыть разовый заказ</Link></>
                  ) : null}
                </div>
                {funding.comment ? (
                  <div style={{ marginTop: 8 }}>{funding.comment}</div>
                ) : null}
                {funding.source ? (
                  <div className="ui-text-muted" style={{ marginTop: 6 }}>
                    Источник: {funding.source}
                  </div>
                ) : null}
                {funding.attachments.length > 0 ? (
                  <div style={{ marginTop: 10 }}>
                    <AttachmentPreviewList files={funding.attachments} emptyText="Вложения отсутствуют." />
                  </div>
                ) : null}
                {funding.reversedByFundingId ? (
                  <div className="ui-text-muted" style={{ marginTop: 8 }}>Поступление сторнировано.</div>
                ) : null}
                {view.capabilities.canReverseExternalReceipts && funding.fundingType === 'external_receipt' && !funding.reversedByFundingId ? (
                  <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                    {reversingFundingId === funding.id ? (
                      <>
                        <textarea disabled={actionPending} aria-label="Причина сторнирования" rows={2} value={fundingReversalReason} onChange={(event) => setFundingReversalReason(event.target.value)} maxLength={500} placeholder="Причина сторнирования (обязательно)" />
                        <div className="ui-inline">
                          <Button disabled={actionPending || !fundingReversalReason.trim()} onClick={() => void runAction(async () => {
                            await onReverseExternalReceipt(funding.id, fundingReversalReason.trim());
                            setReversingFundingId(null);
                            setFundingReversalReason('');
                          }).catch(() => undefined)}>Провести сторно</Button>
                          <Button disabled={actionPending} onClick={() => { setReversingFundingId(null); setFundingReversalReason(''); }}>Отмена</Button>
                        </div>
                      </>
                    ) : (
                      <div className="ui-inline"><Button disabled={actionPending || (reversingFundingId !== null && fundings.some(item => item.id === reversingFundingId))} onClick={() => { setFundingReversalReason(''); setReversingFundingId(funding.id); }}>Сторнировать поступление</Button></div>
                    )}
                  </div>
                ) : null}
              </Surface>
            ))}
          </div>
        )}
      </Surface>
      ) : null}
      </section>

      <section
        className={`${accountabilityStyles.accountabilitySectionPanel} ui-stack ui-stack--lg`}
        role="tabpanel"
        id={`${idPrefix}-panel-expenses`}
        aria-labelledby={`${idPrefix}-tab-expenses`}
        hidden={activeSection !== 'expenses'}
      >
      {isOwnView && !view.capabilities.canCreateExpense && !editingExpense ? <Alert tone="info">Создать расход сейчас нельзя. Нужны право на создание и открытый активный собственный подотчёт. Если счёт ещё не открыт, обратитесь к пользователю с правом выдачи средств.</Alert> : null}
      {isOwnView ? (
        <AccountabilityExpenseForm
          active={!workspaceFinance || (visible && activeSection === 'expenses')}
          accountLabel={workspaceFinance ? balanceLabel : undefined}
          openRequest={createRequest}
          initialExpense={editingExpense}
          canSave={editingExpense ? Boolean(liveEditingExpense?.capabilities.canEdit) : view.capabilities.canCreateExpense}
          canSubmit={editingExpense ? Boolean(liveEditingExpense?.capabilities.canSubmit) : view.capabilities.canSubmitExpense}
          onSave={async (payload) => {
            await onSaveExpense(payload);
            setEditingExpense(null);
          }}
          onCancelEdit={() => {
            setEditingExpense(null);
          }}
        />
      ) : null}

      {!selectedExpense && (view.fundings.length > 0 || view.expenses.length > 0) ? (
        <Surface as="section" padding="md" tone="subtle" className={accountabilityStyles.accountabilityLedgerFilters}>
          {!workspaceFinance && <>
            <div className="ui-section-title">Фильтры финансовой истории</div>
            <div className="ui-section-subtitle">Отбор применяется к поступлениям и расходам ниже.</div>
          </>}
          <RegistryToolbar layout={workspaceFinance ? 'workspace' : 'default'} showSearch={false} searchValue="" searchLabel="" searchPlaceholder="" onSearchChange={() => undefined} activeFilters={activeLedgerFilters} availableFilters={availableLedgerFilters} />
        </Surface>
      ) : null}

      {activeSection === 'expenses' ? (
      <Surface padding="md" style={{ display: 'grid', gap: 16 }}>
        <div className="ui-section-header" data-operation={selectedExpense || undefined}>
          <div className="ui-section-title">{selectedExpense ? 'Расход' : 'Расходы'}</div>
          {selectedExpense && <Button variant="ghost" onClick={() => showAll('expenses')}>← Все расходы</Button>}
        </div>

        {expenses.length === 0 ? (
          <div className="ui-text-muted" role="status">{selectedExpense ? 'Операция недоступна на этом счёте.' : 'Расходов по выбранным фильтрам нет.'}</div>
        ) : (
          <div className="record-list">
            {expenses.map((expense) => (
              <Surface padding="sm" key={expense.id} style={{ display: 'grid', gap: 10 }}>
                <div className="ui-section-header" style={{ paddingBottom: 0 }}>
                  <Stack gap="sm">
                    <strong>{formatMoney(expense.amount)}</strong>
                    <div className="ui-text-muted">
                      {expense.expenseDate
                        ? new Date(`${expense.expenseDate}T00:00:00`).toLocaleDateString('ru-RU')
                        : ledgerTime(expense.createdAt)}{' '}
                      {expense.expenseCategory && <>· {getAccountabilityExpenseCategoryLabel(expense.expenseCategory)} </>}·{' '}
                      {getUserDisplayName(expense.createdBy)}
                      {expense.oneTimeOrderId
                        ? ` · заказ ${expense.oneTimeOrderId.slice(0, 8)}`
                        : ''}
                    </div>
                  </Stack>
                  <StatusBadge
                    status={expense.status}
                  >
                    {workspaceFinance && expense.status === 'submitted' ? 'На проверке' : getAccountabilityExpenseStatusLabel(expense.status)}
                  </StatusBadge>
                </div>

                <div style={{ whiteSpace: 'pre-wrap' }}>{expense.description}</div>

                {expense.expenseCategory === 'employee_payout' ? (
                  <div className={accountabilityStyles.accountabilityPayoutContext}>
                    <strong>Выплата за разовый заказ</strong>
                    <span>Сотрудник: {expense.employeeFullName || 'не указан'}</span>
                    <span>Цикл: {expense.oneTimeOrderWorkCycle ?? 'не указан'}</span>
                    {expense.oneTimeOrderId ? (
                      <Link href={`/one-time-orders/${expense.oneTimeOrderId}`}>
                        Открыть заказ
                      </Link>
                    ) : null}
                    <span className="ui-text-muted">
                      Статус выплаты: {workspaceFinance && expense.status === 'submitted' ? 'На проверке' : getAccountabilityExpenseStatusLabel(expense.status)}
                    </span>
                  </div>
                ) : null}

                {workspaceFinance && (expense.approvedBy || expense.rejectedBy || expense.reconciledAt) && (
                  <div className="ui-text-muted">
                    {expense.approvedBy && <div>Подтвердил · {getUserDisplayName(expense.approvedBy)}{expense.approvedAt && ' · ' + ledgerTime(expense.approvedAt)}</div>}
                    {expense.rejectedBy && <div>Отклонил · {getUserDisplayName(expense.rejectedBy)}{expense.rejectedAt && ' · ' + ledgerTime(expense.rejectedAt)}</div>}
                    {expense.reconciledAt && <div>Сверено · {ledgerTime(expense.reconciledAt)}</div>}
                  </div>
                )}
                {expense.rejectionComment ? (
                  <Surface padding="sm" style={{ background: 'var(--ui-danger-subtle)' }}>
                    Причина отклонения: {expense.rejectionComment}
                  </Surface>
                ) : null}

                <AttachmentPreviewList
                  files={expense.attachments}
                  emptyText="Вложения к расходу не приложены."
                />

                <div className="ui-inline">
                  {expense.capabilities.canEdit ? (
                    <Button
                      onClick={() => {
                        setEditingExpense(expense);
                      }}
                    >
                      Редактировать
                    </Button>
                  ) : null}

                  {expense.capabilities.canSubmit ? (
                    <Button
                      disabled={actionPending || rejectPending || rejectingVisible}
                      onClick={() => void runAction(() => onSubmitExpense(expense.id))}
                    >
                      Отправить
                    </Button>
                  ) : null}

                  {expense.capabilities.canApprove ? (
                    <Button
                      disabled={actionPending || rejectPending || rejectingVisible}
                      onClick={() => void runAction(() => onApproveExpense(expense.id))}
                    >
                      Подтвердить
                    </Button>
                  ) : null}

                  {expense.capabilities.canReject && rejectingExpenseId !== expense.id ? (
                    <Button
                      disabled={actionPending || rejectPending || rejectingVisible}
                      onClick={() => {
                        setRejectingExpenseId(expense.id);
                        setExpenseRejectComment('');
                      }}
                    >
                      Отклонить
                    </Button>
                  ) : null}
                </div>

                {rejectingExpenseId === expense.id ? (
                  <Stack gap="sm">
                    {!expense.capabilities.canReject ? <Alert tone="warning" role="status">Отклонение расхода недоступно. Причина сохранена в черновике. Проверьте доступ и состояние расхода перед повторным действием.</Alert> : null}
                    <textarea
                      rows={3}
                      value={expenseRejectComment}
                      disabled={rejectPending}
                      onChange={(event) =>
                        setExpenseRejectComment(event.target.value)
                      }
                      aria-label="Причина отклонения" placeholder="Укажите причину отклонения"
                    />
                    <div className="ui-inline">
                      <Button
                        disabled={actionPending || rejectPending || accessBlocked || !expense.capabilities.canReject || !expenseRejectComment.trim()}
                        onClick={() => {
                          if (actionLock.current || rejectionLock.current || accessBlocked || !expense.capabilities.canReject || !expenseRejectComment.trim()) return;
                          rejectionLock.current = true;
                          setRejectPending(true);
                          void onRejectExpense(expense.id, expenseRejectComment).then(
                            () => {
                              setRejectingExpenseId(null);
                              setExpenseRejectComment('');
                            },
                          ).catch(() => undefined).finally(() => { rejectionLock.current = false; setRejectPending(false); });
                        }}
                      >
                        Подтвердить отклонение
                      </Button>
                      <Button
                        disabled={rejectPending}
                        onClick={() => {
                          setRejectingExpenseId(null);
                          setExpenseRejectComment('');
                        }}
                      >
                        Отмена
                      </Button>
                    </div>
                  </Stack>
                ) : null}
              </Surface>
            ))}
          </div>
        )}
      </Surface>
      ) : null}
      </section>

      <section
        className={accountabilityStyles.accountabilitySectionPanel}
        role="tabpanel"
        id={`${idPrefix}-panel-reconciliation`}
        aria-labelledby={`${idPrefix}-tab-reconciliation`}
        hidden={activeSection !== 'reconciliation'}
      >
      {activeSection === 'reconciliation' ? (
      <Surface padding="md" style={{ display: 'grid', gap: 16 }}>
        <div className="ui-section-header">
          <div>
            <div className="ui-section-title">Сверка и закрытие</div>
            <div className="ui-section-subtitle">
              Все решения и комментарии по сверкам сохраняются в истории.
            </div>
          </div>
        </div>

        {view.closures.length === 0 ? (
          <div className="ui-text-muted">Попыток сверки пока не было.</div>
        ) : (
          <div className="record-list">
            {view.closures.map((closure) => (
              <ClosureCard key={closure.id} closure={closure} />
            ))}
          </div>
        )}
      </Surface>
      ) : null}
      </section>
    </div>
  );
}

function ClosureCard({
  closure,
}: {
  closure: AccountabilityClosureItem;
}): React.JSX.Element {
  return (
    <Surface padding="sm" style={{ display: 'grid', gap: 10 }}>
      <div className="ui-section-header" style={{ paddingBottom: 0 }}>
        <div>
          <strong>
            {ledgerTime(closure.requestedAt)}
          </strong>
          <div className="ui-text-muted">
            Запросил: {getUserDisplayName(closure.requestedBy)}
          </div>
        </div>
        <StatusBadge status={closure.status}>
          {getAccountabilityClosureStatusLabel(closure.status)}
        </StatusBadge>
      </div>

      {closure.comment ? <div>{closure.comment}</div> : null}

      <div className="ui-text-muted">
        {closure.approvedBy
          ? `Подтвердил: ${getUserDisplayName(closure.approvedBy)}`
          : closure.rejectedBy
            ? `Отклонил: ${getUserDisplayName(closure.rejectedBy)}`
            : 'Ожидает решения руководства'}
      </div>

      <div className="ui-inline">
        <Link
          href={`/approvals?sourceEntityType=accountability_closure&sourceEntityId=${closure.id}`}
        >
          Открыть согласование
        </Link>
      </div>
    </Surface>
  );
}


function AccountHistory({ fundings, expenses, onSectionChange }: Pick<AccountabilityAccountView, 'fundings' | 'expenses'> & {
  onSectionChange: (section: 'expenses' | 'movements', operation: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('Все');
  const rows = useMemo(() => [
    ...fundings.map(item => ({
      id: 'funding-' + item.id, operation: item.id,
      docs: item.attachments.length > 0,
      date: new Date(item.issuedAt),
      category: getAccountabilityFundingTypeLabel(item.fundingType),
      detail: item.comment || item.source,
      context: item.source,
      actor: getUserDisplayName(item.recordedBy ?? item.issuedBy),
      status: item.reversedByFundingId ? 'Сторнировано' : 'Проведено',
      reversed: Boolean(item.reversedByFundingId),
      amount: formatMoney(item.amount),
      amountWithKopecks: formatMoney(item.amount, false),
      sign: item.entryDirection === 'debit' ? '−' : '+',
      expense: false,
      pending: false,
    })),
    ...expenses.map(item => ({
      id: 'expense-' + item.id, operation: item.id,
      docs: item.attachments.length > 0,
      date: new Date(item.expenseDate ? item.expenseDate + 'T00:00:00+03:00' : item.createdAt),
      category: getAccountabilityExpenseCategoryLabel(item.expenseCategory),
      detail: item.description,
      context: item.employeeFullName,
      actor: getUserDisplayName(item.createdBy),
      status: item.status === 'submitted' ? 'На проверке' : getAccountabilityExpenseStatusLabel(item.status),
      amount: formatMoney(item.amount),
      amountWithKopecks: formatMoney(item.amount, false),
      sign: item.status === 'approved' || item.status === 'reconciled' ? '−' : '',
      expense: true,
      reversed: false,
      pending: item.status === 'submitted',
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime()), [fundings, expenses]);

  const needle = ledgerSearch(query);
  const visible = rows.filter(row => {
    if (filter === 'Документы' && !row.docs) return false;
    if (filter === 'Расходы' && !row.expense) return false;
    if (filter === 'Поступления' && row.sign !== '+') return false;
    if (filter === 'На проверке' && !row.pending) return false;
    return [row.amount, row.amountWithKopecks, row.detail, row.category, row.status, row.context, row.actor].some(value =>
      value && ledgerSearch(value).includes(needle));
  });
  return (
    <section className="ledger-history" aria-label="История операций">
      <label className="ledger-search"><SearchIcon size={18} /><input type="search" aria-label="Поиск по истории" placeholder="Сумма, описание или имя" value={query}
        onChange={event => setQuery(event.target.value)} /></label>
      <div role="group" aria-label="Фильтр истории">
        {['Все', 'Поступления', 'Расходы', 'Документы', 'На проверке'].map(item => (
          <button type="button" key={item} aria-pressed={filter === item} onClick={() => setFilter(item)}>
            <span className="ledger-full">{item === 'Все' ? 'История' : item}</span>
            <span className="ledger-short">{{ Поступления: 'Приход', Документы: 'Чеки', 'На проверке': 'Проверка' }[item] ?? item}</span>
          </button>
        ))}
      </div>
      {!visible.length && <p role="status">{rows.length ? 'Нет операций по этим условиям' : 'Операций пока нет'}</p>}
      {visible.map((row, i) => (
        <React.Fragment key={row.id}>
          {(!i || moscowDateKey(visible[i - 1]!.date) !== moscowDateKey(row.date)) &&
            <h3>{row.date.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'short', year: 'numeric' })}</h3>}
          <button type="button" className="ledger-entry" onClick={() => onSectionChange(row.expense ? 'expenses' : 'movements', row.operation)}
            title={row.expense ? 'Открыть расход' : 'Открыть движение'}>
            {row.sign ? (
              <ArrowRightIcon size={18} style={{ transform: row.sign === '+' ? 'rotate(135deg)' : 'rotate(-45deg)' }} />
            ) : <span aria-hidden="true" className={accountabilityStyles.unposted}>·</span>}
            <span>
              <strong>{row.detail || row.category}</strong>
              <small>{[row.detail && row.category !== 'Без категории' && row.category,
                row.context !== row.detail && row.context, row.docs && 'С документами'].filter(Boolean).join(' · ')}</small>
            </span>
            <small data-draft={row.status === 'Черновик' || undefined}>{row.status}</small>
            <strong data-credit={(row.sign === '+' && !row.reversed) || undefined}>{row.sign}{row.amount}</strong>
            <ChevronRightIcon size={16} />
          </button>
        </React.Fragment>
      ))}
    </section>
  );
}
