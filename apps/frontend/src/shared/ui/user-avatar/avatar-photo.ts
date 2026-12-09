import { committedWrite } from '@/shared/api/fetcher';
import { appConfig } from '@/shared/config/app-config';

export function avatarPhotoUrl(path: string, updatedAt?: string | null): string | undefined {
  return updatedAt ? `${appConfig.apiUrl}${path}?v=${encodeURIComponent(updatedAt)}` : undefined;
}

export function getAvatarPhotoError(file: File): string | undefined {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    return 'Выберите JPEG, PNG или WebP.';
  }
  if (file.size > 20 * 1024 * 1024) return 'Выберите фото размером до 20 МБ.';
}

export async function uploadAvatarPhoto(path: string, file: File) {
  const validationError = getAvatarPhotoError(file);
  if (validationError) throw new Error(validationError);
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Не удалось прочитать фото.'); });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Не удалось подготовить фото.');
    const square = Math.min(bitmap.width, bitmap.height);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, (bitmap.width - square) / 2, (bitmap.height - square) / 2, square, square, 0, 0, canvas.width, canvas.height);
  } finally { bitmap.close(); }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('Не удалось подготовить фото.');
  const body = new FormData();
  body.append('file', blob, 'avatar.jpg');
  return committedWrite<{ avatarUpdatedAt: string }>(path, { method: 'POST', body });
}
