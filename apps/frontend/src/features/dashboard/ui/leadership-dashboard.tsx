'use client';

import { moscowDateKey } from '@/shared/ui/date-picker/date-input';
import { workspaceOperations } from '@/shared/config/workspace';

import Link from 'next/link';
import React, { useEffect, useState, useSyncExternalStore } from 'react';

import { getLeadershipDashboard } from '@/entities/dashboard/api/dashboard-client';
import type {
  LeadershipAttentionItem,
  LeadershipDashboardResponse,
  LeadershipObjectIssue,
} from '@/entities/dashboard/model/dashboard.types';
import { formatOrderDeadline } from '@/entities/one-time-order/model/order-deadline';
import type { TaskItem } from '@/entities/task/model/task.types';
import { useAuth } from '@/shared/auth/use-auth';
import { getApprovalTypeLabel } from '@/shared/lib/approval-presentation';
import { getInventoryMovementTypeLabel } from '@/shared/lib/inventory-presentation';

import { getMyAccountability } from '@/entities/accountability/api/accountability-client';
import { SignalFilter, DashboardActions, DashboardUnread, DashboardHeading, DashboardLoadState } from './dashboard-primitives';
import interactionStyles from './leadership-dashboard-interactions.module.css';
import styles from './leadership-dashboard.module.css';
import {
  LeadershipPreviewDrawer,
  useDashboardPreview, type LeadershipPreviewTarget,
  type LeadershipSummaryPreview,
} from './leadership-preview-drawer';
import { Alert, Button } from '@/shared/ui/foundation';

const groups = {
  all: 'Все', operations: 'Операции', task: 'Задачи', approval: 'Решения',
} as const;
type AttentionGroup = keyof typeof groups;
function inGroup(item: LeadershipAttentionItem, group: AttentionGroup) {
  return group === 'all' || (group === 'operations'
    ? item.kind === 'object_issue' || item.kind === 'overdue_orders'
    : group === item.kind);
}

const PREVIEW_LIMIT = 5;
const MOBILE_ATTENTION_PREVIEW_LIMIT = 3;
const MOBILE_ATTENTION_QUERY = '(max-width: 760px)';
const DESKTOP_OVERVIEW_QUERY = workspaceOperations ? '(min-width: 1001px)' : '(min-width: 1200px)';
const moscowClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Moscow',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function subscribeToDesktopOverview(onChange: () => void): () => void {
  const media = window.matchMedia(DESKTOP_OVERVIEW_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function getDesktopOverviewSnapshot(): boolean {
  return window.matchMedia(DESKTOP_OVERVIEW_QUERY).matches;
}

function getDesktopOverviewServerSnapshot(): boolean {
  return false;
}

function attentionPresentation(item: LeadershipAttentionItem): { title: string; subtitle: string } {
  if (item.kind !== 'approval') return item;
  const title = item.title === 'Inventory exception'
    ? getApprovalTypeLabel('inventory_exception_confirmation') : item.title;
  const [movement, ...details] = item.subtitle.split(' · ');
  return { title, subtitle: [getInventoryMovementTypeLabel(movement ?? ''), ...details].join(' · ') };
}

function moscowSnapshot(iso: string): { date: string; minutes: number } {
  const parts = moscowClock.formatToParts(new Date(iso));
  const get = (type: string): string => parts.find((item) => item.type === type)?.value ?? '0';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function formatDate(value: string | null): string {
  if (!value) return 'Без срока';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', day: '2-digit', month: 'short', year: 'numeric',
  }).format(new Date(value));
}

function taskTime(task: TaskItem, today: string): string {
  if (!task.dueAt) return 'Без срока';
  if (moscowDateKey(new Date(task.dueAt)) === today) return 'Сегодня';
  return formatDate(task.dueAt);
}

function orderStatus(value: string): string {
  return ({
    in_progress: 'В работе', active: 'Активен', planned: 'Запланирован', new: 'Новый', draft: 'Черновик',
  } as Record<string, string>)[value] ?? value.replaceAll('_', ' ');
}

function issueLabel(issue: LeadershipObjectIssue): string {
  return {
    no_responsible: 'нет ответственного',
    no_employees: 'нет сотрудников',
    attendance_missing: 'нет отметки',
    daily_report_missing: 'нет отчёта',
  }[issue];
}

function attentionHref(item: LeadershipAttentionItem): string {
  if (item.kind === 'approval' && item.approval) {
    const params = new URLSearchParams({
      status: 'pending',
      sourceEntityType: item.approval.sourceEntityType,
      sourceEntityId: item.approval.sourceEntityId,
    });
    return `/approvals?${params.toString()}`;
  }
  if (item.kind === 'object_issue' && item.objectIssueCode) {
    return `/objects?status=active&issue=${item.objectIssueCode}`;
  }
  return '/dashboard';
}

function summaryPreview(params: LeadershipSummaryPreview): LeadershipPreviewTarget {
  return { kind: 'summary', item: params };
}

function LeadershipAccountability({ money }: { money: LeadershipDashboardResponse['money'] }): React.JSX.Element {
  const { user } = useAuth();
  const canRead = workspaceOperations && user?.capabilities?.canAccessAccountability && (user.capabilities.canViewOwnAccountability || user.capabilities.canRecordExternalReceipt);
  const [balance, setBalance] = useState<number | 'empty' | 'error'>();
  useEffect(() => {
    if (!canRead) return;
    let active = true;
    void getMyAccountability().then(view => {
      if (active) setBalance(view.account.user.id !== user?.id ? 'error' : view.account.id ? view.summary.currentBalance : 'empty');
    }).catch(() => { if (active) setBalance('error'); });
    return () => { active = false; };
  }, [canRead, user?.id]);
  const rows = [
    { label: 'Расходы на проверке', count: money.submittedExpenses, view: 'submitted' },
    { label: 'Запросы на закрытие', count: money.closingRequestedAccounts, view: 'closing' },
  ];

  return (
    <section className={styles.accountabilityPanel} aria-labelledby="leadership-accountability">
      <header className={`${styles.head} ${styles.accountabilityHead}`}>
        <h2 id="leadership-accountability">Подотчёт</h2>
        <Link className={styles.compactLink} href="/accountability">Весь подотчёт →</Link>
      </header>
      {canRead && <Link className="ops-balance" data-amount={typeof balance === 'number'} href="/accountability?section=mine">
        <span>Мой остаток</span><strong>{typeof balance === 'number' ? balance.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ₽'
          : balance === 'empty' ? 'Счёт не открыт' : balance === 'error' ? 'Недоступен' : '…'}</strong>
      </Link>}
      {rows.some(row => row.count > 0) ? (
        <div className={styles.rows}>
          {rows.map(row => (
            <Link className={styles.accountabilityRow} key={row.view} href={`/accountability/queue?view=${row.view}`}>
              <span>{row.label}</span><strong>{row.count}</strong>
            </Link>
          ))}
        </div>
      ) : <p className={styles.accountabilityEmpty}>Нет расходов на проверке и запросов на закрытие.</p>}
      <footer className={styles.accountabilityDetails}>
        <Link className={styles.compactLink} href="/accountability/queue?view=one_time_receipts">Поступления по разовым заказам · {money.oneTimeOrderReceipts.count} →</Link>
      </footer>
    </section>
  );
}

export function LeadershipDashboard(): React.JSX.Element {
  const { user } = useAuth();
  const userId = user?.id;
  const showDesktopOverview = useSyncExternalStore(
    subscribeToDesktopOverview, getDesktopOverviewSnapshot, getDesktopOverviewServerSnapshot,
  );
  const [data, setData] = useState<LeadershipDashboardResponse | null>(null);
  const [expandedData, setExpandedData] = useState<LeadershipDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [expansionFailed, setExpansionFailed] = useState(false);
  const [expandedAttention, setExpandedAttention] = useState<{ revealFrom: number | null } | null>(null);
  const [group, setGroup] = useState<AttentionGroup>('all');
  const [tasksExpanded, setTasksExpanded] = useState(false);
  const [previewTarget, setPreviewTarget] = useDashboardPreview();
  const attentionExpanded = expandedAttention !== null;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    setLoading(true);
    setExpansionFailed(false);
    setExpandedData(null);
    setGroup('all');
    setExpandedAttention(null);
    setTasksExpanded(false);

    void getLeadershipDashboard()
      .then((response) => {
        if (!cancelled) setData(response);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [userId, loadAttempt]);

  const ensureExpanded = async (): Promise<LeadershipDashboardResponse | null> => {
    if (expandedData) return expandedData;
    setExpansionFailed(false);
    try {
      const response = await getLeadershipDashboard(true);
      setExpandedData(response);
      return response;
    } catch {
      setExpansionFailed(true);
      return null;
    }
  };

  const toggleAttention = async (animate: boolean): Promise<void> => {
    if (attentionExpanded) {
      setExpandedAttention(null);
      return;
    }
    if ((data && data.attention.total <= PREVIEW_LIMIT) || await ensureExpanded()) {
      const previewLimit = window.matchMedia(MOBILE_ATTENTION_QUERY).matches
        ? MOBILE_ATTENTION_PREVIEW_LIMIT
        : PREVIEW_LIMIT;
      setExpandedAttention({ revealFrom: animate ? previewLimit : null });
    }
  };

  const toggleTasks = async (): Promise<void> => {
    if (tasksExpanded) {
      setTasksExpanded(false);
      return;
    }
    if (await ensureExpanded()) setTasksExpanded(true);
  };

  const source = expandedData ?? data;
  if (!source) return <DashboardLoadState loading={loading} onRetry={() => setLoadAttempt(attempt => attempt + 1)} />;

  // Only count categories when the complete authorized queue is available.
  const queue = source.attention.items;
  const filters = workspaceOperations && queue.length === source.attention.total
    ? (Object.keys(groups) as AttentionGroup[]).map(id => ({
      id, count: queue.filter(item => inGroup(item, id)).length,
    })).filter(entry => entry.count > 0) : [];
  const selected = filters.length > 2 && filters.some(entry => entry.id === group) ? group : 'all';
  const filtered = selected === 'all' ? queue : queue.filter(item => inGroup(item, selected));
  const attentionItems = attentionExpanded ? filtered : filtered.slice(0, PREVIEW_LIMIT);
  const taskItems = tasksExpanded ? source.tasks.items : source.tasks.items.slice(0, PREVIEW_LIMIT);
  const attentionTotal = selected === 'all' ? source.attention.total : filtered.length;
  const taskTotal = source.tasks.totalRelevant;
  const snapshot = moscowSnapshot(source.generatedAt);
  const attendanceDue = snapshot.minutes >= 8 * 60 + 30;
  const today = source.today;
  const todayMetrics: Array<LeadershipSummaryPreview & { label: string; value: number | '—'; alert?: boolean }> = [
    {
      eyebrow: 'Сегодня', title: 'Активные объекты', label: 'Активные объекты', value: today.activeObjects,
      facts: [{ label: 'Объектов', value: String(today.activeObjects) }], href: '/objects?status=active',
    },
    {
      eyebrow: 'Сегодня', title: 'Сотрудники с назначением', label: 'Сотрудники с назначением', value: today.employeesOnObjects,
      subtitle: 'Сотрудники, назначенные на доступные активные объекты. Каждый сотрудник учитывается один раз.',
      facts: [{ label: 'Сотрудников', value: String(today.employeesOnObjects) }],
      href: '/employees?archiveState=active&hasActiveObjectAssignment=true',
    },
    {
      eyebrow: 'Сегодня', title: 'Объекты без отметки', label: attendanceDue ? 'Объекты без отметки' : 'Отметки с 08:30',
      value: attendanceDue ? today.objectsWithoutAttendanceMark : '—',
      alert: attendanceDue && today.objectsWithoutAttendanceMark > 0,
      subtitle: 'Проверяем обязательные отметки на доступных объектах с 08:30 мск.',
      facts: [{ label: 'Объектов без отметки', value: attendanceDue ? String(today.objectsWithoutAttendanceMark) : 'Проверка с 08:30 мск' }],
      href: '/objects?status=active&issue=attendance_missing',
    },
    {
      eyebrow: 'Сегодня', title: 'Старты разовых заказов', label: 'Старты разовых заказов', value: today.oneTimeOrders,
      facts: [{ label: 'Заказов', value: String(today.oneTimeOrders) }],
      href: `/one-time-orders?dateFrom=${snapshot.date}&dateTo=${snapshot.date}&sortBy=executionStartDate&sortDirection=asc`,
      actionLabel: 'Все заказы на эту дату',
    },
    {
      eyebrow: 'Сегодня', title: 'Согласования к моему решению', label: 'Ждут моего решения', value: today.decisionsRequired,
      alert: today.decisionsRequired > 0,
      facts: [
        { label: 'Могу согласовать или отклонить', value: String(today.decisionsRequired) },
        { label: 'Всего видимых ожидающих', value: String(source.attention.pendingApprovals) },
      ],
      href: '/approvals?status=pending&decision=mine', actionLabel: 'К моим решениям',
    },
  ];

  const openAttentionPreview = (item: LeadershipAttentionItem): void => {
    if (item.kind === 'task' && item.taskId) {
      setPreviewTarget({ kind: 'task-signal', item: { id: item.taskId, title: item.title, subtitle: item.subtitle, meta: item.meta } });
      return;
    }
    setPreviewTarget(summaryPreview({
      eyebrow: item.kind === 'approval' ? 'Согласование' : item.kind === 'object_issue' ? 'Объекты' : 'Задача',
      title: attentionPresentation(item).title,
      subtitle: attentionPresentation(item).subtitle,
      facts: [{ label: 'Состояние', value: item.meta }],
      href: attentionHref(item),
      actionLabel: 'Открыть выборку →',
    }));
  };

  const accountabilityPanel = source.money.available && (!workspaceOperations || user?.capabilities?.canAccessAccountability) ? <LeadershipAccountability key={userId} money={source.money} /> : null;
  const tasksPanel = (
    <section className={styles.panel}>
      <header className={`${styles.head} ${taskItems.length ? '' : styles.compactHeading}`}>
        <div className={styles.headTitle}><h2>{workspaceOperations ? 'Следующие задачи' : 'Мои задачи'}</h2>{taskTotal > 0 ? <span className={styles.count}>{taskTotal}</span> : null}</div>
        <div className={styles.headActions}>{taskTotal > PREVIEW_LIMIT ? <button className={styles.expandButton} type="button" aria-expanded={tasksExpanded} onClick={() => void toggleTasks()}>{tasksExpanded ? 'Свернуть' : `Ещё ${taskTotal - PREVIEW_LIMIT}`}</button> : null}<Link className={taskItems.length ? undefined : styles.compactLink} href="/tasks?mode=assigned&sortBy=dueAt&sortDirection=asc">В реестр →</Link></div>
      </header>
      {taskItems.length ? <div className={styles.rows}>
        {taskItems.map((task) => {
          const dueToday = Boolean(task.dueAt && moscowDateKey(new Date(task.dueAt)) === snapshot.date);
          return (
            <button className={`${styles.row} ${styles.taskRow} ${interactionStyles.entityRow}`} type="button" onClick={() => setPreviewTarget({ kind: 'task', item: task })} key={task.id}>
              <span className={`${styles.badge} ${dueToday ? styles.warning : styles.neutral}`}>{dueToday ? 'Сегодня' : 'Назначено'}</span>
              <span className={styles.copy}><strong>{task.title}</strong><small>{task.targetName || 'Без привязки'}</small></span>
              <span className={styles.metaStrong}>{taskTime(task, snapshot.date)}</span>
            </button>
          );
        })}
      </div> : null}
    </section>
  );

  return (
    <>
      <div className={styles.root} data-ops={workspaceOperations ? 'dashboard' : undefined}>
        {workspaceOperations ? <DashboardHeading title="Сегодня" generatedAt={source.generatedAt}
          action={<DashboardActions />} /> : <h1 className={styles.visuallyHidden}>Рабочий стол</h1>}

        {expansionFailed ? <Alert tone="warning" role="alert">Не удалось загрузить дополнительные строки. Нажмите «Ещё», чтобы повторить.</Alert> : null}

        <div className={showDesktopOverview ? styles.desktopOverview : styles.overview}>
          <div className={showDesktopOverview ? styles.desktopMain : styles.overview}>
            <section className={`${styles.panel} ${styles.attentionPanel}`} aria-labelledby="leadership-attention">
              <header className={styles.head}>
                <div className={styles.headTitle}><h2 id="leadership-attention">Требует внимания</h2><span className={styles.count}>{attentionTotal}</span></div>
                {filters.length > 2 && <SignalFilter value={selected}
                  options={filters.map(({ id, count }) => ({ id, label: groups[id], count }))}
                  onSelect={id => { setGroup(id); setExpandedAttention(null); }} />}
                {attentionTotal > MOBILE_ATTENTION_PREVIEW_LIMIT ? (
                  <button
                    className={`ops-reveal ${styles.expandButton} ${styles.attentionExpand} ${attentionTotal <= PREVIEW_LIMIT ? styles.mobileOnly : ''}`}
                    type="button"
                    aria-controls="leadership-attention-rows"
                    aria-expanded={attentionExpanded}
                    onClick={event => void toggleAttention(event.detail > 0)}
                  >
                    {attentionExpanded ? 'Свернуть' : (
                      <>
                        <span className={styles.mobileOnly}>Ещё {attentionTotal - MOBILE_ATTENTION_PREVIEW_LIMIT}</span>
                        {attentionTotal > PREVIEW_LIMIT ? <span className={styles.desktopOnly}>Ещё {attentionTotal - PREVIEW_LIMIT}</span> : null}
                      </>
                    )}
                  </button>
                ) : null}
              </header>
              {filters.length > 2 && (
                <div className="ops-scopes ops-queue-scopes" role="group" aria-label="Виды сигналов">
                  {filters.map(({ id, count }) => (
                    <button type="button" key={id} aria-pressed={selected === id}
                      aria-controls="leadership-attention-rows"
                      onClick={() => { setGroup(id); setExpandedAttention(null); }}>
                      {groups[id]} <span>{count}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className={styles.rows} id="leadership-attention-rows">
                {!attentionItems.length ? (
                  <div className={`${styles.empty} ${styles.emptyAttention}`}>
                    <span className={styles.emptyRobot} aria-hidden="true" />
                    <strong>Нет срочных вопросов</strong>
                  </div>
                ) : attentionItems.map((item, index) => {
                  const hideOnMobile = !attentionExpanded && index >= MOBILE_ATTENTION_PREVIEW_LIMIT;
                  const revealFrom = expandedAttention?.revealFrom;
                  const reveal = revealFrom != null && index >= revealFrom;
                  const className = [
                    styles.row, styles.attentionRow, interactionStyles.entityRow,
                    hideOnMobile ? styles.desktopOnly : '', reveal ? styles.attentionReveal : '',
                  ].join(' ');
                  const { title, subtitle } = attentionPresentation(item);
                  const content = (
                    <>
                      <span className={styles.copy}><strong>{title}</strong>{subtitle ? <small>{subtitle}</small> : null}</span>
                      <span className={`${styles.badge} ${styles[item.tone]}`}>{item.badge}</span>
                      <span className={styles.meta}>{item.meta}</span>
                    </>
                  );
                  return item.kind === 'overdue_orders' ? (
                    <Link className={className} href="/one-time-orders/attention?overdue=true" key={item.id}>{content}</Link>
                  ) : (
                    <button className={className} type="button" onClick={() => openAttentionPreview(item)} key={item.id}>{content}</button>
                  );
                })}
              </div>
            </section>
            {workspaceOperations && !showDesktopOverview && accountabilityPanel}
            <section className={styles.today} aria-labelledby="leadership-today">
              <h2 className={styles.todayLabel} id="leadership-today">Сегодня</h2>
              {todayMetrics.map(metric => (
                <button
                  className={`${styles.metricButton} ${metric.alert ? styles.alertLink : ''}`}
                  key={metric.label}
                  type="button"
                  onClick={() => setPreviewTarget(summaryPreview(metric))}
                >
                  <strong>{metric.value}</strong><span>{metric.label}</span>
                </button>
              ))}
            </section>
          </div>
          {showDesktopOverview ? <div className={styles.desktopSidebar}>
            {accountabilityPanel}
            {tasksPanel}
            {workspaceOperations && <DashboardUnread />}
          </div> : null}
        </div>

        <div className={`${styles.grid} ${showDesktopOverview ? styles.desktopGrid : !workspaceOperations && source.money.available ? styles.gridWithAccountability : ''}`}>
          {!workspaceOperations && !showDesktopOverview && accountabilityPanel}
          <div className={styles.column}>
            <section className={styles.panel}>
              <header className={styles.head}>
                <div className={styles.headTitle}><h2>Объекты</h2>{source?.objects.problematic ? <span className={styles.count}>{source.objects.problematic}</span> : null}</div>
                <Link href={source?.objects.problematic ? '/objects?status=active&issue=attention' : '/objects?status=active'}>{source?.objects.problematic ? 'Проблемные' : 'Все'} →</Link>
              </header>
              <div className={styles.sectionSummary}><strong>{loading ? '—' : source?.objects.active ?? 0}</strong><span>{source.objects.active % 10 === 1 && source.objects.active % 100 !== 11 ? 'активный' : 'активных'}</span><span>{source?.objects.problematic ? `${source.objects.problematic} ${source.objects.problematic % 10 === 1 && source.objects.problematic % 100 !== 11 ? "требует" : "требуют"} внимания` : 'Проблем не обнаружено'}</span></div>
              <div className={styles.rows}>
                {(source?.objects.items ?? []).map((item) => (
                  <button className={`${styles.row} ${styles.objectRow} ${interactionStyles.entityRow}`} type="button" onClick={() => setPreviewTarget({ kind: 'object', item })} key={item.id}>
                    <span className={styles.copy}><strong>{item.name}</strong><small>{item.address}</small></span>
                    <span className={`${styles.meta} ${item.issues.length ? styles.problem : ''}`}>{item.issues.length ? item.issues.map(issueLabel).join(' · ') : item.responsible?.fullName ?? '—'}</span>
                    <span className={styles.meta}>{item.employeeCount} чел.</span>
                  </button>
                ))}
              </div>
            </section>

            <section className={`${styles.panel} ${styles.orderPanel}`}>
              <header className={styles.head}><div className={styles.headTitle}><h2>Разовые заказы</h2></div><Link href="/one-time-orders/attention">Горящие →</Link></header>
              <div className={styles.rows}>
                {source.orders.items.length === 0 ? <div className={styles.empty}>Нет активных заказов.</div> : source.orders.items.map((item) => (
                  <button className={`${styles.row} ${styles.orderRow} ${interactionStyles.entityRow}`} type="button" onClick={() => setPreviewTarget({ kind: 'order', item })} key={item.id}>
                    <span className={styles.copy}><strong>{item.title}</strong><small>{item.linkedObject?.name ?? item.executionAddress}</small></span>
                    <span className={styles.orderDetails}>
                      <span>{orderStatus(item.status)}</span>
                      {item.deadlineAt ? (
                        <time className={item.isOverdue ? styles.problem : undefined} dateTime={item.deadlineAt}>
                          {item.isOverdue ? 'Просрочен · ' : 'До '}{formatOrderDeadline(item.deadlineAt, source.generatedAt)}
                        </time>
                      ) : <span>Без срока</span>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>

          <div className={styles.column}>
            {!showDesktopOverview && <>{tasksPanel}{workspaceOperations && <DashboardUnread />}</>}

            {source?.people.available ? <section className={`${styles.panel} ${styles.peoplePanel}`}>
              <header className={styles.head}><div className={styles.headTitle}><h2>Люди</h2></div><Link href="/user-absences">График отсутствий →</Link></header>
              <div className={styles.peopleGrid}>
                <Button onClick={() => setPreviewTarget(summaryPreview({ eyebrow: 'Люди', title: 'Активные сотрудники', facts: [{ label: 'Сотрудников', value: String(source.people.activeEmployees) }], href: '/employees?archiveState=active' }))}><strong>{source.people.activeEmployees}</strong><span>Активные сотрудники</span></Button>
                <Button onClick={() => setPreviewTarget(summaryPreview({ eyebrow: 'Люди', title: 'Сотрудники без объекта', facts: [{ label: 'Сотрудников', value: String(source.people.employeesWithoutActiveObject) }], href: '/employees?archiveState=active&hasActiveObjectAssignment=false' }))}><strong>{source.people.employeesWithoutActiveObject}</strong><span>Без объекта</span></Button>
                {source.people.overdueCandidateSla !== null ? <Button onClick={() => setPreviewTarget(summaryPreview({ eyebrow: 'Люди', title: 'Просроченный SLA кандидатов', facts: [{ label: 'Кандидатов', value: String(source.people.overdueCandidateSla ?? 0) }], href: '/candidates?archiveState=active&slaState=overdue' }))}><strong>{source.people.overdueCandidateSla}</strong><span>Кандидаты с просроченным SLA</span></Button> : <div><strong>—</strong><span>кандидаты недоступны</span></div>}
                {source.people.userAbsencesAvailable ? <Button onClick={() => setPreviewTarget(summaryPreview({ eyebrow: 'Люди', title: 'Отсутствуют сегодня', facts: [{ label: 'Пользователей CRM', value: String(source.people.userAbsencesToday ?? 0) }], href: `/user-absences?from=${snapshot.date}&to=${snapshot.date}`, secondaryHref: '/user-absences', secondaryLabel: 'График отсутствий' }))}><strong>{source.people.userAbsencesToday ?? 0}</strong><span>Отсутствуют сегодня</span></Button> : <div><strong>—</strong><span>график отсутствий недоступен</span></div>}
              </div>
            </section> : null}
          </div>
        </div>
      </div>

      <LeadershipPreviewDrawer target={previewTarget} onClose={() => setPreviewTarget(null)} />
    </>
  );
}
