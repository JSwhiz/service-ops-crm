import { TIMESHEET_RATE_SCHEDULE_CODES } from '../../timesheets/types/timesheet-rate-policy.type';
import { IsArray, ArrayUnique, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export class CreateObjectCompensationRateDto {
  @IsString() @MaxLength(120)
  name!: string;

  @IsIn(['standard', 'substitution'])
  category!: 'standard' | 'substitution';

  @IsIn(['daily_rate', 'monthly_fixed'])
  ratePolicyType!: 'daily_rate' | 'monthly_fixed';

  @IsInt() @Min(0) @Max(2147483647)
  baseAmount!: number;

  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES)
  scheduleCode?: string | null;

  @IsOptional() @IsDateString()
  scheduleCycleStartDate?: string | null;

  @IsOptional() @IsArray() @ArrayUnique() @IsIn(WEEKDAYS, { each: true })
  scheduleWeekdays?: string[];

  @IsOptional() @IsNumber() @Min(1) @Max(24)
  standardShiftHours?: number;

  @IsOptional() @IsString() @MaxLength(1000)
  notes?: string;
}
