"use client";

import { workspaceOrders } from '@/shared/config/workspace';
import { OrderNavigation, OrdersOnDate } from '@/features/one-time-order-operations/ui/order-navigation';
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { AccessSnapshotBoundary } from '@/shared/auth/access-snapshot-boundary';
import {
  addVisitPlanEntry,
  createVisitPlan,
  getVisitPlanObjectOptions,
  getPlanHistory,
  getPlanManagers,
  getVisitPlan,
  recordPlanVisit,
  savePlanReport,
  type PlanHistory,
  type VisitPlan,
  type VisitPlanMutationResponse,
  type VisitPlanDay,
} from "@/entities/visit-plan/api/visit-plan-client";
import { isSavedWithoutAccess } from '@/shared/api/saved-without-access';
import { ApiError } from "@/shared/api/fetcher";
import {
  Alert,
  Button,
  EmptyState,
  Field,
  IconButton,
  LoadingState,
  PageHeader,
  Stack,
  Surface,
} from "@/shared/ui/foundation";
import { DatePicker } from "@/shared/ui/date-picker/date-picker";
import { Select } from "@/shared/ui/searchable-select/select";
import { SearchableSelect } from "@/shared/ui/searchable-select/searchable-select";
import { RefreshIcon, ChevronLeftIcon, ChevronRightIcon } from "@/shared/ui/icons/icons";
import styles from "./visit-plans.module.css";
import { resolveIsoDay, shiftIsoDay, visitPlanEmptyCopy } from "../calendar-date-helpers";

const historyLabels: Record<string, string> = {
  "visit_plan.created": "План создан",
  "visit_plan.entry_added": "Добавлен визит",
  "visit_plan.unplanned_added": "Добавлен внеплановый визит",
  "visit_plan.visit_recorded": "Обновлена отметка посещения",
  "visit_plan.report_saved": "Обновлён дневной отчёт",
};
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(
    new Date(),
  );
const mutationError = (error: unknown) =>
  error instanceof ApiError && error.statusCode === 409
    ? "План изменился. Обновите данные перед сохранением; введённый текст сохранён в форме."
    : "Не удалось сохранить план. Проверьте данные и права доступа.";
const visitEntryMutationError = (error: unknown) =>
  error instanceof ApiError && error.statusCode === 403
    ? "Объект недоступен в плане выбранного менеджера. Выберите другой объект; текущий выбор сохранён."
    : mutationError(error);

export default function VisitPlansPage(): React.JSX.Element {
  const searchParams = useSearchParams();
  const requestedDate = searchParams.get("date");
  const requestedManagerId = searchParams.get("managerUserId") ?? "";
  const [date, setDate] = useState(() => resolveIsoDay(requestedDate, today()));
  const [managerId, setManagerId] = useState(requestedManagerId);
  const [savedWithoutAccess, setSavedWithoutAccess] = useState(false);
  const [data, setData] = useState<VisitPlanDay | null>(null);
  const [managers, setManagers] = useState<
    Array<{ id: string; fullName: string }>
  >([]);
  const [history, setHistory] = useState<PlanHistory[]>([]);
  const [historyLoadFailed, setHistoryLoadFailed] = useState(false);
  const [managersLoadFailed, setManagersLoadFailed] = useState(false);
  const [report, setReport] = useState("");
  const [reportDirty, setReportDirty] = useState(false);
  const [clientName, setClientName] = useState("");
  const [objectId, setObjectId] = useState("");
  const [entryType, setEntryType] = useState("client");
  const [isUnplanned, setIsUnplanned] = useState(false);
  const [dueAt, setDueAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const request = useRef(0);
  const selection = useRef({ date, managerId, pending, reportDirty });
  selection.current = { date, managerId, pending, reportDirty };
  const accessRevision = useAccessRevision();
  const [loadedAccessRevision, setLoadedAccessRevision] = useState<string | null>(null);
  const [managersRevision, setManagersRevision] = useState<string | null>(null);

  // Discovery is a read-scoped endpoint, independent of access to one's own day.
  useEffect(() => {
    let active = true;
    setManagersLoadFailed(false);
    void getPlanManagers().then((items) => {
      if (!active) return;
      setManagers(items); setManagersRevision(accessRevision);
    }).catch(() => { if (active) { setManagers([]); setManagersLoadFailed(true); } });
    return () => { active = false; };
  }, [accessRevision]);

  useEffect(() => {
    const { date, managerId, pending, reportDirty } = selection.current;
    const nextDate = resolveIsoDay(requestedDate, today());
    if (nextDate === date && requestedManagerId === managerId) return;
    if (reportDirty || pending) {
      const current = new URL(window.location.href);
      current.searchParams.set("date", date);
      if (managerId) current.searchParams.set("managerUserId", managerId);
      else current.searchParams.delete("managerUserId");
      window.history.replaceState(null, "", current);
      setError("Сохраните изменения или отмените редактирование перед переходом к другому плану.");
      return;
    }
    setData(null);
    setHistory([]);
    if (requestedManagerId !== managerId) setObjectId("");
    setDate(nextDate);
    setManagerId(requestedManagerId);
  }, [requestedDate, requestedManagerId]);

  const load = useCallback(async () => {
    if (savedWithoutAccess) return;
    const sequence = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const day = await getVisitPlan(date, managerId || undefined);
      if (sequence !== request.current) return;
      setData(day);
      setLoadedAccessRevision(accessRevision);
      if (!reportDirty) setReport(day.plan?.report ?? "");
      const [historyResult] = await Promise.allSettled([
        day.plan ? getPlanHistory(day.plan.id) : Promise.resolve([]),
      ]);
      if (sequence !== request.current) return;
      setHistory(
        historyResult.status === "fulfilled" ? historyResult.value : [],
      );
      setHistoryLoadFailed(historyResult.status === "rejected");
      if (historyResult.status === "rejected")
        setError("Часть данных не загрузилась. Обновите данные.");
    } catch {
      if (sequence === request.current) {
        setData(null);
        setError(
          "Не удалось загрузить план. Проверьте дату и доступ к выбранному менеджеру.",
        );
      }
    } finally {
      if (sequence === request.current) setLoading(false);
    }
  }, [date, managerId, reportDirty, accessRevision, savedWithoutAccess]);
  // Changing a text draft must not trigger a refetch.
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current();
    return () => {
      request.current += 1;
    };
  }, [date, managerId, accessRevision, savedWithoutAccess]);

  const select = (nextDate: string, nextManager: string) => {
    setReportDirty(false);
    setReport("");
    setData(null);
    setHistory([]);
    setDate(nextDate);
    if (nextManager !== managerId) setObjectId("");
    setManagerId(nextManager);
    const url = new URL(window.location.href);
    url.searchParams.set("date", nextDate);
    if (nextManager) url.searchParams.set("managerUserId", nextManager);
    else url.searchParams.delete("managerUserId");
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };

  const mutate = async (
    action: () => Promise<VisitPlanMutationResponse>,
    getErrorMessage: (error: unknown) => string = mutationError,
  ) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const plan = await action();
      if (isSavedWithoutAccess(plan)) {
        request.current += 1;
        setData(null); setHistory([]); setReport(''); setReportDirty(false);
        setClientName(''); setObjectId(''); setSavedWithoutAccess(true);
        return;
      }
      setData((current) => (current ? { ...current, plan } : current));
      setHistory(await getPlanHistory(plan.id));
    } catch (failure) {
      setError(getErrorMessage(failure));
    } finally {
      setPending(false);
    }
  };
  const plan = data?.plan;
  const objectOptionsManagerId = managerId || plan?.manager.id || "";
  const currentDate = today();
  const visited = plan?.entries.filter(entry => entry.visitedAt).length ?? 0;
  const [remaining, setRemaining] = useState(false);
  const canRecord = data?.capabilities.canManageVisits ?? data?.capabilities.canManage ?? false;
  const canFilter = workspaceOrders && !canRecord && visited > 0;
  useEffect(() => { setRemaining(false); }, [date, managerId, accessRevision]);
  const emptyPlanCopy = visitPlanEmptyCopy(date, Boolean(data?.capabilities.canManage), Boolean(managerId));
  if (savedWithoutAccess) return (
    <div className={`ui-page ${styles.page}`}>
      <PageHeader title="План посещений на день" />
      <Alert tone="success" role="status">Изменение сохранено.</Alert>
      <Button onClick={() => setSavedWithoutAccess(false)}>Обновить данные</Button>
    </div>
  );
  return (
    <div data-orders={workspaceOrders ? 'visits' : undefined} className={`ui-page ${styles.page}`}>
      {workspaceOrders ? <>
        <div className="order-heading">
          <h1>План на день</h1>
          <OrdersOnDate date={date} managerId={managerId} locked={!data || loadedAccessRevision !== accessRevision || pending || reportDirty || loading || Boolean(error)} />
        </div>
        <OrderNavigation current="visits" calendarDay={{ date, managerId }} locked={pending || reportDirty} />
      </> : <PageHeader title="План посещений на день" />}
      <Stack gap="lg">
        <div className={styles.dateToolbar} role="group" aria-label="Дата плана">
          <div className={styles.dateNavigation}>
            <IconButton
              aria-label="Предыдущий день"
              disabled={pending || reportDirty}
              onClick={() => select(shiftIsoDay(date, -1), managerId)}
            >
              <ChevronLeftIcon />
            </IconButton>
            <Field label="Дата" className={styles.dateField}>
              <DatePicker
                value={date}
                clearable={false}
                disabled={pending || reportDirty}
                onChange={(value) => { if (value) select(value, managerId); }}
              />
            </Field>
            <IconButton
              aria-label="Следующий день"
              disabled={pending || reportDirty}
              onClick={() => select(shiftIsoDay(date, 1), managerId)}
            >
              <ChevronRightIcon />
            </IconButton>
            <Button
              hidden={workspaceOrders && date === currentDate}
              size="sm"
              variant="ghost"
              disabled={pending || reportDirty || date === currentDate}
              onClick={() => select(currentDate, managerId)}
            >
              Сегодня
            </Button>
          </div>
          <div className={styles.dateOptions}>
            {managersRevision === accessRevision && managers.length > 0 ? (
              <Field label="Менеджер" className={styles.managerField} error={managersLoadFailed ? "Список менеджеров не загружен. Обновите данные." : undefined}>
                <Select
                  value={managerId}
                  disabled={pending || reportDirty}
                  onChange={(event) => select(date, event.target.value)}
                >
                  <option value="">Мой план</option>
                  {managers.map((manager) => (
                    <option key={manager.id} value={manager.id}>
                      {manager.fullName}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <IconButton
              aria-label="Обновить план"
              title="Обновить план"
              disabled={pending || reportDirty}
              onClick={() => void load()}
            >
              <RefreshIcon />
            </IconButton>
          </div>
          {reportDirty ? (
            <div className="ui-text-muted">
              Сохраните отчёт или отмените изменения перед сменой дня.
            </div>
          ) : null}
        </div>
        {error ? (
          <Alert tone="danger" role="alert" action={<Button disabled={pending || loading} onClick={() => void load()}>Повторить загрузку плана</Button>}>
            {error}
          </Alert>
        ) : null}
        {loading ? (
          <LoadingState label="Загрузка плана" />
        ) : null}
        {managersLoadFailed ? <Alert tone="warning">Не удалось загрузить доступных менеджеров. Обновите страницу, чтобы повторить проверку.</Alert> : null}
        <AccessSnapshotBoundary blocked={loadedAccessRevision !== accessRevision}>
        {plan ? (
          <>
            {workspaceOrders ? (
              <nav className="work-links" aria-label="Разделы плана">
                <a href="#visit-route">Визиты</a>
                <a href="#visit-report">Дневной отчёт</a>
                <a href="#visit-history">История</a>
              </nav>
            ) : null}
            <Surface padding="md" id={workspaceOrders ? "visit-route" : undefined}>
              <h2 className="ui-section-title">{plan.manager.fullName}</h2>
              <div className="ui-text-muted">
                Создал: {plan.createdBy.fullName} · Посещено{" "}
                {visited} из{" "}
                {plan.entries.length}
              </div>
              {plan.reportDueAt ? (
                <div>
                  Срок отчёта:{" "}
                  {new Date(plan.reportDueAt).toLocaleString("ru-RU", {
                    timeZone: "Europe/Moscow",
                  })}{" "}
                  МСК
                </div>
              ) : null}
              <div>
                {plan.reportClosedAt ? "Отчёт закрыт" : "Отчёт не закрыт"}
              </div>
            </Surface>
            {canFilter && <div className={styles.filters} role="group" aria-label="Фильтр визитов">
              <Button size="sm" variant="ghost" aria-pressed={!remaining} onClick={() => setRemaining(false)}>Все {plan.entries.length}</Button>
              <Button size="sm" variant="ghost" aria-pressed={remaining} onClick={() => setRemaining(true)}>Осталось {plan.entries.length - visited}</Button>
            </div>}
            {canFilter && remaining && visited === plan.entries.length && <p role="status">Все визиты отмечены.</p>}
            {plan.entries.filter(entry => !canFilter || !remaining || !entry.visitedAt).map((entry) => (
              <VisitEntry
                key={entry.id}
                entry={entry}
                canManage={canRecord}
                disabled={pending}
                onSave={(visited, visitReport) =>
                  mutate(() =>
                    recordPlanVisit(plan.id, entry.id, {
                      expectedVersion: plan.version,
                      visited,
                      visitReport,
                    }),
                  )
                }
              />
            ))}
            {!plan.entries.length ? (
              <EmptyState title="Визитов пока нет" description={data.capabilities.canManage ? "Добавьте визит в форме ниже." : "Визиты добавляет пользователь с правом управления планом."} />
            ) : null}
            {data.capabilities.canManage ? (
              <Surface padding="md" className={styles.formPanel}>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void mutate(
                      () =>
                        addVisitPlanEntry(plan.id, {
                          expectedVersion: plan.version,
                          ...(entryType === "object"
                            ? { objectId }
                            : { clientName }),
                          isUnplanned,
                        }),
                      entryType === "object"
                        ? visitEntryMutationError
                        : mutationError,
                    );
                  }}
                >
                  <Stack gap="md">
                    <h2 className="ui-section-title">Добавить визит</h2>
                    <Field label="Куда">
                      <Select
                        value={entryType}
                        disabled={pending}
                        onChange={(event) => setEntryType(event.target.value)}
                      >
                        <option value="client">Клиент</option>
                        <option value="object">Объект</option>
                      </Select>
                    </Field>
                    {entryType === "client" ? (
                      <Field label="Клиент" required>
                        <input
                          required
                          maxLength={500}
                          value={clientName}
                          disabled={pending}
                          onChange={(event) =>
                            setClientName(event.target.value)
                          }
                        />
                      </Field>
                    ) : (
                      <div>
                        <div
                          id="visit-plan-object-label"
                          className="ui-detail-label"
                        >
                          Объект
                        </div>
                        <SearchableSelect
                          label="Объект"
                          hideLabel
                          value={objectId}
                          disabled={pending || !objectOptionsManagerId}
                          onChange={setObjectId}
                          options={[]}
                          triggerProps={{
                            "aria-labelledby": "visit-plan-object-label",
                          }}
                          minimumSearchLength={2}
                          searchPromptText="Введите не менее 2 символов для поиска объектов"
                          asyncSearch={async (q) => {
                            if (!objectOptionsManagerId) return [];
                            const result = await getVisitPlanObjectOptions(
                              objectOptionsManagerId,
                              q,
                            );
                            return result.items.map((object) => ({
                              value: object.id,
                              label: object.name,
                            }));
                          }}
                        />
                      </div>
                    )}
                    <label className={styles.checkbox}>
                      <input
                        type="checkbox"
                        checked={isUnplanned}
                        disabled={pending}
                        onChange={(event) =>
                          setIsUnplanned(event.target.checked)
                        }
                      />{" "}
                      Внеплановый визит
                    </label>
                    <Button
                      type="submit"
                      disabled={
                        pending ||
                        (entryType === "object"
                          ? !objectId
                          : !clientName.trim())
                      }
                    >
                      Добавить визит
                    </Button>
                  </Stack>
                </form>
              </Surface>
            ) : null}
            <Surface padding="md" id={workspaceOrders ? "visit-report" : undefined}>
              <h2 className="ui-section-title">Дневной отчёт</h2>
              {(data.capabilities.canManageReports ?? data.capabilities.canManage) ? (
                <Stack gap="md">
                  <Field label="Текст отчёта">
                    <textarea
                      rows={5}
                      maxLength={20000}
                      value={report}
                      disabled={pending}
                      onChange={(event) => {
                        setReport(event.target.value);
                        setReportDirty(true);
                      }}
                    />
                  </Field>
                  <div className="ui-inline">
                    <Button
                      disabled={pending}
                      onClick={() =>
                        void mutate(async () => {
                          const saved = await savePlanReport(plan.id, {
                            expectedVersion: plan.version,
                            report,
                            closeReport: false,
                          });
                          setReportDirty(false);
                          return saved;
                        })
                      }
                    >
                      Сохранить отчёт
                    </Button>
                    <Button
                      disabled={pending || !report.trim()}
                      onClick={() =>
                        void mutate(async () => {
                          const saved = await savePlanReport(plan.id, {
                            expectedVersion: plan.version,
                            report,
                            closeReport: true,
                          });
                          setReportDirty(false);
                          return saved;
                        })
                      }
                    >
                      Закрыть отчёт
                    </Button>
                    {reportDirty ? (
                      <Button
                        disabled={pending}
                        onClick={() => {
                          setReport(plan.report ?? "");
                          setReportDirty(false);
                        }}
                      >
                        Отменить изменения
                      </Button>
                    ) : null}
                  </div>
                </Stack>
              ) : (
                <p className={styles.report}>{plan.report ?? "Отчёт пока не заполнен."}</p>
              )}
            </Surface>
            <Surface padding="md" id={workspaceOrders ? "visit-history" : undefined}>
              <h2 className="ui-section-title">История</h2>
              {historyLoadFailed ? <p className="ui-text-muted">История не загружена. Обновите данные.</p> : history.length === 0 ? <p className="ui-text-muted">Записей истории пока нет.</p> : <ul>
                {history.map((row) => (
                  <li key={row.id}>
                    {historyLabels[row.action] ?? "План изменён"} ·{" "}
                    {row.actor?.fullName ?? "Система"} ·{" "}
                    {new Date(row.createdAt).toLocaleString("ru-RU", {
                      timeZone: "Europe/Moscow",
                    })}
                  </li>
                ))}
              </ul>}
            </Surface>
          </>
        ) : data ? (
          <div className={styles.emptyPlan}>
            <EmptyState title={emptyPlanCopy.title} description={emptyPlanCopy.description} />
            {data.capabilities.canManage && managerId ? (
              <div className={styles.emptyPlanAction}>
                <Field label="Срок отчёта, МСК (необязательно)">
                  <DatePicker
                    withTime
                    value={dueAt}
                    onChange={setDueAt}
                    disabled={pending}
                  />
                </Field>
                <Button
                  disabled={pending}
                  onClick={() =>
                    void mutate(() =>
                      createVisitPlan({
                        managerUserId: managerId,
                        planDate: date,
                        ...(dueAt
                          ? {
                              reportDueAt: new Date(
                                `${dueAt}:00+03:00`,
                              ).toISOString(),
                            }
                          : {}),
                      }),
                    )
                  }
                >
                  Создать план
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
        </AccessSnapshotBoundary>
      </Stack>
    </div>
  );
}

function VisitEntry({
  entry,
  canManage,
  disabled,
  onSave,
}: {
  entry: VisitPlan["entries"][number];
  canManage: boolean;
  disabled: boolean;
  onSave: (visited: boolean, report: string) => Promise<void>;
}): React.JSX.Element {
  const [report, setReport] = useState(entry.visitReport ?? "");
  if (workspaceOrders && !canManage) return (
    <details className={styles.readVisit}>
      <summary>
        <strong>{entry.object?.name ?? entry.clientName}{entry.isUnplanned && " · Внеплановый"}</strong>
        <span>{entry.visitedAt
          ? "Посещён · " + new Date(entry.visitedAt).toLocaleTimeString("ru-RU", {timeZone:"Europe/Moscow", hour:"2-digit", minute:"2-digit"})
          : "Не посещён"}</span>
      </summary>
      <div className="ui-text-muted">Добавил: {entry.createdBy.fullName}</div>
      {entry.visitedAt && <div>{new Date(entry.visitedAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК</div>}
      <p className={styles.report}>{entry.visitReport || "Отчёт о визите не заполнен."}</p>
    </details>
  );
  return (
    <Surface padding="md" className={workspaceOrders ? "visit-entry" : undefined}>
      <Stack gap="md">
        <h3 className="ui-section-title">
          {entry.object?.name ?? entry.clientName}
          {entry.isUnplanned ? " · Внеплановый" : ""}
        </h3>
        <div>
          {entry.visitedAt
            ? `Посещён: ${new Date(entry.visitedAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК`
            : "Не посещён"}
        </div>
        <div className="ui-text-muted">Добавил: {entry.createdBy.fullName}</div>
        {canManage ? (
          <>
            <Field label="Отчёт о визите">
              <textarea
                value={report}
                maxLength={10000}
                disabled={disabled}
                onChange={(event) => setReport(event.target.value)}
              />
            </Field>
            <div className="ui-inline">
              <Button
                disabled={disabled}
                onClick={() => void onSave(true, report)}
              >
                Сохранить посещение
              </Button>
              {entry.visitedAt ? (
                <Button
                  disabled={disabled}
                  onClick={() => void onSave(false, report)}
                >
                  Снять отметку
                </Button>
              ) : null}
            </div>
          </>
        ) : (
          <p className={styles.report}>{entry.visitReport ?? "Отчёт о визите не заполнен."}</p>
        )}
      </Stack>
    </Surface>
  );
}
