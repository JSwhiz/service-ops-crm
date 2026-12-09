import type { SavedWithoutAccess } from '@/shared/api/saved-without-access';
import { committedWrite, fetcher } from '@/shared/api/fetcher';

import type { ObjectEmployeeOption } from '../model/object.types';
import type { CompensationMutationResult } from '../model/object-compensation.types';
import type {
  ObjectArrivalPhoto,
  ObjectComment,
  ObjectDailyReport,
  StagedDailyReportAttachment,
  CorrectDailyReportAttachmentsPayload,
  CorrectDailyReportAttachmentsResponse,
  ObjectFeedItem,
  LinkedOneTimeOrderProjection,
} from '../model/object-operations.types';

export interface CreateObjectCommentPayload {
  content: string;
  commentType?: string;
}

export interface UpsertArrivalPhotoPayload {
  photoUrl?: string;
  photoType?: string;
  comment?: string;
}

export interface UpsertDailyReportPayload {
  content: string;
  expectedRevision?: number;
}

export interface ObjectAttendanceToday {
  operationDate: string;
  attendanceMode: 'scheduled' | 'manual';
  needsAttendanceReconciliation: boolean;
  employeeIds: string[];
  suggestedEmployeeIds?: string[];
  prefillSourceDate?: string | null;
  employeeFacts: Array<{
    employeeId: string;
    employeeName?: string;
    createdAt?: string;
    updatedAt?: string;
    createdBy?: { id: string; fullName: string; login: string } | null;
    workedHours: number | null;
    ratePolicyType: string | null;
    rateAmount: number;
    dailyRateSnapshot?: number;
    rateReason: string | null;
  }>;
  employees: ObjectEmployeeOption[];
  submittedAt: string | null;
  submittedBy: {
    id: string;
    login: string;
    fullName: string;
  } | null;
}

export interface UpsertObjectAttendancePayload {
  operationDate: string;
  employeeIds: string[];
  employeeFacts?: Array<{
    employeeId: string;
    workedHours?: number;
    ratePolicyType?: 'complex_shift' | 'side_job';
    rateAmount?: number;
    rateReason?: string;
    clearRateOverride?: true;
  }>;
}

export interface UpdateObjectEmployeeRatePolicyPayload {
  ratePolicyType: string;
  baseAmount: number;
  scheduleCode?: string | null;
  scheduleWeekdays?: string[];
  scheduleCycleStartDate?: string | null;
  rateOptionId?: string;
  roundingMode?: string;
  roundingStep?: number;
  standardShiftHours?: number;
  workingDaysInMonth?: number;
  excludedHolidayDays?: number;
  notes?: string;
}

export interface ObjectCompensationRate {
  id: string;
  objectId: string;
  name: string;
  category: 'standard' | 'substitution';
  ratePolicyType: 'daily_rate' | 'monthly_fixed';
  baseAmount: number;
  scheduleCode: string | null;
  scheduleWeekdays: string[];
  scheduleCycleStartDate: string | null;
  standardShiftHours: number;
  notes: string | null;
  isActive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  updatedAt: string;
}

export type SaveObjectCompensationRatePayload = Pick<
  ObjectCompensationRate,
  'name' | 'category' | 'ratePolicyType' | 'baseAmount'
> & Partial<Pick<ObjectCompensationRate, 'scheduleCode' | 'scheduleWeekdays' | 'scheduleCycleStartDate' | 'standardShiftHours' | 'notes' | 'isActive'>>;

export interface UpdateObjectCompensationDefaultsPayload {
  paymentType?: 'daily' | 'monthly';
  dailyRate?: number;
  monthlySalary?: number;
  paymentScheduleCode?: string | null;
  paymentScheduleWeekdays?: string[];
  paymentScheduleCycleStartDate?: string | null;
  summerPaymentType?: 'daily' | 'monthly';
  summerDailyRate?: number;
  summerMonthlySalary?: number;
  summerScheduleCode?: string | null;
  summerScheduleWeekdays?: string[];
  summerScheduleCycleStartDate?: string | null;
  winterPaymentType?: 'daily' | 'monthly';
  winterDailyRate?: number;
  winterMonthlySalary?: number;
  winterScheduleCode?: string | null;
  winterScheduleWeekdays?: string[];
  winterScheduleCycleStartDate?: string | null;
}

export async function listObjectCompensationRates(objectId: string): Promise<ObjectCompensationRate[]> {
  return fetcher<ObjectCompensationRate[]>(`/objects/${objectId}/compensation-rates`, { method: 'GET' });
}

export async function createObjectCompensationRate(objectId: string, payload: SaveObjectCompensationRatePayload): Promise<ObjectCompensationRate> {
  return fetcher<ObjectCompensationRate>(`/objects/${objectId}/compensation-rates`, { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateObjectCompensationRate(objectId: string, rateId: string, payload: Partial<SaveObjectCompensationRatePayload>): Promise<ObjectCompensationRate> {
  return fetcher<ObjectCompensationRate>(`/objects/${objectId}/compensation-rates/${rateId}`, { method: 'PUT', body: JSON.stringify(payload) });
}

export async function updateObjectCompensationDefaults(objectId: string, payload: UpdateObjectCompensationDefaultsPayload): Promise<{ success: true }> {
  return fetcher<{ success: true }>(`/objects/${objectId}/compensation`, { method: 'PUT', body: JSON.stringify(payload) });
}

export async function getTodayArrivalPhoto(
  objectId: string,
): Promise<ObjectArrivalPhoto | null> {
  return fetcher<ObjectArrivalPhoto | null>(
    `/objects/${objectId}/arrival-photo/today`,
    {
      method: 'GET',
    },
  );
}

export async function upsertTodayArrivalPhoto(
  objectId: string,
  payload: UpsertArrivalPhotoPayload,
): Promise<ObjectArrivalPhoto | SavedWithoutAccess> {
  return committedWrite<ObjectArrivalPhoto>(`/objects/${objectId}/arrival-photo`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getTodayDailyReport(
  objectId: string,
): Promise<ObjectDailyReport | null> {
  return fetcher<ObjectDailyReport | null>(
    `/objects/${objectId}/daily-report/today`,
    {
      method: 'GET',
    },
  );
}

export async function listObjectDailyReports(objectId: string, date?: string): Promise<ObjectDailyReport[]> {
  return fetcher<ObjectDailyReport[]>(`/objects/${objectId}/daily-reports${date ? `?date=${encodeURIComponent(date)}` : ''}`, { method: 'GET' });
}

export async function stageDailyReportAttachment(
  objectId: string,
  reportId: string,
  file: File,
  requestId: string,
): Promise<StagedDailyReportAttachment | SavedWithoutAccess> {
  const formData = new FormData();
  formData.set('requestId', requestId);
  formData.set('file', file);
  return committedWrite<StagedDailyReportAttachment>(
    `/objects/${objectId}/daily-reports/${reportId}/attachments`,
    { method: 'POST', body: formData },
  );
}

export async function correctDailyReportAttachments(
  objectId: string,
  reportId: string,
  payload: CorrectDailyReportAttachmentsPayload,
): Promise<CorrectDailyReportAttachmentsResponse | SavedWithoutAccess> {
  return committedWrite<CorrectDailyReportAttachmentsResponse>(
    `/objects/${objectId}/daily-reports/${reportId}/attachments`,
    { method: 'PATCH', body: JSON.stringify(payload) },
  );
}

export async function submitTodayDailyReport(objectId: string, expectedRevision: number): Promise<ObjectDailyReport | SavedWithoutAccess> {
  return committedWrite<ObjectDailyReport>(`/objects/${objectId}/daily-report/today/submit`, { method: 'POST', body: JSON.stringify({ expectedRevision }) });
}

export async function createObjectSubstitution(objectId: string, payload: {
  employeeId: string; substituteEmployeeId: string; rateOptionId?: string; startDate: string; endDate?: string; reason: string;
}): Promise<{ id: string }> {
  return fetcher<{ id: string }>(`/objects/${objectId}/substitutions`, { method: 'POST', body: JSON.stringify(payload) });
}

export async function upsertTodayDailyReport(
  objectId: string,
  payload: UpsertDailyReportPayload,
): Promise<ObjectDailyReport | SavedWithoutAccess> {
  return committedWrite<ObjectDailyReport>(`/objects/${objectId}/daily-report/today`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function listObjectComments(
  objectId: string,
): Promise<ObjectComment[]> {
  return fetcher<ObjectComment[]>(`/objects/${objectId}/comments`, {
    method: 'GET',
  });
}

export async function createObjectComment(
  objectId: string,
  payload: CreateObjectCommentPayload,
): Promise<ObjectComment | SavedWithoutAccess> {
  return committedWrite<ObjectComment>(`/objects/${objectId}/comments`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getObjectFeed(
  objectId: string,
): Promise<ObjectFeedItem[]> {
  return fetcher<ObjectFeedItem[]>(`/objects/${objectId}/feed`, {
    method: 'GET',
  });
}

export async function listLinkedOneTimeOrders(
  objectId: string,
): Promise<LinkedOneTimeOrderProjection[]> {
  return fetcher<LinkedOneTimeOrderProjection[]>(
    `/objects/${objectId}/linked-one-time-orders`,
    {
      method: 'GET',
    },
  );
}

export async function listObjectEmployees(
  objectId: string,
): Promise<ObjectEmployeeOption[]> {
  return fetcher<ObjectEmployeeOption[]>(`/objects/${objectId}/employees`, {
    method: 'GET',
  });
}

export async function searchEmployeeDirectory(
  objectId: string,
  search: string,
): Promise<ObjectEmployeeOption[]> {
  const query = search.trim()
    ? `?search=${encodeURIComponent(search.trim())}`
    : '';

  return fetcher<ObjectEmployeeOption[]>(
    `/objects/${objectId}/employee-directory${query}`,
    {
      method: 'GET',
    },
  );
}

export async function addEmployeeToObject(
  objectId: string,
  employeeId: string,
): Promise<{ success: true }> {
  return fetcher<{ success: true }>(`/objects/${objectId}/employees`, {
    method: 'POST',
    body: JSON.stringify({ employeeId }),
  });
}

export async function removeEmployeeFromObject(
  objectId: string,
  employeeId: string,
): Promise<{ success: true }> {
  return fetcher<{ success: true }>(
    `/objects/${objectId}/employees/${employeeId}`,
    {
      method: 'DELETE',
    },
  );
}

export async function updateObjectEmployeeRatePolicy(
  objectId: string,
  employeeId: string,
  payload: UpdateObjectEmployeeRatePolicyPayload,
): Promise<ObjectEmployeeOption> {
  return fetcher<ObjectEmployeeOption>(
    `/objects/${objectId}/employees/${employeeId}/rate-policy`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

export async function getTodayObjectAttendance(
  objectId: string,
): Promise<ObjectAttendanceToday> {
  return fetcher<ObjectAttendanceToday>(`/objects/${objectId}/attendance/today`, {
    method: 'GET',
  });
}

export async function upsertObjectAttendance(
  objectId: string,
  payload: UpsertObjectAttendancePayload,
): Promise<{ success: true } | CompensationMutationResult> {
  return fetcher<{ success: true } | CompensationMutationResult>(`/objects/${objectId}/attendance`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
