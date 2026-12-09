import type { SavedWithoutAccess } from '@/shared/api/saved-without-access';
import { committedWrite, fetcher } from '@/shared/api/fetcher';
import { sortObjectOptions } from '../lib/sort-object-options';
import type { ApprovalRequestItem } from '@/entities/approval/model/approval.types';
import type { ObjectSetupData } from '../model/object-setup.types';
import type { CreatePositionInput } from '../model/object-scheduling.types';
import type { ContactInput } from './object-planning-client';

import type {
  ObjectAuditLogItem,
  ServiceObject,
  WindowCleaningMode,
  WindowCleaningSeason,
} from '../model/object.types';

export interface ListObjectsParams {
  search?: string;
  status?: string;
  archiveState?: 'active' | 'archived' | 'all';
}

export type ObjectSortField =
  | 'name'
  | 'internalName'
  | 'status'
  | 'updatedAt'
  | 'createdAt';

export interface ListObjectsPageParams {
  q?: string;
  status?: string;
  archiveState?: 'active' | 'archived' | 'all';
  page: number;
  limit: number;
  sortBy: ObjectSortField;
  sortDirection: 'asc' | 'desc';
}

export interface ObjectListPage {
  items: ServiceObject[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  archiveCounts?: { active: number; archived: number };
}

export interface ObjectRegistrySignal {
  objectId: string;
  attendanceSubmitted?: boolean;
  attendanceRequired?: boolean;
  dailyReportSubmitted?: boolean;
  dailyReportState?: 'missing' | 'draft' | 'submitted' | 'draft_after_submission';
}

export interface CreateObjectPayload {
  name: string;
  internalName?: string;
  address: string;
  status: string;
  seasonMode?: string | null;
  summerWindowCleaning?: boolean;
  windowCleaningMode?: WindowCleaningMode | null;
  windowCleaningSeasons?: WindowCleaningSeason[];
  engineeringRequired?: boolean;
  winterTractorMode?: 'none' | 'with_removal' | 'without_removal';
  instructionSteps?: string[];
  paymentType?: 'monthly' | 'daily';
  dailyRate?: number;
  monthlySalary?: number;
  paymentScheduleCode?: string | null;
  paymentScheduleWeekdays?: string[];
  paymentScheduleCycleStartDate?: string | null;
  summerPaymentType?: 'monthly' | 'daily';
  summerDailyRate?: number;
  summerMonthlySalary?: number;
  summerScheduleCode?: string | null;
  summerScheduleWeekdays?: string[];
  summerScheduleCycleStartDate?: string | null;
  winterPaymentType?: 'monthly' | 'daily';
  winterDailyRate?: number;
  winterMonthlySalary?: number;
  winterScheduleCode?: string | null;
  winterScheduleWeekdays?: string[];
  winterScheduleCycleStartDate?: string | null;
  notes?: string;
  counterpartyId?: string | null;
  managerUserIds?: string[];
  responsibleUserId?: string;
  setup?: Partial<ObjectSetupData>;
  staffingPositions?: CreatePositionInput[];
  contacts?: ContactInput[];
  payContours?: { code: string; name: string; dailyRate: number; summerDailyRate?: number | null; winterDailyRate?: number | null }[];
  planning?: { automaticSeasons: boolean; summerStartsOn?: string; winterStartsOn?: string };
}

export interface UpdateObjectPayload {
  name?: string;
  internalName?: string;
  address?: string;
  status?: string;
  seasonMode?: string | null;
  summerWindowCleaning?: boolean;
  windowCleaningMode?: WindowCleaningMode | null;
  windowCleaningSeasons?: WindowCleaningSeason[];
  engineeringRequired?: boolean;
  winterTractorMode?: 'none' | 'with_removal' | 'without_removal';
  instructionSteps?: string[];
  paymentType?: 'monthly' | 'daily';
  dailyRate?: number;
  monthlySalary?: number;
  paymentScheduleCode?: string | null;
  paymentScheduleWeekdays?: string[];
  paymentScheduleCycleStartDate?: string | null;
  summerPaymentType?: 'monthly' | 'daily';
  summerDailyRate?: number;
  summerMonthlySalary?: number;
  summerScheduleCode?: string | null;
  summerScheduleWeekdays?: string[];
  summerScheduleCycleStartDate?: string | null;
  winterPaymentType?: 'monthly' | 'daily';
  winterDailyRate?: number;
  winterMonthlySalary?: number;
  winterScheduleCode?: string | null;
  winterScheduleWeekdays?: string[];
  winterScheduleCycleStartDate?: string | null;
  notes?: string;
  counterpartyId?: string | null;
  responsibleUserId?: string;
}

export interface ChangeObjectStatusPayload {
  status: string;
}

function buildObjectsQuery(params?: ListObjectsParams): string {
  if (!params) return '';
  const searchParams = new URLSearchParams();
  if (params.search) searchParams.set('search', params.search);
  if (params.status) searchParams.set('status', params.status);
  if (params.archiveState) searchParams.set('archiveState', params.archiveState);
  const query = searchParams.toString();
  return query ? `?${query}` : '';
}

export async function listObjects(params?: ListObjectsParams): Promise<ServiceObject[]> {
  const items = await fetcher<ServiceObject[]>(`/objects${buildObjectsQuery(params)}`, { method: 'GET' });
  return sortObjectOptions(items);
}

export async function listObjectsPage(params: ListObjectsPageParams): Promise<ObjectListPage> {
  const searchParams = new URLSearchParams({
    page: String(params.page),
    limit: String(params.limit),
    sortBy: params.sortBy,
    sortDirection: params.sortDirection,
  });
  if (params.q?.trim()) searchParams.set('q', params.q.trim());
  if (params.status) searchParams.set('status', params.status);
  if (params.archiveState) searchParams.set('archiveState', params.archiveState);
  return fetcher<ObjectListPage>(`/objects?${searchParams.toString()}`, { method: 'GET' });
}

export async function listObjectRegistrySignals(ids: string[]): Promise<ObjectRegistrySignal[]> {
  if (!ids.length) return [];
  const query = new URLSearchParams({ ids: ids.join(',') });
  return fetcher<ObjectRegistrySignal[]>(`/objects/registry-signals?${query.toString()}`, { method: 'GET' });
}

export async function getObjectById(id: string): Promise<ServiceObject> {
  return fetcher<ServiceObject>(`/objects/${id}`, { method: 'GET' });
}

export async function listObjectAuditLogs(id: string): Promise<ObjectAuditLogItem[]> {
  return fetcher<ObjectAuditLogItem[]>(`/objects/${id}/audit`, { method: 'GET' });
}

export async function createObject(payload: CreateObjectPayload): Promise<ServiceObject | SavedWithoutAccess> {
  return committedWrite<ServiceObject>('/objects', { method: 'POST', body: JSON.stringify(payload) });
}

export async function updateObject(id: string, payload: UpdateObjectPayload): Promise<ServiceObject | SavedWithoutAccess> {
  return committedWrite<ServiceObject>(`/objects/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function changeObjectStatus(id: string, payload: ChangeObjectStatusPayload): Promise<ApprovalRequestItem | SavedWithoutAccess> {
  return committedWrite<ApprovalRequestItem>(`/objects/${id}/status`, { method: 'PATCH', body: JSON.stringify(payload) });
}

export async function addResponsibleToObject(id: string, userId: string): Promise<ServiceObject | SavedWithoutAccess> {
  return committedWrite<ServiceObject>(`/objects/${id}/responsibles`, { method: 'POST', body: JSON.stringify({ userId }) });
}

export async function removeResponsibleFromObject(id: string, userId: string): Promise<ServiceObject> {
  return fetcher<ServiceObject>(`/objects/${id}/responsibles/${userId}`, { method: 'DELETE' });
}

export async function addManagerToObject(id: string, userId: string): Promise<ServiceObject | SavedWithoutAccess> {
  return committedWrite<ServiceObject>(`/objects/${id}/managers`, { method: 'POST', body: JSON.stringify({ userId }) });
}

export async function removeManagerFromObject(id: string, userId: string): Promise<ServiceObject | SavedWithoutAccess> {
  return committedWrite<ServiceObject>(`/objects/${id}/managers/${userId}`, { method: 'DELETE' });
}
