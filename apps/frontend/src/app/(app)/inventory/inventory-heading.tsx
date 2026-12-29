'use client';

import React from 'react';
import Link from 'next/link';
import { useAuth } from '@/shared/auth/use-auth';

export function InventoryHeading({ current, children }: {
  current: 'inventory' | 'movements' | 'reports';
  children?: React.ReactNode;
}) {
  const { user } = useAuth();
  const caps = user?.capabilities;
  return (
    <header className="stock-heading">
      <div className="ws-registry-heading">
        <h1 className="ws-module-title">Склад</h1>
        {children}
      </div>
      <nav className="ws-jumps" aria-label="Разделы склада">
        <Link aria-current={current === 'inventory' ? 'page' : undefined} href="/inventory">Расходники</Link>
        {caps?.canViewInventoryMovements && <Link aria-current={current === 'movements' ? 'page' : undefined}
          href="/inventory/movements">Движения</Link>}
        {caps?.canViewInventoryReports && <Link aria-current={current === 'reports' ? 'page' : undefined}
          href="/inventory/reports">Сводка</Link>}
      </nav>
    </header>
  );
}
