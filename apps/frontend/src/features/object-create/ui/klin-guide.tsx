'use client';

import React, { useEffect, useRef, useState } from 'react';
import { CalendarIcon, PencilIcon } from '@/shared/ui/icons/icons';
import { Button } from '@/shared/ui/foundation';
import { applyPreset, newPositionDraft, positionPayload, schedulePresets, type PositionDraft } from '@/features/object-scheduling/model/schedule-draft';
import { DatePicker } from '@/shared/ui/date-picker/date-picker';
import { moscowDateKey } from '@/shared/ui/date-picker/date-input';
import { SchedulePreviewPanel } from '@/features/object-scheduling/ui/schedule-preview';
import { previewNewObjectSchedule } from '@/entities/object/api/object-scheduling-client';
import { dayLabel, addDays } from '@/features/object-scheduling/model/schedule-context';
import { shiftOverlaps } from '@/features/object-scheduling/model/shift-overlaps';
import styles from './klin-guide.module.css';

// The approved Workspace 3.13 illustration.
function KlinMark() {
  return (
    <svg className={styles.mark} width="82" height="66" viewBox="0 0 106 84" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="ceramic36" x2=".28" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#dde9fa" />
        </linearGradient>
        <linearGradient id="rim36">
          <stop stopColor="#072181" />
          <stop offset=".46" stopColor="#184cef" />
          <stop offset="1" stopColor="#081d79" />
        </linearGradient>
      </defs>
      <ellipse cx="52" cy="68" rx="40" ry="10" fill="#132f73" opacity=".1" />
      <path
        d="M22 61L8 68m15-5-7 11m65-13 15 7m-17-5 8 10"
        stroke="#7186ae"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path d="M7 39h92v12c0 31-92 31-92 0Z" fill="url(#rim36)" />
      <ellipse cx="53" cy="39" rx="46" ry="24" fill="url(#ceramic36)" stroke="#b6c8ed" />
      <path d="M16 56c15 12 54 16 75 0" stroke="#27b9fe" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M32 22v-6h28v6c0 10-28 10-28 0" fill="#0f31c9" />
      <ellipse cx="46" cy="16" rx="14" ry="6" fill="#fff" stroke="#b6c8ed" />
      <ellipse cx="46" cy="16" rx="9" ry="3.3" fill="#27b9fe" />
      <g transform="rotate(-5 60 43)">
        <rect x="34" y="31" width="54" height="25" rx="12.5" fill="#102453" />
        <path d="M51 40v6m20-6v6" stroke="#66e4ff" strokeWidth="5" strokeLinecap="round" />
      </g>
    </svg>
  )
}


const emptyJob = { role: '', pattern: '', need: '', from: '', anchor: '', start: '', end: '', overnight: false, cycle: [true, false] };
const prompts = {
  name: 'Как называется объект?',
  address: 'Куда приезжать на уборку?',
  hub: 'Что заполним дальше?',
  role: 'Кто нужен на объекте?',
  pattern: 'По какому графику будут работать?',
  size: 'Сколько человек нужно одновременно на смене?',
  date: 'Когда начинается работа?',
  time: 'Во сколько начинается и заканчивается смена?',
  plan: 'Весь график объекта',
  confirm: 'Всё верно с графиком?',
  review: 'Проверим объект перед созданием?',
};
type Step = keyof typeof prompts;
const path: Step[] = ['name', 'address', 'hub', 'role', 'pattern', 'size', 'date', 'time', 'confirm'];
const label = (id: string) => schedulePresets.find(item => item.value === id)?.label ?? id;

export function KlinGuide({ defaultPay, payLabels, name, address, status, update, positions, add, schedule, preview, responsible, edit, submit, save, dirty, busy, ready, notice, sections, close }: {
  defaultPay?:string;
  payLabels:Map<string,string>;
  name: string; address: string; status: string;
  update: (patch: Partial<{ name: string; address: string }>) => void;
  positions: PositionDraft[]; add: (value: PositionDraft) => void; schedule: boolean;
  preview: boolean; responsible?: string; edit: (id: string) => void; submit: () => void; save: () => void;
  dirty: boolean; busy: boolean; ready: boolean; notice: React.ReactNode;
  sections: { id: string; label: string }[]; close: () => void;
}) {
  const [step, setStep] = useState<Step>(name.trim() ? address.trim() ? 'hub' : 'address' : 'name');
  const [error, setError] = useState('');
  const [candidate,setCandidate]=useState<PositionDraft|null>(null);
  const [job, setJob] = useState(emptyJob);
  const [sourceKey, setSourceKey] = useState('');
  const source = schedule && sourceKey ? positions.find(item => item.key === sourceKey) : undefined;
  const title = useRef<HTMLHeadingElement>(null);
  const started = useRef(false);
  const planning = path.indexOf(step) >= path.indexOf('role');
  const weekly = job.pattern === 'weekly';
  const hub = step === 'hub';
  const review = step === 'review';
  const pendingJob = !!(job.role || sourceKey);
  const first = step === 'name' && !address.trim() && !positions.length;
  const plan = step === 'plan';
  const patch = (value: Partial<typeof job>) => { setError(''); setJob(prev => ({ ...prev, ...value })); };
  const go = (to: Step) => { setError(''); setStep(to); };
  useEffect(() => {
    if (started.current) {
      title.current?.focus({ preventScroll: true });
      title.current?.scrollIntoView({ block: 'nearest' });
    }
    started.current = true;
  }, [step]);
  const next = () => {
    if (busy || plan) return;
    if (step === 'name' && !name.trim()) return setError('Укажите название объекта.');
    if (step === 'address' && !address.trim()) return setError('Укажите адрес объекта.');
    if (hub || review) {
      if (pendingJob) return setError('Завершите настройку позиции или сбросьте её перед созданием объекта.');
      if (!name.trim() || !address.trim()) return go(!name.trim() ? 'name' : 'address');
      if (review && ready) submit();
      else go('review');
      return;
    }
    if (planning && !schedule) return setError('Проверьте доступ к графикам в форме.');
    if (sourceKey && !source && planning) return setError('Образец недоступен. Выберите другую позицию.');
    if (step === 'role' && !job.role.trim()) return setError('Укажите должность.');
    if (step === 'pattern' && !job.pattern) return setError('Выберите график.');
    if (source && job.pattern !== source.preset) return setError('График образца изменился. Выберите его заново.');
    if (step === 'pattern' && job.pattern === 'custom' && !job.cycle.some(Boolean)) return setError('Добавьте рабочий день.');
    if (step === 'date' && job.from && job.from < moscowDateKey()) return setError('Начало графика не может быть в прошлом.');
    if (step === 'size' && (!Number.isInteger(Number(job.need)) || Number(job.need) < 1 || Number(job.need) > 10000)) return setError('Укажите целое число от 1 до 10 000.');
    if (step === 'date' && (!job.from || (!weekly && !job.anchor))) return setError('Укажите даты начала графика и цикла.');
    if (step === 'time' && (!job.start || !job.end || (job.overnight ? job.end > job.start : job.end <= job.start))) return setError('Проверьте время и признак окончания на следующий день.');
    if (step === 'time') {
      const blank = newPositionDraft();
      const interval = { ...blank.intervals[0]!, start: job.start, end: job.end, nextDay: job.overnight };
      const position = applyPreset({ ...blank, groups: [], name: job.role.trim(), effectiveDate: job.from,
        requiredPerShift: job.need, anchorDate: weekly ? '' : job.anchor, intervals: [interval] }, job.pattern === 'custom' ? 'weekly' : job.pattern);
      if (source && job.pattern === source.preset) {
        position.preset=source.preset;
        position.weekdays = [...source.weekdays];
        position.cycle = [...source.cycle];
        position.exceptions = source.exceptions.map(item => ({ ...item }));
        position.groups = source.groups.map(group => ({
          key: crypto.randomUUID(), name: group.name, offset: group.offset, assignments: [],
          intervals: [{ ...interval, key: crypto.randomUUID() }],
        }));
      }
      if (job.pattern === 'custom' && !source) {
        position.preset = 'custom';
        position.cycle = job.cycle;
      }
      try { positionPayload(position); } catch (e) { return setError(e instanceof Error ? e.message : 'Проверьте график.'); }
      setCandidate(position);
      go('confirm');
      return;
    }
    if(step==='confirm') {
      if(!candidate || candidate.effectiveDate<moscowDateKey()) return setError('Вернитесь к датам и проверьте начало графика.');
      add(candidate);
      setCandidate(null);
      setJob(emptyJob);
      setSourceKey('');
      go('hub');
      return;
    }
    if (source && step === 'role') return go('size');
    go(path[path.indexOf(step) + 1] ?? 'hub');
  };
  const action = (title: string, value: string, click: () => void, icon: React.ReactNode = <PencilIcon size={16} />) => (
    <button className={styles.row} type="button" disabled={busy} onClick={click}>
      <span>{title}{value && <small>{value}</small>}</span><span aria-hidden="true">{icon}</span>
    </button>
  );
  return <section className={styles.guide} aria-label="Клин" data-step={step}>
    <div className={styles.top}>
      <button type="button" disabled={busy} onClick={close} aria-label="Вернуться к объектам">←</button>
      <strong>Новый объект</strong>
      <Button disabled={!dirty || busy} onClick={save} aria-label="Сохранить черновик" title="Сохранить черновик">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z" /></svg>
        <span>Сохранить черновик</span>
      </Button>
      <Button disabled={busy} onClick={() => edit(planning || plan ? 'staffing' : 'basic')}>В форму</Button>
    </div>
    {notice}
    <div className={styles.columns}>
      <div>
        <div className={styles.intro}><KlinMark /><strong>Клин<small>{planning ? 'Команда и графики' : hub || review ? 'Проверка объекта' : 'Создание объекта'}</small></strong></div>
        <h1 tabIndex={-1} ref={title}>{hub && positions.length ? 'План объекта' : prompts[step]}</h1>
        {step === 'name' && <p>Это название увидят сотрудники в списке объектов.</p>}
        {hub && !positions.length && <p>Сначала добавьте смены или перейдите к проверке объекта.</p>}
        {planning && !schedule && <Button onClick={() => go('hub')}>Вернуться к плану</Button>}
        {plan ? <>
          {schedule && preview && positions.length ? <DraftPlan key={JSON.stringify(positions)} positions={positions} /> : <p>Проверка графика недоступна.</p>}
          <div className={styles.actions}>
            <Button onClick={() => go('hub')}>← Назад</Button>
            {schedule && <Button onClick={() => edit('staffing')}>В форму</Button>}
          </div>
        </> : <form key={step} onSubmit={event => { event.preventDefault(); next(); }}>
          <fieldset disabled={busy || (planning && !schedule)}>
            {step === 'name' && <input aria-label="Название объекта" value={name} onChange={event => update({ name: event.target.value })} placeholder="Например, БЦ «Маяк»" />}
            {step === 'address' && <label>Адрес<input value={address} onChange={event => update({ address: event.target.value })} placeholder="Город, улица, дом" /></label>}
            {(hub || review) && <>
              {pendingJob && <p>Позиция ещё не добавлена в план. <Button onClick={() => { setSourceKey(''); setJob(emptyJob); setError(''); }}>Сбросить позицию</Button></p>}
              {review && <p><b>{name}</b><br />{address} · {status}</p>}
              {schedule && <>
                <h2>Команда и смены</h2>
                {!!positions.length && preview && action('Весь график объекта', 'Проверить выходы, нехватку людей и пересечения', () => go('plan'), <CalendarIcon size={16} />)}
                {positions.map(item => <React.Fragment key={item.key}>{action(item.name || 'Позиция без названия',
                  [item.preset === 'weekly' && item.weekdays.join() !== '1,2,3,4,5' ? 'Дни недели · ' + item.weekdays.join(', ') : label(item.preset), 'На смене ' + (item.requiredPerShift || '—'), 'Групп ' + item.groups.length].join(' · '), () => edit('staffing'))}</React.Fragment>)}
                {!!positions.length && <details className={styles.rotationDetails} open={review || undefined}>
                  <summary>Группы и условия оплаты</summary>
                  {positions.map(item=><div key={item.key}><strong>{item.name}</strong>
                    {item.groups.map(group=><div className={styles.phase} key={group.key}>
                      <div>{group.name}<small>Назначений · {group.assignments.length}</small></div>
                      <div>{group.intervals.map(t=><div key={t.key}>{t.start}–{t.end}{t.nextDay?' +1 д.':''}
                        <small>{t.contourId ? payLabels.get(t.contourId)??'Условия недоступны': defaultPay??'По условиям сотрудника или объекта'}</small>
                      </div>)}</div>
                    </div>)}
                  </div>)}
                  {defaultPay && <Button variant="ghost" onClick={()=>edit('payment')}>К условиям оплаты</Button>}
                </details>}
                {hub && action(job.role || sourceKey ? 'Продолжить настройку позиции' : positions.length ? 'Добавить ещё одну позицию' : 'Добавить позицию', job.role || (positions.length ? 'Другая смена или должность со своей численностью' : 'Должность, график и время работы'), () => go('role'), <CalendarIcon size={16} />)}
                {hub && !!positions.length && !job.role && !sourceKey && <details>
                  <summary>Добавить смену по образцу</summary>
                  <p>Перенесём дни, группы, сдвиги и исключения. Состав, часы и оплату задайте заново.</p>
                  {positions.map(item => <React.Fragment key={item.key}>{action(item.name || 'Позиция', label(item.preset), () => {
                    setSourceKey(item.key);
                    setJob({ ...emptyJob, pattern: item.preset, from: item.effectiveDate, anchor: item.anchorDate, cycle: item.cycle });
                    go('role');
                  })}</React.Fragment>)}
                </details>}
              </>}
              {hub && action('Кто будет вести объект?', responsible || 'Назначить менеджеров', () => edit('staffing'))}
              <h2>{review ? 'Проверить разделы' : 'Обслуживание'}</h2>
              {sections.filter(item => review || item.id !== 'staffing').map(item => <React.Fragment key={item.id}>{action(item.label, '', () => edit(item.id))}</React.Fragment>)}
            </>}
            {sourceKey && planning && <>
              <p>Образец · {source?.name || 'Недоступен'}</p>
              <Button onClick={() => { setSourceKey(''); setJob(emptyJob); go('hub'); }}>Сбросить образец</Button>
            </>}
            {step === 'role' && <label>Должность<input value={job.role} placeholder="Например, уборщик" onChange={e => patch({ role: e.target.value })} /></label>}
            {step === 'pattern' && schedulePresets.map(item => <button key={item.value} type="button" className={styles.row}
              aria-pressed={job.pattern === item.value} onClick={() => {

                patch({ pattern: item.value });
              }}>{item.label}</button>)}
            {step === 'pattern' && job.pattern === 'custom' && <>
              <p>Какие дни цикла рабочие?</p>
              <div className={styles.days}>
                {job.cycle.map((on, index) => <Button key={index} aria-pressed={on}
                  onClick={() => patch({ cycle: job.cycle.map((v, i) => i === index ? !v : v) })}>
                  {index + 1} · {on ? 'Работа' : 'Выходной'}
                </Button>)}
                <Button disabled={job.cycle.length >= 366} onClick={() => patch({ cycle: [...job.cycle, true] })}>Добавить день</Button>
                <Button disabled={job.cycle.length < 2} onClick={() => patch({ cycle: job.cycle.slice(0, -1) })}>Убрать последний</Button>
              </div>
            </>}
            {step === 'size' && <label>Человек на смене<input type="number" step="1" min="1" max="10000" value={job.need} onChange={e => patch({ need: e.target.value })} /></label>}
            {step === 'date' && <>
              <div>С какого числа действует график?<DatePicker aria-label="Начало графика" displayFormat="numeric" min={moscowDateKey()} value={job.from} onChange={value => patch({ from: value })} /></div>
              {!weekly && <div>С какой даты считать первый день цикла?<DatePicker aria-label="Первый день цикла" displayFormat="numeric" value={job.anchor} onChange={value => patch({ anchor: value })} /></div>}
            </>}
            {step === 'time' && <>
              <label>Начало<input type="time" value={job.start} onChange={e => patch({ start: e.target.value })} /></label>
              <label>Окончание<input type="time" value={job.end} onChange={e => patch({ end: e.target.value })} /></label>
              <label><input type="checkbox" checked={job.overnight} onChange={e => patch({ overnight: e.target.checked })} /> Смена заканчивается на следующий день</label>
            </>}
            {step === 'confirm' && candidate && schedule && <>
              <h2>{job.role} · {source && weekly ? 'По дням недели' : label(job.pattern)}</h2>
              <p>С {dayLabel(job.from)} · {job.start}–{job.end}{job.overnight && ' следующего дня'} · На смене {job.need}</p>
              {job.pattern === 'custom' && <p>{(source?.cycle ?? job.cycle).map(day => day ? 'Работа' : 'Выходной').join(' · ')}</p>}
              {source && weekly && <p>Дни недели · {source.weekdays.join(', ')}</p>}
              {source && <p>Групп · {source.groups.length}. Исключений · {source.exceptions.length}</p>}
              <div className={styles.phases}>
                {candidate.groups.map(group=><div key={group.key} className={styles.phase}>
                  <strong>{group.name}</strong>
                  <span>{weekly?'По дням недели':'Сдвиг · '+group.offset+' дн.'}
                    {!weekly && <small>Начало цикла · {dayLabel(addDays(job.anchor,Number(group.offset)))}</small>}
                  </span>
                </div>)}
              </div>
              {defaultPay && <p>Базовые условия · <strong>{defaultPay}</strong></p>}
              <p>Сотрудники пока не назначены. Число мест и оплату можно уточнить в форме.</p>
            </>}
            {error && <p className={styles.error} role="alert">{error}</p>}
            {planning && step!=='confirm' && <small>Позиция войдёт в черновик после подтверждения графика.</small>}
            <div className={styles.actions}>
              {step !== 'name' && <Button variant="ghost" onClick={() => go(review ? 'hub' : sourceKey && step === 'size' ? 'role' : path[path.indexOf(step) - 1] ?? 'hub')}>← Назад</Button>}
              <Button variant="primary" type="submit" disabled={review && !ready || planning && !schedule}>
                {review ? 'Создать объект' : hub ? 'Проверить объект →' : step === 'confirm' ? 'Добавить в план' : 'Далее →'}
              </Button>
            </div>
          </fieldset>
        </form>}
      </div>
      {first ? <aside className={styles.help}>
        <h2>Что понадобится</h2>
        <b>Название и адрес</b>
        <small>Начните с названия и адреса объекта.</small>
        {schedule && <>
          <b>График по желанию</b>
          <small>Укажите дни работы и сколько человек нужно на смене. Я рассчитаю группы{preview && ' и покажу график'}.</small>
        </>}
        <small>Черновик можно сохранить в этой вкладке.</small>
      </aside> : <aside><h2>Карточка объекта</h2>
        {action('Название', name || 'Не указано', () => go('name'))}
        {action('Адрес', address || 'Не указан', () => go('address'))}
        {action('Статус', status, () => edit('basic'))}
        {responsible && action('Ответственный', responsible, () => edit('staffing'))}
        {schedule && action('Позиций в плане', String(positions.length), () => edit('staffing'))}
        {schedule && positions.length > 0 && action('Начало графика', positions.map(item => item.effectiveDate).filter(Boolean).sort()[0]?.split('-').reverse().join('.') || 'Не задано', () => edit('staffing'))}
        {dirty && <small>Черновик · объект ещё не создан</small>}
      </aside>}
    </div>
  </section>;
}


// A position preview is the only schedule calculation the creation API exposes.
// Keep results separate, and never present a partial response as a complete plan.
function DraftPlan({ positions }: { positions: PositionDraft[] }) {
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const names = new Map(positions.flatMap(position => position.groups.flatMap(group =>
    group.assignments.map(a => [a.employeeId, a.employeeName] as const))));
  return <SchedulePreviewPanel draftKey={JSON.stringify(positions)} employeeNames={names}
    initialDays={7} initialDate={positions.map(p => p.effectiveDate).filter(Boolean).sort()[0]}
    onPreview={async (from, to) => {
      const drafts = positions.map(positionPayload);
      const results = [];
      for (const draft of drafts) {
        if (!active.current) throw new Error('Проверка отменена.');
        const result = await previewNewObjectSchedule({ from, to, draft });
        results.push({ ...result, name: draft.name });
      }
      const shifts = results.flatMap(r => r.shifts).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      const warnings = results.flatMap(r => r.warnings.map(w => ({ ...w, message: r.name + ' · ' + w.message })));
      if (results.length > 1 && shiftOverlaps(shifts).size) {
        warnings.push({ code: 'overlap', message: 'В плане есть пересекающиеся смены сотрудника.' });
      }
      return { from, to, shifts, warnings, recommendedGroups: null,
        coverage: results.flatMap(r => r.coverage.map(row => ({ ...row, positionName: r.name }))) };
    }} />;
}
