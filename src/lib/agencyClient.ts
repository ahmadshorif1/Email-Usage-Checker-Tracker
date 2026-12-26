import { getFirebaseIdToken } from './googleAuth';
import {
  SupportListResponse,
  SupportTicketStatus,
  TeamStatus,
  TeamTrackingResponse,
} from '../types';

export class AgencyApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'AgencyApiError';
    this.status = status;
  }
}

async function callAgencyApi<T>(
  action: string,
  options?: { method?: 'GET' | 'POST'; body?: Record<string, unknown> }
): Promise<T> {
  const idToken = await getFirebaseIdToken();
  if (!idToken) {
    throw new AgencyApiError('Sign in required.', 401);
  }
  const res = await fetch(`/api/agency?action=${encodeURIComponent(action)}`, {
    method: options?.method || 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const contentType = res.headers.get('content-type') || '';
  if (res.status === 404 || !contentType.includes('json')) {
    throw new AgencyApiError(
      'Business team & support API activates on the deployed Vercel site.',
      res.status
    );
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new AgencyApiError(
      String(data.error || `Request failed (${res.status}).`),
      res.status
    );
  }
  return data as T;
}

export function apiGetTeamStatus(): Promise<TeamStatus> {
  return callAgencyApi<TeamStatus>('team-status');
}

export function apiAddTeamMember(payload: {
  memberEmail: string;
  note?: string;
}): Promise<{ ok: boolean; message: string }> {
  return callAgencyApi('team-add', { method: 'POST', body: payload });
}

export function apiRemoveTeamMember(payload: {
  memberEmail: string;
  ownerEmail?: string;
}): Promise<{ ok: boolean; message: string }> {
  return callAgencyApi('team-remove', { method: 'POST', body: payload });
}

export function apiGetSupportTickets(): Promise<SupportListResponse> {
  return callAgencyApi<SupportListResponse>('support-list');
}

export function apiCreateSupportTicket(payload: {
  subject: string;
  message: string;
}): Promise<{ ok: boolean; message: string }> {
  return callAgencyApi('support-create', { method: 'POST', body: payload });
}

export function apiReplySupportTicket(payload: {
  ticketId: string;
  status: SupportTicketStatus;
  adminReply: string;
}): Promise<{ ok: boolean; message: string }> {
  return callAgencyApi('support-reply', { method: 'POST', body: payload });
}

export function apiPingWorkSession(): Promise<{
  ok: boolean;
  sessionId: string;
  durationMinutes: number;
}> {
  return callAgencyApi('session-ping', { method: 'POST', body: {} });
}

export function apiGetTeamTracking(): Promise<TeamTrackingResponse> {
  return callAgencyApi<TeamTrackingResponse>('team-tracking');
}
