'use client';

import Link from 'next/link';
import React, { useEffect, useState } from 'react';

import type { LeadershipDashboardResponse } from '@/entities/dashboard/model/dashboard.types';
import { formatOrderDeadline } from '@/entities/one-time-order/model/order-deadline';
import { getTaskById } from '@/entities/task/api/task-client';
import type { TaskItem } from '@/entities/task/model/task.types';
import { workspaceShell } from '@/shared/config/workspace';
import { useWorkspaceLayer } from '@/shared/ui/app-shell/use-workspace-layer';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { Drawer } from '@/shared/ui/overlays';

import styles from './leadership-preview-drawer.module.css';

type DashboardObject = LeadershipDashboardResponse['objects']['items'][number];
type DashboardOrder = Omit<LeadershipDashboardResponse['orders']['items'][number], 'deadlineAt' | 'isOverdue'> & {
  deadlineAt?: string | null;
};

export interface LeadershipSummaryPreview {
  eyebrow: string;
  title: string;
  subtitle?: string;
  destinations?: { id: string; href: string; label: string; detail: string }[];
  facts?: Array<{ label: string; value: string }>;
  href: string;
  actionLabel?: string;
  secondaryHref?: string;
  secondaryLabel?: string;
}

export type LeadershipPreviewTarget =
  | { kind: 'object'; item: DashboardObject }
  | { kind: 'task'; item: TaskItem }
  | { kind: 'task-signal'; item: { id: string; title: string; subtitle: string; meta: string } }
  | { kind: 'order'; item: DashboardOrder }
  | { kind: 'summary'; item: LeadershipSummaryPreview };

interface Props {
  target: LeadershipPreviewTarget | null;
  onClose: () => void;
}

function formatDate(value: string | null): string {
  if (!value) return 'Не указан';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date(value));
}

function issueLabel(value: DashboardObject['issues'][number]): string {
  return {
    no_responsible: 'Нет ответственного',
    no_employees: 'Нет сотрудников',
    attendance_missing: 'Нет отметки присутствия',
    daily_report_missing: 'Нет дневного отчёта',
  }[value];
}

function taskStatus(value: string): string {
  return {
    in_progress: 'В работе',
    awaiting_confirmation: 'Ждёт подтверждения',
    pending_auto_close: 'Ожидает автозакрытия',
    completed: 'Завершена',
  }[value] ?? value.replaceAll('_', ' ');
}

function orderStatus(value: string): string {
  return {
    new: 'Новый',
    planned: 'Запланирован',
    in_progress: 'В работе',
    active: 'Активен',
    completed: 'Завершён',
    cancelled: 'Отменён',
  }[value] ?? value.replaceAll('_', ' ');
}

function TaskFacts({ task }: { task: TaskItem }): React.JSX.Element {
  return (
    <>
      <div className={styles.fact}><span>Статус</span><strong>{taskStatus(task.status)}</strong></div>
      <div className={styles.fact}><span>Срок</span><strong>{formatDate(task.dueAt)}</strong></div>
      <div className={styles.fact}><span>Контекст</span><strong>{task.targetName || 'Без привязки'}</strong></div>
      <section className={styles.section}>
        <span className={styles.sectionLabel}>Исполнители</span>
        <p>{task.assignees.filter(item => item.isActive).map(item => item.fullName).join(', ') || 'Не назначены'}</p>
      </section>
    </>
  );
}

function TaskSignalFacts({ item }: { item: Extract<LeadershipPreviewTarget, { kind: 'task-signal' }>['item'] }): React.JSX.Element {
  const [detail, setDetail] = useState<TaskItem | 'error' | null>(null);
  useEffect(() => {
    let active = true;
    void getTaskById(item.id).then(task => {
      if (active) setDetail(task);
    }).catch(() => {
      if (active) setDetail('error');
    });
    return () => { active = false; };
  }, [item.id]);

  if (detail && detail !== 'error') return <TaskFacts task={detail} />;

  return (
    <>
      <div className={styles.fact}><span>Срок</span><strong>{item.meta}</strong></div>
      <div className={styles.fact}><span>Контекст</span><strong>{item.subtitle}</strong></div>
      <p className={styles.sectionLabel} role="status">{detail === 'error' ? 'Подробности задачи временно недоступны.' : 'Загружаем подробности задачи…'}</p>
    </>
  );
}

export function useDashboardPreview() {
  const layers = useWorkspaceLayer(useAccessRevision(), !workspaceShell);
  const [target, setTarget] = useState<LeadershipPreviewTarget | null>(null);
  const visible = !workspaceShell || layers.layer === 'dashboard-preview';
  function select(next: LeadershipPreviewTarget | null) {
    setTarget(next);
    if (!workspaceShell) return;
    if (next) layers.open('dashboard-preview');
    else layers.close();
  }
  return [visible ? target : null, select] as const;
}

export function LeadershipPreviewDrawer({ target, onClose }: Props): React.JSX.Element | null {
  if (!target) return null;

  const isTask = target.kind === 'task' || target.kind === 'task-signal';
  const fullHref = target.kind === 'object'
    ? `/objects/${target.item.id}`
    : isTask
      ? `/tasks/${target.item.id}`
      : target.kind === 'order'
        ? `/one-time-orders/${target.item.id}`
        : target.item.href;
  const title = target.kind === 'object' ? target.item.name : target.item.title;
  const eyebrow = target.kind === 'object'
    ? 'Объект'
    : isTask
      ? 'Задача'
      : target.kind === 'order'
        ? 'Разовый заказ'
        : target.item.eyebrow;

  return (
    <Drawer
      open
      className={styles.drawer}
      onOpenChange={open => { if (!open) onClose(); }}
      title={<><span className={styles.eyebrow}>{eyebrow}</span>{title}</>}
      description={target.kind === 'summary' ? target.item.subtitle : undefined}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) onClose();
      }}
      footer={
        <div className={styles.actions}>
          {target.kind === 'object' ? <Link replace={workspaceShell} className={styles.secondary} href="/objects">Все объекты</Link> : null}
          {isTask ? <Link replace={workspaceShell} className={styles.secondary} href="/tasks?mode=assigned&sortBy=dueAt&sortDirection=asc">Мои задачи</Link> : null}
          {target.kind === 'order' ? <Link replace={workspaceShell} className={styles.secondary} href="/one-time-orders/attention">Горящие заказы</Link> : null}
          {target.kind === 'summary' && target.item.secondaryHref ? <Link replace={workspaceShell} className={styles.secondary} href={target.item.secondaryHref}>{target.item.secondaryLabel ?? 'Открыть раздел'}</Link> : null}
          <Link replace={workspaceShell} className={styles.primary} href={fullHref}>{target.kind === 'summary' ? target.item.actionLabel ?? 'Открыть выборку →' : 'Открыть полностью →'}</Link>
        </div>
      }
    >
      {target.kind === 'object' ? (
        <>
          <div className={styles.fact}><span>Адрес</span><strong>{target.item.address || 'Не указан'}</strong></div>
          <div className={styles.fact}><span>Ответственный</span><strong>{target.item.responsible?.fullName ?? 'Не назначен'}</strong></div>
          <div className={styles.fact}><span>Сотрудники</span><strong>{target.item.employeeCount}</strong></div>
          <section className={styles.section}>
            <span className={styles.sectionLabel}>Состояние</span>
            {target.item.issues.length ? (
              <div className={styles.chips}>{target.item.issues.map((issue) => <span className={styles.warningChip} key={issue}>{issueLabel(issue)}</span>)}</div>
            ) : <p className={styles.ok}>Операционных проблем не обнаружено.</p>}
          </section>
        </>
      ) : target.kind === 'task' ? (
        <TaskFacts task={target.item} />
      ) : target.kind === 'task-signal' ? (
        <TaskSignalFacts item={target.item} key={target.item.id} />
      ) : target.kind === 'order' ? (
        <>
          <div className={styles.fact}><span>Статус</span><strong>{orderStatus(target.item.status)}</strong></div>
          <div className={styles.fact}><span>Дата исполнения</span><strong>{formatDate(target.item.executionStartDate)}</strong></div>
          {target.item.deadlineAt !== undefined ? (
            <div className={styles.fact}><span>Срок</span><strong>{target.item.deadlineAt ? formatOrderDeadline(target.item.deadlineAt) : 'Не указан'}</strong></div>
          ) : null}
          <div className={styles.fact}><span>Объект</span><strong>{target.item.linkedObject?.name ?? 'Без привязки'}</strong></div>
          <div className={styles.fact}><span>Адрес</span><strong>{target.item.executionAddress || 'Не указан'}</strong></div>
        </>
      ) : (
        <>
          {target.item.destinations?.map(row => (
            <Link replace={workspaceShell} key={row.id} href={row.href} className={styles.fact}>
              <span>{row.label}</span><strong>{row.detail} →</strong>
            </Link>
          ))}
          {(target.item.facts ?? []).map((fact) => (
            <div className={styles.fact} key={`${fact.label}-${fact.value}`}><span>{fact.label}</span><strong>{fact.value}</strong></div>
          ))}
        </>
      )}
    </Drawer>
  );
}
