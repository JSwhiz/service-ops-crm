import { TIMESHEET_RATE_SCHEDULE_CODES } from '../../timesheets/types/timesheet-rate-policy.type';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf } from 'class-validator';
import { WINDOW_CLEANING_MODES, WINDOW_CLEANING_SEASONS, type WindowCleaningMode } from '../utils/object-window-cleaning.util';

export class UpdateObjectDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  internalName?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsIn(['active', 'archived', 'frozen'])
  status?: string;

  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsIn(['summer', 'winter'])
  seasonMode?: 'summer' | 'winter' | null;

  @IsOptional()
  @IsBoolean()
  summerWindowCleaning?: boolean;

  @IsOptional()
  @IsIn(WINDOW_CLEANING_MODES)
  windowCleaningMode?: WindowCleaningMode | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @IsIn(WINDOW_CLEANING_SEASONS, { each: true })
  windowCleaningSeasons?: string[];

  @IsOptional()
  @IsBoolean()
  engineeringRequired?: boolean;

  @IsOptional()
  @IsIn(['none', 'with_removal', 'without_removal'])
  winterTractorMode?: 'none' | 'with_removal' | 'without_removal';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(240, { each: true })
  instructionSteps?: string[];

  @IsOptional()
  @IsIn(['monthly', 'daily'])
  paymentType?: 'monthly' | 'daily';

  @IsOptional()
  @IsInt()
  @Min(0)
  dailyRate?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  monthlySalary?: number;

  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES)
  paymentScheduleCode?: string | null;
  @Transform(({ value }) => (value === '' ? null : value)) @IsOptional() @IsDateString()
  paymentScheduleCycleStartDate?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], { each: true })
  paymentScheduleWeekdays?: string[];

  @IsOptional() @IsIn(['monthly', 'daily'])
  summerPaymentType?: 'monthly' | 'daily';
  @IsOptional() @IsInt() @Min(0)
  summerDailyRate?: number;
  @IsOptional() @IsInt() @Min(0)
  summerMonthlySalary?: number;
  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES)
  summerScheduleCode?: string | null;
  @Transform(({ value }) => (value === '' ? null : value)) @IsOptional() @IsDateString()
  summerScheduleCycleStartDate?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], { each: true })
  summerScheduleWeekdays?: string[];
  @IsOptional() @IsIn(['monthly', 'daily'])
  winterPaymentType?: 'monthly' | 'daily';
  @IsOptional() @IsInt() @Min(0)
  winterDailyRate?: number;
  @IsOptional() @IsInt() @Min(0)
  winterMonthlySalary?: number;
  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES)
  winterScheduleCode?: string | null;
  @Transform(({ value }) => (value === '' ? null : value)) @IsOptional() @IsDateString()
  winterScheduleCycleStartDate?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], { each: true })
  winterScheduleWeekdays?: string[];

  @IsOptional()
  @IsString()
  notes?: string;

  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID('4')
  counterpartyId?: string | null;

  @IsOptional()
  @IsUUID('4')
  responsibleUserId?: string;
}
