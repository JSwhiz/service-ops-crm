'use client';

import React, { useEffect, useState } from 'react';
import { MediaActionIcon } from '@/shared/ui/app-shell/media-action-icon';
import styles from './pending-media-list.module.css';
import mediaStyles from '@/shared/ui/media-entry/media-entry.module.css';

function formatFileSize(size: number): string {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} КБ`
    : `${(size / 1024 / 1024).toFixed(1)} МБ`;
}

function getPendingFileKey(file: File, index: number): string {
  return `${file.name}-${file.size}-${file.lastModified}-${index}`;
}

export function PendingMediaList({
  files,
  onRemove,
  onRename,
  displayNames,
  iconActions = false,
  chat = false,
  uploadProgress,
  publishing = false,
  emptyText = 'Новых вложений пока нет.',
}: {
  files: File[];
  onRemove?: (index: number) => void;
  onRename?: (index: number, name: string) => void;
  displayNames?: Array<string | undefined>;
  iconActions?: boolean;
  chat?: boolean;
  uploadProgress?: ReadonlyMap<File, number | null>;
  publishing?: boolean;
  emptyText?: string;
}): React.JSX.Element {
  const [imagePreviews, setImagePreviews] = useState<
    Array<{ key: string; url: string }>
  >([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');

  useEffect(() => {
    const previews = files
      .map((file, index) => ({ file, index }))
      .filter(({ file }) => file.type.startsWith('image/'))
      .map(({ file, index }) => ({
        key: getPendingFileKey(file, index),
        url: URL.createObjectURL(file),
      }));

    setImagePreviews(previews);

    return () => {
      previews.forEach((preview) => URL.revokeObjectURL(preview.url));
    };
  }, [files]);

  if (files.length === 0) {
    return emptyText ? <div className="ui-text-muted">{emptyText}</div> : <></>;
  }

  const previewByKey = new Map(
    imagePreviews.map((preview) => [preview.key, preview.url]),
  );

  return (
    <div className={chat ? styles.chatPendingList : mediaStyles.pendingMediaList}>
      {files.map((file, index) => {
        const key = getPendingFileKey(file, index);
        const previewUrl = previewByKey.get(key);
        const displayName = displayNames?.[index] || file.name;
        const extensionIndex = displayName.lastIndexOf('.');
        const extension = extensionIndex > 0 ? displayName.slice(extensionIndex) : '';
        const baseName = extension ? displayName.slice(0, extensionIndex) : displayName;
        const isEditing = editingIndex === index;

        if (chat) {
          const progress = uploadProgress?.get(file);
          const uploading = progress !== undefined;
          const ring = uploading ? (
            <span className={styles.chatUploadDial} data-indeterminate={progress === null || undefined}>
              <svg viewBox="0 0 36 36" aria-hidden="true">
                <circle cx="18" cy="18" r="16" pathLength="100" />
                <circle cx="18" cy="18" r="16" pathLength="100" strokeDasharray={`${progress === null ? 25 : progress} 100`} />
              </svg>
              <MediaActionIcon name={publishing ? 'check' : 'close'} />
            </span>
          ) : <MediaActionIcon name="close" />;
          return (
            <div key={key} className={previewUrl ? styles.chatPendingPhoto : styles.chatPendingFile} data-uploading={uploading || undefined}>
              {previewUrl ? <img src={previewUrl} alt={displayName} title={displayName} /> : <>
                <span className={mediaStyles.pendingMediaItemIcon} aria-hidden="true">{extension.slice(1).toUpperCase().slice(0, 5) || 'FILE'}</span>
                <div className={styles.chatPendingName}>
                  <strong title={displayName}>{displayName}</strong>
                  <small>{progress === undefined ? formatFileSize(file.size) : progress === null ? 'Загрузка…' : `${progress}% · ${formatFileSize(file.size)}`}</small>
                </div>
              </>}
              {previewUrl && progress != null && !publishing ? <span aria-hidden="true" className={styles.chatPhotoPercent}>{progress}%</span> : null}
              {uploading ? <span className={styles.srOnly} role="progressbar" aria-label={`Загрузка ${displayName}`}
                aria-valuenow={progress ?? undefined} aria-valuetext={publishing ? 'Отправляем сообщение' : progress === 100 ? 'Файл загружен' : undefined} /> : null}
              {onRemove ? <button className={styles.chatPendingRemove} type="button" disabled={publishing}
                onClick={() => onRemove(index)} aria-label={`${uploading ? 'Отменить загрузку' : 'Убрать'} ${displayName}`}>
                {ring}
              </button> : null}
            </div>
          );
        }

        const saveName = (): void => {
          const trimmed = editingName.trim();
          if (!trimmed || !onRename) return;
          onRename(index, `${trimmed}${extension}`);
          setEditingIndex(null);
        };

        return (
          <div
            key={key}
            className={`pending-media-item${previewUrl ? ' pending-media-item--image' : ''}${iconActions ? ` ${styles.iconActionRow}` : ''}`}
          >
            {previewUrl ? (
              <img src={previewUrl} alt={file.name} />
            ) : (
              <span className={mediaStyles.pendingMediaItemIcon}>FILE</span>
            )}
            <div className="pending-media-item__body">
              {isEditing ? (
                <div className={styles.renameField}>
                  <label className={styles.srOnly} htmlFor={`pending-file-name-${index}`}>Название файла</label>
                  <input id={`pending-file-name-${index}`} autoFocus value={editingName} maxLength={160} onChange={(event) => setEditingName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); saveName(); } if (event.key === 'Escape') setEditingIndex(null); }} />
                  {extension ? <span className={styles.extension}>{extension}</span> : null}
                  <button className={styles.iconButton} type="button" onClick={saveName} aria-label="Сохранить название" title="Сохранить"><MediaActionIcon name="check" /></button>
                  <button className={styles.iconButton} type="button" onClick={() => setEditingIndex(null)} aria-label="Отменить переименование" title="Отмена"><MediaActionIcon name="close" /></button>
                </div>
              ) : <strong title={file.name}>{baseName}{extension}</strong>}
              <span>{file.type || 'application/octet-stream'} · {formatFileSize(file.size)}</span>
            </div>

            {iconActions ? (
              <div className={styles.actionGroup}>
                {onRename && !isEditing ? (
                  <button className={styles.iconButton} type="button" onClick={() => { setEditingIndex(index); setEditingName(baseName); }} aria-label={`Изменить название ${displayName}`} title="Изменить название"><MediaActionIcon name="edit" /></button>
                ) : null}
                {onRemove ? <button className={styles.iconButton} type="button" onClick={() => onRemove(index)} aria-label={`Убрать ${displayName}`} title="Убрать"><MediaActionIcon name="trash" /></button> : null}
              </div>
            ) : onRemove ? <button type="button" onClick={() => onRemove(index)}>Убрать</button> : null}
          </div>
        );
      })}
    </div>
  );
}
