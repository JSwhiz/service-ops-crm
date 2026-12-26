'use client';

import React from 'react';
import Link from 'next/link';
import { useAuth } from '@/shared/auth/use-auth';

export function PeopleNavigation({ current }: { current: 'employees' | 'timesheet' }): React.JSX.Element | null {
  const { user } = useAuth();
  const access = user?.capabilities;
  const items = [
    { id: 'user-absences', label: 'Отсутствия', allowed: access?.canAccessUserAbsences },
    { id: 'timesheet', label: 'Табель', allowed: access?.canAccessTimesheet },
    { id: 'employees', label: 'Сотрудники', allowed: access?.canAccessEmployeesHr },
  ].filter(item => item.allowed);

  if (items.length < 2) return null;
  return (
    <nav className="people-navigation" aria-label="Персонал">
      {items.map(item => (
        <Link key={item.id} href={'/' + item.id} aria-current={current === item.id ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
