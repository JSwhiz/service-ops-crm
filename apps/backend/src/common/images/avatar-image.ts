import { BadRequestException, NotFoundException, StreamableFile } from '@nestjs/common';

export const AVATAR_SIZE_LIMIT = 256 * 1024;
type AvatarImage = { content: Uint8Array<ArrayBuffer>; mimeType: string };

export function readAvatarUpload(file?: { buffer: Buffer }): AvatarImage {
  const content = file?.buffer;
  if (!content || content.length < 16 || content.length > AVATAR_SIZE_LIMIT) {
    throw new BadRequestException('Выберите изображение до 256 КБ.');
  }
  if (content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { content: new Uint8Array(content), mimeType: 'image/jpeg' };
  if (content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { content: new Uint8Array(content), mimeType: 'image/png' };
  if (content.toString('ascii', 0, 4) === 'RIFF' && content.toString('ascii', 8, 12) === 'WEBP') return { content: new Uint8Array(content), mimeType: 'image/webp' };
  throw new BadRequestException('Поддерживаются JPEG, PNG и WebP.');
}

export function avatarResponse(avatar: AvatarImage | null): StreamableFile {
  if (!avatar) throw new NotFoundException('Фото не задано.');
  return new StreamableFile(Buffer.from(avatar.content), { type: avatar.mimeType });
}
