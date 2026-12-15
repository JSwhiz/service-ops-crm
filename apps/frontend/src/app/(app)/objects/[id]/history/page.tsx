'use client';

import { workspaceObjectDetail } from '@/shared/config/workspace';

import React, { useEffect, useState } from 'react';

import { getObjectById, listObjectAuditLogs } from '@/entities/object/api/object-client';
import type { ObjectAuditLogItem, ServiceObject } from '@/entities/object/model/object.types';
import { ObjectHistoryList } from '@/features/object-history/ui/object-history-list';
import styles from '@/features/object-shared-ui/object-surfaces.module.css';
import { ApiError } from '@/shared/api/fetcher';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { useAuth } from '@/shared/auth/use-auth';
import { Alert, BackLink, Button, LoadingState } from '@/shared/ui/foundation';

function isAccessError(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.statusCode);
}

export default function ObjectHistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): React.JSX.Element {
  const { capabilitiesRefreshError } = useAuth();
  const accessRevision = useAccessRevision();
  const [objectId, setObjectId] = useState('');
  const [coreAttempt, setCoreAttempt] = useState(0);
  const [auditAttempt, setAuditAttempt] = useState(0);
  const [core, setCore] = useState<{ params: typeof params; revision: string; attempt: number; item?: ServiceObject; error?: string }>();
  const [audit, setAudit] = useState<{ core: ServiceObject; attempt: number; items?: ObjectAuditLogItem[]; error?: string }>();
  const currentCore = !capabilitiesRefreshError && core?.params === params && core.revision === accessRevision && core.attempt === coreAttempt ? core : undefined;
  const item = currentCore?.item;
  const currentAudit = item && audit?.core === item && audit.attempt === auditAttempt ? audit : undefined;

  useEffect(() => {
    if (capabilitiesRefreshError) return;
    let active = true;
    const context = { params, revision: accessRevision, attempt: coreAttempt };
    void (async () => {
      const { id } = await params;
      if (!active) return;
      setObjectId(id);
      try {
        const response = await getObjectById(id);
        if (active) setCore({ ...context, item: response });
      } catch (error) {
        if (active) setCore({ ...context, error: isAccessError(error) ? 'Объект не найден или недоступен.' : 'Не удалось загрузить объект.' });
      }
    })();
    return () => { active = false; };
  }, [params, accessRevision, capabilitiesRefreshError, coreAttempt]);

  useEffect(() => {
    if (!item) return;
    let active = true;
    void listObjectAuditLogs(item.id)
      .then(items => { if (active) setAudit({ core: item, attempt: auditAttempt, items }); })
      .catch(error => {
        if (active) setAudit({ core: item, attempt: auditAttempt, error: isAccessError(error) ? 'Журнал изменений недоступен.' : 'Не удалось загрузить журнал изменений.' });
      });
    return () => { active = false; };
  }, [item, auditAttempt]);

  return (
    <div className={`ui-page object-history-page ${styles.page}`} data-object-editor={workspaceObjectDetail ? 'history' : undefined}>
      <BackLink aria-label={workspaceObjectDetail ? 'К карточке объекта' : undefined} title="К карточке объекта" href={objectId ? `/objects/${objectId}` : '/objects'}>
        {workspaceObjectDetail ? 'К карточке объекта' : item?.name ?? 'К объекту'}
      </BackLink>
      <header className={styles.historyHeader}>
        <div className={styles.historyHeading}>
          {workspaceObjectDetail ? (
            <>
              <h1 className={styles.historyTitle}>Журнал изменений</h1>
              <span className={styles.historyEyebrow}>{item?.name ?? 'Объект'}</span>
            </>
          ) : (
            <>
              <span className={styles.historyEyebrow}>Журнал изменений</span>
              <h1 className={styles.historyTitle}>{item?.name ?? 'Объект'}</h1>
            </>
          )}
        </div>
      </header>

      {capabilitiesRefreshError ? <Alert tone="warning" role="alert">{capabilitiesRefreshError}</Alert>
        : currentCore?.error ? <Alert tone="warning" role="alert" action={<Button onClick={() => setCoreAttempt(value => value + 1)}>Повторить загрузку объекта</Button>}>{currentCore.error}</Alert>
        : currentAudit?.error ? <Alert tone="warning" role="alert" action={<Button onClick={() => setAuditAttempt(value => value + 1)}>Повторить загрузку журнала</Button>}>{currentAudit.error}</Alert>
        : currentAudit?.items ? <ObjectHistoryList items={currentAudit.items} />
        : <LoadingState label={item ? 'Загрузка журнала' : 'Загрузка объекта'} />}
    </div>
  );
}
