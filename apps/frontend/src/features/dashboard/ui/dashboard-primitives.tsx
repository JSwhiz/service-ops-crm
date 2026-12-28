'use client';

import { CalendarIcon } from '@/shared/ui/icons/icons';
import { Select } from '@/shared/ui/searchable-select/select';
import { useAuth } from '@/shared/auth/use-auth';
import { UnreadRooms } from '@/shared/ui/app-shell/unread-rooms';
import { CreateNavigationLink } from '@/shared/create-navigation';
import Link from 'next/link';
import React from 'react';
import { Alert, Button, LoadingState, PageHeader, Stack } from '@/shared/ui/foundation';

import styles from './dashboard-primitives.module.css';

export type DashboardTone = 'neutral' | 'warning' | 'danger';

const snapshotLabel = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Moscow',
});

export function SignalFilter<T extends string>({ value, options, onSelect }: {
  value: T; options: { id: T; label: string; count: number }[]; onSelect: (id: T) => void;
}) {
  return <div className="ops-mobile-kind">
    <Select value={value} aria-label="Вид сигналов" onChange={event => {
      const match = options.find(item => item.id === event.target.value);
      if (match) onSelect(match.id);
    }}>
      {options.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
    </Select>
  </div>;
}

export function DashboardActions() {
  const { user } = useAuth();
  const caps = user?.capabilities;
  return <div className="ops-day-actions">
    {caps?.canViewOneTimeOrderCalendar && <Link href="/one-time-orders/calendar"><CalendarIcon size={16} /> Календарь</Link>}
    {caps?.canAccessTasks && caps.canCreateTask &&
      <CreateNavigationLink className="ui-button ui-button--primary" aria-label="Создать задачу" href="/tasks/new">＋ Задача</CreateNavigationLink>}
  </div>;
}

export function DashboardUnread() {
  const rooms = React.useContext(UnreadRooms);
  if (!rooms?.length) return null;
  return <section className="ops-unread">
    <h2><Link href="/chats">Непрочитанные <span>{rooms.reduce((sum, room) => sum + room.unreadCount, 0)}</span> ↗</Link></h2>
    {rooms.slice(0, 3).map(room => <Link key={room.id} href={`/chats?roomId=${encodeURIComponent(room.id)}`}>
      <span>{room.displayTitle}</span><strong>{room.unreadCount}</strong>
    </Link>)}
  </section>;
}

export function DashboardHeading({ title, scope, generatedAt, action }: {
  title: string; scope?: string; generatedAt: string; action?: React.ReactNode;
}): React.JSX.Element {
  if (title === 'Сегодня') {
    const parts = snapshotLabel.formatToParts(new Date(generatedAt));
    const part = (type: 'day' | 'month' | 'weekday') => parts.find(entry => entry.type === type)?.value;
    return <header className="ops-heading ops-day">
      <h1><time dateTime={generatedAt}><b>{part('day')}</b> {part('month')}</time></h1>
      <span>{scope ?? part('weekday')}</span>
      {action}
    </header>;
  }
  return <header className="ops-heading">
    <h1>{title}</h1>
    {scope && <span>{scope}</span>}
    <time dateTime={generatedAt}>{snapshotLabel.format(new Date(generatedAt))}</time>
  </header>;
}

export function DashboardLoadState({ loading, onRetry }: { loading: boolean; onRetry: () => void }): React.JSX.Element {
  return (
    <Stack>
      <PageHeader title="Рабочий стол" />
      {loading ? <LoadingState label="Загружаем сводку…" /> : (
        <Alert tone="warning" role="alert"
          action={<Button onClick={onRetry}>Повторить загрузку</Button>}>
          Сводка временно недоступна.
        </Alert>
      )}
    </Stack>
  );
}

export function DashboardPanel(props: {
  title: string;
  count?: number | null;
  actionHref?: string;
  actionLabel?: string;
  previewCount?: number;
  filter?: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  const { title, count, actionHref, actionLabel, children } = props;
  const [expanded, setExpanded] = React.useState(false);
  const remaining = Math.max(0, (props.previewCount ?? 0) - 3);
  const desktopRemaining = Math.max(0, (props.previewCount ?? 0) - 5);
  return (
    <section className={styles.panel} data-preview={remaining ? (expanded ? 'full' : 'short') : undefined}>
      <header className={styles.head}>
        <div className={styles.headTitle}>
          <h2>{title}</h2>
          {typeof count === 'number' ? <span className={styles.count}>{count}</span> : null}
        </div>
        {props.filter}
        {remaining > 0 && <button className={desktopRemaining ? 'ops-more ops-long ops-reveal' : 'ops-more ops-reveal'} type="button" aria-expanded={expanded}
          onClick={() => setExpanded(current => !current)}>{expanded ? 'Свернуть' : <><span>Ещё {remaining}</span><span>Ещё {desktopRemaining}</span></>}</button>}
        {actionHref && actionLabel ? <Link className={styles.headAction} href={actionHref}>{actionLabel}</Link> : null}
      </header>
      {children}
    </section>
  );
}

export function DashboardRows({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className={styles.rows}>{children}</div>;
}

export function DashboardBadge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: DashboardTone }): React.JSX.Element {
  return <span className={`${styles.badge} ${tone === 'danger' ? styles.danger : tone === 'warning' ? styles.warning : ''}`}>{children}</span>;
}

export function DashboardRow(props: {
  title: string;
  subtitle?: string | null;
  meta?: React.ReactNode;
  badge?: React.ReactNode;
  tone?: DashboardTone;
  onClick?: () => void;
  href?: string;
  className?: string;
}): React.JSX.Element {
  const { title, subtitle, meta, badge, tone = 'neutral', onClick, href, className = '' } = props;
  const content = (
    <>
      {badge ? <DashboardBadge tone={tone}>{badge}</DashboardBadge> : null}
      <span className={styles.copy}>
        <strong>{title}</strong>
        {subtitle ? <small>{subtitle}</small> : null}
      </span>
      {meta ? <span className={styles.meta}>{meta}</span> : null}
    </>
  );
  const classes = `${styles.row} ${className}`.trim();
  return href
    ? <Link href={href} className={classes}>{content}</Link>
    : <button type="button" className={classes} onClick={onClick}>{content}</button>;
}

export function DashboardEmpty({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className={styles.empty}>{children}</div>;
}

export function DashboardSummaryStrip({ label, children, className }: { label: string; children: React.ReactNode; className?: string }): React.JSX.Element {
  return <section className={className ? `${styles.summaryStrip} ${className}` : styles.summaryStrip}><div className={styles.summaryLabel}>{label}</div>{children}</section>;
}

export function DashboardMetric(props: { value: React.ReactNode; label: string; alert?: boolean; onClick?: () => void; href?: string }): React.JSX.Element {
  const { value, label, alert = false, onClick, href } = props;
  const content = <><strong>{value}</strong><span>{label}</span></>;
  const classes = `${styles.metric} ${alert ? styles.metricAlert : ''}`;
  return href ? <Link href={href} className={classes}>{content}</Link> : <button type="button" className={classes} onClick={onClick}>{content}</button>;
}

export function DashboardKpiGrid({ columns, children }: { columns: 2 | 3; children: React.ReactNode }): React.JSX.Element {
  return <div className={columns === 2 ? styles.kpiGrid2 : styles.kpiGrid3}>{children}</div>;
}

export function DashboardKpi(props: { value: React.ReactNode; label: string; meta?: string; onClick?: () => void; href?: string }): React.JSX.Element {
  const { value, label, meta, onClick, href } = props;
  const content = <><span>{label}</span><strong>{value}</strong>{meta ? <small>{meta}</small> : null}</>;
  return href ? <Link href={href} className={styles.kpi}>{content}</Link> : <button type="button" className={styles.kpi} onClick={onClick}>{content}</button>;
}
