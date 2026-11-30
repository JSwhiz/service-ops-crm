import type { ObjectSetupData, SetupBudget, SetupBudgetCategory, SetupBudgetPeriod, SetupCapabilities } from '@/entities/object/model/object-setup.types';

export const budgetCategories: Record<SetupBudgetCategory, string> = {
  payroll: 'Зарплата', consumables_cleaning: 'Уборочные расходники', consumables_household: 'Хозяйственные расходники',
  windows: 'Мытьё окон', taxi: 'Такси', tractor: 'Трактор', carpets: 'Ковры', deep_cleaning: 'Генеральная уборка', waste_removal: 'Вывоз', equipment: 'Техника', other: 'Прочие расходы',
};
export const budgetPeriods: Record<SetupBudgetPeriod, string> = {
  monthly: 'В месяц', annual: 'В год', once: 'Разово', per_occurrence: 'За одно выполнение',
};
export interface BudgetDraft {
  category: SetupBudgetCategory; amount: string; period: SetupBudgetPeriod;
  monthlyAllocation: string[] | null; plannedOccurrences: string; notes: string;
  targetMonth: string; label: string;
}
export const budgetMonthPattern = '(?:19|[2-9][0-9])[0-9]{2}-(?:0[1-9]|1[0-2])';
const budgetMonthRegex = new RegExp(`^(?:${budgetMonthPattern})$`);

export function budgetMonthError(row: BudgetDraft): string | null {
  if (row.period !== 'once' || budgetMonthRegex.test(row.targetMonth)) return null;
  const label = row.label.trim() || budgetCategories[row.category];
  return row.targetMonth.trim()
    ? `Проверьте месяц разовой статьи «${label}»: укажите год и месяц в формате ГГГГ-ММ.`
    : `Укажите месяц для разовой статьи «${label}».`;
}

export interface SetupDraft {
  interiorCleaning: boolean | null; exteriorCleaning: boolean | null;
  interiorAreaSqM: string; exteriorAreaSqM: string;
  legalName: string; areaSqM: string; plannedLaunchDate: string; contractStartsOn: string; contractEndsOn: string;
  contractMonthlyAmount: string; salesResponsibleUserId: string; coefficient: string; budgets: BudgetDraft[];
}
export function setupDraft(data?: ObjectSetupData): SetupDraft {
  return {
    interiorCleaning: data?.interiorCleaning ?? null, exteriorCleaning: data?.exteriorCleaning ?? null,
    interiorAreaSqM: data?.interiorAreaSqM?.toString() ?? '', exteriorAreaSqM: data?.exteriorAreaSqM?.toString() ?? '',
    legalName: data?.legalName ?? '', areaSqM: data?.areaSqM?.toString() ?? '', plannedLaunchDate: data?.plannedLaunchDate ?? '',
    contractStartsOn: data?.contractStartsOn ?? '', contractEndsOn: data?.contractEndsOn ?? '', contractMonthlyAmount: data?.contractMonthlyAmount?.toString() ?? '',
    salesResponsibleUserId: data?.salesResponsibleUserId ?? '', coefficient: data?.coefficient?.toString() ?? '',
    budgets: (data?.budgets ?? []).map((row) => ({ ...row, amount: row.amount?.toString() ?? '', monthlyAllocation: row.monthlyAllocation?.map((cell) => cell?.toString() ?? '') ?? null, plannedOccurrences: row.plannedOccurrences?.toString() ?? '', targetMonth: row.targetMonth ?? '', label: row.label ?? '', notes: row.notes ?? '' })),
  };
}
export function nullableNumber(value: string, label: string): number | null {
  if (value.trim() === '') return null;
  const result = Number(value.replace(',', '.'));
  if (!Number.isFinite(result) || result < 0) throw new Error(`Проверьте поле «${label}».`);
  return result;
}
export function setupPayload(value: SetupDraft, caps: SetupCapabilities): Partial<ObjectSetupData> {
  const result: Partial<ObjectSetupData> = {};
  if (caps.canEditCore) Object.assign(result, {
    interiorCleaning: value.interiorCleaning ?? null, exteriorCleaning: value.exteriorCleaning ?? null,
    interiorAreaSqM: value.interiorCleaning ? nullableNumber(value.interiorAreaSqM, 'Площадь внутренних помещений') : null,
    exteriorAreaSqM: value.exteriorCleaning ? nullableNumber(value.exteriorAreaSqM, 'Площадь придомовой территории') : null,
    legalName: value.legalName.trim() || null, areaSqM: nullableNumber(value.areaSqM, 'Площадь'),
    plannedLaunchDate: value.plannedLaunchDate || null, contractStartsOn: value.contractStartsOn || null,
    contractEndsOn: value.contractEndsOn || null, salesResponsibleUserId: value.salesResponsibleUserId || null,
  });
  if (caps.canEditContractAmount) result.contractMonthlyAmount = nullableNumber(value.contractMonthlyAmount, 'Сумма договора');
  if (caps.canEditCoefficient) result.coefficient = nullableNumber(value.coefficient, 'Коэффициент');
  if (caps.canEditBudgets) result.budgets = value.budgets.map((row): SetupBudget => ({
    category: row.category, amount: nullableNumber(row.amount, 'План бюджета'), period: row.period,
    monthlyAllocation: row.monthlyAllocation?.map((cell) => nullableNumber(cell, 'Распределение по месяцам')) ?? null,
    plannedOccurrences: nullableNumber(row.plannedOccurrences, 'Число выполнений'), notes: row.notes.trim() || null,
    targetMonth: row.period === 'once' ? row.targetMonth || null : null, label: row.label.trim() || null,
  }));
  return result;
}
