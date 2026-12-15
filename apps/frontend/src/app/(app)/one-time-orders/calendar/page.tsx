'use client';

import { workspaceOrders } from '@/shared/config/workspace';
import React from 'react';

import { OneTimeOrderCalendar } from '@/features/one-time-order-calendar/ui/one-time-order-calendar';
import { BackLink } from '@/shared/ui/foundation';
import calendarStyles from '@/features/one-time-order-calendar/ui/one-time-order-calendar.module.css';

export default function OneTimeOrderCalendarPage(): React.JSX.Element {
  return (
    <div data-orders={workspaceOrders ? "calendar" : undefined} className={`ui-page ${calendarStyles.oneTimeCalendarPage}`}>
      {!workspaceOrders && <BackLink href="/one-time-orders">Разовые заказы</BackLink>}
      <OneTimeOrderCalendar />
    </div>
  );
}
