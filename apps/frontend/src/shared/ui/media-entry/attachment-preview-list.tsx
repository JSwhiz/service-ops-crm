'use client';

import React, { useEffect, useRef, useState } from 'react';

import {
  buildFileDownloadUrl,
  buildFileViewerUrl,
  resolveFileApiUrl,
  retryFilePreview,
} from '@/entities/file/api/file-client';
import type {
  FilePreviewItem,
  FileView,
} from '@/entities/file/model/file.types';
import { Button } from '@/shared/ui/foundation';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { MediaActionIcon } from '@/shared/ui/app-shell/media-action-icon';
import { OverflowMenu, type OverflowMenuItem } from '@/shared/ui/overflow-menu/overflow-menu';
import { FileViewer, type AttachmentMessageContext } from './file-viewer';
import { getAttachmentFileView, isAttachmentImage } from './attachment-thumbnail';
import { formatFileTypeLabel } from './file-viewer-presentation';
import compactStyles from './attachment-preview-list.module.css';
import mediaStyles from '@/shared/ui/media-entry/media-entry.module.css';

const PREVIEW_POLL_ATTEMPTS = 40;
export const COMPACT_ATTACHMENT_LIMIT = 4;
const fileDateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
function formatFileSize(size: number): string {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} КБ`
    : `${(size / 1024 / 1024).toFixed(1)} МБ`;
}

function getFileTypeLabel(file: FilePreviewItem): string {
  const extension = file.originalName.split('.').pop()?.toUpperCase();
  return extension && extension.length <= 5 ? extension : 'FILE';
}

export { isAttachmentImage } from './attachment-thumbnail';

const LONG_CHAT_IMAGE_RATIO = 0.55;

function chatImageRatio(file: FilePreviewItem): number {
  const size = file.imageDimensions;
  return size && size.width > 0 && size.height > 0 ? size.width / size.height : 4 / 3;
}

function chatAlbumRows(images: FilePreviewItem[]): FilePreviewItem[][] {
  const rows: FilePreviewItem[][] = [];
  let pair: FilePreviewItem[] = [];
  for (const image of images) {
    if (chatImageRatio(image) < LONG_CHAT_IMAGE_RATIO) {
      if (pair.length) rows.push(pair);
      rows.push([image]);
      pair = [];
    } else {
      pair.push(image);
      if (pair.length === 2) {
        rows.push(pair);
        pair = [];
      }
    }
  }
  if (pair.length) rows.push(pair);
  return rows;
}

function AttachmentPreviewCard({
  file,
  compact = false,
  chat = false,
  chatMessage = false,
  renderFileAction,
  getFileActions,
  getFileState,
  onOpenGallery,
}: {
  file: FilePreviewItem;
  compact?: boolean;
  chat?: boolean;
  chatMessage?: boolean;
  renderFileAction?: (file: FilePreviewItem) => React.ReactNode;
  getFileActions?: (file: FilePreviewItem) => ReadonlyArray<OverflowMenuItem>;
  getFileState?: (file: FilePreviewItem) => 'pending-removal' | null | undefined;
  onOpenGallery: (fileId: string) => void;
}): React.JSX.Element {
  const accessRevision = useAccessRevision();
  const [loadedAccessRevision, setLoadedAccessRevision] = useState<string | null>(null);
  const [view, setView] = useState<FileView | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pollingRun, setPollingRun] = useState(0);
  const [retryingTarget, setRetryingTarget] = useState<string | null>(null);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [loadedImageUrl, setLoadedImageUrl] = useState<string | null>(null);
  // Older attachments without dimensions keep their first slot on a live timeline.
  const [imageDimensions] = useState(() => chatMessage ? file.imageDimensions : undefined);
  const photoRatio = imageDimensions && imageDimensions.width > 0 && imageDimensions.height > 0
    ? imageDimensions.width / imageDimensions.height
    : null;
  const actionsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const target = `${accessRevision}:${file.id}`;
  const targetRef = useRef<string | null>(target);
  targetRef.current = target;
  const isRetrying = retryingTarget === target;

  useEffect(() => {
    targetRef.current = target;
    return () => { targetRef.current = null; };
  }, [target]);
  const viewerUrl = buildFileViewerUrl(file.id);
  const downloadUrl = buildFileDownloadUrl(file.id);
  // Metadata/read access alone is not download or preview-retry permission.
  // Missing capabilities and failed metadata refreshes fail closed.
  const currentView = loadedAccessRevision === accessRevision && view?.id === file.id && !loadFailed ? view : null;
  const canDownload = currentView?.capabilities?.canDownload === true;
  const canRetryPreview = currentView?.capabilities?.canPreview === true &&
    currentView.capabilities.canRetryPreview === true;
  const fileState = getFileState?.(file);
  const fileActions: OverflowMenuItem[] = [
    { key: 'open', label: 'Открыть', onSelect: () => onOpenGallery(file.id) },
    ...(getFileActions?.(file) ?? []),
    ...(canDownload ? [{ key: 'download', label: 'Скачать', onSelect: () => { window.location.assign(downloadUrl); } }] : []),
  ];

  const openContextActions = (event: React.MouseEvent<HTMLElement>): void => {
    event.preventDefault();
    if (actionsTriggerRef.current?.getAttribute('aria-expanded') !== 'true') {
      actionsTriggerRef.current?.click();
    }
  };
  const openKeyboardActions = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (event.shiftKey && event.key === 'F10') {
      event.preventDefault();
      if (actionsTriggerRef.current?.getAttribute('aria-expanded') !== 'true') {
        actionsTriggerRef.current?.click();
      }
    }
  };

  useEffect(() => {
    let cancelled = false;
    let timeoutId: number | null = null;
    let attempts = 0;

    const load = async (): Promise<void> => {
      try {
        const nextView = await getAttachmentFileView(file.id);

        if (cancelled) {
          return;
        }

        setView(nextView);
        setLoadedAccessRevision(accessRevision);
        setLoadFailed(false);

        if (
          (nextView.previewStatus === 'pending' ||
            nextView.previewStatus === 'processing') &&
          attempts < PREVIEW_POLL_ATTEMPTS
        ) {
          attempts += 1;
          timeoutId = window.setTimeout(() => void load(), 1500);
        }
      } catch {
        if (!cancelled) {
          setLoadFailed(true);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;

      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [file.id, pollingRun, accessRevision]);

  const handleRetry = async (): Promise<void> => {
    if (!canRetryPreview || isRetrying) return;
    setRetryingTarget(target);
    setLoadFailed(false);

    try {
      await retryFilePreview(file.id);
      if (targetRef.current === target) setPollingRun((current) => current + 1);
    } catch {
      if (targetRef.current === target) setLoadFailed(true);
    } finally {
      if (targetRef.current === target) setRetryingTarget(null);
    }
  };

  const isImage = view?.previewType === 'image' || isAttachmentImage(file);
  const previewPending = !loadFailed && (!currentView ||
    (currentView.capabilities?.canPreview === true &&
      (currentView.previewStatus === 'pending' || currentView.previewStatus === 'processing')));
  const thumbnailUrl = currentView?.capabilities?.canPreview === true && currentView.thumbnailUrl
    ? resolveFileApiUrl(currentView.thumbnailUrl)
    : null;
  const originalInlineUrl = resolveFileApiUrl(
    `/api/v1/files/${file.id}/content`,
  );
  const openInline = (event: React.MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    onOpenGallery(file.id);
  };
  let statusText = 'Проверяем доступ к файлу…';
  if (loadFailed) statusText = 'Статус предпросмотра недоступен';
  else if (currentView) {
    if (!currentView.capabilities) statusText = 'Доступность действий с файлом не определена';
    else if (!currentView.capabilities.canPreview) statusText = 'Предпросмотр ограничен настройками доступа';
    else if (currentView.previewType === 'unsupported') statusText = canDownload ? 'Только скачивание' : 'Предпросмотр этого формата недоступен';
    else if (currentView.previewStatus === 'pending' || currentView.previewStatus === 'processing') statusText = 'Предпросмотр формируется';
    else if (currentView.previewStatus === 'failed' || thumbnailFailed && !canDownload) statusText = 'Предпросмотр недоступен';
    else if (currentView.previewStatus === 'ready') statusText = 'Предпросмотр';
  }

  if (isImage) {
    const placeholder = chatMessage && currentView?.capabilities?.canPreview === true ? currentView.imagePlaceholderWebp : undefined;
    const imageUrl = thumbnailUrl && (!thumbnailFailed || canDownload)
      ? thumbnailFailed ? originalInlineUrl : thumbnailUrl
      : null;
    return (
      <div className={`attachment-image-card-shell${compact ? ` ${compactStyles.compactImageShell}` : ''}${chat ? ` ${mediaStyles.chatImage}` : ''}`}
        data-chat-original-ratio={photoRatio !== null || undefined}
        style={photoRatio === null ? undefined : { '--chat-photo-ratio': photoRatio } as React.CSSProperties}
        onContextMenu={openContextActions} onKeyDown={openKeyboardActions}>
        <a
          href={viewerUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`attachment-image-card${compact ? ` ${compactStyles.compactImage}` : ''}`}
          aria-label={`Открыть ${file.originalName}`}
          title={file.originalName}
          onClick={openInline}
        >
          {placeholder ? <img className={mediaStyles.chatSoftPreview} src={`data:image/webp;base64,${placeholder}`} alt="" aria-hidden="true" /> : null}
          {imageUrl ? (
            <img
              className={fileState === 'pending-removal' ? compactStyles.pendingRemovalImage : undefined}
              width={imageDimensions?.width ?? 320}
              height={imageDimensions?.height ?? 180}
              loading="lazy"
              decoding="async"
              src={imageUrl}
              data-chat-preview-loading={Boolean(placeholder) && loadedImageUrl !== imageUrl || undefined}
              onLoad={() => setLoadedImageUrl(imageUrl)}
              alt={file.originalName}
              onError={() => setThumbnailFailed(true)}
            />
          ) : !placeholder ? (
            <span className={mediaStyles.attachmentPreviewSkeleton}>
              {chat ? previewPending
                ? <i role="status" aria-label="Загружаем фото" className={mediaStyles.chatPreviewSpinner} />
                : <MediaActionIcon name="gallery" />
                : statusText}
            </span>
          ) : null}
        </a>
        {!compact ? <span className={compactStyles.compactFilename} title={file.originalName}>{file.originalName}</span> : null}
        {renderFileAction ? <div className={compactStyles.legacyAction}>{renderFileAction(file)}</div> : null}
        <div className={mediaStyles.previewActionGroup}>
          <OverflowMenu items={fileActions} triggerLabel={`Действия с файлом: ${file.originalName}`} triggerRef={actionsTriggerRef} />
        </div>
        {fileState === 'pending-removal' ? <span className={compactStyles.fileState} role="status">Ожидает удаления</span> : null}
        {!chat && canRetryPreview && view?.previewStatus === 'failed' &&
        view.previewType !== 'unsupported' ? (
          <button
            type="button"
            disabled={isRetrying}
            onClick={() => void handleRetry()}
          >
            {isRetrying ? 'Повторяем…' : 'Повторить'}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`attachment-file-card${chat ? ` ${mediaStyles.chatFile}` : ''}`} onContextMenu={openContextActions} onKeyDown={openKeyboardActions}>
      <a
        href={viewerUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="attachment-file-card__open"
        onClick={openInline}
      >
        <span className={mediaStyles.attachmentFileCardIcon} aria-hidden={chat || undefined}>
          {getFileTypeLabel(file)}
        </span>
        <span className="attachment-file-card__body">
          <strong title={file.originalName}>{file.originalName}</strong>
          <span>
            {!chat ? `${formatFileTypeLabel(file)} · ` : null}
            {formatFileSize(file.sizeBytes)}
            {chat && !chatMessage && Number.isFinite(Date.parse(file.createdAt)) ? ` · ${fileDateFormat.format(new Date(file.createdAt))}` : null}
          </span>
          {!chat ? <span>{statusText}</span> : null}
        </span>
      </a>
      <div className="attachment-file-card__actions">
        {renderFileAction?.(file)}
        {!chat ? <a href={viewerUrl} target="_blank" rel="noopener noreferrer" onClick={openInline}>
          Открыть
        </a> : null}
        <OverflowMenu items={fileActions} triggerLabel={`Действия с файлом: ${file.originalName}`} triggerRef={actionsTriggerRef} />
        {!chat && canRetryPreview && view?.previewStatus === 'failed' &&
        view.previewType !== 'unsupported' ? (
          <button
            type="button"
            disabled={isRetrying}
            onClick={() => void handleRetry()}
          >
            {isRetrying ? 'Повторяем…' : 'Повторить'}
          </button>
        ) : null}
      </div>
      {fileState === 'pending-removal' ? <span className={compactStyles.fileState} role="status">Ожидает удаления</span> : null}
    </div>
  );
}

export function AttachmentPreviewList({
  files,
  galleryFiles = files,
  chat = false,
  chatMessage = false,
  emptyText = 'Вложений пока нет.',
  compact = true,
  renderFileAction,
  getFileActions,
  getFileState,
  getMessageContext,
}: {
  files: FilePreviewItem[];
  galleryFiles?: FilePreviewItem[];
  chat?: boolean;
  /** Inline message layout. Chat galleries and other file lists keep their own layout. */
  chatMessage?: boolean;
  emptyText?: string;
  /** Kept for source compatibility; downloads now live in the per-file menu. */
  iconDownload?: boolean;
  compactMetadata?: boolean;
  /** Limit the initial preview, retaining access to every attachment. */
  compact?: boolean;
  renderFileAction?: (file: FilePreviewItem) => React.ReactNode;
  getFileActions?: (file: FilePreviewItem) => ReadonlyArray<OverflowMenuItem>;
  getFileState?: (file: FilePreviewItem) => 'pending-removal' | null | undefined;
  getMessageContext?: (file: FilePreviewItem) => AttachmentMessageContext | undefined;
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const listId = React.useId();
  if (files.length === 0) {
    return <div className="ui-text-muted">{emptyText}</div>;
  }

  const visibleFiles = compact && !expanded ? files.slice(0, COMPACT_ATTACHMENT_LIMIT) : files;
  const imageFiles = visibleFiles.filter(isAttachmentImage);
  const regularFiles = visibleFiles.filter((file) => !imageFiles.includes(file));
  const renderImage = (file: FilePreviewItem) => (
    <AttachmentPreviewCard key={file.id} file={file} compact={compact} chat={chat} chatMessage={chatMessage}
      renderFileAction={renderFileAction} getFileActions={getFileActions} getFileState={getFileState} onOpenGallery={setActiveFileId} />
  );
  const albumRows = chatMessage && imageFiles.length > 1 ? chatAlbumRows(imageFiles) : null;

  return (
    <div className={`attachment-preview-stack${compact ? ` ${compactStyles.compactList}` : ''}${chatMessage ? ` ${mediaStyles.chatMessageAttachments}` : ''}`}>
      <div id={`${listId}-files`}>
      {albumRows ? (
        <div className={`${mediaStyles.chatAlbum} attachment-image-grid`}>
          {albumRows.map(row => {
            const first = row[0]!;
            const ratio = chatImageRatio(first);
            const columns = row.length === 1
              ? `minmax(0, min(100%, ${ratio * (ratio < LONG_CHAT_IMAGE_RATIO ? 380 : 240)}px))`
              : row.map(file => `minmax(0, ${chatImageRatio(file)}fr)`).join(' ');
            return <div key={first.id} className={mediaStyles.chatAlbumRow}
              data-chat-album-tall-row={row.length === 1 && ratio < LONG_CHAT_IMAGE_RATIO || undefined}
              style={{ gridTemplateColumns: columns }}>{row.map(renderImage)}</div>;;
          })}
        </div>
      ) : imageFiles.length > 0 ? (
        <div className={`attachment-image-grid attachment-image-grid--${Math.min(imageFiles.length, 4)}`}>
          {imageFiles.map(renderImage)}
        </div>
      ) : null}

      {regularFiles.length > 0 ? (
        <div className="attachment-file-list">
          {regularFiles.map((file) => (
            <AttachmentPreviewCard
              key={file.id}
              file={file}
              compact={compact}
              chat={chat}
              chatMessage={chatMessage}
              renderFileAction={renderFileAction}
              getFileActions={getFileActions}
              getFileState={getFileState}
              onOpenGallery={setActiveFileId}
            />
          ))}
        </div>
      ) : null}
      </div>
      {compact && files.length > COMPACT_ATTACHMENT_LIMIT ? <Button id={`${listId}-disclosure`} className={compactStyles.expandButton} variant="ghost" aria-expanded={expanded} aria-controls={`${listId}-files`} onClick={() => setExpanded((value) => !value)}>
        {expanded ? 'Свернуть вложения' : `Показать все вложения (${files.length})`}
      </Button> : null}
      {activeFileId ? <FileViewer fileId={activeFileId} files={galleryFiles} chat={chat} getMessageContext={getMessageContext} onClose={() => setActiveFileId(null)} /> : null}
    </div>
  );
}
