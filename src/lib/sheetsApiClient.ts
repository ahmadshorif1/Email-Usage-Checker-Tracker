import {
  ApiResponse,
  CheckResultData,
  DatabaseSnapshot,
  RecordStatus,
  SectorStatus,
  SheetEmailRecord,
  SheetSetting,
  UserRole,
  UserStatus,
} from '../types';
import { getFirebaseIdToken } from './googleAuth';

export class BackendNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackendNotConfiguredError';
  }
}

export class SessionExpiredError extends Error {
  constructor(message = 'Your Google sign-in session expired. Please sign in again.') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}

async function callSheetsApi<T>(
  action: string,
  options?: {
    method?: 'GET' | 'POST';
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  }
): Promise<ApiResponse<T>> {
  const idToken = await getFirebaseIdToken();
  if (!idToken) {
    throw new SessionExpiredError();
  }

  const params = new URLSearchParams({ action });
  if (options?.query) {
    Object.entries(options.query).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
  }

  const res = await fetch(`/api/sheets-db?${params.toString()}`, {
    method: options?.method || 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const contentType = res.headers.get('content-type') || '';
  if (res.status === 404 || !contentType.includes('json')) {
    throw new BackendNotConfiguredError(
      'The private Google Sheets backend runs on Vercel once GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY are configured.'
    );
  }

  const payload = (await res.json().catch(() => ({}))) as ApiResponse<T> & { code?: string };
  if (res.status === 503 && payload?.code === 'NOT_CONFIGURED') {
    throw new BackendNotConfiguredError(
      payload.message || 'Server database credentials are not configured on Vercel yet.'
    );
  }
  if (res.status === 401) {
    throw new SessionExpiredError(payload.message || 'Session expired. Please sign in again.');
  }
  if (!res.ok && !payload?.status) {
    throw new Error(payload?.message || `Database request failed (${res.status}).`);
  }
  return payload;
}

export async function apiLoadSnapshot(touchLogin = false): Promise<ApiResponse<DatabaseSnapshot>> {
  return callSheetsApi<DatabaseSnapshot>('snapshot', {
    method: 'GET',
    query: touchLogin ? { touchLogin: '1' } : undefined,
  });
}

export async function apiCheckEmail(
  email: string,
  sectorId: string,
  notes: string
): Promise<ApiResponse<CheckResultData>> {
  return callSheetsApi<CheckResultData>('check', {
    body: { email, sectorId, notes },
  });
}

export async function apiRegisterEmail(
  email: string,
  sectorId: string,
  notes: string
): Promise<ApiResponse<SheetEmailRecord | CheckResultData>> {
  return callSheetsApi<SheetEmailRecord | CheckResultData>('register', {
    body: { email, sectorId, notes },
  });
}

export async function apiUpdateRecord(
  recordId: string,
  status: RecordStatus,
  notes?: string
): Promise<ApiResponse<SheetEmailRecord>> {
  return callSheetsApi<SheetEmailRecord>('update-record', {
    body: { recordId, status, ...(notes !== undefined ? { notes } : {}) },
  });
}

export async function apiDeleteLogs(
  logIds: string[]
): Promise<ApiResponse<{ deletedCount: number }>> {
  return callSheetsApi<{ deletedCount: number }>('delete-logs', {
    body: { logIds },
  });
}

export async function apiDeleteRecords(
  recordIds: string[]
): Promise<ApiResponse<{ deletedCount: number }>> {
  return callSheetsApi<{ deletedCount: number }>('delete-records', {
    body: { recordIds },
  });
}

export async function apiCreateSector(
  sectorName: string,
  description: string
): Promise<ApiResponse<Record<string, unknown>>> {
  return callSheetsApi('create-sector', { body: { sectorName, description } });
}

export async function apiUpdateSector(
  sectorId: string,
  sectorName: string,
  description: string,
  status: SectorStatus
): Promise<ApiResponse<Record<string, unknown>>> {
  return callSheetsApi('update-sector', {
    body: { sectorId, sectorName, description, status },
  });
}

export async function apiCreateUser(
  googleEmail: string,
  displayName: string,
  role: UserRole,
  status: UserStatus
): Promise<ApiResponse<Record<string, unknown>>> {
  return callSheetsApi('create-user', {
    body: { googleEmail, displayName, role, status },
  });
}

export async function apiUpdateUser(
  userId: string,
  role: UserRole,
  status: UserStatus
): Promise<ApiResponse<Record<string, unknown>>> {
  return callSheetsApi('update-user', { body: { userId, role, status } });
}

export async function apiUpdateSetting(
  key: string,
  value: string,
  defaultDescription?: string
): Promise<ApiResponse<SheetSetting>> {
  return callSheetsApi<SheetSetting>('update-setting', {
    body: { key, value, ...(defaultDescription ? { defaultDescription } : {}) },
  });
}

export async function apiRequestSheetAccess(): Promise<ApiResponse<Record<string, unknown>>> {
  return callSheetsApi('request-sheet-access', { body: {} });
}

export async function apiResolveSheetAccess(
  targetEmail: string,
  decision: 'ACCEPT' | 'REJECT'
): Promise<ApiResponse<Record<string, unknown>>> {
  return callSheetsApi('resolve-sheet-access', { body: { targetEmail, decision } });
}

export async function apiRepairSchema(): Promise<ApiResponse<Record<string, unknown>>> {
  return callSheetsApi('repair-schema', { body: {} });
}
