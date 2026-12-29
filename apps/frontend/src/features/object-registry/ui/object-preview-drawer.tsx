'use client';

import Link from 'next/link';
import { objectDesignation } from '@/entities/object/lib/object-designation';
import React, { useEffect, useState } from 'react';

import { getObjectById } from '@/entities/object/api/object-client';
import {
  getTodayArrivalPhoto,
  getTodayDailyReport,
  getTodayObjectAttendance,
} from '@/entities/object/api/object-operations-client';
import { getObjectDayHref } from '@/entities/object/lib/object-day-navigation';
import type { ServiceObject } from '@/entities/object/model/object.types';
import { listTasksByObject } from '@/entities/task/api/task-client';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { useAuth } from '@/shared/auth/use-auth';
import { ApiError } from '@/shared/api/fetcher';
import { PeopleList, PersonName } from '@/shared/ui/person-presentation/person-presentation';
import { Alert, Button, ButtonLink } from '@/shared/ui/foundation';
import { ChevronRightIcon } from '@/shared/ui/icons/icons';
import { Drawer } from '@/shared/ui/overlays';

import styles from './object-preview-drawer.module.css';

type PreviewStatus = Awaited<ReturnType<typeof loadPreviewStatus>>;

async function loadPreviewStatus(id: string) {
  const [attendance, report, arrival, tasks] = await Promise.allSettled([
    getTodayObjectAttendance(id),
    getTodayDailyReport(id),
    getTodayArrivalPhoto(id),
    listTasksByObject(id),
  ]);
  return { attendance, report, arrival, tasks };
}

function accessDenied(result: PromiseSettledResult<unknown> | undefined): boolean {
  return result?.status === 'rejected' && result.reason instanceof ApiError && result.reason.statusCode === 403;
}

function getStatus<T>(result: PromiseSettledResult<T> | undefined, describe: (value: T) => string): string {
  if (!result) return 'Загрузка…';
  if (result.status === 'fulfilled') return describe(result.value);
  return accessDenied(result) ? 'Недоступно' : 'Не загрузилось';
}

function PreviewRow({ label, status, href }: { label: string; status: string; href?: string }): React.JSX.Element {
  const content = <>
    <span className={styles.label}>{label}</span>
    <span className={styles.status}>{status}</span>
  </>;

  return (
    <li>
      {href ? (
        <Link className={styles.row} href={href} replace prefetch={false}>
          {content}
          <ChevronRightIcon size={16} className={styles.chevron} />
        </Link>
      ) : <div className={styles.row}>{content}</div>}
    </li>
  );
}

export function ObjectPreviewDrawer({ item, onClose }: { item: ServiceObject | null; onClose: () => void }): React.JSX.Element | null {
  const { user } = useAuth();
  return item ? <ObjectPreview key={`${user?.id}:${item.id}`} id={item.id} onClose={onClose} /> : null;
}

function ObjectPreview({ id, onClose }: { id: string; onClose: () => void }): React.JSX.Element {
  const revision = useAccessRevision();
  const { capabilitiesRefreshError, refreshUser } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const scope = JSON.stringify([revision, attempt]);
  const [snapshot, setSnapshot] = useState<{ scope: string; object: ServiceObject; status?: PreviewStatus }>();
  const [failedScope, setFailedScope] = useState<string>();
  const current = !capabilitiesRefreshError && snapshot?.scope === scope ? snapshot : undefined;
  const object = current?.object;
  const status = current?.status;
  const failed = failedScope === scope || Boolean(capabilitiesRefreshError);

  useEffect(() => {
    if (capabilitiesRefreshError) return;
    let active = true;
    void (async () => {
      try {
        const fresh = await getObjectById(id);
        if (!active) return;
        if (fresh.id !== id) {
          setFailedScope(scope);
          return;
        }
        setSnapshot({ scope, object: fresh });
        if (!fresh.capabilities.canViewOperationalSections) return;

        const result = await loadPreviewStatus(id);
        if (active) setSnapshot({ scope, object: fresh, status: result });
      } catch {
        if (active) setFailedScope(scope);
      }
    })();
    return () => { active = false; };
  }, [capabilitiesRefreshError, id, scope]);

  const retry = (): void => {
    if (capabilitiesRefreshError) void refreshUser({ force: true }).catch(() => undefined);
    else setAttempt(value => value + 1);
  };

  const objectHref = `/objects/${id}`;
  const canOperate = object?.capabilities.canViewOperationalSections;
  const canReadReports = object?.capabilities.canViewReportsHistory;
  const attendance = status?.attendance.status === 'fulfilled' ? status.attendance.value : undefined;
  const attendanceHref = getObjectDayHref(id, attendance?.attendanceMode === 'manual' ? 'attendance' : 'shifts');
  const hasReadError = status && Object.values(status).some(result => result.status === 'rejected' && !accessDenied(result));
  const title = object?.name ?? 'Быстрый просмотр';
  const description = object && [objectDesignation(object), object.address].filter(Boolean).join(' · ');
  const footer = object ? <ButtonLink href={objectHref} replace prefetch={false} variant="primary" fullWidth className={styles.openButton}>Открыть объект</ButtonLink> : undefined;

  return (
    <Drawer open className={styles.preview} title={title} description={description}
      aria-busy={!object && !failed ? true : undefined} onOpenChange={open => { if (!open) onClose(); }} footer={footer}>
      {failed ? (
        <Alert tone="warning" role="alert" action={<Button size="sm" onClick={retry}>Повторить</Button>}>
          Не удалось подтвердить доступ к объекту.
        </Alert>
      ) : !object ? (
        <p className={styles.message} role="status">Загрузка объекта…</p>
      ) : (
        <>
          {hasReadError ? (
            <Alert tone="warning" role="status" action={<Button size="sm" onClick={retry}>Повторить</Button>}>
              Часть данных недоступна.
            </Alert>
          ) : null}
          {canOperate && (object.responsible || object.managers.length > 0) ? (
            <dl className={styles.assignments}>
              {object.responsible ? <div><dt>Ответственный</dt><dd><PersonName person={object.responsible} /></dd></div> : null}
              {object.managers.length > 0 ? <div><dt>Менеджеры</dt><dd><PeopleList people={object.managers} compact={false} label="Менеджеры объекта" /></dd></div> : null}
            </dl>
          ) : null}
          {canOperate ? (
            <ul className={styles.rows} aria-label="Сегодня на объекте">
              <PreviewRow label="Присутствие" href={status?.attendance.status === 'fulfilled' ? attendanceHref : undefined}
                status={getStatus(status?.attendance, value => value.submittedAt || value.employeeIds.length
                  ? `${value.employeeIds.length} отмечено` : 'Не подтверждено')} />
              <PreviewRow label="Дневной отчёт" href={status?.report.status === 'fulfilled' ? getObjectDayHref(id, 'report') : undefined}
                status={getStatus(status?.report, report => {
                  if (!report) return 'Не заполнен';
                  if (report.publicationState === 'draft_after_submission') return 'Есть неотправленные изменения';
                  return report.publicationState === 'submitted' ? 'Отправлен' : 'Черновик';
                })} />
              <PreviewRow label="Фото прибытия" href={status?.arrival.status === 'fulfilled' ? getObjectDayHref(id, 'arrival') : undefined}
                status={getStatus(status?.arrival, arrival => arrival ? 'Добавлено' : 'Не добавлено')} />
              <PreviewRow label="Задачи" href={status?.tasks.status === 'fulfilled' ? `${objectHref}#tasks` : undefined}
                status={getStatus(status?.tasks, tasks => {
                  const open = tasks.filter(task => task.status !== 'completed' && task.status !== 'cancelled');
                  const overdue = open.filter(task => task.isOverdue).length;
                  return overdue ? `${open.length} открыто · ${overdue} просрочено` : `${open.length} открыто`;
                })} />
            </ul>
          ) : canReadReports ? (
            <ul className={styles.rows} aria-label="Доступные разделы объекта">
              <PreviewRow label="Дневные отчёты" status="История" href={`${objectHref}#reports`} />
            </ul>
          ) : (
            <p className={styles.message}>Операционные данные недоступны для вашей роли.</p>
          )}
        </>
      )}
    </Drawer>
  );
}
