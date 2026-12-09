import { Transform } from 'class-transformer';
import { CHAT_ATTACHMENT_LIMIT } from '../chat-attachment-staging.service';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class SendChatMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  text?: string;

  @IsOptional()
  @IsUUID()
  replyToMessageId?: string;

  @Transform(({ value }) => typeof value === 'string' ? value.split(',') : value)
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(CHAT_ATTACHMENT_LIMIT)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  stagedUploadIds?: string[];
}
