import { TIMESHEET_RATE_SCHEDULE_CODES } from '../../timesheets/types/timesheet-rate-policy.type';
import { Transform, Type } from 'class-transformer';
import { ObjectSetupDto } from './object-setup.dto';
import { SaveObjectContactDto } from './object-planning.dto';
import { CreateContourDto, CreatePositionDto } from '../../object-scheduling/scheduling.dto';
import { WINDOW_CLEANING_MODES, WINDOW_CLEANING_SEASONS, type WindowCleaningMode } from '../utils/object-window-cleaning.util';
import {
  ArrayUnique,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
  ValidateIf,
} from 'class-validator';

export class InitialObjectPlanningDto {
  @IsBoolean()
  automaticSeasons!: boolean;

  @IsOptional()
  @IsString()
  @Matches(/^\d{2}-\d{2}$/)
  summerStartsOn?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{2}-\d{2}$/)
  winterStartsOn?: string;
}

export class CreateObjectDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => InitialObjectPlanningDto)
  planning?: InitialObjectPlanningDto;

  @IsString()
  @MinLength(2)
  name!: string;

  @Transform(({ value }) => value === '' ? null : value)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  internalName?: string | null;

  @IsString()
  @MinLength(3)
  address!: string;

  @IsString()
  @IsIn(['active', 'frozen', 'archived'])
  status!: string;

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
  @IsString()
  notes?: string;

  @Transform(({ value }) => (value === '' ? null : value))
  @IsOptional()
  @IsUUID('4')
  counterpartyId?: string | null;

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
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  managerUserIds?: string[];

  @IsOptional()
  @IsUUID('4')
  responsibleUserId?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ObjectSetupDto)
  setup?: ObjectSetupDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreatePositionDto)
  staffingPositions?: CreatePositionDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateContourDto)
  payContours?: CreateContourDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SaveObjectContactDto)
  contacts?: SaveObjectContactDto[];
}
