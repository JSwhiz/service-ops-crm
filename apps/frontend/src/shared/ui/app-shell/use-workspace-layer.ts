'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

type Layer = 'sections' | 'search' | 'movement' | 'filters' | 'dashboard-preview';

// Match the registry preview convention. Only an explicit open adds an entry.
// No URL parameters, edits to Next's router, entity data or search text in history.
export function useWorkspaceLayer(revision: string, blocked: boolean) {
  const pathname = usePathname();
  const [layer, setLayer] = useState<Layer | null>(null);
  const marker = useRef<string | null>(null);
  const pending = useRef<(() => void) | null>(null);

  useEffect(() => {
    marker.current = null;
    pending.current = null;
    setLayer(null);
    const onPop = () => {
      if (!marker.current) return;
      const active = history.state?.workspaceLayer === marker.current;
      setLayer(active && !blocked ? history.state.workspaceLayerKind : null);
      const resume = pending.current;
      pending.current = null;
      if (resume && !blocked && !active) resume();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [pathname, revision, blocked]);

  const open = useCallback((kind: Layer) => {
    if (blocked || pending.current) return;
    if (marker.current && history.state?.workspaceLayer === marker.current) return;
    marker.current = crypto.randomUUID?.() ?? String(performance.now());
    history.pushState({ ...history.state, workspaceLayer: marker.current, workspaceLayerKind: kind }, '', location.href);
    setLayer(kind);
  }, [blocked]);

  const close = useCallback((resume?: () => void) => {
    if (pending.current) return;
    setLayer(null);
    if (marker.current && history.state?.workspaceLayer === marker.current) {
      pending.current = resume ?? (() => {});
      history.back();
    } else {
      resume?.();
    }
  }, []);

  // A Link with replace consumes this entry without another back traversal.
  const consume = () => { marker.current = null; setLayer(null); };
  return { layer, open, close, consume };
}

export type WorkspaceLayers = ReturnType<typeof useWorkspaceLayer>;
