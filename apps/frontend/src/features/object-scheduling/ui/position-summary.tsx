import type { ObjectCompensation } from '@/entities/object/model/object-compensation.types';
import type { PayContour, StaffingPosition } from '@/entities/object/model/object-scheduling.types';
import { dayLabel, positionPay, revisionsAt } from '../model/schedule-context';
import styles from './object-scheduling.module.css';

export function PositionSummary({
  position,
  day,
  pay,
  contours,
}: {
  position: StaffingPosition;
  day: string;
  pay: ObjectCompensation | null | undefined;
  contours: PayContour[];
}) {
  const { active, next } = revisionsAt(position, day);
  const plan = active ?? next;
  if (!plan || plan.archived) return <p>Позиция в архиве</p>;
  const date = active ? day : plan.effectiveFrom;
  const ids = [...new Set(plan.groups.flatMap((group) => group.timeRanges.map((t) => t.contourId ?? null)))];
  const title = (id: string | null) =>
    !id ? 'Основные условия' : (contours.find((c) => c.id === id)?.name ?? 'Условие ' + (ids.indexOf(id) + 1));
  return (
    <div className={styles.rotation}>
      <div className={styles.planMeta}>
        <strong>{active ? 'Сейчас' : 'С ' + dayLabel(date)}</strong>
        <span>На смене · {plan.requiredPerShift}</span>
        <span>Мест · {plan.headcount ?? 'не задано'}</span>
      </div>
      {plan.groups.map((group) => {
        const assigned = group.assignments.filter((a) => a.from <= date && (!a.to || a.to >= date)).length;
        return (
          <div key={group.key} className={styles.groupLine}>
            <div>
              <strong>{group.name}</strong>
              {plan.template.kind !== 'weekly' && <small>Сдвиг · {group.offsetDays} дн.</small>}
            </div>
            <div>
              {group.timeRanges.map((range) => (
                <div key={range.key}>
                  {range.start}–{range.end}
                  {range.endDayOffset ? ' +1 д.' : ''}
                  {ids.length > 1 && <small>{title(range.contourId ?? null)}</small>}
                </div>
              ))}
            </div>
            <span>{assigned ? 'Назначено · ' + assigned : 'Нет назначений'}</span>
          </div>
        );
      })}
      {ids.map((id) => (
        <div key={id ?? 'base'} className={styles.payLine}>
          <span>{title(id)}</span>
          <strong>
            {positionPay(
              pay,
              position.id,
              id,
              date,
              contours.find((c) => c.id === id),
            )}
          </strong>
        </div>
      ))}
      {active && next && (
        <small>
          С {dayLabel(next.effectiveFrom)} · {next.archived ? 'архив' : 'новая версия графика'}
        </small>
      )}
    </div>
  );
}
