'use client';

import { workspaceFinance } from '@/shared/config/workspace';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { ChevronLeftIcon, ChevronRightIcon, SearchIcon } from '@/shared/ui/icons/icons';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import React, { useEffect, useMemo, useState } from 'react';

import {
  getAccountabilityAccountByUserId,
  listAccountabilityAccounts,
} from '@/entities/accountability/api/accountability-client';
import type {
  AccountabilityAccountView,
  AccountabilityExpenseItem,
  AccountabilityFundingEntry,
} from '@/entities/accountability/model/accountability.types';
import { useAuth } from '@/shared/auth/use-auth';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { ApiError } from '@/shared/api/fetcher';
import {
  getAccountabilityExpenseStatusLabel,
  getAccountabilityFundingTypeLabel,
} from '@/shared/lib/accountability-presentation';
import { getUserDisplayName } from '@/shared/lib/display-name';

import styles from './queue.module.css';

type QueueView = 'submitted' | 'closing' | 'one_time_receipts';

type ExpenseRow = { account: AccountabilityAccountView; expense: AccountabilityExpenseItem };
type FundingRow = { account: AccountabilityAccountView; funding: AccountabilityFundingEntry };

function parseView(value: string | null): QueueView {
  if (value === 'closing' || value === 'one_time_receipts') return value;
  return 'submitted';
}

function formatMoney(value: number): string {
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: workspaceFinance ? 2 : 0 }).format(value)} ₽`;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

function QueueEntry({ owner, label, date, status, amount, href, action }: {
  owner: string; label: string; date: string; status: string; amount: string; href: string; action: string;
}): React.JSX.Element {
  return (
    <article>
      <Link href={href} className="ledger-entry" title={action}>
        <UserAvatar fullName={owner} size="small" variant="soft" decorative />
        <span><strong>{label}</strong><small>{owner}{date && ' · ' + date}</small></span>
        <small>{status}</small>
        <strong>{amount}</strong>
        <ChevronRightIcon size={16} />
        <span className={styles.destination}>{action}</span>
      </Link>
    </article>
  );
}

export default function AccountabilityQueuePage(): React.JSX.Element {
  const { user } = useAuth();
  const accessRevision = useAccessRevision();
  const searchParams = useSearchParams();
  const view = parseView(searchParams.get('view'));
  const canDiscover = user?.capabilities?.canDiscoverAccountabilityReview ?? false;
  const [query, setQuery] = useState('');
  const [accounts, setAccounts] = useState<AccountabilityAccountView[]>([]);
  const [accountsRevision, setAccountsRevision] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canDiscover) {
      setLoading(false);
      setAccounts([]);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setAccounts([]);

    // The directory and each detail are independently authorized by the API;
    // no role or global self-review flag grants visibility to foreign accounts.
    void listAccountabilityAccounts()
      .then((items) => cancelled ? [] : Promise.all(items.map((item) => getAccountabilityAccountByUserId(item.user.id))))
      .then((details) => {
        if (!cancelled) {
          setAccounts(details);
          setAccountsRevision(accessRevision);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setAccounts([]);
          setError(loadError instanceof ApiError && loadError.statusCode === 403
            ? 'У вас нет права просмотра этой финансовой очереди.'
            : loadError instanceof Error ? loadError.message : 'Не удалось загрузить финансовую очередь.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canDiscover, accessRevision]);

  const submitted = useMemo<ExpenseRow[]>(
    () => (accountsRevision === accessRevision ? accounts : []).flatMap((account) => account.expenses
      .filter((expense) => expense.status === 'submitted')
      .map((expense) => ({ account, expense }))),
    [accounts, accountsRevision, accessRevision],
  );

  const closing = useMemo(
    () => (accountsRevision === accessRevision ? accounts : [])
      .filter((account) => account.account.status === 'closing_requested')
      .map((account) => ({
        account,
        closure: account.closures.find((item) => item.status === 'requested') ?? account.closures[0] ?? null,
      })),
    [accounts, accountsRevision, accessRevision],
  );

  const receipts = useMemo<FundingRow[]>(
    () => (accountsRevision === accessRevision ? accounts : []).flatMap((account) => account.fundings
      .filter((funding) => funding.fundingType === 'one_time_order_receipt' && funding.entryDirection === 'credit')
      .map((funding) => ({ account, funding })))
      .sort((a, b) => b.funding.issuedAt.localeCompare(a.funding.issuedAt)),
    [accounts, accountsRevision, accessRevision],
  );

  const title = view === 'closing'
    ? 'Закрытие подотчёта'
    : view === 'one_time_receipts'
      ? 'Приход по разовым заказам'
      : 'Расходы на проверке';

  const accountHref = (userId: string) => {
    if (!workspaceFinance) return '/accountability';
    const accountSection = view === 'closing' ? 'reconciliation' : view === 'one_time_receipts' ? 'movements' : 'expenses';
    return '/accountability?' + new URLSearchParams({ section: 'accounts', accountSection, owner: userId });
  };

  const total = view === 'closing' ? closing.length : view === 'one_time_receipts' ? receipts.length : submitted.length;
  const amount = view === 'one_time_receipts'
    ? receipts.reduce((sum, item) => sum + Number(item.funding.amount), 0)
    : view === 'submitted'
      ? submitted.reduce((sum, item) => sum + Number(item.expense.amount), 0)
      : null;

  const needle = query.trim().toLocaleLowerCase('ru').replace(/\s/g, '');
  const matches = (...fields: Array<string | null | undefined>): boolean =>
    !needle || fields.some(field => field?.toLocaleLowerCase('ru').replace(/\s/g, '').includes(needle));
  const visibleExpenses = submitted.filter(({ account, expense }) =>
    matches(getUserDisplayName(account.account.user), expense.description, formatMoney(expense.amount)));
  const visibleClosing = closing.filter(({ account }) =>
    matches(getUserDisplayName(account.account.user), formatMoney(account.summary.currentBalance)));
  const visibleReceipts = receipts.filter(({ account, funding }) =>
    matches(getUserDisplayName(account.account.user), funding.comment, formatMoney(Number(funding.amount))));
  const found = view === 'closing' ? visibleClosing.length
    : view === 'one_time_receipts' ? visibleReceipts.length : visibleExpenses.length;
  const summaryUnavailable = loading || Boolean(error) || accountsRevision !== accessRevision;

  if (!canDiscover) {
    return <div className={styles.notice}>{error ?? 'У вас нет права просмотра финансовой очереди.'}</div>;
  }

  return (
    <div className={styles.root} data-ledger-queue={workspaceFinance || undefined}>
      <header className={styles.header}>
        {workspaceFinance && <Link className={styles.returnLink} href="/accountability" aria-label="Счета" title="К счетам">
          <ChevronLeftIcon size={20} />
        </Link>}
        <h1>{workspaceFinance ? 'На проверке' : title}</h1>
        {!workspaceFinance && <div className={styles.actions}>
          <span className={styles.filterChip}>{title}<Link href="/accountability" aria-label="Снять фильтр">×</Link></span>
          <Link className={styles.secondaryAction} href="/accountability">Весь подотчёт</Link>
        </div>}
      </header>

      {workspaceFinance && <>
        <label className="ledger-search"><SearchIcon size={18} />
          <input type="search" aria-label="Поиск по очереди" placeholder="Сумма, описание или пользователь"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <nav aria-label="Вид финансовой очереди">
          {([['submitted', 'Расходы'], ['closing', 'Сверки'], ['one_time_receipts', 'Поступления по заказам']] as const).map(([id, label]) => (
            <Link key={id} href={'/accountability/queue?view=' + id} aria-current={view === id ? 'page' : undefined}
              onClick={() => setQuery('')}>{label}</Link>
          ))}
        </nav>
      </>}
      <section data-queue-summary={workspaceFinance || undefined} className={styles.summary}>
        <div role="status">
          <span>{needle ? 'Найдено' : 'Записей'}</span>
          <strong>{summaryUnavailable ? '—' : needle ? `${found} из ${total}` : total}</strong>
        </div>
        {amount !== null && (
          <div>
            <span>{needle ? 'Вся очередь' : 'Сумма'}</span>
            <strong>{summaryUnavailable ? '—' : formatMoney(amount)}</strong>
          </div>
        )}
      </section>

      {error ? <div className={styles.notice}>{error}</div> : null}
      {loading ? <div className={styles.empty}>Загружаем выборку…</div> : null}

      {!loading && !error && view === 'submitted' ? (
        <div className={styles.list}>
          {visibleExpenses.length === 0 && needle ? <div className={styles.empty}>Нет совпадений</div> : visibleExpenses.length === 0 ? <div className={styles.empty}>Расходов на проверке нет.</div> : visibleExpenses.map(({ account, expense }) => workspaceFinance ? (
            <QueueEntry key={expense.id} owner={getUserDisplayName(account.account.user)} label={expense.description}
              amount={formatMoney(expense.amount)} date={formatDate(expense.submittedAt ?? expense.createdAt)}
              status={getAccountabilityExpenseStatusLabel(expense.status)}
              href={accountHref(account.account.user.id)} action="Открыть подотчёт" />
          ) : (
            <article className={styles.row} key={expense.id}>
              <div className={styles.rowMain}>
                <strong>{formatMoney(expense.amount)}</strong>
                <span>{expense.description}</span>
                <small>{getUserDisplayName(account.account.user)} · {formatDate(expense.submittedAt ?? expense.createdAt)}</small>
              </div>
              <div className={styles.rowMeta}>
                <span>{getAccountabilityExpenseStatusLabel(expense.status)}</span>
                <Link href={accountHref(account.account.user.id)}>Открыть подотчёт →</Link>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {!loading && !error && view === 'closing' ? (
        <div className={styles.list}>
          {visibleClosing.length === 0 && needle ? <div className={styles.empty}>Нет совпадений</div> : visibleClosing.length === 0 ? <div className={styles.empty}>Запросов на закрытие нет.</div> : visibleClosing.map(({ account, closure }) => workspaceFinance ? (
            <QueueEntry key={account.account.id ?? account.account.user.id} owner={getUserDisplayName(account.account.user)}
              label="Сверка остатка" amount={formatMoney(account.summary.currentBalance)}
              date={closure ? formatDate(closure.requestedAt) : ''} status="Ожидает решения"
              href={closure ? `/approvals?status=pending&sourceEntityType=accountability_closure&sourceEntityId=${closure.id}` : accountHref(account.account.user.id)}
              action={closure ? 'Открыть согласование' : 'Открыть подотчёт'} />
          ) : (
            <article className={styles.row} key={account.account.id ?? account.account.user.id}>
              <div className={styles.rowMain}>
                <strong>{getUserDisplayName(account.account.user)}</strong>
                <span>Текущий остаток: {formatMoney(account.summary.currentBalance)}</span>
                <small>{closure ? `Запрошено ${formatDate(closure.requestedAt)}` : 'Ожидает сверки'}</small>
              </div>
              <div className={styles.rowMeta}>
                <span>Ожидает решения</span>
                {closure ? (
                  <Link href={`/approvals?status=pending&sourceEntityType=accountability_closure&sourceEntityId=${closure.id}`}>
                    Открыть согласование →
                  </Link>
                ) : (
                  <Link href={accountHref(account.account.user.id)}>Открыть подотчёт →</Link>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {!loading && !error && view === 'one_time_receipts' ? (
        <div className={styles.list}>
          {visibleReceipts.length === 0 && needle ? <div className={styles.empty}>Нет совпадений</div> : visibleReceipts.length === 0 ? <div className={styles.empty}>Поступлений по разовым заказам нет.</div> : visibleReceipts.map(({ account, funding }) => workspaceFinance ? (
            <QueueEntry key={funding.id} owner={getUserDisplayName(account.account.user)}
              label={funding.comment || getAccountabilityFundingTypeLabel(funding.fundingType)}
              amount={'+' + formatMoney(Number(funding.amount))} date={formatDate(funding.issuedAt)}
              status={getAccountabilityFundingTypeLabel(funding.fundingType)}
              href={funding.oneTimeOrderId ? `/one-time-orders/${funding.oneTimeOrderId}` : accountHref(account.account.user.id)}
              action={funding.oneTimeOrderId ? 'Открыть заказ' : 'Открыть подотчёт'} />
          ) : (
            <article className={styles.row} key={funding.id}>
              <div className={styles.rowMain}>
                <strong>+{formatMoney(Number(funding.amount))}</strong>
                <span>{getAccountabilityFundingTypeLabel(funding.fundingType)}</span>
                <small>{getUserDisplayName(account.account.user)} · {formatDate(funding.issuedAt)}</small>
              </div>
              <div className={styles.rowMeta}>
                {funding.comment ? <span>{funding.comment}</span> : null}
                {funding.oneTimeOrderId ? <Link href={`/one-time-orders/${funding.oneTimeOrderId}`}>Открыть заказ →</Link> : <Link href={accountHref(account.account.user.id)}>Открыть подотчёт →</Link>}
              </div>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}
