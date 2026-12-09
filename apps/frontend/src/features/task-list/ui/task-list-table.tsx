import Link from 'next/link';
import React, { useState, useSyncExternalStore } from 'react';

import type { TaskItem } from '@/entities/task/model/task.types';
import { getUserDisplayName } from '@/shared/lib/display-name';
import {
  getTaskPriorityLabel,
  getTaskStatusLabel,
} from '@/shared/lib/task-presentation';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { RegistryOpenLink } from '@/shared/ui/data-table/registry-open-link';
import { Button, StatusBadge } from '@/shared/ui/foundation';
import { PeopleList } from '@/shared/ui/person-presentation/person-presentation';
import styles from './task-list-table.module.css';
import { formatUiDate } from '@/shared/lib/format-date';

function formatTaskDueDate(item: TaskItem): string {
  return item.dueAt ? formatUiDate(item.dueAt, { time: item.dueTimeSpecified, timeZone: 'Europe/Moscow' }) : 'Без срока';
}

const objectTaskPageSize = 20;
const objectTaskNarrow = '(max-width: 760px)';

function subscribeToObjectTaskViewport(onChange: () => void): () => void {
  const query = window.matchMedia(objectTaskNarrow);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function ObjectTaskMobileList({ items }: { items: TaskItem[] }): React.JSX.Element {
  return (
      <ul className={styles.objectTasks} aria-label="Задачи объекта">
        {items.map(item => (
          <li key={item.id}>
            <a className={styles.objectTaskLink} href={`/tasks/${item.id}`}>{item.title}</a>
            <div className={styles.objectTaskMeta}>
              <StatusBadge status={item.status}>{getTaskStatusLabel(item.status)}</StatusBadge>
              <span className={item.isOverdue ? 'task-overdue' : undefined}>
                {item.isOverdue ? 'Просрочено · ' : ''}{formatTaskDueDate(item)}
              </span>
            </div>
            {item.assignees.some(user => user.isActive) ? <PeopleList people={item.assignees.filter(user => user.isActive)} label="Исполнители задачи" /> : null}
            {item.oneTimeOrder ? <Link href={`/one-time-orders/${item.oneTimeOrder.id}`}>{item.oneTimeOrder.title}</Link> : null}
          </li>
        ))}
      </ul>
  );
}

export function ObjectTaskList({ items }: { items: TaskItem[] }): React.JSX.Element {
  const narrow = useSyncExternalStore(subscribeToObjectTaskViewport, () => window.matchMedia(objectTaskNarrow).matches, () => false);
  const [activeLimit, setActiveLimit] = useState(objectTaskPageSize);
  const [finishedLimit, setFinishedLimit] = useState(objectTaskPageSize);
  const [finishedOpen, setFinishedOpen] = useState(false);
  const openTasks: TaskItem[] = [];
  const finishedTasks: TaskItem[] = [];
  for (const item of items) {
    if (item.status === 'completed' || item.status === 'cancelled') finishedTasks.push(item);
    else openTasks.push(item);
  }
  if (!items.length) return <p className="ui-empty-state">На объект пока не назначены задачи.</p>;

  function taskPage(tasks: TaskItem[], limit: number, onMore: () => void): React.JSX.Element {
    const visible = tasks.slice(0, limit);
    return <>
      {narrow ? <ObjectTaskMobileList items={visible} /> : <TaskListTable items={visible} objectContext />}
      {tasks.length > objectTaskPageSize ? <div className={styles.objectTaskProgress}>
        <span className="ui-text-muted" role="status">Показано {visible.length} из {tasks.length}</span>
        {visible.length < tasks.length ? <Button size="sm" onClick={onMore}>Показать ещё</Button> : null}
      </div> : null}
    </>;
  }

  return <div className={styles.objectTaskSections}>
    {openTasks.length ? taskPage(openTasks, activeLimit, () => setActiveLimit(count => count + objectTaskPageSize)) : <p className="ui-text-muted">Открытых задач нет.</p>}
    {finishedTasks.length ? <details className={styles.finishedTasks} onToggle={event => setFinishedOpen(event.currentTarget.open)}>
      <summary>Завершённые и отменённые · {finishedTasks.length}</summary>
      {finishedOpen ? taskPage(finishedTasks, finishedLimit, () => setFinishedLimit(count => count + objectTaskPageSize)) : null}
    </details> : null}
  </div>;
}

export function TaskListTable({
  items,
  embedded = false,
  objectContext = false,
  emptyText = 'Задачи не найдены.',
}: {
  items: TaskItem[];
  embedded?: boolean;
  objectContext?: boolean;
  emptyText?: string;
}): React.JSX.Element {
  if (items.length === 0) {
    return <div className={embedded ? 'ui-text-muted' : 'ui-empty-state'}>{emptyText}</div>;
  }

  return (
    <DataTable
      label="Таблица задач"
      className={`task-table ${styles.table}`}
      frameClassName="task-table-scroll"
    >
        <thead>
          <tr>
            <th scope="col">Задача</th>
            <th scope="col">Связи</th>
            <th scope="col">Исполнители</th>
            <th scope="col">Прогресс</th>
            <th scope="col">Срок</th>
            <th scope="col">Статус</th>
            {!objectContext ? <th scope="col" aria-label="Открыть полную карточку" /> : null}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                {objectContext
                  ? <a className="task-table__title" href={`/tasks/${item.id}`}>{item.title}</a>
                  : <Link className="task-table__title" href={`/tasks/${item.id}`}>{item.title}</Link>}
                <span className="task-table__meta">{getTaskPriorityLabel(item.priority)} · {getUserDisplayName(item.createdBy)}</span>
              </td>
              <td>
                {item.object ? <Link href={`/objects/${item.object.id}`}>{item.object.name}</Link> : null}
                {item.object && item.oneTimeOrder ? <span className="task-table__meta">+</span> : null}
                {item.oneTimeOrder ? <Link href={`/one-time-orders/${item.oneTimeOrder.id}`}>{item.oneTimeOrder.title}</Link> : null}
                {!item.object && !item.oneTimeOrder ? 'Без привязки' : null}
              </td>
              <td><PeopleList people={item.assignees.filter((user) => user.isActive)} label="Исполнители задачи" /></td>
              <td>{item.completionProgress.completed} из {item.completionProgress.total}</td>
              <td className={item.isOverdue ? 'task-overdue' : undefined}>
                {formatTaskDueDate(item)}
                {item.isOverdue ? <span className="task-table__meta">Просрочено</span> : null}
              </td>
              <td>
                <StatusBadge status={item.status}>{getTaskStatusLabel(item.status)}</StatusBadge>
                {item.requiresConfirmation ? <span className={`task-table__meta ${styles.confirmation}`}>С подтверждением</span> : null}
              </td>
              {!objectContext ? <td className="registry-open-cell"><RegistryOpenLink href={`/tasks/${item.id}`} label={`Открыть задачу ${item.title}`} /></td> : null}
            </tr>
          ))}
        </tbody>
    </DataTable>
  );
}
