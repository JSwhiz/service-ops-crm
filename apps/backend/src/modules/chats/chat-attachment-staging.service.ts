import { BadRequestException, Injectable } from '@nestjs/common';
import { RESP_TYPES } from 'redis';
import { RedisService } from '../redis/redis.service';

export const CHAT_ATTACHMENT_LIMIT = 10;
export const CHAT_ATTACHMENT_BYTE_LIMIT = 25 * 1024 * 1024;
const STAGE_LIFETIME_SECONDS = 600;

export interface ChatUploadFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const saveStage = `
  local existing = redis.call('GET', KEYS[1])
  if existing then return existing == 'cancelled' and 0 or 1 end
  local now = tonumber(redis.call('TIME')[1])
  redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now)
  if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[3]) then return 0 end
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
  redis.call('ZADD', KEYS[2], now + tonumber(ARGV[2]), KEYS[1])
  redis.call('EXPIRE', KEYS[2], ARGV[2])
  return 1
`;

const takeStages = `
  local uploads = {}
  for i = 2, #KEYS do
    local upload = redis.call('GET', KEYS[i])
    if not upload or upload == 'cancelled' then return {} end
    uploads[#uploads + 1] = upload
  end
  for i = 2, #KEYS do
    redis.call('DEL', KEYS[i])
    redis.call('ZREM', KEYS[1], KEYS[i])
  end
  return uploads
`;

@Injectable()
export class ChatAttachmentStagingService {
  constructor(private readonly redis: RedisService) {}

  private quotaKey(userId: string): string {
    return `chat:staging:{${userId}}`;
  }

  private fileKey(userId: string, roomId: string, uploadId: string): string {
    return `${this.quotaKey(userId)}:${roomId}:${uploadId}`;
  }

  async save(userId: string, roomId: string, uploadId: string, file: ChatUploadFile): Promise<void> {
    const header = Buffer.from(JSON.stringify({ originalname: file.originalname, mimetype: file.mimetype }));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(header.length);
    const saved = await this.redis.getClient().eval(saveStage, {
      keys: [this.fileKey(userId, roomId, uploadId), this.quotaKey(userId)],
      arguments: [Buffer.concat([length, header, file.buffer]), String(STAGE_LIFETIME_SECONDS), String(CHAT_ATTACHMENT_LIMIT)],
    });
    if (saved !== 1) throw new BadRequestException('Завершите или отмените загрузку других вложений.');
  }

  async cancel(userId: string, roomId: string, uploadId: string): Promise<void> {
    const key = this.fileKey(userId, roomId, uploadId);
    await this.redis.getClient().multi()
      .set(key, 'cancelled', { expiration: { type: 'EX', value: STAGE_LIFETIME_SECONDS } })
      .zRem(this.quotaKey(userId), key)
      .exec();
  }

  async take(userId: string, roomId: string, uploadIds: string[]): Promise<ChatUploadFile[]> {
    const client = this.redis.getClient().withTypeMapping({ [RESP_TYPES.BLOB_STRING]: Buffer });
    const uploads = await client.eval(takeStages, {
      keys: [this.quotaKey(userId), ...uploadIds.map(id => this.fileKey(userId, roomId, id))],
      arguments: [],
    }) as Buffer[];
    if (uploads.length !== uploadIds.length) {
      throw new BadRequestException('Загрузка вложения устарела. Отправьте сообщение ещё раз.');
    }
    return uploads.map(upload => {
      const dataOffset = 4 + upload.readUInt32BE(0);
      const metadata = JSON.parse(upload.subarray(4, dataOffset).toString()) as Pick<ChatUploadFile, 'originalname' | 'mimetype'>;
      const buffer = upload.subarray(dataOffset);
      return { ...metadata, buffer, size: buffer.length };
    });
  }
}
