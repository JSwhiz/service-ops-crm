import { IsBoolean, ValidateIf } from 'class-validator';

export class ChatPersonalSettingsDto {
  @ValidateIf((_settings, value) => value !== undefined)
  @IsBoolean()
  pinned?: boolean;

  @ValidateIf((_settings, value) => value !== undefined)
  @IsBoolean()
  muted?: boolean;
}
