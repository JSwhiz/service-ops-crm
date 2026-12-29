import { getMe } from '@/shared/auth/auth-client';
import { getAccessSessionGeneration } from '@/shared/auth/access-generation';
import { ApiError } from '@/shared/api/fetcher';
import { buildChatRealtimeUrl } from './chat-client';

// The bell and the chat page may lose their connections at the same time.
let pending: { generation: number; request: ReturnType<typeof getMe> } | undefined;

function checkSession(generation: number) {
  if (pending?.generation === generation) return pending.request;
  const request = getMe().finally(() => {
    if (pending?.request === request) pending = undefined;
  });
  pending = { generation, request };
  return request;
}

export function subscribeChatRealtime(userId: string, receive: (event: MessageEvent) => void): () => void {
  const generation = getAccessSessionGeneration();
  let closed = false;
  let timer: number | undefined;
  let socket: WebSocket | undefined;
  let delay = 3000;
  const current = () => !closed && generation === getAccessSessionGeneration();

  function retry() {
    if (!current()) return;
    timer = window.setTimeout(async () => {
      if (!current()) return;
      try {
        // Browsers hide the handshake status. HTTP handles cookie renewal
        // through the existing session lock and invalidation path.
        const user = await checkSession(generation);
        if (current() && user.id === userId && user.isActive) connect();
      } catch (error) {
        if (error instanceof ApiError && (error.statusCode === 401 || error.statusCode === 403)) return;
        retry();
      }
    }, delay);
    delay = Math.min(delay * 2, 60000);
  }

  function connect() {
    const next = new WebSocket(buildChatRealtimeUrl());
    socket = next;
    next.onopen = () => { delay = 3000; };
    next.onmessage = event => {
      if (current() && socket === next) receive(event);
    };
    next.onclose = () => {
      if (socket !== next) return;
      socket = undefined;
      retry();
    };
  }

  connect();
  return () => {
    closed = true;
    window.clearTimeout(timer);
    socket?.close();
  };
}
