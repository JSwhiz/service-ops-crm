'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';

import { resolveFileApiUrl, retryFilePreview } from '@/entities/file/api/file-client';
import type { FilePreviewItem, FileView } from '@/entities/file/model/file.types';
import { ApiError } from '@/shared/api/fetcher';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { useOpenAccessRefresh } from '@/shared/auth/use-open-access-refresh';
import { MediaActionIcon } from '@/shared/ui/app-shell/media-action-icon';
import { Button, IconButton } from '@/shared/ui/foundation';
import { Dialog } from '@/shared/ui/overlays/overlays';
import { ChevronLeftIcon, ChevronRightIcon, FitToScreenIcon, OneToOneIcon, PhotoZoomIcon, RotatePhotoIcon, SearchIcon } from '@/shared/ui/icons/icons';
import { OverflowMenu, type OverflowMenuItem } from '@/shared/ui/overflow-menu/overflow-menu';
import { AttachmentThumbnail, getAttachmentFileView, isAttachmentImage } from './attachment-thumbnail';
import { getLensGeometry, getPhotoZoomAnchor, type LensGeometry, type LensPoint } from './file-viewer-geometry';
import { usePhotoViewerGestures } from './use-photo-viewer-gestures';
import { formatFileTypeLabel } from './file-viewer-presentation';
import { getPdfReadingLayout } from './pdf-reading-layout';
import styles from './file-viewer.module.css';
import mediaStyles from './media-entry.module.css';

const PdfDocumentPreview = dynamic(
  () => import('./pdf-document-preview').then((module) => module.PdfDocumentPreview),
  { ssr: false, loading: () => <div className={styles.viewerState} role="status">Загружаем PDF-просмотрщик…</div> },
);

const VIEW_POLL_ATTEMPTS = 40;
const VISIBLE_PHOTO_FRAMES = 5;
const PHOTO_SCALES = [1, 1.5, 2, 3, 4];
const ORIGINAL_CONTENT_PATH = (id: string): string => `/api/v1/files/${id}/content`;

export interface AttachmentMessageContext {
  attribution: React.ReactNode;
  onForward?: () => void;
  forwardIcon?: React.ReactNode;
  reaction?: { active: boolean; onToggle: () => void; icon: React.ReactNode };
  onSource?: () => void;
}

function formatFileSize(size: number): string {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} КБ`
    : `${(size / 1024 / 1024).toFixed(1)} МБ`;
}

export function FileViewer({
  fileId,
  files,
  chat = false,
  getMessageContext,
  onClose,
}: {
  fileId: string;
  files?: FilePreviewItem[];
  chat?: boolean;
  getMessageContext?: (file: FilePreviewItem) => AttachmentMessageContext | undefined;
  onClose?: () => void;
}): React.JSX.Element {
  const [activeFileId, setActiveFileId] = useState(fileId);
  const accessRevision = useAccessRevision();
  const [snapshot, setSnapshot] = useState<{ revision: string; view: FileView } | null>(null);
  const view = snapshot?.revision === accessRevision && snapshot.view.id === activeFileId ? snapshot.view : null;
  const target = `${accessRevision}:${activeFileId}`;
  const targetRef = useRef(target);
  targetRef.current = target;
  useOpenAccessRefresh(snapshot !== null);
  const [error, setError] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [textTruncated, setTextTruncated] = useState(false);
  const [oneToOne, setOneToOne] = useState(false);
  const [photoZoomStep, setPhotoZoomStep] = useState(0);
  const [photoTurns, setPhotoTurns] = useState(0);
  const [photoNaturalSize, setPhotoNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [photoChromeHidden, setPhotoChromeHidden] = useState(false);
  const [lensEnabled, setLensEnabled] = useState(false);
  const [lensGeometry, setLensGeometry] = useState<LensGeometry | null>(null);
  const [forceOriginal, setForceOriginal] = useState(false);
  const [lensNaturalSize, setLensNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [imageUnavailable, setImageUnavailable] = useState(false);
  const [loadedImageSource, setLoadedImageSource] = useState<string | null>(null);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const [pollingRun, setPollingRun] = useState(0);
  const imageRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const originalSizeScale = useRef(1);
  const zoomAnchor = useRef<{ target: string; point: LensPoint; fraction: LensPoint } | null>(null);
  const lensImageRef = useRef<HTMLImageElement>(null);

  useEffect(() => setActiveFileId(fileId), [fileId]);

  const activeIndex = files?.findIndex((file) => file.id === activeFileId) ?? -1;
  const openingFile = files?.find(file => file.id === fileId);
  const activeFile = files?.[activeIndex];
  const photoViewer = view ? view.previewType === 'image' : isAttachmentImage(activeFile ?? openingFile);
  const documentLayout = photoViewer ? undefined : getPdfReadingLayout(view?.mimeType ?? activeFile?.mimeType ?? '');
  const photoZoomScale = PHOTO_SCALES[photoZoomStep] ?? 1;
  const zoomed = oneToOne || photoZoomStep > 0;
  const fileCount = files?.length ?? 0;
  const showPhotoFrames = photoViewer && activeIndex >= 0 && fileCount > 1;
  const frameStart = Math.max(0, Math.min(activeIndex - Math.floor(VISIBLE_PHOTO_FRAMES / 2), fileCount - VISIBLE_PHOTO_FRAMES));
  const photoFrames = showPhotoFrames ? files?.slice(frameStart, frameStart + VISIBLE_PHOTO_FRAMES) : undefined;
  const showPhotoSideArrows = showPhotoFrames && !zoomed;
  const navigate = useCallback((step: -1 | 1) => {
    if (!files || activeIndex < 0 || files.length < 2) return;
    const next = (activeIndex + step + files.length) % files.length;
    const nextFile = files[next];
    if (nextFile) setActiveFileId(nextFile.id);
  }, [activeIndex, files]);

  useEffect(() => {
    let cancelled = false;
    let timeoutId: number | null = null;
    let attempts = 0;
    setSnapshot(null);
    setError(null);
    setTextPreview(null);
    setTextTruncated(false);
    setForceOriginal(false);
    setImageUnavailable(false);
    setLoadedImageSource(null);
    setPollTimedOut(false);
    setLensGeometry(null);
    setLensNaturalSize(null);
    setLensEnabled(false);
    zoomAnchor.current = null;
    setOneToOne(false);
    setPhotoZoomStep(0);
    setPhotoTurns(0);
    setPhotoNaturalSize(null);

    const load = async (): Promise<void> => {
      try {
        const nextView = await getAttachmentFileView(activeFileId);
        if (cancelled) return;
        setSnapshot({ revision: accessRevision, view: nextView });
        setError(null);
        if (nextView.previewType === 'image' && (!nextView.inlineContentUrl || nextView.previewStatus === 'failed')) {
          setForceOriginal(true);
        }
        if (nextView.previewStatus === 'pending' || nextView.previewStatus === 'processing') {
          if (attempts >= VIEW_POLL_ATTEMPTS) {
            setPollTimedOut(true);
            return;
          }
          attempts += 1;
          timeoutId = window.setTimeout(() => void load(), 1500);
        }
      } catch (loadError) {
        if (!cancelled) {
          setPollTimedOut(true);
          setSnapshot(null);
          setError(loadError instanceof ApiError && (loadError.statusCode === 403 || loadError.statusCode === 404)
            ? 'Файл не найден или недоступен.'
            : 'Не удалось открыть файл.');
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [accessRevision, activeFileId, pollingRun]);

  useEffect(() => {
    if (!view?.capabilities?.canPreview || !view.inlineContentUrl || view.previewType !== 'text' || view.previewStatus !== 'ready') return;
    let cancelled = false;
    const loadText = async (): Promise<void> => {
      try {
        const response = await fetch(resolveFileApiUrl(view.inlineContentUrl!), {
          credentials: 'include', cache: 'no-store',
        });
        if (!response.ok) throw new Error(`Preview request failed with status ${response.status}`);
        const content = await response.text();
        if (!cancelled) {
          setTextPreview(content);
          setTextTruncated(response.headers.get('X-Content-Truncated') === '1');
        }
      } catch {
        if (!cancelled) setError('Не удалось открыть текст файла.');
      }
    };
    void loadText();
    return () => { cancelled = true; };
  }, [view]);

  const handleRetry = async (): Promise<void> => {
    setError(null);
    setPollTimedOut(false);
    if (!view) {
      setPollingRun((current) => current + 1);
      return;
    }
    try {
      await retryFilePreview(activeFileId);
      if (targetRef.current === target) setPollingRun((current) => current + 1);
    } catch {
      if (targetRef.current === target) setError('Не удалось повторить формирование предпросмотра.');
    }
  };

  const canPreview = view?.capabilities?.canPreview === true;
  const canDownload = view?.capabilities?.canDownload === true;
  const canRetryPreview = view?.capabilities?.canRetryPreview === true;
  const inlineUrl = canPreview && view?.inlineContentUrl ? resolveFileApiUrl(view.inlineContentUrl) : null;
  const originalUrl = view && canPreview ? canDownload ? resolveFileApiUrl(ORIGINAL_CONTENT_PATH(view.id)) : inlineUrl : null;
  const downloadUrl = view && canDownload ? resolveFileApiUrl(view.downloadUrl) : '';
  const isWaiting = view?.previewStatus === 'pending' || view?.previewStatus === 'processing';
  const displayName = view?.originalName ?? activeFile?.originalName ?? (error ? 'Файл' : 'Загрузка файла…');

  const updateLensPoint = (event: React.PointerEvent<HTMLDivElement>): void => {
    const image = imageRef.current;
    const original = lensImageRef.current;
    if (!image || !original || original.naturalWidth === 0 || original.naturalHeight === 0) {
      setLensGeometry(null);
      return;
    }
    const rect = image.getBoundingClientRect();
    setLensGeometry(getLensGeometry(
      { x: event.clientX, y: event.clientY },
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight },
      original.naturalWidth,
      original.naturalHeight,
    ));
  };

  const imageSource = zoomed || forceOriginal || !inlineUrl ? originalUrl : inlineUrl;
  const setImageScale = (actualSize: boolean) => {
    if (actualSize) {
      const currentWidth = imageRef.current?.getBoundingClientRect().width;
      originalSizeScale.current = photoWidth && currentWidth ? photoWidth * photoZoomScale / currentWidth : 1;
    }
    zoomAnchor.current = null;
    setOneToOne(actualSize);
    setPhotoZoomStep(0);
    setImageUnavailable(false);
    setLensGeometry(null);
  };

  const applyZoomAnchor = useCallback(() => {
    const anchor = zoomAnchor.current;
    const image = imageRef.current;
    const stage = stageRef.current;
    if (!zoomed || anchor?.target !== target || !image?.complete || !image.naturalWidth ||
        !stage || image.currentSrc !== image.src) return;
    const box = image.getBoundingClientRect();
    stage.scrollLeft += box.left + box.width * anchor.fraction.x - anchor.point.x;
    stage.scrollTop += box.top + box.height * anchor.fraction.y - anchor.point.y;
    zoomAnchor.current = null;
  }, [zoomed, target]);
  useLayoutEffect(() => { applyZoomAnchor(); }, [applyZoomAnchor, photoZoomStep]);

  const photoSize = activeFile?.imageDimensions ?? photoNaturalSize;
  const photoTurned = photoTurns % 2 !== 0;
  const photoWidth = photoTurned ? photoSize?.height : photoSize?.width;
  const photoHeight = photoTurned ? photoSize?.width : photoSize?.height;
  const photoLayout = photoViewer && photoWidth && photoHeight ? {
    '--photo-ratio': photoWidth / photoHeight,
    '--photo-native-width': `${photoWidth}px`,
    '--photo-scale': photoZoomScale,
    '--photo-rotation': `${photoTurns * -90}deg`,
  } as React.CSSProperties : undefined;

  const changePhotoZoom = (step: number, anchor?: LensPoint) => {
    const image = imageRef.current;
    const stage = stageRef.current;
    if (!image || !stage || !photoWidth || !photoHeight) return;
    const stageRect = stage.getBoundingClientRect();
    const point = anchor ?? { x: stageRect.left + stageRect.width / 2, y: stageRect.top + stageRect.height / 2 };
    const fraction = getPhotoZoomAnchor(point, image.getBoundingClientRect(), photoWidth, photoHeight);
    if (anchor && !fraction) return;
    zoomAnchor.current = step > 0 && fraction ? { target, point, fraction } : null;
    setOneToOne(false);
    setPhotoZoomStep(step);
    setImageUnavailable(false);
  };

  const photoGestures = usePhotoViewerGestures({
    scope: target,
    enabled: photoViewer && canPreview && Boolean(imageSource) && !imageUnavailable,
    allowSwipe: showPhotoFrames && !zoomed,
    allowZoom: canDownload,
    zoomScale: oneToOne ? originalSizeScale.current : photoZoomScale,
    onSwipe: navigate,
    onTap: () => setPhotoChromeHidden(value => !value),
    onZoom: point => changePhotoZoom(zoomed ? 0 : 2, point),
    onPinch: (scale, point) => {
      if (oneToOne && Math.abs(scale / originalSizeScale.current - 1) < 0.1) return;
      const next = PHOTO_SCALES.findIndex((value, index) => {
        const upper = PHOTO_SCALES[index + 1] ?? Infinity;
        return scale <= (value + upper) / 2;
      });
      if (next !== photoZoomStep || oneToOne) changePhotoZoom(next, point);
    },
  });

  const imagePlaceholder = canPreview && !zoomed ? view?.imagePlaceholderWebp : undefined;
  const imageElement = view?.previewType === 'image' && imageSource && !imageUnavailable ? (
    <div
      className={`${styles.imageStage}${zoomed ? ` ${styles.imageStageOneToOne}` : ''}${photoLayout ? ` ${styles.photoCanvas}` : ''}`}
      data-native-scale={oneToOne || undefined}
      data-photo-pinch={canDownload && photoLayout ? true : undefined}
      style={photoLayout}
      role="region"
      aria-label="Просмотр изображения"
      tabIndex={zoomed ? 0 : -1}
      {...photoGestures}
      onPointerMove={(event) => {
        if (lensEnabled && event.pointerType === 'mouse' && window.matchMedia('(pointer: fine)').matches) updateLensPoint(event);
      }}
      onPointerLeave={() => setLensGeometry(null)}
    >
      <div className={photoLayout ? styles.photoSurface : styles.imageContents} data-turned={photoTurned || undefined}>
        {imagePlaceholder && loadedImageSource !== imageSource ? <img
          className={styles.chatImagePlaceholder}
          src={`data:image/webp;base64,${imagePlaceholder}`}
          alt=""
          aria-hidden="true"
        /> : null}
        <img
          ref={imageRef}
          className={styles.viewerImage}
          src={imageSource}
          alt={displayName}
          draggable={false}
          onLoad={(event) => {
            if (!activeFile?.imageDimensions) setPhotoNaturalSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
            setLoadedImageSource(imageSource);
            setImageUnavailable(false);
            setLensGeometry(null);
            applyZoomAnchor();
          }}
          onError={() => {
            if (!zoomed && !forceOriginal) setForceOriginal(true);
            else setImageUnavailable(true);
          }}
        />
      </div>
      {lensEnabled && originalUrl ? <img
        ref={lensImageRef}
        className={styles.lensPreload}
        src={originalUrl}
        alt=""
        aria-hidden="true"
        onLoad={(event) => setLensNaturalSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
      /> : null}
      {lensEnabled && lensGeometry && lensNaturalSize && originalUrl ? <div
        aria-hidden="true"
        className={styles.lens}
        style={{
          left: lensGeometry.left,
          top: lensGeometry.top,
          width: lensGeometry.diameter,
          height: lensGeometry.diameter,
          backgroundImage: `url("${originalUrl}")`,
          backgroundSize: `${lensGeometry.backgroundWidth}px ${lensGeometry.backgroundHeight}px`,
          backgroundPosition: `${lensGeometry.backgroundX}px ${lensGeometry.backgroundY}px`,
        }}
      /> : null}
    </div>
  ) : null;

  const showFallback = view && !imageElement &&
    (!canPreview || view.previewStatus === 'failed' || view.previewType === 'unsupported' || imageUnavailable);
  const canRetry = canPreview && canRetryPreview && view?.previewStatus === 'failed' && view.previewType !== 'unsupported';
  const messageContext = activeFile && view && !error ? getMessageContext?.(activeFile) : undefined;
  const menuItems: OverflowMenuItem[] = [];
  if (messageContext?.onSource) {
    menuItems.push({ key: 'source', label: 'К сообщению', onSelect: () => { onClose?.(); messageContext.onSource?.(); } });
  }
  if (!photoViewer && fileCount > 1) {
    menuItems.push(
      { key: 'previous', label: 'Предыдущий файл', icon: <ChevronLeftIcon />, onSelect: () => navigate(-1) },
      { key: 'next', label: 'Следующий файл', icon: <ChevronRightIcon />, onSelect: () => navigate(1) },
    );
  }
  if (photoViewer && imageElement && canDownload && !chat) {
    menuItems.push({ key: 'actual-size', label: oneToOne ? 'Вписать изображение' : 'Показать оригинал 1:1',
      icon: oneToOne ? <FitToScreenIcon size={18} /> : <OneToOneIcon size={18} />, onSelect: () => setImageScale(!oneToOne) });
    if (!photoTurns && window.matchMedia('(pointer: fine)').matches) menuItems.push({ key: 'lens',
      label: lensEnabled ? 'Выключить лупу' : 'Включить лупу', icon: <SearchIcon size={18} />,
      onSelect: () => { setLensEnabled(value => !value); setLensGeometry(null); } });
  }

  const toolbarActions = view && (imageElement || downloadUrl && !showFallback || messageContext?.reaction || messageContext?.onForward || menuItems.length) ? <div className={styles.toolbar}>
    {imageElement ? <>
      {canDownload ? <>
        <IconButton aria-label="Уменьшить" title="Уменьшить" disabled={!photoLayout || !zoomed} onClick={() => changePhotoZoom(Math.max(0, photoZoomStep - 1))}><PhotoZoomIcon direction="out" size={18} /></IconButton>
        <IconButton aria-label="Увеличить" title="Увеличить" disabled={!photoLayout || photoZoomStep === PHOTO_SCALES.length - 1} onClick={() => changePhotoZoom(photoZoomStep + 1)}><PhotoZoomIcon direction="in" size={18} /></IconButton>
      </> : null}
      <IconButton aria-label="Повернуть влево" title="Повернуть влево" disabled={!photoLayout} onClick={() => {
        setImageScale(false);
        setLensEnabled(false);
        setPhotoTurns(turns => (turns + 1) % 4);
      }}><RotatePhotoIcon size={18} /></IconButton>
    </> : null}
    {downloadUrl && !showFallback ? <a className={`ui-icon-button ${styles.downloadAction}`} href={downloadUrl} aria-label="Скачать оригинал" title="Скачать оригинал"><MediaActionIcon name="download" /></a> : null}
    {messageContext?.reaction ? <IconButton
      aria-label={messageContext.reaction.active ? 'Убрать реакцию' : 'Поставить реакцию'}
      aria-pressed={messageContext.reaction.active}
      className={styles.viewerReaction}
      onClick={messageContext.reaction.onToggle}
    >{messageContext.reaction.icon}</IconButton> : null}
    {messageContext?.onForward ? <IconButton aria-label="Переслать сообщение" title="Переслать сообщение" onClick={() => { onClose?.(); messageContext.onForward?.(); }}>{messageContext.forwardIcon}</IconButton> : null}
    {menuItems.length ? <OverflowMenu key={activeFileId} triggerLabel={photoViewer ? 'Действия с фото' : 'Действия с файлом'} items={menuItems} /> : null}
  </div> : null;

  const viewer = <div className={styles.gallery}>
    <section
      ref={stageRef}
      className={styles.stage}
      data-photo-fit={photoViewer && Boolean(imageElement) && !zoomed || undefined}
      aria-live="polite"
      tabIndex={zoomed ? 0 : undefined}
      aria-label={zoomed ? 'Прокручиваемая область изображения' : undefined}
    >
      {error ? <div className={styles.viewerState} role="alert">
        <strong>{error}</strong>
        {error !== 'Файл не найден или недоступен.' ? <Button onClick={() => setPollingRun(value => value + 1)}>Открыть снова</Button> : null}
      </div> : null}
      {!error && !imageElement && (!view || isWaiting && !pollTimedOut) ? (
        <div className={styles.viewerState} role="status" aria-label="Открываем файл">
          <i className={mediaStyles.chatPreviewSpinner} />
        </div>
      ) : null}
      {!error && !imageElement && isWaiting && pollTimedOut ? <div className={styles.viewerState}>
        <Button onClick={() => setPollingRun(value => value + 1)}>Проверить готовность</Button>
        {downloadUrl ? <a href={downloadUrl}>Скачать файл</a> : null}
      </div> : null}
      {!error && showFallback ? <div className={styles.viewerState}>
        <MediaActionIcon name="file" />
        {downloadUrl ? <a className="ui-button ui-button--primary" href={downloadUrl}>Скачать файл</a>
          : <strong>{canPreview ? 'Не удалось открыть файл' : 'Файл недоступен'}</strong>}
        {canRetry ? <Button onClick={() => void handleRetry()}>Повторить открытие</Button> : null}
      </div> : null}
      {imageElement}
      {showPhotoSideArrows ? <>
        <IconButton className={styles.photoPrevious} aria-label="Предыдущий файл" onClick={() => navigate(-1)}><ChevronLeftIcon /></IconButton>
        <IconButton className={styles.photoNext} aria-label="Следующий файл" onClick={() => navigate(1)}><ChevronRightIcon /></IconButton>
      </> : null}
      {view?.previewStatus === 'ready' && view.previewType === 'pdf' && inlineUrl ? <PdfDocumentPreview key={activeFileId} url={inlineUrl} title={view.originalName}
        downloadUrl={downloadUrl} compact layout={documentLayout} /> : null}
      {!error && canPreview && view?.previewStatus === 'ready' && view.previewType === 'text' ? <div className={styles.text}>
        {textTruncated ? <p>Показаны первые 512 КБ файла.</p> : null}
        <pre>{textPreview ?? 'Загрузка текста…'}</pre>
      </div> : null}
    </section>
    {photoViewer ? <div className={styles.photoControls} data-album={showPhotoFrames || undefined} data-author={Boolean(messageContext) || undefined}>
      {messageContext ? <div className={styles.attachmentAttribution}>{messageContext.attribution}</div> : null}
      {showPhotoFrames ? <nav className={styles.photoRail} aria-label="Навигация по вложениям"
        data-edge-arrows={!showPhotoSideArrows || undefined}>
        <IconButton className={styles.photoRailArrow} aria-label="Предыдущий файл" onClick={() => navigate(-1)}><ChevronLeftIcon /></IconButton>
        <div className={styles.photoFrames}>
          {photoFrames?.map((file, index) => <button
            key={file.id}
            type="button"
            className={styles.photoFrame}
            aria-current={file.id === activeFileId ? 'true' : undefined}
            aria-label={`Вложение ${frameStart + index + 1}. ${file.originalName}`}
            onClick={() => setActiveFileId(file.id)}
          >
            <MediaActionIcon name={isAttachmentImage(file) ? 'gallery' : 'file'} />
            {isAttachmentImage(file) ? <AttachmentThumbnail fileId={file.id} /> : null}
          </button>)}
        </div>
        <IconButton className={styles.photoRailArrow} aria-label="Следующий файл" onClick={() => navigate(1)}><ChevronRightIcon /></IconButton>
        <span className={styles.photoCount} aria-live="polite">{activeIndex + 1} из {fileCount}</span>
      </nav> : null}
      {toolbarActions}
    </div> : <div className={styles.documentControls}>
      {messageContext ? <div className={styles.attachmentAttribution}>{messageContext.attribution}</div> : null}
      {toolbarActions}
    </div>}
  </div>;

  const viewerClass = `${styles.mediaViewer} ${photoViewer ? styles.photoViewer : styles.documentViewer}`;
  const metadata = view && !photoViewer ? `${formatFileTypeLabel(view)} · ${formatFileSize(view.sizeBytes)}` : undefined;
  const viewerAttributes = {
    'data-photo-chrome-hidden': photoViewer && photoChromeHidden && Boolean(imageElement) && !error || undefined,
    'data-document-layout': documentLayout,
  };
  if (!onClose) return <div className={`${styles.page} ${viewerClass}`} {...viewerAttributes}>
    <header className={styles.pageHeader}>
      <h1 className={styles.filename} title={displayName}>{displayName}</h1>
      {metadata ? <p>{metadata}</p> : null}
    </header>
    {viewer}
  </div>;
  return <Dialog
    open
    onKeyDown={(event) => {
      if (event.defaultPrevented || fileCount < 2 || zoomed || (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [role="menu"]'))) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); event.stopPropagation(); navigate(-1); }
      if (event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); navigate(1); }
    }}
    onOpenChange={(open) => { if (!open) onClose(); }}
    {...viewerAttributes}
    title={photoViewer ? displayName : <span className={styles.filename} title={displayName}>{displayName}</span>}
    description={metadata}
    className={`${styles.dialog} ${viewerClass}`}
  >{viewer}</Dialog>;
}
