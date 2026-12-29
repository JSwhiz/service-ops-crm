'use client';

import { isLeadershipCircle } from '@/shared/lib/access';
import Link from 'next/link';
import { useAuth } from '@/shared/auth/use-auth';

type Destination = 'orders' | 'calendar' | 'attention' | 'visits' | 'catalog';

export function OrderNavigation({ current, locked = false, calendarDay, visitDay }: {
  current: Destination;
  calendarDay?: { date: string; managerId: string };
  visitDay?: string;
  locked?: boolean;
}) {
  const { user, capabilitiesRefreshError } = useAuth();
  const caps = capabilitiesRefreshError ? undefined : user?.capabilities;
  const orders = caps?.canAccessOneTimeOrders === true;
  const calendarQuery = new URLSearchParams();
  if (calendarDay) {
    calendarQuery.set('month', calendarDay.date.slice(0, 7));
    calendarQuery.set('date', calendarDay.date);
    if (calendarDay.managerId) calendarQuery.set('managerUserId', calendarDay.managerId);
  }
  const links = [
    { id: 'orders', label: 'Заказы', href: '/one-time-orders', allowed: orders },
    { id: 'attention', label: 'Горящие', href: '/one-time-orders/attention', allowed: orders },
    { id: 'calendar', label: 'Календарь', href: calendarDay ? '/one-time-orders/calendar?' + calendarQuery : '/one-time-orders/calendar', allowed: caps?.canViewOneTimeOrderCalendar },
    { id: 'visits', label: 'План дня', href: visitDay ? '/visit-plans?date=' + encodeURIComponent(visitDay) : '/visit-plans', allowed: caps?.canAccessVisitPlans },
    { id: 'catalog', label: 'Каталог ТЗ', href: '/one-time-orders/specification-catalog',
      allowed: orders && isLeadershipCircle(user?.roleCodes ?? []) },
  ].filter(link => link.allowed);
  return (
    <header className="order-switch">
      {links.length > 1 && links.some(link => link.id === current) && (
        <nav aria-label="Заказы и визиты">
          {links.map(({ id, label, href }) => id === current || locked
            ? <span key={id} aria-current={id === current ? 'page' : undefined} aria-disabled={id !== current || undefined}>{label}</span>
            : <Link key={id} href={href}>{label}</Link>)}
        </nav>
      )}
    </header>
  );
}

// A visit plan is a separate document. Never add an order as a visit.
export function OrdersOnDate({ date, managerId, locked }: { date: string; managerId: string; locked: boolean }) {
  const { user, capabilitiesRefreshError } = useAuth();
  if (locked || capabilitiesRefreshError || !user?.capabilities?.canAccessOneTimeOrders) return null;
  const query = new URLSearchParams({ activeOn: date, managerUserId: managerId || user.id });
  return <Link className="order-date-link" href={`/one-time-orders?${query}`}>Заказы на {date.split('-').reverse().join('.')} →</Link>;
}
