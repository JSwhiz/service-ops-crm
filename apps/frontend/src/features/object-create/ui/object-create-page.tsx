'use client';

import { workspaceObjectDetail } from '@/shared/config/workspace';

import { useRouter } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';

import type { CounterpartyReference } from '@/entities/counterparty/model/counterparty.types';
import { listCounterpartyReferences } from '@/entities/counterparty/api/counterparty-client';
import { createObject } from '@/entities/object/api/object-client';
import { WindowCleaningFields } from '@/entities/object/ui/window-cleaning-fields';
import { windowCleaningDraft, windowCleaningPayload, windowCleaningValidation, type WindowCleaningDraft } from '@/entities/object/lib/window-cleaning';
import { listEmployees } from '@/entities/employee/api/employee-client';
import { money } from '@/features/object-scheduling/model/schedule-context';
import { KlinGuide } from './klin-guide';
import { PositionsEditor } from '@/features/object-scheduling/ui/positions-editor';
import { previewNewObjectSchedule } from '@/entities/object/api/object-scheduling-client';
import { PayContourEditor } from '@/features/object-scheduling/ui/pay-contour-editor';
import { contourPayload, newContourDraft, type ContourDraft } from '@/features/object-scheduling/model/contour-draft';
import { positionPayload, type PositionDraft } from '@/features/object-scheduling/model/schedule-draft';
import { ObjectServiceAreas, ObjectSetupEditor } from '@/features/object-setup/ui/object-setup-editor';
import { OBJECT_CREATE_SECTIONS } from '@/features/object-create/model/object-create-sections';
import { createPayloadForAccess, projectCreatePositions } from '@/features/object-create/model/object-create-access';
import { revealSectionValidationIssue, type SectionValidationIssue } from '@/features/object-create/model/section-validation';
import { isNativeValidationIssueResolved } from '@/features/object-create/model/stale-native-validation';
import { budgetMonthError, setupDraft, setupPayload } from '@/features/object-setup/model/setup-draft';
import type { SetupBudgetCategory, SetupCapabilities } from '@/entities/object/model/object-setup.types';
import { ContactEditor, contactPayload, newContactDraft, type ContactDraft } from '@/features/object-contacts/ui/contact-editor';
import { SeasonFields } from '@/features/object-planning/ui/season-fields';
import { seasonPlanningPayload } from '@/features/object-planning/model/season-planning';
import { useConfirm } from '@/shared/ui/overlays';
import { ApiError, fetcher } from '@/shared/api/fetcher';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';
import { useCreateDraft } from '@/shared/drafts';
import { readSavedObjectDraft, removeSavedObjectDraft, saveObjectDraft } from '../model/saved-object-draft';
import { useCreateNavigation, useCreateReturnFocus } from '@/shared/create-navigation/create-navigation';
import { Alert, BackLink, PageHeader, Surface } from '@/shared/ui/foundation';
import { usePageExitGuard } from '@/shared/lib/use-page-exit-guard';
import { isSavedWithoutAccess } from '@/shared/api/saved-without-access';
import {
  listSystemUsers,
  type SystemUserOption,
} from '@/entities/user/api/user-client';
import { useAuth } from '@/shared/auth/use-auth';
import { ObjectCompensationProfiles } from '@/features/object-compensation/ui/object-compensation-profiles';
import {
  getInvalidObjectScheduleProfiles,
  type ObjectCompensationProfilesValue,
} from '@/features/object-compensation/ui/object-compensation-profiles';
import {
  getUserDisplayName,
  getUserSecondaryLabel,
} from '@/shared/lib/display-name';
import { SearchableSelect } from '@/shared/ui/searchable-select/searchable-select';
import { useFloatingPosition } from '@/shared/ui/overlays/use-floating-position';
import { DateInputDraftContext } from '@/shared/ui/date-picker/date-picker';

import { SelectField } from '@/shared/ui/searchable-select/select-field';
import styles from './new-object.module.css';
import { Button, IconButton } from '@/shared/ui/foundation';
import { CheckIcon, ChevronDownIcon, PlusIcon, TrashIcon } from '@/shared/ui/icons/icons';

interface ManagerMultiSelectProps {
  options: SystemUserOption[];
  value: string[];
  onChange: (userIds: string[]) => void;
  disabled?: boolean;
}

function ManagerMultiSelect({
  options,
  value,
  onChange,
  disabled = false,
}: ManagerMultiSelectProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const popoverPosition = useFloatingPosition(open, triggerRef, popoverRef, true);
  const normalizedQuery = query.trim().toLocaleLowerCase('ru');

  const visibleOptions = options
    .filter((candidate) => {
      if (!normalizedQuery) return true;
      return `${candidate.fullName} ${candidate.login}`
        .toLocaleLowerCase('ru')
        .includes(normalizedQuery);
    })
    .sort((left, right) => {
      const leftSelected = value.includes(left.id);
      const rightSelected = value.includes(right.id);
      if (leftSelected !== rightSelected) return leftSelected ? -1 : 1;
      return getUserDisplayName(left).localeCompare(getUserDisplayName(right), 'ru');
    });

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && rootRef.current?.contains(event.target as Node)) {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));

    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selectedUsers = options.filter((candidate) => value.includes(candidate.id));
  const triggerLabel =
    selectedUsers.length === 0
      ? 'Выберите менеджеров'
      : selectedUsers.length === 1
        ? getUserDisplayName(selectedUsers[0])
        : `Выбрано: ${selectedUsers.length}`;

  const toggle = (userId: string): void => {
    onChange(
      value.includes(userId)
        ? value.filter((item) => item !== userId)
        : [...value, userId],
    );
  };

  return (
    <div className={styles.managerSelect} ref={rootRef}>
      <span className={styles.fieldLabel}>Менеджеры</span>

      <button
        ref={triggerRef}
        type="button"
        className={styles.selectTrigger}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className={selectedUsers.length === 0 ? styles.triggerPlaceholder : undefined}>
          {triggerLabel}
        </span>
        <ChevronDownIcon />
      </button>

      {open ? (
        <div
          ref={popoverRef}
          className={`${styles.selectPopover} ${styles.managerPopover}`}
          popover="manual"
          style={{ left: popoverPosition?.left, top: popoverPosition?.top, maxHeight: Math.min(340, popoverPosition?.maxHeight ?? 340), visibility: popoverPosition ? 'visible' : 'hidden' }}
        >
          <div className={styles.managerSearchWrap}>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="ФИО или логин"
              aria-label="Поиск менеджера"
            />
          </div>

          <div className={styles.managerOptions} role="listbox" aria-label="Менеджеры" aria-multiselectable="true">
            {visibleOptions.length > 0 ? (
              visibleOptions.map((candidate) => {
                const selected = value.includes(candidate.id);
                const secondary = getUserSecondaryLabel(candidate);
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={styles.managerOption}
                    data-selected={selected ? 'true' : 'false'}
                    key={candidate.id}
                    onClick={() => toggle(candidate.id)}
                  >
                    <span className={styles.managerCheckbox} aria-hidden="true">
                      {selected ? <CheckIcon /> : null}
                    </span>
                    <span className={styles.managerCopy}>
                      <strong>{getUserDisplayName(candidate)}</strong>
                      {secondary ? <span>{secondary}</span> : null}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className={styles.emptyManagers}>По этому запросу никого не найдено.</div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: 'active', label: 'Активный' },
  { value: 'frozen', label: 'Заморожен' },
  { value: 'archived', label: 'Архив' },
];

type ObjectCreateForm = ObjectCompensationProfilesValue & WindowCleaningDraft & {
  name: string;
  internalName: string;
  address: string;
  status: string;
  summerWindowCleaning: boolean;
  engineeringRequired: boolean;
  winterTractorMode: 'none' | 'with_removal' | 'without_removal';
  notes: string;
  instructionStepsText: string;
};

interface ObjectCreateDraft {
  form?: ObjectCreateForm;
  setup?: ReturnType<typeof setupDraft>;
  positions?: PositionDraft[];
  payContours?: ContourDraft[];
  contacts?: ContactDraft[];
  automaticSeasons?: boolean;
  summerStartsOn?: string;
  winterStartsOn?: string;
  dateInputDrafts?: Record<string, string>;
  responsibleUserId?: string;
  managerUserIds?: string[];
  counterpartyId?: string;
}

export function ObjectCreatePage(): React.JSX.Element | null {
  const { user } = useAuth();
  return user ? <ObjectCreateDraftLoader key={user.id} userId={user.id} /> : null;
}

function createSeasonBoundaryError(automatic: boolean, summer: string, winter: string): string | undefined {
  if (automatic && summer && winter && summer.slice(5) === winter.slice(5)) {
    return 'Выберите дату, отличную от начала лета.';
  }
}

function ObjectCreateDraftLoader({ userId }: { userId: string }): React.JSX.Element | null {
  const [saved, setSaved] = useState<{ value: ObjectCreateDraft | null } | null>(null);
  useEffect(() => {
    try {
      setSaved({ value: readSavedObjectDraft<ObjectCreateDraft>(window.sessionStorage, userId) });
    } catch {
      setSaved({ value: null });
    }
  }, [userId]);

  return saved ? <ObjectCreateFormPage userId={userId} savedDraft={saved.value} /> : null;
}

function ObjectCreateFormPage({ userId, savedDraft }: {
  userId: string;
  savedDraft: ObjectCreateDraft | null;
}): React.JSX.Element {
  const router = useRouter();
  const navigation = useCreateNavigation();
  const { user } = useAuth();
  const accessRevision = useAccessRevision();
  const [confirmOmissions, omissionDialog] = useConfirm();
  const [confirmExit, exitDialog] = useConfirm();
  const returnFocus = useCreateReturnFocus();
  const draft = useCreateDraft<ObjectCreateDraft>('object-create', {});
  const [initialDraft] = useState(() => draft.dirty ? draft.value : (savedDraft ?? draft.value));
  const [hasSavedDraft, setHasSavedDraft] = useState(!!savedDraft);
  const [draftNotice, setDraftNotice] = useState<string | null>(savedDraft ? 'Черновик восстановлен из этой вкладки.' : null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [budgetValidationRequested, setBudgetValidationRequested] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [guided, setGuided] = useState(workspaceObjectDetail);
  const [activeSection, setActiveSection] = useState('basic');
  const [createdWithoutAccess, setCreatedWithoutAccess] = useState(false);
  const fallbackSearch = navigation.getTargetSearchParams().toString();
  const fallback = `/objects${fallbackSearch ? `?${fallbackSearch}` : ''}`;
  const closeContext = navigation.closeContext(fallback);
  const returnTo = closeContext.kind === 'intercepted' && /^\/objects(?:[?#]|$)/.test(closeContext.returnTo)
    ? closeContext.returnTo : fallback;

  const [form, setForm] = useState<ObjectCreateForm>(initialDraft.form ? { ...initialDraft.form, ...windowCleaningDraft(initialDraft.form) } : {
    name: '',
    internalName: '',
    address: '',
    status: 'active',
    summerWindowCleaning: false,
    windowCleaningMode: 'notprovided',
    windowCleaningSeasons: [],
    engineeringRequired: false,
    winterTractorMode: 'none' as 'none' | 'with_removal' | 'without_removal',
    paymentType: 'monthly' as 'monthly' | 'daily',
    monthlySalary: '0',
    dailyRate: '0',
    paymentScheduleCode: '5/2',
    paymentScheduleWeekdays: [] as string[],
    paymentScheduleCycleStartDate: '',
    summerPaymentType: 'monthly' as 'monthly' | 'daily',
    summerMonthlySalary: '0',
    summerDailyRate: '0',
    summerScheduleCode: '5/2',
    summerScheduleWeekdays: [] as string[],
    summerScheduleCycleStartDate: '',
    winterPaymentType: 'monthly' as 'monthly' | 'daily',
    winterMonthlySalary: '0',
    winterDailyRate: '0',
    winterScheduleCode: '5/2',
    winterScheduleWeekdays: [] as string[],
    winterScheduleCycleStartDate: '',
    notes: '',
    instructionStepsText: '',
  });

  const [responsibles, setResponsibles] = useState<{ revision: string; options: SystemUserOption[]; error: string | null } | null>(null);
  const [managers, setManagers] = useState<{ revision: string; options: SystemUserOption[]; error: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nativeIssues, setNativeIssues] = useState<(SectionValidationIssue & {
    control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  })[]>([]);
  const visibleNativeIssues = nativeIssues.filter(issue => !isNativeValidationIssueResolved(issue.control));
  const [localSubmitting, setIsSubmitting] = useState(false);
  const submitLock = useRef(false);
  const isSubmitting = localSubmitting || draft.submitting;
  const [setup, setSetup] = useState(() => ({ ...setupDraft(), ...initialDraft.setup }));
  const [positions, setPositions] = useState<PositionDraft[]>(initialDraft.positions ?? []);
  const [payContours, setPayContours] = useState<ContourDraft[]>(initialDraft.payContours ?? []);
  const [contacts, setContacts] = useState<ContactDraft[]>(initialDraft.contacts ?? []);
  const [automaticSeasons, setAutomaticSeasons] = useState(initialDraft.automaticSeasons ?? false);
  const [summerStartsOn, setSummerStartsOn] = useState(initialDraft.summerStartsOn ?? '');
  const [winterStartsOn, setWinterStartsOn] = useState(initialDraft.winterStartsOn ?? '');
  const [seasonValidationRequested, setSeasonValidationRequested] = useState(false);
  const matchingSeasons = createSeasonBoundaryError(automaticSeasons, summerStartsOn, winterStartsOn);
  const [dateInputDrafts, setDateInputDrafts] = useState(initialDraft.dateInputDrafts ?? {});
  const changeDateInputDraft = (key: string, text: string | null): void => {
    setDateInputDrafts(current => {
      if (text !== null) return current[key] === text ? current : { ...current, [key]: text };
      if (!Object.hasOwn(current, key)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };
  const [responsibleUserId, setResponsibleUserId] = useState(initialDraft.responsibleUserId ?? '');
  const [managerUserIds, setManagerUserIds] = useState<string[]>(initialDraft.managerUserIds ?? []);
  const [counterpartyId, setCounterpartyId] = useState(initialDraft.counterpartyId ?? '');
  const employeeIds = [...new Set(positions.flatMap(position => position.groups.flatMap(group => group.assignments.map(assignment => assignment.employeeId))))].sort();
  const creationContext = JSON.stringify({ status: form.status, responsibleUserId: responsibleUserId || undefined, managerUserIds: [...managerUserIds].sort(), employeeIds });
  const [projectionRetry, setProjectionRetry] = useState(0);
  const scope = `${accessRevision}:${projectionRetry}:${creationContext}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [projection, setProjection] = useState<{ scope: string; value: { base: boolean; rates: boolean; materials: boolean; setup: { core: boolean; contract: boolean; budgets: boolean; coefficient: boolean }; schedule: boolean; contours: boolean; selectPayConditions: boolean; counterparty: boolean; preview: boolean; employees: Record<string, boolean> } } | null>(null);
  const [projectionError, setProjectionError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setProjectionError(null);
    void fetcher<NonNullable<typeof projection>['value']>('/objects/creation-capabilities', { method: 'POST', body: creationContext })
      .then(value => { if (active) setProjection({ scope, value }); })
      .catch((caught: unknown) => { if (active) setProjectionError(caught instanceof Error ? caught.message : 'Не удалось проверить права создания.'); });
    return () => { active = false; };
  }, [scope, creationContext, projectionRetry]);
  const createCaps = projection?.scope === scope && !projectionError ? projection.value : null;
  const currentDraft = { form, setup, positions, payContours, contacts, automaticSeasons, summerStartsOn, winterStartsOn, dateInputDrafts, responsibleUserId, managerUserIds, counterpartyId };
  const serializedDraft = JSON.stringify(currentDraft);
  const savedSnapshot = useRef<string | null>(draft.dirty ? null : serializedDraft);
  const dirty = serializedDraft !== savedSnapshot.current;
  usePageExitGuard(dirty && !isSubmitting && !createdWithoutAccess, confirmExit);

  const goToRegistry = (): void => {
    draft.clear();
    returnFocus(returnTo);
    router.replace(returnTo, { scroll: false });
  };

  const requestClose = async (): Promise<void> => {
    if (isSubmitting) return;
    if (dirty && !await confirmExit({
      title: 'Вернуться к объектам?',
      consequence: hasSavedDraft
        ? 'Правки после последнего сохранения будут потеряны. Сохранённый черновик останется.'
        : 'Несохранённые данные будут потеряны.',
      confirmLabel: 'Вернуться без сохранения',
      tone: 'danger',
    })) return;
    goToRegistry();
  };

  const changeSection = (id: string): void => {
    setActiveSection(id);
    window.requestAnimationFrame(() => formRef.current?.scrollIntoView({ block: 'start' }));
  };
  useEffect(() => {
    draft.setValue(currentDraft);
    if (!dirty) draft.setDirty(false);
  }, [serializedDraft, dirty]);

  const persistDraft = (): void => {
    try {
      saveObjectDraft(window.sessionStorage, userId, currentDraft);
      savedSnapshot.current = serializedDraft;
      draft.setDirty(false);
      setHasSavedDraft(true);
      setDraftError(null);
      setDraftNotice('Черновик сохранён. Его можно открыть снова в этой вкладке.');
    } catch {
      setDraftError('Не удалось сохранить черновик в браузере. Введённые данные остаются в открытой форме.');
    }
  };

  const deleteSavedDraft = (): void => {
    try {
      removeSavedObjectDraft(window.sessionStorage, userId);
      savedSnapshot.current = null;
      draft.setDirty(true);
      setHasSavedDraft(false);
      setDraftError(null);
      setDraftNotice('Сохранённая копия удалена. Введённые данные остались в форме.');
    } catch {
      setDraftError('Не удалось удалить сохранённый черновик.');
    }
  };

  const allowCreateObject = user?.capabilities?.canCreateObject ?? false;
  const allowLinkCounterparty =
    (user?.capabilities?.canLinkCounterpartyObjects ?? false) && (createCaps?.counterparty ?? false);
  const [resolvedCounterparty, setResolvedCounterparty] = useState<{ revision: string; value: CounterpartyReference } | null>(null);
  useEffect(() => {
    if (!allowLinkCounterparty || !counterpartyId) return;
    let active = true;
    void listCounterpartyReferences({ selectedId: counterpartyId, limit: 1 }).then(options => {
      const value = options.find(candidate => candidate.id === counterpartyId);
      if (active) setResolvedCounterparty(value ? { revision: accessRevision, value } : null);
    }).catch(() => { if (active) setResolvedCounterparty(null); });
    return () => { active = false; };
  }, [allowLinkCounterparty, counterpartyId, accessRevision]);
  const selectedCounterparty = allowLinkCounterparty && resolvedCounterparty?.revision === accessRevision &&
    resolvedCounterparty.value.id === counterpartyId ? resolvedCounterparty.value : null;

  const allowEmployees = !!user?.capabilities?.canAccessEmployeesHr && !!createCaps?.schedule;
  const canEditInitialBudget = createCaps?.setup.budgets ?? false;
  const setupCapabilities: SetupCapabilities = {
    canEditCore: createCaps?.setup.core ?? false, canViewContractAmount: createCaps?.setup.contract ?? false, canEditContractAmount: createCaps?.setup.contract ?? false,
    canViewBudgets: allowCreateObject && canEditInitialBudget, canEditBudgets: canEditInitialBudget,
    // Object-scoped coefficient capability is returned after creation; do not infer it from identity.
    canViewCoefficient: createCaps?.setup.coefficient ?? false, canEditCoefficient: createCaps?.setup.coefficient ?? false,
  };

  const compensationProfiles: ObjectCompensationProfilesValue = {
    paymentType: form.paymentType,
    dailyRate: form.dailyRate,
    monthlySalary: form.monthlySalary,
    paymentScheduleCode: form.paymentScheduleCode,
    paymentScheduleWeekdays: form.paymentScheduleWeekdays,
    paymentScheduleCycleStartDate: form.paymentScheduleCycleStartDate,
    summerPaymentType: form.summerPaymentType,
    summerDailyRate: form.summerDailyRate,
    summerMonthlySalary: form.summerMonthlySalary,
    summerScheduleCode: form.summerScheduleCode,
    summerScheduleWeekdays: form.summerScheduleWeekdays,
    summerScheduleCycleStartDate: form.summerScheduleCycleStartDate,
    winterPaymentType: form.winterPaymentType,
    winterDailyRate: form.winterDailyRate,
    winterMonthlySalary: form.winterMonthlySalary,
    winterScheduleCode: form.winterScheduleCode,
    winterScheduleWeekdays: form.winterScheduleWeekdays,
    winterScheduleCycleStartDate: form.winterScheduleCycleStartDate,
  };
  const invalidScheduleProfiles = getInvalidObjectScheduleProfiles(compensationProfiles, automaticSeasons);

  useEffect(() => {
    let active = true;
    setResponsibles(null);
    setManagers(null);
    if (allowCreateObject) {
      const load = (purpose: 'object_responsible' | 'object_manager', setResult: typeof setResponsibles) => {
        void listSystemUsers({ purpose }).then(options => {
          if (active) setResult({ revision: accessRevision, options, error: null });
        }).catch((caught: unknown) => {
          if (active) setResult({ revision: accessRevision, options: [], error: caught instanceof Error && caught.message ? caught.message : 'Не удалось загрузить пользователей системы.' });
        });
      };
      load('object_responsible', setResponsibles);
      load('object_manager', setManagers);
    }
    return () => { active = false; };
  }, [allowCreateObject, accessRevision]);

  const responsibleResult = allowCreateObject && responsibles?.revision === accessRevision ? responsibles : null;
  const managerResult = allowCreateObject && managers?.revision === accessRevision ? managers : null;
  const referencesReady = (!responsibleUserId || (!!responsibleResult && !responsibleResult.error)) &&
    (!managerUserIds.length || (!!managerResult && !managerResult.error));
  const managerCandidates = (managerResult?.options ?? []).filter((candidate) => candidate.id !== user?.id);
  const responsibleOptions = (responsibleResult?.options ?? []).map((candidate) => ({
    value: candidate.id,
    label: getUserDisplayName(candidate),
    description: getUserSecondaryLabel(candidate) || undefined,
    searchText: `${candidate.fullName} ${candidate.login}`,
  }));

  const findBudgetIssues = () => canEditInitialBudget ? setup.budgets.filter(row => budgetMonthError(row)) : [];
  const invalidBudgetMonths = budgetValidationRequested ? findBudgetIssues() : [];
  const revealBudgetMonth = (category: SetupBudgetCategory) => {
    setActiveSection('payment');
    window.requestAnimationFrame(() => {
      formRef.current?.querySelector<HTMLInputElement>(`[data-budget-month="${category}"]`)?.focus();
    });
  };

  const revealField = (issue: SectionValidationIssue) => {
    revealSectionValidationIssue(issue, id => setActiveSection(id === 'articles' ? 'payment' : id === 'setup' ? 'contract' : id), (callback) => window.requestAnimationFrame(callback));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (isSubmitting || submitLock.current) return;
    setGuided(false);
    setError(null);

    const windowError = windowCleaningValidation(form);
    if (windowError) { setError(windowError); setActiveSection('payment'); return; }

    setNativeIssues([]);
    setSeasonValidationRequested(true);

    if (!allowCreateObject || !createCaps?.base) {
      setError('Создание объекта сейчас недоступно. Проверьте выданные права или обновите доступ.');
      return;
    }
    if (!referencesReady) {
      setError('Не удалось подтвердить выбранную команду. Введённые данные остались в форме.');
      return;
    }

    const invalidMonths = findBudgetIssues();
    setBudgetValidationRequested(true);
    const fields = event.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea');
    const invalidFields = Array.from(fields)
      .filter(control => !control.hasAttribute('data-budget-month') && !control.closest('[data-schedule-preview]') && control.willValidate && !control.validity.valid)
      .map(control => ({
        control,
        sectionId: control.closest('[data-create-section]')?.getAttribute('data-create-section') ?? null,
        message: control.validationMessage || 'Проверьте значение поля.',
      }));
    setNativeIssues(invalidFields);
    const firstInvalidField = invalidFields[0];
    const firstInvalidMonth = invalidMonths[0];
    if (firstInvalidField || firstInvalidMonth) {
      if (firstInvalidField) revealField(firstInvalidField);
      else if (firstInvalidMonth) revealBudgetMonth(firstInvalidMonth.category);
      return;
    }

    if (createCaps.rates && matchingSeasons) {
      const winterDate = formRef.current?.querySelector<HTMLInputElement>('#object-season-winter-start');
      if (winterDate) revealField({ sectionId: 'payment', control: winterDate, message: matchingSeasons });
      return;
    }

    if (createCaps.rates && invalidScheduleProfiles.length > 0) {
      setActiveSection('payment');
      setError(`Проверьте график в профилях: ${invalidScheduleProfiles.join(', ')}.`);
      return;
    }

    const projectedPositions = projectCreatePositions(positions, createCaps);
    const omitted: string[] = [];
    if (!createCaps.rates && (automaticSeasons || summerStartsOn || winterStartsOn ||
      [form.paymentType, form.summerPaymentType, form.winterPaymentType].some(value => value !== 'monthly') ||
      [form.paymentScheduleCode, form.summerScheduleCode, form.winterScheduleCode].some(value => value !== '5/2') ||
      [form.paymentScheduleWeekdays, form.summerScheduleWeekdays, form.winterScheduleWeekdays].some(value => value.length > 0) ||
      [form.paymentScheduleCycleStartDate, form.summerScheduleCycleStartDate, form.winterScheduleCycleStartDate].some(Boolean) ||
      [form.dailyRate, form.monthlySalary, form.summerDailyRate, form.summerMonthlySalary, form.winterDailyRate, form.winterMonthlySalary].some(value => Number(value) !== 0))) omitted.push('условия оплаты и сезоны');
    if (createCaps.rates && !automaticSeasons && (
      [form.summerPaymentType, form.winterPaymentType].some(value => value !== 'monthly') ||
      [form.summerScheduleCode, form.winterScheduleCode].some(value => value !== '5/2') ||
      [form.summerScheduleWeekdays, form.winterScheduleWeekdays].some(value => value.length > 0) ||
      [summerStartsOn, winterStartsOn, form.summerScheduleCycleStartDate, form.winterScheduleCycleStartDate].some(Boolean) ||
      [form.summerDailyRate, form.summerMonthlySalary, form.winterDailyRate, form.winterMonthlySalary].some(value => Number(value) !== 0)
    )) omitted.push('введённые летние и зимние тарифы при выключенной сезонности');
    if (!createCaps.materials && form.instructionStepsText.trim()) omitted.push('инструкции');
    if ((!createCaps.setup.core && (setup.legalName || setup.areaSqM || setup.interiorCleaning !== null || setup.exteriorCleaning !== null || setup.interiorAreaSqM || setup.exteriorAreaSqM || setup.plannedLaunchDate || setup.contractStartsOn || setup.contractEndsOn || setup.salesResponsibleUserId)) || (!createCaps.setup.contract && setup.contractMonthlyAmount) || (!createCaps.setup.budgets && setup.budgets.length) || (!createCaps.setup.coefficient && setup.coefficient)) omitted.push('настройки и бюджет');
    if (!createCaps.contours && payContours.length) omitted.push('отдельные условия оплаты');
    if (projectedPositions.omittedPositions) omitted.push('недоступные позиции');
    if (projectedPositions.omittedAssignments) omitted.push('недоступные назначения сотрудников');
    if (!allowLinkCounterparty && counterpartyId) omitted.push('связь с контрагентом');
    submitLock.current = true;
    if (omitted.length && !await confirmOmissions({ title: 'Создать объект без части данных?', consequence: `Не будут сохранены: ${omitted.join(', ')}. Отмена сохранит весь черновик.`, confirmLabel: 'Создать без этих данных' })) { submitLock.current = false; return; }
    if (scopeRef.current !== scope) { submitLock.current = false; setError('Права или выбранные данные изменились. Проверьте форму ещё раз.'); return; }
    setIsSubmitting(true);

    try {
      const result = await draft.submit(() => createObject(createPayloadForAccess({
        contacts: contacts.map(contactPayload),
        name: form.name.trim(),
        internalName: form.internalName.trim() || undefined,
        address: form.address.trim(),
        status: form.status,
        summerWindowCleaning: form.summerWindowCleaning,
        ...windowCleaningPayload(form),
        engineeringRequired: form.engineeringRequired,
        winterTractorMode: form.winterTractorMode,
        notes: form.notes.trim() || undefined,
        managerUserIds,
        responsibleUserId: responsibleUserId || undefined,
      }, {
        rates: createCaps.rates,
        materials: createCaps.materials,
        setup: createCaps.setup.core || createCaps.setup.contract || createCaps.setup.budgets || createCaps.setup.coefficient,
        contours: createCaps.contours,
        positions: projectedPositions.positions.length > 0,
        counterparty: allowLinkCounterparty && !!counterpartyId,
      }, {
        rates: () => ({
        planning: seasonPlanningPayload(automaticSeasons, summerStartsOn, winterStartsOn),
        seasonMode: null,
        paymentType: form.paymentType,
        monthlySalary: Number(form.monthlySalary) || 0,
        dailyRate: Number(form.dailyRate) || 0,
        paymentScheduleCode: form.paymentScheduleWeekdays.length ? null : form.paymentScheduleCode || '5/2',
        paymentScheduleWeekdays: form.paymentScheduleWeekdays,
        paymentScheduleCycleStartDate: form.paymentScheduleWeekdays.length || form.paymentScheduleCode === '5/2' ? null : form.paymentScheduleCycleStartDate,
        ...(automaticSeasons ? {
        summerPaymentType: form.summerPaymentType,
        summerMonthlySalary: Number(form.summerMonthlySalary) || 0,
        summerDailyRate: Number(form.summerDailyRate) || 0,
        summerScheduleCode: form.summerScheduleWeekdays.length ? null : form.summerScheduleCode || '5/2',
        summerScheduleWeekdays: form.summerScheduleWeekdays,
        summerScheduleCycleStartDate: form.summerScheduleWeekdays.length || form.summerScheduleCode === '5/2' ? null : form.summerScheduleCycleStartDate,
        winterPaymentType: form.winterPaymentType,
        winterMonthlySalary: Number(form.winterMonthlySalary) || 0,
        winterDailyRate: Number(form.winterDailyRate) || 0,
        winterScheduleCode: form.winterScheduleWeekdays.length ? null : form.winterScheduleCode || '5/2',
        winterScheduleWeekdays: form.winterScheduleWeekdays,
        winterScheduleCycleStartDate: form.winterScheduleWeekdays.length || form.winterScheduleCode === '5/2' ? null : form.winterScheduleCycleStartDate,
        } : {}),
        }),
        materials: () => ({ instructionSteps: form.instructionStepsText.split('\n').map((step) => step.trim()).filter(Boolean) }),
        setup: () => ({ setup: setupPayload(setup, setupCapabilities) }),
        contours: () => ({ payContours: payContours.map(contourPayload) }),
        positions: () => ({ staffingPositions: projectedPositions.positions.map(positionPayload) }),
        counterparty: () => ({ counterpartyId }),
      })));
      draft.clear();
      if (hasSavedDraft) {
        try { removeSavedObjectDraft(window.sessionStorage, userId); } catch {
          // Creation is already confirmed. Browser storage must not turn it into a failed submission.
        }
      }
      if (isSavedWithoutAccess(result)) { setCreatedWithoutAccess(true); return; }
      goToRegistry();
    } catch (caughtError) {
      if (caughtError instanceof ApiError && caughtError.statusCode === 400 &&
        caughtError.message === 'Некорректное поле setup: budgets.targetMonth') {
        if (scopeRef.current === scope && canEditInitialBudget) setActiveSection('payment');
        setError('Не удалось сохранить плановые статьи. Проверьте месяц у статей с периодичностью «Разово».');
        return;
      }
      setError(
        caughtError instanceof Error && caughtError.message
          ? caughtError.message
          : 'Не удалось создать объект.',
      );
    } finally {
      submitLock.current = false;
      setIsSubmitting(false);
    }
  };

  const invalidSections = new Set(visibleNativeIssues.map(issue =>
    issue.sectionId === 'articles' ? 'payment' : issue.sectionId === 'setup' ? 'contract' : issue.sectionId
  ));
  if (invalidBudgetMonths.length > 0) invalidSections.add('payment');
  const sectionHasData: Record<string, boolean> = {
    basic: Boolean(form.name.trim() && form.address.trim()),
    contract: Boolean(contacts.length || (allowLinkCounterparty && selectedCounterparty) ||
      (createCaps?.setup.core && (setup.legalName || setup.contractStartsOn || setup.contractEndsOn || setup.plannedLaunchDate || setup.salesResponsibleUserId)) ||
      (createCaps?.setup.contract && setup.contractMonthlyAmount)),
    staffing: Boolean(responsibleUserId || managerUserIds.length || (createCaps?.schedule && positions.length)),
    payment: Boolean((canEditInitialBudget && setup.budgets.length) || (createCaps?.contours && payContours.length) ||
      (createCaps?.rates && (automaticSeasons || Number(form.monthlySalary) || Number(form.dailyRate))) ||
      form.windowCleaningMode !== 'notprovided' || form.winterTractorMode !== 'none'),
    instructions: Boolean(form.engineeringRequired || form.notes.trim() || (createCaps?.materials && form.instructionStepsText.trim())),
  };
  const sectionState = (id: string): string => invalidSections.has(id) ? 'Проверьте поля' : sectionHasData[id] ? 'Есть данные' : '';
  const sectionName = (section: typeof OBJECT_CREATE_SECTIONS[number]): string => {
    const state = sectionState(section.id);
    return state ? `${section.label} · ${state}` : section.label;
  };

  if (createdWithoutAccess) return <div className="ui-page"><BackLink href="/objects">Объекты</BackLink>
    <Alert tone="success" role="status">Объект создан. Доступ изменился, поэтому данные объекта скрыты. Повторять создание не нужно.</Alert>
  </div>;

  if (!allowCreateObject) return <div className="ui-page"><BackLink href="/objects">Объекты</BackLink>
    <PageHeader title="Новый объект" />
    <Alert tone="info">У вас нет права создавать объекты.</Alert>
  </div>;

  const nameIssue = visibleNativeIssues.find(issue => issue.control.id === 'new-object-name');
  const addressIssue = visibleNativeIssues.find(issue => issue.control.id === 'new-object-address');

  return (
    <div className={`ui-page object-create-page ${styles.page}`} data-object-editor={workspaceObjectDetail ? 'create' : undefined} data-basic={activeSection === 'basic'}>
      {omissionDialog}
      {exitDialog}
      {workspaceObjectDetail && <div hidden={!guided}>
        <KlinGuide name={form.name} address={form.address}
          defaultPay={createCaps?.base && createCaps.rates ? automaticSeasons
            ? 'Ставка зависит от сезона'
            : form.paymentType==='monthly'
              ? (Number(form.monthlySalary)>0?money(Number(form.monthlySalary))+' в месяц':'Оклад не указан')
              : (Number(form.dailyRate)>0?money(Number(form.dailyRate))+' за выход':'Ставка не указана')
            : undefined}
          payLabels={new Map(createCaps?.base && createCaps.contours && createCaps.selectPayConditions && createCaps.rates ?
            payContours.map(item=>['draft:'+item.code,draftPayLabel(item)]) : [])}
          status={STATUS_OPTIONS.find(option => option.value === form.status)?.label ?? form.status}
          update={patch => setForm(prev => ({ ...prev, ...patch }))} close={() => void requestClose()}
          responsible={responsibleOptions.find(item => item.value === responsibleUserId)?.label}
          sections={OBJECT_CREATE_SECTIONS.map(item => ({ id: item.id, label: sectionName(item) }))}
          preview={!!createCaps?.base && !!createCaps.preview && guided}
          schedule={!!createCaps?.base && !!createCaps.schedule && employeeIds.every(id => createCaps.employees[id])}
          positions={createCaps?.base && createCaps.schedule && employeeIds.every(id => createCaps.employees[id]) ? positions : []}
          add={item => setPositions(prev => [...prev, item])}
          edit={section => { setGuided(false); changeSection(section); }}
          submit={() => formRef.current?.requestSubmit()}
          save={persistDraft} dirty={dirty && !!createCaps?.base} busy={isSubmitting}
          ready={!!createCaps?.base && referencesReady}
          notice={<>
            {projectionError ? <Alert tone="danger" action={<Button onClick={() => setProjectionRetry(v => v + 1)}>Повторить</Button>}>{projectionError}</Alert>
              : !createCaps ? <p role="status">Проверяем права создания…</p> : !createCaps.base ? <Alert tone="warning">Создание объекта недоступно.</Alert>
              : !referencesReady ? <p role="status">Уточните доступ к команде в форме.</p> : null}
            {draftError && <Alert tone="warning">{draftError}</Alert>}
            {draftNotice && <p role="status">{draftNotice}</p>}
          </>}
        />
      </div>}
      <div hidden={guided} style={{ display: guided ? 'none' : 'contents' }}>
      <div className={styles.pageHead}>
        {workspaceObjectDetail && <Button disabled={isSubmitting} onClick={() => { setGuided(true); window.scrollTo(0, 0); }}>К Клину</Button>}
        <button className={styles.returnLink} type="button" onClick={() => void requestClose()} disabled={isSubmitting}>
          ← К объектам
        </button>
        <PageHeader title="Новый объект" description={workspaceObjectDetail ? undefined : "Для создания нужны название и адрес. Остальное можно заполнить позже."} />
      </div>
      <div className={styles.workspace}>
        <nav className={styles.sectionMenu} aria-label="Разделы создания объекта">
          {OBJECT_CREATE_SECTIONS.map((section, index) => (
            <React.Fragment key={section.id}>
              {index === 1 ? <span className={styles.optionalLabel}>Дополнительные разделы</span> : null}
              <button
                type="button"
                aria-current={activeSection === section.id ? 'step' : undefined}
                aria-invalid={invalidSections.has(section.id) || undefined}
                onClick={() => changeSection(section.id)}
              >
                <span>{workspaceObjectDetail && <span className="object-step" aria-hidden="true">{index + 1}</span>}{section.label}</span>
                {sectionState(section.id) ? <small>{sectionState(section.id)}</small> : null}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <div className={styles.mobileSections}>
          <SelectField label={workspaceObjectDetail ? `Раздел ${OBJECT_CREATE_SECTIONS.findIndex(section => section.id === activeSection) + 1} из ${OBJECT_CREATE_SECTIONS.length}` : "Раздел формы"} value={activeSection} clearable={false} searchable={false}
            options={OBJECT_CREATE_SECTIONS.map(section => ({ value: section.id, label: sectionName(section) }))}
            onChange={changeSection} />
        </div>
        <Surface className={styles.editorPanel} padding="md">
          {workspaceObjectDetail && createCaps?.base && <h2 className="object-question">
            {({
              basic: 'Как называется объект и где он находится?',
              contract: 'С кем заключён договор?',
              staffing: 'Кто будет работать на объекте?',
              payment: 'Какие условия оплаты действуют?',
              instructions: 'Что нужно знать команде?',
            } as Record<string, string>)[activeSection]}
          </h2>}
      {projectionError ? <Alert tone="danger" action={<Button onClick={() => setProjectionRetry(value => value + 1)}>Повторить</Button>}>{projectionError}</Alert> : !createCaps ? <Alert tone="info">Проверяем права создания…</Alert> : null}
      {draftError ? <Alert tone="warning" role="alert">{draftError}</Alert> : null}
      {draftNotice ? (
        <Alert tone="info" role="status" action={hasSavedDraft
          ? <Button variant="ghost" onClick={deleteSavedDraft} disabled={isSubmitting}>Удалить сохранённую копию</Button>
          : undefined}>
          {hasSavedDraft && dirty ? 'После сохранения появились новые изменения.' : draftNotice}
        </Alert>
      ) : null}
        {error || visibleNativeIssues.length > 0 || invalidBudgetMonths.length > 0 ? (
          <Alert tone="danger" role="alert" className={styles.formError}>
            <strong>Проверьте данные объекта</strong>
            {error ? <p>{error}</p> : null}
            {visibleNativeIssues.length || invalidBudgetMonths.length ? (
              <ul className={styles.validationLinks}>
                {visibleNativeIssues.map((issue, index) => <li key={index}>
                  <button type="button" onClick={() => revealField(issue)}>
                    {issue.control.labels?.[0]?.textContent?.trim() || 'Проверить поле'} · {issue.control.validationMessage || issue.message}
                  </button>
                </li>)}
                {invalidBudgetMonths.map(row => <li key={row.category}>
                  <button type="button" onClick={() => revealBudgetMonth(row.category)}>{budgetMonthError(row)}</button>
                </li>)}
              </ul>
            ) : null}
          </Alert>
        ) : null}
      <DateInputDraftContext.Provider value={{ entries: dateInputDrafts, change: changeDateInputDraft }}>
      <form ref={formRef} id="object-create-form" className={styles.form} data-active-section={activeSection} noValidate onSubmit={handleSubmit}>
        <section data-create-section="basic" className={`${styles.section} ${styles.basicSection}`}>
          <div className={styles.sectionHeader}>
            <h2>Основные данные</h2>
          </div>

          <div className={styles.requiredFields}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="new-object-name">Название объекта <span aria-hidden="true">*</span></label>
              <input
                id="new-object-name"
                aria-invalid={Boolean(nameIssue) || undefined}
                aria-describedby={nameIssue ? 'new-object-name-error' : undefined}
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="Например, ЖК Северный"
                disabled={isSubmitting}
                required
              />
              {nameIssue ? <span className={styles.inlineError} id="new-object-name-error">{nameIssue.message}</span> : null}
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="new-object-address">Адрес <span aria-hidden="true">*</span></label>
              <input
                id="new-object-address"
                aria-invalid={Boolean(addressIssue) || undefined}
                aria-describedby={addressIssue ? 'new-object-address-error' : undefined}
                value={form.address}
                onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))}
                placeholder="Город, улица, дом"
                disabled={isSubmitting}
                required
              />
              {addressIssue ? <span className={styles.inlineError} id="new-object-address-error">{addressIssue.message}</span> : null}
            </div>
          </div>
          <div className={`${styles.fieldGrid} ${styles.basicOptions}`}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Краткое обозначение</span>
              <input
                value={form.internalName}
                onChange={(event) => setForm((prev) => ({ ...prev, internalName: event.target.value }))}
                placeholder="Для уведомлений"
                disabled={isSubmitting}
              />
            </label>
            <SelectField label="Статус" clearable={false} searchable={false} value={form.status}
              options={STATUS_OPTIONS} onChange={(value) => setForm((prev) => ({ ...prev, status: value }))} disabled={isSubmitting} />
          </div>
          {setupCapabilities.canEditCore ? <ObjectServiceAreas value={setup} onChange={setSetup} disabled={isSubmitting} /> : null}
        </section>

        <section data-create-section="contract" className={styles.section}>
            <div className={styles.sectionHeader}><h2>Привязка контрагента</h2></div>
            {allowLinkCounterparty ? (
              <div className={`${styles.field} ${styles.fullWidth}`}>
                <SearchableSelect
                  label="Контрагент"
                  value={counterpartyId}
                  options={[]}
                  selectedOption={selectedCounterparty ? { value: selectedCounterparty.id, label: selectedCounterparty.name, description: selectedCounterparty.legalName ?? undefined } : null}
                  placeholder="Без привязки"
                  searchPlaceholder="Поиск по названию"
                  emptyText="Контрагенты не найдены"
                  viewportAware
                  asyncSearch={async (query) =>
                    (await listCounterpartyReferences({ q: query, limit: 20 })).map(
                      (counterparty) => ({
                        value: counterparty.id,
                        label: counterparty.name,
                        description: counterparty.legalName ?? undefined,
                        searchText: [
                          counterparty.name,
                          counterparty.legalName,
                        ]
                          .filter(Boolean)
                          .join(' '),
                      }),
                    )
                  }
                  onChange={setCounterpartyId}
                  disabled={isSubmitting}
                />
              </div>
            ) : null}
          {allowLinkCounterparty ? <p className={styles.helperText}>Юридическое наименование в договоре можно указать отдельно.</p>
            : <p className={styles.helperText}>Привязка контрагента недоступна с текущими правами.</p>}
        </section>

        <section data-create-section="payment" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2>Оплата и сезонность</h2>
          </div>

          <AccessSnapshotBoundary blocked={!createCaps?.rates}><div className={styles.conditionsGrid}>
            <div className={styles.fullWidth}><SeasonFields automatic={automaticSeasons} summer={summerStartsOn} winter={winterStartsOn} onAutomaticChange={setAutomaticSeasons} onSummerChange={setSummerStartsOn} onWinterChange={setWinterStartsOn} boundaryError={seasonValidationRequested ? matchingSeasons : undefined} disabled={isSubmitting || !createCaps?.rates} /></div>

            <div className={`${styles.fullWidth}`}>
              <ObjectCompensationProfiles
                value={compensationProfiles}
                showSeasonalProfiles={automaticSeasons}
                validateHiddenProfiles={false}
                compact
                activeAmountOnly
                disabled={isSubmitting || !createCaps?.rates}
                onChange={(nextValue) => setForm((previous) => ({ ...previous, ...nextValue }))}
              />
            </div>
            <p className={`${styles.helperText} ${styles.fullWidth}`}>Если у команды общий месячный фонд, задайте его после создания в карточке объекта, в разделе «Бюджет и сезоны».</p>
          </div></AccessSnapshotBoundary>
        </section>

        <section data-create-section="setup" className={styles.section}>
          <AccessSnapshotBoundary blocked={!createCaps || !(createCaps.setup.core || createCaps.setup.contract || createCaps.setup.budgets || createCaps.setup.coefficient)}>
          <ObjectSetupEditor value={{ ...setup, ...(createCaps?.setup.core ? {} : { legalName: '', areaSqM: '', plannedLaunchDate: '', contractStartsOn: '', contractEndsOn: '', salesResponsibleUserId: '' }), ...(createCaps?.setup.contract ? {} : { contractMonthlyAmount: '' }), ...(canEditInitialBudget ? {} : { budgets: [] }), ...(createCaps?.setup.coefficient ? {} : { coefficient: '' }) }} onChange={(next) => setSetup((current) => ({ ...next, ...(createCaps?.setup.core ? {} : { legalName: current.legalName, areaSqM: current.areaSqM, plannedLaunchDate: current.plannedLaunchDate, contractStartsOn: current.contractStartsOn, contractEndsOn: current.contractEndsOn, salesResponsibleUserId: current.salesResponsibleUserId }), ...(createCaps?.setup.contract ? {} : { contractMonthlyAmount: current.contractMonthlyAmount }), ...(canEditInitialBudget ? {} : { budgets: current.budgets }), ...(createCaps?.setup.coefficient ? {} : { coefficient: current.coefficient }) }))} capabilities={setupCapabilities} disabled={isSubmitting}
            activeSection={activeSection === 'payment' ? 'articles' : 'contract'}
            invalidBudgetMonths={invalidBudgetMonths.map(row => row.category)}
            counterpartyLegalName={selectedCounterparty?.legalName}
            selectedSalesUser={responsibleOptions.find((option) => option.value === setup.salesResponsibleUserId)}
            searchUsers={async (q) => (await listSystemUsers({ purpose: 'object_responsible', q, limit: 20 })).map((candidate) => ({ value: candidate.id, label: getUserDisplayName(candidate), description: getUserSecondaryLabel(candidate) ?? undefined }))} />
          </AccessSnapshotBoundary>

        </section>

        <section data-create-section="staffing" className={styles.section}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitleRow}>
              <h2>Ответственные и менеджеры</h2>
            </div>
          </div>

            <div className={styles.teamGrid}>
              {!responsibleResult ? <div className={styles.notice}>Загрузка ответственных…</div> : responsibleResult.error ? <div className={styles.error}>Ответственные: {responsibleResult.error}</div> : (
              <SearchableSelect
                label="Ответственный"
                value={responsibleUserId}
                options={responsibleOptions}
                placeholder="Создатель объекта"
                searchPlaceholder="ФИО или логин"
                emptyText="Подходящие пользователи не найдены"
                clearable
                viewportAware
                onChange={setResponsibleUserId}
                disabled={isSubmitting}
              />
              )}
              {!managerResult ? <div className={styles.notice}>Загрузка менеджеров…</div> : managerResult.error ? <div className={styles.error}>Менеджеры: {managerResult.error}</div> : (
              <ManagerMultiSelect
                options={managerCandidates}
                value={managerUserIds}
                onChange={setManagerUserIds}
                disabled={isSubmitting}
              />
              )}
            </div>
        </section>

        <section data-create-section="contract" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2>Контакты объекта</h2>
            <Button icon={<PlusIcon />} size="sm" disabled={isSubmitting} onClick={() => {
              setContacts(previous => [...previous, newContactDraft()]);
              window.requestAnimationFrame(() => {
                const cards = formRef.current?.querySelectorAll('[data-draft-contact]');
                cards?.[cards.length - 1]?.querySelector<HTMLInputElement>('input')?.focus();
              });
            }}>Добавить контакт</Button>
          </div>
          <div className={styles.contactList}>
            {contacts.map((contact, index) => <section key={contact.key} className={styles.contactCard} data-draft-contact>
              <div className={styles.sectionHeader}>
                <h3>{contact.name.trim() || `Контакт ${index + 1}`}</h3>
                <IconButton aria-label={`Удалить контакт ${index + 1}`} title="Удалить контакт" disabled={isSubmitting}
                  onClick={() => setContacts(previous => previous.filter(item => item.key !== contact.key))}><TrashIcon /></IconButton>
              </div>
              <ContactEditor value={contact} disabled={isSubmitting} onChange={(next) => setContacts(previous => previous.map(item => item.key === contact.key ? next : item))} />
            </section>)}
          </div>
        </section>

        <section data-create-section="payment" className={styles.section}>
          <AccessSnapshotBoundary blocked={!createCaps?.contours}>
          <details className={styles.optionalFields} open={payContours.length > 0 || undefined}>
          <summary>Отдельные условия оплаты</summary>
          <p className={styles.helperText}>Необязательно. Для дневной и ночной работы можно явно задать разные контуры. Каждый контур оплачивается сотруднику один раз в день; разные контуры суммируются. Они применимы к оплате за выход, не к месячной модели.</p>
          {payContours.map((contour) => <div key={contour.code} className={styles.section}>
            <PayContourEditor value={contour} disabled={isSubmitting || !createCaps?.contours} onChange={(next) => setPayContours((previous) => previous.map((item) => item.code === contour.code ? next : item))} />
            <div><Button disabled={isSubmitting || positions.some((position) => position.groups.some((group) => group.intervals.some((interval) => interval.contourId === `draft:${contour.code}`)))} onClick={() => setPayContours((previous) => previous.filter((item) => item.code !== contour.code))}>Убрать условия</Button></div>
            {positions.some((position) => position.groups.some((group) => group.intervals.some((interval) => interval.contourId === `draft:${contour.code}`))) ? <p className={styles.helperText}>Чтобы убрать условия, сначала выберите другие в интервалах графика.</p> : null}
          </div>)}
          <div><Button disabled={isSubmitting} onClick={() => setPayContours((previous) => [...previous, newContourDraft()])}>Добавить условия оплаты</Button></div>
          </details>
          </AccessSnapshotBoundary>
        </section>

        <section data-create-section="staffing" className={styles.section}>
          <AccessSnapshotBoundary blocked={!createCaps?.schedule || employeeIds.some(id => !createCaps.employees[id])}>
          <p className={styles.helperText}>Добавьте штатную позицию, чтобы задать график выходов сотрудников.</p>
          <PositionsEditor value={positions} onChange={setPositions} disabled={isSubmitting || !createCaps?.schedule || employeeIds.some(id => !createCaps.employees[id])}
            contours={createCaps?.contours ? payContours.map((contour) => ({ value: `draft:${contour.code}`, label: createCaps.rates ? draftPayLabel(contour) : contour.name || 'Новые условия оплаты' })) : []} canSelectPayConditions={createCaps?.selectPayConditions ?? false}
            onPreview={createCaps?.preview ? (position, from, to) => previewNewObjectSchedule({ from, to, draft: positionPayload(position) }) : undefined}
            canAssignEmployees={allowEmployees}
            employeeAccessMessage="Кадровый реестр недоступен. Создайте объект без сотрудников; доступный состав можно выбрать позднее в «Команде»."
            searchEmployees={async (search) => {
              if (!allowEmployees) return [];
              const response = await listEmployees({ search, page: 1, limit: 20, archiveState: 'active' });
              return response.items.map((employee) => ({ value: employee.id, label: employee.fullName, description: employee.position ?? undefined }));
            }} />
          </AccessSnapshotBoundary>
        </section>

        <section data-create-section="payment" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2>Особые работы по сезонам</h2>
          </div>

          <div className={styles.fieldGrid}>
            <div className={styles.fullWidth}>
              <WindowCleaningFields value={form} onChange={next => setForm(previous => ({ ...previous, ...next }))} disabled={isSubmitting} legacySummer={form.summerWindowCleaning} />
            </div>
            <div className={`${styles.field} ${styles.fullWidth}`}>
              <SelectField
                label="Зима: трактор"
                clearable={false}
                searchable={false}
                value={form.winterTractorMode}
                options={[
                  { value: 'none', label: 'Не нужен' },
                  { value: 'with_removal', label: 'С вывозом' },
                  { value: 'without_removal', label: 'Без вывоза' },
                ]}
                onChange={(value) => setForm((prev) => ({ ...prev, winterTractorMode: value as typeof prev.winterTractorMode }))}
                disabled={isSubmitting}
              />
            </div>
          </div>
        </section>

        <section data-create-section="instructions" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2>Дополнительные работы</h2>
          </div>
          <label className={styles.checkboxField}>
            <input type="checkbox" checked={form.engineeringRequired} onChange={(event) => setForm((prev) => ({ ...prev, engineeringRequired: event.target.checked }))} disabled={isSubmitting} />
            <span>Инженерка</span>
          </label>
        </section>

        <section data-create-section="instructions" className={styles.section}>
          <AccessSnapshotBoundary blocked={!createCaps?.materials}>
          <div className={styles.sectionHeader}>
            <h2>Инструкции для объекта</h2>
          </div>

          <textarea
            className={styles.notesField}
            aria-label="Постоянные инструкции для объекта"
            value={form.instructionStepsText}
            onChange={(event) => setForm((prev) => ({ ...prev, instructionStepsText: event.target.value }))}
            placeholder="Один постоянный шаг на строку, например: Проверить входную группу"
            disabled={isSubmitting || !createCaps?.materials}
          />
          <p className={styles.helperText}>Эти инструкции действуют постоянно. Результат конкретной смены фиксируется в дневном отчёте.</p>
          </AccessSnapshotBoundary>
        </section>

        <section data-create-section="instructions" className={styles.section}>
          <div className={styles.sectionHeader}>
            <h2>Заметки об объекте</h2>
          </div>
          <textarea
            className={styles.notesField}
            aria-label="Что важно знать об объекте"
            value={form.notes}
            onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
            placeholder="Особенности объекта, договорённости, важные замечания…"
            disabled={isSubmitting}
          />
        </section>

      </form>
      </DateInputDraftContext.Provider>
        </Surface>
      {workspaceObjectDetail && createCaps?.base && <aside className="object-review" aria-label="План объекта">
        <h2 className="ui-section-title">Карточка объекта</h2>
        <strong>{form.name.trim() || 'Укажите название'}</strong>
        <p>{form.address.trim() || 'Укажите адрес'}</p>
        {OBJECT_CREATE_SECTIONS.map(section => (
          <button type="button" key={section.id} disabled={isSubmitting} onClick={() => changeSection(section.id)}>
            {sectionName(section)} <span aria-hidden="true">→</span>
          </button>
        ))}
        {createCaps.schedule && positions.map(position => (
          <p key={position.key}>
            {position.name || 'Позиция без названия'} · {position.preset === 'weekly' ? 'По дням недели' : position.preset === 'custom' ? 'Свой цикл' : position.preset}
            {' · На смену '}{position.requiredPerShift || '—'} · Групп {position.groups.length}
          </p>
        ))}
      </aside>}
      </div>
      {workspaceObjectDetail ? <nav className="object-steps" aria-label="Переход между разделами формы">
        {OBJECT_CREATE_SECTIONS.map((section, index) => {
          const offset = index - OBJECT_CREATE_SECTIONS.findIndex(entry => entry.id === activeSection);
          if (Math.abs(offset) !== 1) return null;
          return <button type="button" key={section.id} disabled={isSubmitting} onClick={() => changeSection(section.id)}>
            {offset < 0 ? '← Назад' : section.label + ' →'}
          </button>;
        })}
      </nav> : null}
      <div className={styles.actionBar}>
        <div className={styles.actions}>
          <span className={styles.saveState} role="status">
            {dirty ? 'Есть несохранённые изменения' : hasSavedDraft ? 'Черновик сохранён в этой вкладке' : 'Черновик хранится в этой вкладке'}
          </span>
          <Button type="button" onClick={persistDraft} disabled={isSubmitting || !allowCreateObject || !createCaps?.base || !dirty}>Сохранить черновик</Button>
          <Button variant="primary" type="submit" form="object-create-form" disabled={isSubmitting || !allowCreateObject || !createCaps?.base || !referencesReady}>
            {isSubmitting ? 'Создаём…' : 'Создать объект'}
          </Button>
        </div>
      </div>
      </div>
    </div>
  );
}

function draftPayLabel(item:ContourDraft){
  const title=item.name.trim()||'Новые условия оплаты';
  const base=Number(item.dailyRate);
  if(!item.dailyRate.trim()||!Number.isInteger(base)||base<0)return title+' · проверьте ставку';
  return title+' · '+ money(base)+' за выход'+(item.summerDailyRate||item.winterDailyRate?' · есть сезонные условия':'');
}
