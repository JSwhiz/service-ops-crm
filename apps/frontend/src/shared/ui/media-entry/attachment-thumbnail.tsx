'use client';

import React, { useContext, useEffect, useState } from 'react';
import { getFileView, resolveFileApiUrl } from '@/entities/file/api/file-client';
import type { FilePreviewItem, FileView } from '@/entities/file/model/file.types';
import { useAccessRevision } from '@/shared/auth/use-access-revision';
import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';
import { getAccessGeneration } from '@/shared/auth/access-generation';

export function isAttachmentImage(file?: FilePreviewItem): boolean {
  return file !== undefined && file.mimeType.startsWith('image/') && file.mimeType !== 'image/svg+xml';
}

const fileViewsInFlight = new Map<string, Promise<FileView>>();

export function getAttachmentFileView(fileId: string): Promise<FileView> {
  const key = `${getAccessGeneration()}:${fileId}`;
  const current = fileViewsInFlight.get(key);
  if (current) return current;
  const request = getFileView(fileId).finally(() => fileViewsInFlight.delete(key));
  fileViewsInFlight.set(key, request);
  return request;
}

export function AttachmentThumbnail({ fileId }: { fileId: string }): React.JSX.Element | null {
  const blocked = useContext(AccessSnapshotBlockedContext);
  const revision = useAccessRevision();
  const generation = getAccessGeneration();
  const scope = JSON.stringify([fileId, revision, generation]);
  const [thumbnail, setThumbnail] = useState<{ scope: string; url: string } | null>(null);

  useEffect(() => {
    if (blocked || revision === 'signed-out') return;
    let active = true;
    void getAttachmentFileView(fileId).then(view => {
      if (!active || getAccessGeneration() !== generation) return;
      const permitted = view.id === fileId && view.capabilities?.canPreview === true &&
        view.previewType === 'image' && view.previewStatus === 'ready' && view.thumbnailUrl;
      setThumbnail(permitted ? { scope, url: resolveFileApiUrl(permitted) } : null);
    }).catch(() => {
      if (active) setThumbnail(null);
    });
    return () => { active = false; };
  }, [blocked, fileId, generation, revision, scope]);

  if (blocked || thumbnail?.scope !== scope) return null;
  return <img alt="" src={thumbnail.url} width={30} height={30} loading="lazy"
    decoding="async" onError={() => setThumbnail(null)} />;
}
