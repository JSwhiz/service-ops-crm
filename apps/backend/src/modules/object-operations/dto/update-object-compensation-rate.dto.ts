import { TIMESHEET_RATE_SCHEDULE_CODES } from '../../timesheets/types/timesheet-rate-policy.type';
import { ArrayUnique, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UpdateObjectCompensationRateDto {
  @IsOptional() @IsString() @MaxLength(120)
  name?: string;

  @IsOptional() @IsIn(['standard', 'substitution'])
  category?: 'standard' | 'substitution';

  @IsOptional() @IsIn(['daily_rate', 'monthly_fixed'])
  ratePolicyType?: 'daily_rate' | 'monthly_fixed';

  @IsOptional() @IsInt() @Min(0) @Max(2147483647)
  baseAmount?: number;

  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES)
  scheduleCode?: string | null;

  @IsOptional() @IsDateString()
  scheduleCycleStartDate?: string | null;

  @IsOptional() @IsArray() @ArrayUnique() @IsIn(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], { each: true })
  scheduleWeekdays?: string[];

  @IsOptional() @IsNumber() @Min(1) @Max(24)
  standardShiftHours?: number;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}
