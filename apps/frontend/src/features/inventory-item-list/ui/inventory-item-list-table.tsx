'use client';

import { workspaceResources } from '@/shared/config/workspace';
import Link from 'next/link';
import React from 'react';

import type { InventoryItem } from '@/entities/inventory/model/inventory.types';
import { formatInventoryQuantity } from '@/shared/lib/inventory-presentation';
import { DataTable } from '@/shared/ui/data-table/data-table';
import { RegistryOpenLink } from '@/shared/ui/data-table/registry-open-link';

export function InventoryItemListTable({
  items,
}: {
  items: InventoryItem[];
}): React.JSX.Element {
  if (items.length === 0) {
    return <div className="ui-empty-state">По текущим условиям позиции не найдены.</div>;
  }

  return (
    <>
    {workspaceResources && <div className="stock-mobile-head" aria-hidden="true"><span>Позиция</span><span>Остаток</span></div>}
    <DataTable data-list={workspaceResources ? 'stock' : undefined} label="Таблица номенклатуры" className="data-table">
        <thead>
          <tr>
            <th scope="col">Номенклатура</th>
            <th scope="col">Категория</th>
            {workspaceResources ? <>
              <th scope="col">Цена последнего прихода</th>
              <th scope="col">Остаток</th>
            </> : <>
            <th scope="col">Ед.</th>
            <th scope="col">Остаток</th>
            <th scope="col">Цена последнего прихода</th>
            <th scope="col">Оценка</th>
            <th scope="col">Статус</th>
            <th scope="col">Движений</th>
            </>}
            <th scope="col" aria-label="Открыть карточку номенклатуры" />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                <Link href={`/inventory/${item.id}`}>{item.name}</Link>
              </td>
              {workspaceResources ? <>
                <td>{item.category}{!item.isActive && <small>Удалена</small>}</td>
                <td data-column="Цена">
                  {item.currentUnitPrice === null ? '—' : `${item.currentUnitPrice.toLocaleString('ru-RU')} ₽`}
                  <small>Оценка {item.currentEstimatedTotalValue.toLocaleString('ru-RU')} ₽</small>
                </td>
                <td data-column="Остаток">
                  <strong>{formatInventoryQuantity(item.currentStock, item.unit)}</strong>
                  <small className="stock-count">Движений {item.summary?.movementsCount ?? '—'}</small>
                </td>
              </> : <>
              <td>{item.category}</td>
              <td data-column="Единица">{item.unit}</td>
              <td data-column="Остаток">{formatInventoryQuantity(item.currentStock, item.unit)}</td>
              <td data-column="Цена">
                {item.currentUnitPrice === null
                  ? '—'
                  : `${item.currentUnitPrice.toLocaleString('ru-RU')} ₽`}
              </td>
              <td data-column="Стоимость">{item.currentEstimatedTotalValue.toLocaleString('ru-RU')} ₽</td>
              <td>{item.isActive ? 'Активна' : 'Удалена'}</td>
              <td data-column="Движений">{item.summary?.movementsCount ?? '—'}</td>
              </>}
              <td className="registry-open-cell"><RegistryOpenLink href={`/inventory/${item.id}`} label={`Открыть ${item.name}`} /></td>
            </tr>
          ))}
        </tbody>
    </DataTable>
    </>
  );
}
