'use client';

import React, { useContext, useEffect, useId, useRef } from 'react';
import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';

import { Alert, Button, Field, IconButton } from '@/shared/ui/foundation';

import styles from './overlays.module.css';

type OverlayKind = 'dialog' | 'drawer';

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function classes(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

function getInitialFocusTarget(root?: HTMLElement | null): HTMLElement | null {
  if (!root) {
    return null;
  }

  if (root.matches(FOCUSABLE_SELECTOR)) {
    return root;
  }

  return root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
}

interface OverlayFrameProps
  extends Omit<
    React.DialogHTMLAttributes<HTMLDialogElement>,
    'open' | 'title' | 'onClose' | 'onCancel'
  > {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  busy?: boolean;
  footer?: React.ReactNode;
  initialFocusRef?: React.RefObject<HTMLElement>;
  returnFocusRef?: React.RefObject<HTMLElement>;
  kind: OverlayKind;
  size?: DialogSize;
}

export type DialogSize = 'compact' | 'regular' | 'wide';

function OverlayFrame({
  open,
  onOpenChange,
  title,
  description,
  busy = false,
  footer,
  initialFocusRef,
  returnFocusRef,
  kind,
  size = 'compact',
  className,
  children,
  ...props
}: OverlayFrameProps): React.JSX.Element {
  const accessBlocked = useContext(AccessSnapshotBlockedContext);
  const suspendedCloseEvents = useRef(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const returnFocusRefLatest = useRef(returnFocusRef);
  returnFocusRefLatest.current = returnFocusRef;
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    return () => {
      // Inline form branches may unmount while still open, without a close event.
      if (!dialog?.open) return;
      dialog.close();
      const trigger = triggerRef.current?.isConnected ? triggerRef.current : returnFocusRefLatest.current?.current;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (open && !accessBlocked && !dialog.open) {
      triggerRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      dialog.dataset.motion = triggerRef.current?.matches(':focus-visible') ? 'instant' : 'pointer';
      dialog.showModal();

      const initialTarget =
        getInitialFocusTarget(initialFocusRef?.current) ??
        dialog.querySelector<HTMLElement>('[data-dialog-initial-focus]');

      if (initialTarget) {
        queueMicrotask(() => initialTarget.focus());
      }
      return;
    }

    if ((!open || accessBlocked) && dialog.open) {
      if (accessBlocked) suspendedCloseEvents.current += 1;
      dialog.close();
    }
  }, [initialFocusRef, open, accessBlocked]);

  const restoreFocus = (): void => {
    const trigger = triggerRef.current;
    if (trigger?.isConnected) {
      trigger.focus();
      return;
    }

    if (returnFocusRef?.current?.isConnected) {
      returnFocusRef.current.focus();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={classes(
        styles.overlay,
        kind === 'drawer' ? styles.drawer : styles.dialog,
        kind === 'dialog' && size === 'regular' ? styles.dialogRegular : false,
        kind === 'dialog' && size === 'wide' ? styles.dialogWide : false,
        className,
      )}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      aria-modal="true"
      aria-busy={busy || undefined}
      onCancel={(event) => {
        // React propagates dialog events through nested overlay owners.
        // Only the dialog that emitted the event may close itself.
        if (event.target !== event.currentTarget) return;
        event.stopPropagation();
        event.preventDefault();
        if (!busy) {
          onOpenChange(false);
        }
      }}
      onClose={(event) => {
        if (event.target === event.currentTarget && suspendedCloseEvents.current > 0) {
          suspendedCloseEvents.current -= 1;
          event.stopPropagation();
          return;
        }
        if (accessBlocked) return;
        if (event.target !== event.currentTarget) return;
        // Ignore a queued close event if the dialog has already reopened.
        if (event.currentTarget.open) return;
        event.stopPropagation();
        if (open) {
          onOpenChange(false);
        }
        restoreFocus();
      }}
      {...props}
      style={accessBlocked ? { ...props.style, display: 'none' } : props.style}
    >
      <div className={styles.header}>
        <div className={styles.heading}>
          <h2 className={styles.title} id={titleId}>
            {title}
          </h2>
          {description ? (
            <p className={styles.description} id={descriptionId}>
              {description}
            </p>
          ) : null}
        </div>

        <IconButton
          aria-label="Закрыть"
          className={styles.closeButton}
          disabled={busy}
          onClick={() => onOpenChange(false)}
        >
          <span aria-hidden="true">×</span>
        </IconButton>
      </div>

      <div className={styles.body}>{children}</div>

      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </dialog>
  );
}

export type DialogProps = Omit<OverlayFrameProps, 'kind'>;

export function Dialog(props: DialogProps): React.JSX.Element {
  return <OverlayFrame {...props} kind="dialog" />;
}

export type DrawerProps = Omit<OverlayFrameProps, 'kind' | 'size'>;

export function Drawer(props: DrawerProps): React.JSX.Element {
  return <OverlayFrame {...props} kind="drawer" />;
}

export interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  reason: string;
  onReasonChange: (reason: string) => void;
  onConfirm: (reason: string) => void;
  reasonLabel?: string;
  reasonMaxLength?: number;
  confirmVariant?: 'primary' | 'danger';
  reasonRequired?: boolean;
  confirmLabel?: string;
  pending?: boolean;
  confirmDisabled?: boolean;
  confirmDisabledReason?: React.ReactNode;
  error?: React.ReactNode;
  returnFocusRef?: React.RefObject<HTMLElement>;
}

export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  reason,
  onReasonChange,
  onConfirm,
  reasonLabel = 'Причина',
  reasonMaxLength,
  confirmVariant = 'danger',
  reasonRequired = true,
  confirmLabel = 'Подтвердить',
  pending = false,
  confirmDisabled = false,
  confirmDisabledReason,
  error,
  returnFocusRef,
}: ReasonDialogProps): React.JSX.Element {
  const accessBlocked = useContext(AccessSnapshotBlockedContext);
  const canConfirm = !reasonRequired || Boolean(reason.trim());

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      busy={pending}
      returnFocusRef={returnFocusRef}
      footer={
        <div className={styles.actions}>
          <Button
            variant="ghost"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Отмена
          </Button>
          <Button
            variant={confirmVariant}
            pending={pending}
            pendingLabel="Сохранение…"
            disabled={!canConfirm || confirmDisabled}
            onClick={() => { if (!confirmDisabled && !accessBlocked) onConfirm(reason); }}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className={styles.formStack}>
        {confirmDisabledReason ? <Alert tone="warning" role="status">{confirmDisabledReason}</Alert> : null}
        {error ? (
          <Alert tone="danger" role="alert" title="Не удалось выполнить действие">
            {error}
          </Alert>
        ) : null}

        <Field label={reasonLabel} required={reasonRequired}>
          <textarea
            data-dialog-initial-focus
            disabled={!open || pending || accessBlocked}
            className={styles.textarea}
            rows={4}
            maxLength={reasonMaxLength}
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  consequence: React.ReactNode;
  confirmLabel: string;
  tone?: 'neutral' | 'danger';
  pending?: boolean;
  error?: React.ReactNode;
  onConfirm: () => void;
  returnFocusRef?: React.RefObject<HTMLElement>;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  consequence,
  confirmLabel,
  tone = 'neutral',
  pending = false,
  error,
  onConfirm,
  returnFocusRef,
}: ConfirmDialogProps): React.JSX.Element {
  const cancelActionRef = useRef<HTMLSpanElement>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      busy={pending}
      initialFocusRef={tone === 'danger' ? cancelActionRef : undefined}
      returnFocusRef={returnFocusRef}
      footer={
        <div className={styles.actions}>
          <span ref={cancelActionRef} className={styles.actionProxy}>
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              Отмена
            </Button>
          </span>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            pending={pending}
            pendingLabel="Выполнение…"
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className={styles.formStack}>
        <div className={styles.consequence}>{consequence}</div>
        {error ? (
          <Alert tone="danger" role="alert" title="Не удалось выполнить действие">
            {error}
          </Alert>
        ) : null}
      </div>
    </Dialog>
  );
}
