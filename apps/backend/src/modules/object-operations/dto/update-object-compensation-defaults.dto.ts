import { TIMESHEET_RATE_SCHEDULE_CODES } from '../../timesheets/types/timesheet-rate-policy.type';
import { ArrayUnique, IsArray, IsDateString, IsIn, IsInt, IsOptional, Min } from 'class-validator';

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export class UpdateObjectCompensationDefaultsDto {
  @IsOptional() @IsIn(['daily', 'monthly']) paymentType?: 'daily' | 'monthly';
  @IsOptional() @IsInt() @Min(0) dailyRate?: number;
  @IsOptional() @IsInt() @Min(0) monthlySalary?: number;
  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES) paymentScheduleCode?: string | null;
  @IsOptional() @IsDateString() paymentScheduleCycleStartDate?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(WEEKDAYS, { each: true }) paymentScheduleWeekdays?: string[];
  @IsOptional() @IsIn(['daily', 'monthly']) summerPaymentType?: 'daily' | 'monthly';
  @IsOptional() @IsInt() @Min(0) summerDailyRate?: number;
  @IsOptional() @IsInt() @Min(0) summerMonthlySalary?: number;
  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES) summerScheduleCode?: string | null;
  @IsOptional() @IsDateString() summerScheduleCycleStartDate?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(WEEKDAYS, { each: true }) summerScheduleWeekdays?: string[];
  @IsOptional() @IsIn(['daily', 'monthly']) winterPaymentType?: 'daily' | 'monthly';
  @IsOptional() @IsInt() @Min(0) winterDailyRate?: number;
  @IsOptional() @IsInt() @Min(0) winterMonthlySalary?: number;
  @IsOptional() @IsIn(TIMESHEET_RATE_SCHEDULE_CODES) winterScheduleCode?: string | null;
  @IsOptional() @IsDateString() winterScheduleCycleStartDate?: string | null;
  @IsOptional() @IsArray() @ArrayUnique() @IsIn(WEEKDAYS, { each: true }) winterScheduleWeekdays?: string[];
}
