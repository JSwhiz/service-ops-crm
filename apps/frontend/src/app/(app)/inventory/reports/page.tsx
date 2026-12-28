'use client';

import { InventoryHeading } from '../inventory-heading';
import { workspaceResources } from '@/shared/config/workspace';
import Link from 'next/link';
import React, { useEffect, useState } from 'react';

import {
  getInventoryReportSummary,
  listInventoryItems,
  listInventoryMovements,
} from '@/entities/inventory/api/inventory-client';
import type {
  InventoryItem,
  InventoryMovement,
  InventoryReportSummary as InventoryReportSummaryData,
} from '@/entities/inventory/model/inventory.types';
import { InventoryItemListTable } from '@/features/inventory-item-list/ui/inventory-item-list-table';
import { InventoryMovementList } from '@/features/inventory-movement-list/ui/inventory-movement-list';
import { InventoryReportSummary } from '@/features/inventory-report/ui/inventory-report-summary';
import { useAuth } from '@/shared/auth/use-auth';
import { Alert, Button, BackLink, LoadingState, Surface } from '@/shared/ui/foundation';
import inventoryStyles from '@/app/(app)/inventory/inventory-workspace.module.css';

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return fallback;
}

export default function InventoryReportsPage(): React.JSX.Element {
  const { user } = useAuth();
  const canAccessInventory = user?.capabilities?.canAccessInventory ?? false;
  const canViewInventoryReports =
    user?.capabilities?.canViewInventoryReports ?? false;

  const canReadHistory = user?.capabilities?.canViewInventoryMovements === true;
  const [retry, setRetry] = useState(0);
  const [itemsTotal, setItemsTotal] = useState<number | null>(null);
  const [historyTotal, setHistoryTotal] = useState<number | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [summary, setSummary] = useState<InventoryReportSummaryData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!canAccessInventory || !canViewInventoryReports) {
      setItems([]);
      setMovements([]);
      setSummary(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;

    const load = async (): Promise<void> => {
      setIsLoading(true);
      setError(null);

      try {
        const [loadedSummary, loadedItems, loadedMovements] = await Promise.allSettled([
          getInventoryReportSummary(),
          listInventoryItems({ limit: 100 }),
          canReadHistory ? listInventoryMovements({ limit: 20 }) : null,
        ]);

        if (!cancelled) {
          if (loadedSummary.status === 'rejected') throw loadedSummary.reason;
          setSummary(loadedSummary.value);
          const catalog = loadedItems.status === 'fulfilled' ? loadedItems.value : null;
          const history = loadedMovements.status === 'fulfilled' ? loadedMovements.value : null;
          setItems(catalog?.items ?? []);
          setItemsTotal(catalog?.total ?? null);
          setMovements(history?.items ?? []);
          setHistoryTotal(history?.total ?? null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            getErrorMessage(loadError, 'Не удалось загрузить сводку склада.'),
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [canAccessInventory, canViewInventoryReports, canReadHistory, retry]);

  return (
    <div className={`ui-page ${inventoryStyles.inventoryWorkspace}`}>
      {!workspaceResources && <BackLink href="/inventory">Расходники</BackLink>}

      {!canAccessInventory || !canViewInventoryReports ? (
        <Surface padding="md">У вас нет доступа к сводке склада.</Surface>
      ) : isLoading ? (
        <LoadingState label="Собираем отчёт…" />
      ) : error ? (
        <Alert tone="danger" role="alert">
          {error} <Button onClick={() => setRetry(value => value + 1)}>Повторить</Button>
        </Alert>
      ) : (
        <div className="ui-stack ui-stack--lg">
          {workspaceResources && <InventoryHeading current="reports"></InventoryHeading>}
          {summary ? <InventoryReportSummary {...summary} /> : null}
          {itemsTotal === null ? <Alert tone="warning">Не удалось загрузить каталог. <Button onClick={() => setRetry(value => value + 1)}>Повторить</Button></Alert> : <>
            <h2 className="ui-section-title">Остатки{itemsTotal > items.length && ' · ' + items.length + ' из ' + itemsTotal}</h2>
            <InventoryItemListTable items={items} />
            {itemsTotal > items.length && <Link href="/inventory">Весь каталог</Link>}
          </>}
          {canReadHistory && (historyTotal === null ? <Alert tone="warning">Не удалось загрузить движения. <Button onClick={() => setRetry(value => value + 1)}>Повторить</Button></Alert> : <>
            <h2 className="ui-section-title">Последние движения{historyTotal > movements.length && ' · ' + movements.length + ' из ' + historyTotal}</h2>
            <InventoryMovementList items={movements} />
            {historyTotal > movements.length && <Link href="/inventory/movements">Весь журнал</Link>}
          </>)}
        </div>
      )}
    </div>
  );
}
