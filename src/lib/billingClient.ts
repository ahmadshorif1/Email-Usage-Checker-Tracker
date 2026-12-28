import { getFirebaseIdToken } from './googleAuth';
import { AdminBillingOverview, BillingGateway, BillingStatus, WalletCurrency } from '../types';

export class BillingApiError extends Error {
  code?: string;
  status: number;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'BillingApiError';
    this.status = status;
    this.code = code;
  }
}

async function callBillingApi<T>(
  action: string,
  options?: { method?: 'GET' | 'POST'; body?: Record<string, unknown> }
): Promise<T> {
  const idToken = await getFirebaseIdToken();
  if (!idToken) {
    throw new BillingApiError('Sign in required to access billing.', 401, 'UNAUTHORIZED');
  }
  const res = await fetch(`/api/billing?action=${encodeURIComponent(action)}`, {
    method: options?.method || 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const contentType = res.headers.get('content-type') || '';
  if (res.status === 404 || !contentType.includes('json')) {
    throw new BillingApiError(
      'Billing API is active on the deployed Vercel site after environment variables are configured.',
      res.status,
      'NOT_CONFIGURED'
    );
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new BillingApiError(
      String(data.error || `Billing request failed (${res.status}).`),
      res.status,
      data.code ? String(data.code) : undefined
    );
  }
  return data as T;
}

export function apiGetBillingStatus(): Promise<BillingStatus> {
  return callBillingApi<BillingStatus>('status');
}

export function apiCreateCheckout(
  gateway: Exclude<BillingGateway, 'ADMIN' | 'WALLET'>,
  planId?: string
): Promise<{ checkoutUrl: string; gateway: string }> {
  return callBillingApi('create-checkout', {
    method: 'POST',
    body: { gateway, ...(planId ? { planId } : {}) },
  });
}

export function apiCreateTopup(
  gateway: Exclude<BillingGateway, 'ADMIN' | 'WALLET'>,
  amount: number
): Promise<{ checkoutUrl: string; gateway: string }> {
  return callBillingApi('create-topup', {
    method: 'POST',
    body: { gateway, amount },
  });
}

export function apiWalletPurchase(
  planId: string,
  currency: WalletCurrency
): Promise<{
  ok: boolean;
  planId: string;
  expiresAt: string;
  newBalance: number;
  currency: WalletCurrency;
  message: string;
}> {
  return callBillingApi('wallet-purchase', {
    method: 'POST',
    body: { planId, currency },
  });
}

export interface VerifyPaymentResponse {
  ok: boolean;
  purpose?: string;
  activated?: boolean;
  credited?: boolean;
  alreadyProcessed: boolean;
  expiresAt?: string;
  balance?: number;
  planId?: string;
  message: string;
}

export function apiVerifyUddoktaPay(invoiceId: string): Promise<VerifyPaymentResponse> {
  return callBillingApi('verify-uddoktapay', {
    method: 'POST',
    body: { invoiceId },
  });
}

export function apiVerifyPolar(checkoutId: string): Promise<VerifyPaymentResponse> {
  return callBillingApi('verify-polar', {
    method: 'POST',
    body: { checkoutId },
  });
}

export function apiGetAdminBillingOverview(): Promise<AdminBillingOverview> {
  return callBillingApi<AdminBillingOverview>('admin-overview');
}

export function apiAdminSetPlan(payload: {
  email: string;
  plan: string;
  planId?: string;
  days?: number;
}): Promise<{ ok: boolean; message: string; expiresAt?: string }> {
  return callBillingApi('admin-set-plan', {
    method: 'POST',
    body: payload,
  });
}

export function apiAdminAdjustWallet(payload: {
  email: string;
  currency: WalletCurrency;
  amount: number;
  note?: string;
}): Promise<{ ok: boolean; newBalance: number; currency: WalletCurrency; message: string }> {
  return callBillingApi('admin-adjust-wallet', {
    method: 'POST',
    body: payload,
  });
}

export function apiClaimNewYearTrial(): Promise<{
  ok: boolean;
  expiresAt: string;
  message: string;
}> {
  return callBillingApi('claim-newyear-trial', {
    method: 'POST',
  });
}

export function apiClaimReferral(referralCode: string): Promise<{
  ok: boolean;
  expiresAt: string;
  message: string;
}> {
  return callBillingApi('claim-referral', {
    method: 'POST',
    body: { referralCode },
  });
}
