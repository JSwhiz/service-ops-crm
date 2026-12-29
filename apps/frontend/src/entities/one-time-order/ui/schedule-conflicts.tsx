import React from 'react';

import { getOneTimeOrderConflictTypeLabel } from '@/shared/lib/one-time-order-presentation';

export interface ScheduleConflict {
  date: string;
  type: string;
  user: { fullName: string };
  detailsRestricted?: boolean;
  relatedOrder?: { title: string } | null;
}

const VISIBLE_CONFLICTS = 8;

/** Body for the «save with schedule conflicts?» confirmation. */
export function ScheduleConflictList({ conflicts }: { conflicts: ScheduleConflict[] }): React.JSX.Element {
  const relevant = conflicts.filter((conflict) => conflict.type !== 'pending_availability_request');
  const rows = relevant.map((conflict, index) => (
    <li key={index}>
      <time dateTime={conflict.date}>{conflict.date.slice(0, 10).split('-').reverse().join('.')}</time>
      {' · '}{conflict.user.fullName}
      <div>{conflict.type === 'existing_order' && conflict.detailsRestricted === false &&
        typeof conflict.relatedOrder?.title === 'string' && conflict.relatedOrder.title.trim()
        ? conflict.relatedOrder.title
        : getOneTimeOrderConflictTypeLabel(conflict.type)}</div>
    </li>
  ));
  return (
    <div className="ui-stack ui-stack--sm">
      <p>У менеджеров есть пересечения по датам. Проверьте занятость до сохранения заказа.</p>
      <ul className="ui-plain-list">{rows.slice(0, VISIBLE_CONFLICTS)}</ul>
      {rows.length > VISIBLE_CONFLICTS && (
        <details>
          <summary>Ещё {rows.length - VISIBLE_CONFLICTS}</summary>
          <ul className="ui-plain-list">{rows.slice(VISIBLE_CONFLICTS)}</ul>
        </details>
      )}
    </div>
  );
}
