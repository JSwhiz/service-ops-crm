'use client';

import React from 'react';
import { Field } from '@/shared/ui/foundation';
import { DatePicker } from '@/shared/ui/date-picker/date-picker';
import styles from './season-fields.module.css';

/** No default months: annual boundaries must come from saved configuration or explicit input. */
export function SeasonFields({ automatic, summer, winter, onAutomaticChange, onSummerChange, onWinterChange, disabled, boundaryError }: {
  automatic: boolean; summer: string; winter: string; onAutomaticChange: (value: boolean) => void;
  onSummerChange: (value: string) => void; onWinterChange: (value: string) => void; disabled?: boolean; boundaryError?: string;
}): React.JSX.Element {
  return <>
    <label className="ui-inline"><input type="checkbox" checked={automatic} disabled={disabled} onChange={(event) => onAutomaticChange(event.target.checked)} /> Использовать сезонные тарифы</label>
    {automatic ? <div className={styles.boundaries}>
      <Field label="Ежегодное начало лета" required><DatePicker monthDay draftKey="season:summer" value={summer} onChange={onSummerChange} disabled={disabled} /></Field>
      <Field label="Ежегодное начало зимы" required error={boundaryError}><DatePicker id="object-season-winter-start" monthDay draftKey="season:winter" value={winter} onChange={onWinterChange} disabled={disabled} /></Field>
    </div> : null}
  </>;
}
