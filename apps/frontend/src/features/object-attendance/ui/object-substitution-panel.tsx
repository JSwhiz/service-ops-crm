'use client';

import { workspacePeople } from '@/shared/config/workspace';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { createObjectSubstitution, listObjectCompensationRates, searchEmployeeDirectory, type ObjectCompensationRate } from '@/entities/object/api/object-operations-client';
import type { ObjectEmployeeOption } from '@/entities/object/model/object.types';
import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';
import { captureObjectWriteFence } from '@/features/object-shared-ui/object-write-fence';
import { SubstitutionIcon } from '@/shared/ui/icons/icons';
import { Alert, Button, Field } from '@/shared/ui/foundation';
import { SelectField } from '@/shared/ui/searchable-select/select-field';
import { DatePicker } from '@/shared/ui/date-picker/date-picker';
import styles from '@/features/object-shared-ui/object-surfaces.module.css';

export function ObjectSubstitutionPanel({ objectId, employees, operationDate, employee, onSaved, onNotice, compact }: {
  compact?: boolean;
  objectId: string;
  employees: ObjectEmployeeOption[];
  operationDate: string;
  employee?: ObjectEmployeeOption;
  onSaved: () => Promise<void>;
  onNotice?: (message: string | null) => void;
}): React.JSX.Element {
  const blocked = useContext(AccessSnapshotBlockedContext);
  const [open, setOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [rates, setRates] = useState<ObjectCompensationRate[]>([]);
  const [ratesError, setRatesError] = useState(false);
  const [employeeId, setEmployeeId] = useState(employee?.id ?? '');
  const [replacement, setReplacement] = useState<{ value: string; label: string } | null>(null);
  const [rateOptionId, setRateOptionId] = useState('');
  const [startDate, setStartDate] = useState(operationDate);
  const [endDate, setEndDate] = useState<string | null>(operationDate);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const showNotice = onNotice ?? setSavedNotice;
  const candidates = useRef(new Map<string, { value: string; label: string }>());
  const busy = useRef(false);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  useEffect(() => {
    if (!open || !advanced || blocked) return;
    let cancelled = false;
    void listObjectCompensationRates(objectId).then(options => {
      if (!cancelled) {
        setRates(options.filter(option => option.category === 'substitution' && option.isActive));
        setRatesError(false);
      }
    }).catch(() => { if (!cancelled) setRatesError(true); });
    return () => { cancelled = true; };
  }, [open, advanced, blocked, objectId]);

  const valid = Boolean(employeeId && replacement && replacement.value !== employeeId && startDate &&
    (!endDate || endDate >= startDate) && reason.trim().length >= 2);

  const save = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busy.current || blocked || !valid || !replacement) return;
    const fence = captureObjectWriteFence(() => active.current);
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await createObjectSubstitution(objectId, { employeeId, substituteEmployeeId: replacement.value,
        ...(rateOptionId ? { rateOptionId } : {}), startDate, ...(endDate ? { endDate } : {}), reason: reason.trim() });
      if (!fence.sameTarget()) return;
      setOpen(false);
      setReplacement(null);
      setRateOptionId('');
      setStartDate(operationDate);
      setEndDate(operationDate);
      setAdvanced(false);
      setReason('');
      setEmployeeId(employee?.id ?? '');
      showNotice('Подмена назначена. Фактический выход подтверждается отдельно.');
      if (fence.current()) {
        try { await onSaved(); }
        catch { if (fence.current()) showNotice('Подмена назначена. Обновите сведения объекта.'); }
      }
    } catch (caughtError) {
      if (fence.current()) setError(caughtError instanceof Error ? caughtError.message : 'Не удалось назначить подмену.');
    } finally {
      busy.current = false;
      if (fence.sameTarget()) setPending(false);
    }
  };

  const disabled = pending || blocked;
  return <div data-expanded={open}>
    <Button size="sm" type="button" variant={employee ? 'ghost' : undefined} aria-label={employee && !open ? 'Назначить подмену' : undefined} title={compact && !open ? 'Назначить подмену' : undefined} aria-expanded={open} disabled={disabled} onClick={() => {
      setOpen(value => !value);
      showNotice(null);
    }}>{open ? 'Скрыть подмену' : employee ? (compact ? <SubstitutionIcon size={18} /> : 'Подмена') : 'Назначить подмену'}</Button>
    {savedNotice ? <p role="status" className="ui-text-muted">{savedNotice}</p> : null}
    {open ? <form data-people={workspacePeople ? 'replacement' : undefined} className={styles.panelForm} onSubmit={save} onChangeCapture={() => setError(null)}>
      {employee ? <p className="ui-text-muted">{employee.fullName} · {operationDate.split('-').reverse().join('.')}</p> : (
        <SelectField label="Кого заменить" value={employeeId} disabled={disabled} required clearable={false}
          options={employees.filter(item => item.isAssignedToObject).map(item => ({ value: item.id, label: item.fullName }))}
          onChange={value => { setEmployeeId(value); setError(null); if (replacement?.value === value) setReplacement(null); }} />
      )}
      <SelectField label="Заменяющий сотрудник" value={replacement?.value ?? ''} options={[]} selectedOption={replacement}
        disabled={disabled} required searchPlaceholder="Поиск по имени" emptyText="Подходящие сотрудники не найдены"
        asyncSearch={async query => {
          const options = (await searchEmployeeDirectory(objectId, query)).filter(item => item.id !== employeeId)
            .map(item => ({ value: item.id, label: item.fullName, description: item.position ?? undefined }));
          for (const option of options) candidates.current.set(option.value, option);
          return options;
        }}
        onChange={value => { setReplacement(candidates.current.get(value) ?? null); setError(null); }} />
      <Field label="Причина" required>
        <input value={reason} onChange={event => setReason(event.target.value)} minLength={2} maxLength={1000} required disabled={disabled} />
      </Field>
      {workspacePeople && <div role="status" className="people-period">
        {startDate ? startDate.split('-').reverse().join('.') : 'Укажите начало'}
        {endDate !== startDate ? endDate ? ` — ${endDate.split('-').reverse().join('.')}` : ' · Без даты окончания' : ' · Один день'}
        {rateOptionId && rates.find(rate => rate.id === rateOptionId) ? ` · ${rates.find(rate => rate.id === rateOptionId)?.name}` : null}
      </div>}
      <details onToggle={event => setAdvanced(event.currentTarget.open)}>
        <summary>Период и условия оплаты</summary>
        <div className={styles.panelForm}>
          <Field label="Начало" required><DatePicker value={startDate} onChange={value => { if (endDate === startDate) setEndDate(value); setStartDate(value); setError(null); }} required disabled={disabled} /></Field>
          <Field label="Окончание"><DatePicker value={endDate ?? ''} onChange={value => { setEndDate(value); setError(null); }} min={startDate} disabled={disabled} /></Field>
          <SelectField label="Ставка подмены" value={rateOptionId} disabled={disabled || ratesError} placeholder="По действующим правилам объекта"
            options={rates.map(rate => ({ value: rate.id, label: `${rate.name} · ${rate.baseAmount.toLocaleString('ru-RU')} ₽${rate.ratePolicyType === 'monthly_fixed' ? ' / месяц' : ' / выход'}` }))}
            onChange={value => { setRateOptionId(value); setError(null); }} />
          {ratesError ? <Alert tone="warning">Ставки недоступны. Можно назначить подмену по действующим правилам объекта.</Alert> : null}
        </div>
      </details>
      {error ? <Alert tone="danger" role="alert">{error}</Alert> : null}
      <div><Button variant="primary" type="submit" disabled={disabled || !valid} pending={pending}>Сохранить подмену</Button></div>
    </form> : null}
  </div>;
}
