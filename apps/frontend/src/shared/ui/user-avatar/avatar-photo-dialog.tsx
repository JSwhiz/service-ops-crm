'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button } from '@/shared/ui/foundation';
import { Dialog } from '@/shared/ui/overlays/overlays';
import { UserAvatar } from './user-avatar';
import { getAvatarPhotoError, uploadAvatarPhoto } from './avatar-photo';
import styles from './avatar-photo-dialog.module.css';

export function AvatarPhotoDialog({ path, title, name, currentPhoto, returnFocusRef, onClose, onSaved }: {
  path: string;
  title: string;
  name: string;
  currentPhoto?: string;
  returnFocusRef?: React.RefObject<HTMLElement>;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}): React.JSX.Element {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const formId = useId();
  const hintId = useId();

  useEffect(() => {
    if (!file) { setPreview(undefined); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const select = (next: File): void => {
    if (saving) return;
    const validationError = getAvatarPhotoError(next);
    setError(validationError);
    if (!validationError) setFile(next);
  };

  const save = async (): Promise<void> => {
    if (!file || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      await uploadAvatarPhoto(path, file);
      onClose();
      void onSaved().catch(() => undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось сохранить фото.');
      setSaving(false);
    }
  };

  return <Dialog open className={styles.dialog} title={title} busy={saving} returnFocusRef={returnFocusRef} onOpenChange={open => { if (!open) onClose(); }}
    footer={<div className={styles.actions}>
      <Button variant="ghost" onClick={onClose} disabled={saving}>Отмена</Button>
      <Button variant="primary" type="submit" form={formId} disabled={!file || saving}>
        {saving ? 'Сохраняем…' : 'Сохранить фото'}
      </Button>
    </div>}>
    <form id={formId} className={styles.form} onSubmit={event => { event.preventDefault(); void save(); }}>
      <input ref={inputRef} type="file" hidden aria-label="Файл фотографии" accept="image/jpeg,image/png,image/webp" disabled={saving}
        onChange={event => {
          const next = event.currentTarget.files?.[0];
          if (next) select(next);
          event.currentTarget.value = '';
        }} />
      <button type="button" className={styles.picker} data-dragging={dragging || undefined} aria-describedby={hintId} disabled={saving}
        onClick={() => inputRef.current?.click()}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = saving ? 'none' : 'copy';
          setDragging(!saving);
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
        }}
        onDrop={event => {
          event.preventDefault();
          setDragging(false);
          const next = event.dataTransfer.files[0];
          if (next) select(next);
        }}>
        <span className={styles.preview}>
          <UserAvatar fullName={name} decorative size="large" photoUrl={preview ?? currentPhoto} />
          <span className={styles.camera} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z" />
              <circle cx="12" cy="13" r="3" />
            </svg>
          </span>
        </span>
        <strong>{file || currentPhoto ? 'Выбрать другое фото' : 'Выбрать фото'}</strong>
      </button>
      <p className={styles.hint} id={hintId} title={file?.name}>{file?.name ?? 'JPEG, PNG или WebP · до 20 МБ'}</p>
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </form>
  </Dialog>;
}
