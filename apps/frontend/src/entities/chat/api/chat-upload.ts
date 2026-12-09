import { ApiError, fetcher } from '@/shared/api/fetcher';
import { getAccessGeneration, isAccessGenerationCurrent } from '@/shared/auth/access-generation';
import { refreshSession } from '@/shared/auth/auth-session';
import { appConfig } from '@/shared/config/app-config';

const uploadPath = (roomId: string, uploadId: string) => `/chats/rooms/${roomId}/uploads/${uploadId}`;

export async function uploadChatAttachment({ roomId, uploadId, file, signal, onProgress }: {
  roomId: string;
  uploadId: string;
  file: File;
  signal: AbortSignal;
  onProgress: (progress: number | null) => void;
}): Promise<void> {
  const generation = getAccessGeneration();
  const form = new FormData();
  form.set('file', file);

  const ensureCurrent = () => {
    signal.throwIfAborted();
    if (!isAccessGenerationCurrent(generation)) {
      throw new ApiError('Права изменились. Повторите отправку после обновления чата.', 409, 'ACCESS_VERSION_CHANGED');
    }
  };

  const send = () => new Promise<number>((resolve, reject) => {
    ensureCurrent();
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    request.withCredentials = true;
    request.upload.onprogress = event => {
      onProgress(event.lengthComputable && event.total ? Math.min(99, Math.floor(100 * event.loaded / event.total)) : null);
    };
    request.onload = () => resolve(request.status);
    request.onerror = () => reject(new Error('Связь прервалась. Попробуйте отправить вложение ещё раз.'));
    request.onabort = () => reject(signal.reason ?? new DOMException('Upload aborted', 'AbortError'));
    request.onloadend = () => signal.removeEventListener('abort', abort);
    request.open('PUT', `${appConfig.apiUrl}${uploadPath(roomId, uploadId)}`);
    signal.addEventListener('abort', abort, { once: true });
    request.send(form);
  });

  let status = await send();
  ensureCurrent();
  if (status === 401 && await refreshSession()) {
    onProgress(null);
    status = await send();
    ensureCurrent();
  }
  if (status >= 200 && status < 300) {
    onProgress(100);
    return;
  }
  const message = status === 413 ? 'Файл превышает лимит в 25 МБ.'
    : status === 403 ? 'У вас больше нет доступа к отправке в этот чат.'
    : status === 401 ? 'Сеанс завершён. Войдите в систему и повторите отправку.'
    : 'Вложение не загрузилось. Проверьте подключение и повторите отправку.';
  throw new ApiError(message, status, null);
}

export function discardChatAttachment(roomId: string, uploadId: string): void {
  void fetcher(uploadPath(roomId, uploadId), { method: 'DELETE', skipAuthRetry: true }).catch(() => undefined);
}
