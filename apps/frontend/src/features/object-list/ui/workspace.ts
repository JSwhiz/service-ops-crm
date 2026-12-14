import { useSyncExternalStore } from 'react';

// Build-time opt-in. The registry continues to use the current session and API.
export const workspaceRegistry = process.env.NEXT_PUBLIC_WORKSPACE_OBJECTS === '1';

const phoneQuery = '(max-width: 760px)';
function subscribe(onChange: () => void) {
  if (!workspaceRegistry) return () => {};
  const phone = window.matchMedia(phoneQuery);
  phone.addEventListener('change', onChange);
  return () => phone.removeEventListener('change', onChange);
}

export function useRegistryPhone(): boolean {
  return useSyncExternalStore(subscribe, () => workspaceRegistry && window.matchMedia(phoneQuery).matches, () => false);
}
