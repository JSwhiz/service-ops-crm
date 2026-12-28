'use client';

import { workspaceOperations } from '@/shared/config/workspace';

import { getObjectDayHref } from '@/entities/object/lib/object-day-navigation';
import React, { useEffect, useState } from 'react';

import { getManagerDashboard } from '@/entities/dashboard/api/dashboard-client';
import type { ManagerDashboardResponse, ManagerIssue } from '@/entities/dashboard/model/dashboard.types';
import type { TaskItem } from '@/entities/task/model/task.types';
import { useAuth } from '@/shared/auth/use-auth';
import { getUserGreetingName } from '@/shared/lib/display-name';
import { moscowDateKey } from '@/shared/ui/date-picker/date-input';

import {
  SignalFilter,
  DashboardActions,
  DashboardUnread,
  DashboardHeading,
  DashboardEmpty,
  DashboardLoadState,
  DashboardMetric,
  DashboardPanel,
  DashboardRow,
  DashboardRows,
  DashboardSummaryStrip,
} from './dashboard-primitives';
import { LeadershipPreviewDrawer, useDashboardPreview } from './leadership-preview-drawer';
import styles from './operation-manager-dashboard.module.css';

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Moscow',
      hour: '2-digit',
      hour12: false,
    }).format(new Date()),
  );
  return hour < 6 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер';
}
function formatDate(value: string | null): string {
  if (!value) return 'Без срока';
  return new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: '2-digit', month: 'short' }).format(
    new Date(value),
  );
}
function taskTime(task: TaskItem, day: string): string {
  if (!task.dueAt) return 'Без срока';
  const date = new Date(task.dueAt);
  const label = moscowDateKey(date) === day ? 'Сегодня' : formatDate(task.dueAt);
  const clock = task.dueTimeSpecified
    ? ' · ' +
      date.toLocaleTimeString('ru-RU', {
        timeZone: 'Europe/Moscow',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';
  return label + clock;
}
function scopeLabel(mode: ManagerDashboardResponse['scope']['mode']): string {
  return {
    regular: 'Основные объекты',
    one_time: 'Разовые заказы',
    hybrid: 'Объекты и разовые',
    empty: 'Нет активных назначений',
  }[mode];
}
function issueLabel(issue: ManagerIssue): string {
  return {
    object_no_employees: 'нет сотрудников',
    object_attendance_missing: 'нет отметки',
    object_daily_report_missing: 'нет отчёта',
    order_no_employees: 'нет сотрудников',
    order_attendance_missing: 'нет отметки',
    order_daily_report_missing: 'нет отчёта',
  }[issue];
}
function issueBadge(issues: ManagerIssue[]) {
  const first = issues[0];
  if (!first) return undefined;
  if (!workspaceOperations) return issues.length;
  return issueLabel(first) + (issues.length > 1 ? ' +' + (issues.length - 1) : '');
}

function issueHref(issue: ManagerIssue, entityId?: string): string {
  if (issue.startsWith('order_')) {
    return entityId ? `/one-time-orders/${entityId}` : '/one-time-orders/attention';
  }
  if (!entityId) return `/objects?status=active&issue=${issue.replace('object_', '')}`;
  if (issue === 'object_attendance_missing') return getObjectDayHref(entityId, 'shifts');
  if (issue === 'object_daily_report_missing') return getObjectDayHref(entityId, 'report');
  return `/objects/${entityId}#team`;
}

export function ManagerDashboard(): React.JSX.Element {
  const { user } = useAuth();
  const userId = user?.id;
  const [data, setData] = useState<ManagerDashboardResponse | null>(null);
  const [scope, setScope] = useState<'all' | 'objects' | 'orders'>('all');
  const [kind, setKind] = useState<'all' | 'work' | 'task'>('all');
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [preview, setPreview] = useDashboardPreview();

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    void getManagerDashboard()
      .then((response) => {
        if (!cancelled) setData(response);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, loadAttempt]);

  if (!data) return <DashboardLoadState loading={loading} onRetry={() => setLoadAttempt((attempt) => attempt + 1)} />;

  const name = user ? getUserGreetingName(user) : '';
  const caps = user?.capabilities;
  const objectsAllowed = !workspaceOperations || caps?.canAccessObjects !== false;
  const ordersAllowed = !workspaceOperations || !!caps?.canAccessOneTimeOrders;
  const tasksAllowed = !workspaceOperations || caps?.canAccessTasks !== false;
  const hasRegular = objectsAllowed && (data.scope.mode === 'regular' || data.scope.mode === 'hybrid');
  const hasOrders = ordersAllowed && (data.scope.mode === 'one_time' || data.scope.mode === 'hybrid');
  const hybrid = workspaceOperations && hasRegular && hasOrders;
  const showRegular = hasRegular && (!hybrid || scope !== 'orders');
  const showOneTime = hasOrders && (!hybrid || scope !== 'objects');
  const available = workspaceOperations
    ? data.attention.items.filter((item) => {
        if (item.kind === 'task') return tasksAllowed && (!hybrid || scope === 'all');
        return item.issueCode?.startsWith('order_')
          ? ordersAllowed && (!hybrid || showOneTime)
          : objectsAllowed && (!hybrid || showRegular);
      })
    : data.attention.items;
  const workCount = available.filter((item) => item.kind !== 'task').length;
  const mixed = workspaceOperations && workCount > 0 && workCount < available.length;
  const attention =
    !mixed || kind === 'all'
      ? available
      : available.filter((item) => (kind === 'task' ? item.kind === 'task' : item.kind !== 'task'));
  const categories = [
    { id: 'all', label: 'Все', count: available.length },
    { id: 'work', label: 'Операции', count: workCount },
    { id: 'task', label: 'Задачи', count: available.length - workCount },
  ] as const;
  const attentionTotal = attention.length === data.attention.items.length ? data.attention.total : attention.length;
  const highlighted = new Set(attention.filter((item) => item.kind === 'task').map((item) => item.taskId));
  const remainingTasks = workspaceOperations
    ? data.tasks.items.filter((task) => !highlighted.has(task.id))
    : data.tasks.items;
  const today = moscowDateKey(new Date(data.generatedAt));
  const assignedOrders = new URLSearchParams(userId ? { managerUserId: userId } : {}).toString();
  const orderFilters = assignedOrders ? `${assignedOrders}&` : '';
  const todayOrdersHref = `/one-time-orders?${orderFilters}activeOn=${today}`;
  const ordersWithoutAttendanceHref = `/one-time-orders?${orderFilters}withoutAttendanceOn=${today}`;
  const missingReports = available.filter((item) => item.issueCode?.endsWith('_daily_report_missing'));
  const onlyOrders = showOneTime && !showRegular;
  const missingAttendance =
    (!workspaceOperations || showRegular ? data.today.regularAttendanceMissing : 0) +
    (!workspaceOperations || showOneTime ? data.today.oneTimeAttendanceMissing : 0);

  const summary = (
    <DashboardSummaryStrip label="Сегодня" className={styles.managerSummary}>
      {objectsAllowed && (!workspaceOperations || showRegular) && (
        <DashboardMetric
          value={data?.today.regularObjects ?? '—'}
          label={workspaceOperations ? 'Объекты' : 'моих объектов'}
          href="/objects?status=active"
        />
      )}
      {workspaceOperations && showRegular && (
        <DashboardMetric
          value={data.today.employeesOnRegularObjects}
          label="На объектах"
          onClick={() =>
            setPreview({
              kind: 'summary',
              item: {
                eyebrow: 'Назначения',
                title: 'Сотрудники с назначением',
                subtitle: 'Уникальные сотрудники на основных объектах. Фактический выход отмечается отдельно.',
                href: '/objects?status=active',
                actionLabel: 'К объектам →',
              },
            })
          }
        />
      )}
      {ordersAllowed && (!workspaceOperations || showOneTime) && (
        <DashboardMetric
          value={data.today.oneTimeOrders}
          label={workspaceOperations ? 'Разовых сегодня' : 'разовых сегодня'}
          href={todayOrdersHref}
        />
      )}
      {(!workspaceOperations || showRegular || showOneTime) && (
        <DashboardMetric
          value={missingAttendance}
          label="Без отметки"
          alert={missingAttendance > 0}
          onClick={() =>
            setPreview({
              kind: 'summary',
              item: {
                eyebrow: 'Сегодня',
                title: 'Нет отметки присутствия',
                facts: [
                  ...(showRegular
                    ? [{ label: 'Основные объекты', value: String(data.today.regularAttendanceMissing) }]
                    : []),
                  ...(showOneTime
                    ? [{ label: 'Разовые заказы', value: String(data.today.oneTimeAttendanceMissing) }]
                    : []),
                ],
                href: onlyOrders ? ordersWithoutAttendanceHref : '/objects?status=active&issue=attendance_missing',
                actionLabel: onlyOrders ? 'Открыть заказы →' : 'Открыть объекты →',
                secondaryHref: showRegular && showOneTime ? ordersWithoutAttendanceHref : undefined,
                secondaryLabel: 'Разовые заказы без отметки',
              },
            })
          }
        />
      )}
      {workspaceOperations && missingReports.length > 0 && (
        <DashboardMetric
          label="Без отчёта"
          value={missingReports.length}
          onClick={() =>
            setPreview({
              kind: 'summary',
              item: {
                eyebrow: 'Сегодня',
                title: 'Без дневного отчёта',
                destinations: missingReports.map((item) => ({
                  id: item.id,
                  label: item.subtitle,
                  detail: item.meta,
                  href: issueHref(item.issueCode!, item.entityId),
                })),
                href: issueHref(missingReports[0]!.issueCode!, missingReports[0]!.entityId),
                actionLabel: 'Открыть первый →',
              },
            })
          }
        />
      )}
      {tasksAllowed && (
        <DashboardMetric
          value={data?.today.myTasksToday ?? '—'}
          label="Задачи на сегодня"
          href={`/tasks?mode=assigned&openDueOn=${today}&sortBy=dueAt&sortDirection=asc`}
        />
      )}
    </DashboardSummaryStrip>
  );
  const queue = (
    <DashboardPanel
      key={scope + kind}
      title="Требует внимания"
      previewCount={workspaceOperations ? attention.length : undefined}
      count={attentionTotal}
      filter={mixed && <SignalFilter value={kind} options={[...categories]} onSelect={setKind} />}
    >
      {mixed && (
        <div className="ops-scopes ops-signal-kinds" role="group" aria-label="Виды сигналов">
          {categories.map(({ id, label, count }) => (
            <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}>
              {label} {count}
            </button>
          ))}
        </div>
      )}
      <DashboardRows>
        {loading ? (
          <DashboardEmpty>Загружаем сигналы…</DashboardEmpty>
        ) : attention.length === 0 ? (
          <DashboardEmpty>
            <strong>Нет срочных вопросов</strong>
          </DashboardEmpty>
        ) : (
          attention.map((item) => (
            <DashboardRow
              key={item.id}
              badge={workspaceOperations && item.kind !== 'task' ? undefined : item.badge}
              tone={item.tone}
              title={
                workspaceOperations && item.issueCode === 'order_attendance_missing'
                  ? 'Нет отметки на выезде'
                  : item.title
              }
              subtitle={item.subtitle}
              meta={workspaceOperations && !hybrid && item.kind !== 'task' ? undefined : item.meta}
              href={
                item.entityId &&
                (item.issueCode === 'object_attendance_missing' || item.issueCode === 'object_daily_report_missing')
                  ? issueHref(item.issueCode, item.entityId)
                  : undefined
              }
              onClick={() => {
                if (item.kind === 'task' && item.taskId) {
                  const task = data?.tasks.items.find((candidate) => candidate.id === item.taskId);
                  if (task) {
                    setPreview({ kind: 'task', item: task });
                    return;
                  }
                  if (workspaceOperations) {
                    setPreview({
                      kind: 'task-signal',
                      item: { id: item.taskId, title: item.title, subtitle: item.subtitle, meta: item.meta },
                    });
                    return;
                  }
                }
                setPreview({
                  kind: 'summary',
                  item: {
                    eyebrow: item.issueCode?.startsWith('order_') ? 'Разовый заказ' : 'Объект',
                    title: item.title,
                    subtitle: item.subtitle,
                    facts: [{ label: 'Состояние', value: item.meta }],
                    href: item.issueCode ? issueHref(item.issueCode, item.entityId) : '/tasks',
                    actionLabel:
                      item.issueCode === 'object_attendance_missing'
                        ? 'К сменам →'
                        : item.issueCode === 'object_daily_report_missing'
                          ? 'К отчёту →'
                          : 'Открыть →',
                  },
                });
              }}
            />
          ))
        )}
      </DashboardRows>
    </DashboardPanel>
  );
  const objects = showRegular ? (
    <DashboardPanel
      title="Мои объекты"
      count={data?.objects.total ?? 0}
      actionHref="/objects?status=active"
      actionLabel="Все →"
    >
      <DashboardRows>
        {(data?.objects.items ?? []).length === 0 && !loading ? (
          <DashboardEmpty>Нет активных назначенных объектов.</DashboardEmpty>
        ) : (
          (data?.objects.items ?? []).map((item) => (
            <DashboardRow
              key={item.id}
              title={item.name}
              subtitle={item.address}
              meta={`${item.employeeCount} чел.`}
              badge={issueBadge(item.issues)}
              tone={item.issues.length ? 'warning' : 'neutral'}
              onClick={() =>
                setPreview({
                  kind: 'summary',
                  item: {
                    eyebrow: 'Объект',
                    title: item.name,
                    subtitle: item.address,
                    facts: [
                      { label: 'Сотрудники', value: String(item.employeeCount) },
                      {
                        label: 'Состояние',
                        value: item.issues.length ? item.issues.map(issueLabel).join(', ') : 'Без операционных проблем',
                      },
                    ],
                    href: `/objects/${item.id}`,
                    actionLabel: 'Открыть полностью →',
                  },
                })
              }
            />
          ))
        )}
      </DashboardRows>
    </DashboardPanel>
  ) : null;
  const orders = showOneTime ? (
    <DashboardPanel
      title="Мои разовые заказы"
      count={data?.orders.total ?? 0}
      actionHref="/one-time-orders/attention"
      actionLabel={workspaceOperations ? 'Горящие →' : 'Все →'}
    >
      <DashboardRows>
        {(data?.orders.items ?? []).length === 0 && !loading ? (
          <DashboardEmpty>Нет активных разовых заказов.</DashboardEmpty>
        ) : (
          (data?.orders.items ?? []).map((order) => (
            <DashboardRow
              key={order.id}
              title={order.title}
              subtitle={order.executionAddress}
              meta={formatDate(order.executionStartDate)}
              badge={issueBadge(order.issues)}
              tone={order.issues.length ? 'warning' : 'neutral'}
              onClick={() =>
                setPreview({
                  kind: 'summary',
                  item: {
                    eyebrow: 'Разовый заказ',
                    title: order.title,
                    subtitle: order.executionAddress,
                    facts: [
                      { label: 'Сотрудники', value: String(order.employeeCount) },
                      {
                        label: 'Состояние',
                        value: order.issues.length
                          ? order.issues.map(issueLabel).join(', ')
                          : 'Без операционных проблем',
                      },
                    ],
                    href: `/one-time-orders/${order.id}`,
                    secondaryHref: `/one-time-orders/${order.id}/workforce`,
                    secondaryLabel: 'Сотрудники и табель',
                    actionLabel: 'Открыть заказ →',
                  },
                })
              }
            />
          ))
        )}
      </DashboardRows>
    </DashboardPanel>
  ) : null;
  const tasks = tasksAllowed && (
    <DashboardPanel
      title={workspaceOperations ? 'Следующие задачи' : 'Мои задачи'}
      count={workspaceOperations ? remainingTasks.length : data.tasks.totalRelevant}
      actionHref="/tasks?mode=assigned&sortBy=dueAt&sortDirection=asc"
      actionLabel="В реестр →"
    >
      <DashboardRows>
        {remainingTasks.length === 0 && !loading ? (
          <DashboardEmpty>
            {data.tasks.items.length ? 'Задачи показаны в разделе «Требует внимания».' : 'Ближайших задач нет.'}
          </DashboardEmpty>
        ) : (
          remainingTasks.map((task) => (
            <DashboardRow
              key={task.id}
              badge={workspaceOperations && task.myAssignment ? undefined : task.myAssignment ? 'Моя' : 'Контур'}
              tone={task.isOverdue ? 'danger' : 'neutral'}
              title={task.title}
              subtitle={task.targetName || undefined}
              meta={taskTime(task, today)}
              onClick={() => setPreview({ kind: 'task', item: task })}
            />
          ))
        )}
      </DashboardRows>
    </DashboardPanel>
  );
  const stock = (!workspaceOperations || caps?.canAccessInventory || caps?.canAccessEquipment) && (
    <DashboardPanel
      title="Склад"
      actionHref={workspaceOperations && !caps?.canAccessInventory ? '/equipment' : '/inventory'}
      actionLabel="Открыть →"
    >
      <DashboardRows>
        {(!workspaceOperations || caps?.canAccessInventory) && (
          <DashboardRow
            title="Расходники"
            subtitle="Каталог и текущие остатки доступны для просмотра"
            meta="Просмотр"
            href="/inventory"
          />
        )}
        {(!workspaceOperations || caps?.canAccessEquipment) && (
          <DashboardRow
            title="Оборудование"
            subtitle="Свободное можно назначить только на доступные объекты и заказы"
            meta="По назначению"
            href="/equipment"
          />
        )}
      </DashboardRows>
    </DashboardPanel>
  );

  return (
    <>
      {workspaceOperations ? (
        <div data-ops="dashboard" className="ops-manager">
          <DashboardHeading title="Сегодня" generatedAt={data.generatedAt} action={<DashboardActions />} />
          {hybrid && (
            <div className="ops-scopes" role="group" aria-label="Тип работы">
              {(
                [
                  ['all', 'Всё'],
                  ['objects', 'Объекты'],
                  ['orders', 'Разовые'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={scope === id}
                  onClick={() => {
                    setScope(id);
                    setKind('all');
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="ops-manager-top">
            <div>
              {queue}
              {summary}
            </div>
            <div className="ops-agenda">
              {tasks}
              <DashboardUnread />
            </div>
          </div>
          <div className="ops-manager-sites">
            {objects}
            {orders}
          </div>
          {stock}
        </div>
      ) : (
        <div className={`${styles.root} ${styles.manager}`}>
          <section className={styles.intro}>
            <div>
              <h1>
                {greeting()}
                {name ? `, ${name}` : ''}
              </h1>
              <p>
                {loading
                  ? 'Обновляем рабочую сводку…'
                  : data
                    ? `${scopeLabel(data.scope.mode)} · ${data.attention.total ? `${data.attention.total} сигналов требуют внимания` : 'срочных вопросов нет'}`
                    : 'Рабочая сводка'}
              </p>
            </div>
            <span className={`${styles.health} ${data?.attention.total ? styles.healthAttention : ''}`}>
              <i />
              {loading ? 'Обновление' : data?.attention.total ? 'Есть приоритеты' : 'Спокойный контур'}
            </span>
          </section>
          {summary}
          <div className={styles.grid}>
            <div className={styles.column}>
              <div className={styles.wide}>{queue}</div>
              {objects}
            </div>
            <div className={styles.column}>
              {orders}
              {tasks}
              {stock}
            </div>
          </div>
        </div>
      )}
      <LeadershipPreviewDrawer target={preview} onClose={() => setPreview(null)} />
    </>
  );
}
