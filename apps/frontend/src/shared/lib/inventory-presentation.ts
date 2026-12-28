export const INVENTORY_MOVEMENT_TYPE_OPTIONS = [
  { value: 'receipt', label: 'Приход' },
  { value: 'issue_to_object', label: 'Выдача на объект' },
  { value: 'issue_to_one_time_order', label: 'Выдача на разовый заказ' },
  { value: 'return', label: 'Возврат' },
  { value: 'writeoff', label: 'Списание' },
  { value: 'adjustment', label: 'Корректировка' },
] as const;

export function getInventoryMovementTypeLabel(value: string): string {
  return (
    INVENTORY_MOVEMENT_TYPE_OPTIONS.find((option) => option.value === value)
      ?.label ?? value
  );
}

export function formatInventoryQuantity(value: number, unit: string): string {
  return `${value.toFixed(3).replace(/\.?0+$/, '')} ${unit}`;
}

// Posting and missing evidence are independent: an applied issue already reduced stock.
export function inventoryPostingLabel(status: string): string {
  switch (status) {
    case 'applied': return 'Учтено';
    case 'pending_approval': return 'Ждёт решения';
    case 'cancelled': return 'Отменено';
    case 'rejected': return 'Отклонено';
    default: return 'Статус не определён';
  }
}

export function inventoryEvidenceLabel(movement: {
  status: string;
  projection: { hasEvidence: boolean; approvalBridgeResolvedAt: string | null; requiresApprovalBridge: boolean };
}): string {
  if (movement.projection.hasEvidence) return 'Есть фото';
  if (movement.projection.approvalBridgeResolvedAt) return 'Подтверждено без фото';
  if (movement.status === 'cancelled' || movement.status === 'rejected') return '';
  return movement.projection.requiresApprovalBridge ? 'Без фото' : '';
}

// API bounds are inclusive instants. Date pickers return business days in Moscow.
export function inventoryPeriod(from: string, to: string) {
  return {
    ...(from ? { dateFrom: from + 'T00:00:00.000+03:00' } : {}),
    ...(to ? { dateTo: to + 'T23:59:59.999+03:00' } : {}),
  };
}
