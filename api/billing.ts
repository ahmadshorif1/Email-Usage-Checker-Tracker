// Vercel Serverless Function — Dual-gateway monetization & subscriptions backend.
// Supports UddoktaPay (Bangladesh: bKash, Nagad, Rocket, Cards) and Polar.sh (International).
// Stores authoritative Subscriptions and Payments tabs in the private Google Sheets database.
import { createHash, createHmac, createPublicKey, createSign, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const config = {
  api: {
    bodyParser: false,
  },
};

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const POLAR_PROD_API_BASE = 'https://api.polar.sh/v1';
const POLAR_SANDBOX_API_BASE = 'https://sandbox-api.polar.sh/v1';

const DEFAULT_PROJECT_ID = 'email-usage-checker---tracker';
const DEFAULT_SPREADSHEET_ID = '1D0k9QmJIEthteXby0loXJgkJFWSBxCD2ViCoo227mAU';
const DEFAULT_APP_URL = 'https://www.newmail.store';
const PRO_DURATION_DAYS = 30;
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB cap
const WEBHOOK_TOLERANCE_SECONDS = 300; // 5 minute replay window

const TAB_USERS = 'Users';
const TAB_SUBSCRIPTIONS = 'Subscriptions';
const TAB_PAYMENTS = 'Payments';
const TAB_PLANS = 'Plans';
const TAB_WALLET_LEDGER = 'Wallet_Ledger';
const TAB_PROMO_CLAIMS = 'Promo_Claims';

const NEWYEAR_PROMO_CODE = 'NEWYEAR2027';
const NEWYEAR_DISCOUNT_PERCENT = 20;
const NEWYEAR_TRIAL_DAYS = 7;
const NEWYEAR_REFERRAL_DAYS = 7;
// Dec 29, 2026 00:00 BDT (UTC+6) through Jan 15, 2027 23:59:59 UTC
const NEWYEAR_PROMO_START_ISO = '2026-12-28T18:00:00.000Z';
const NEWYEAR_PROMO_END_ISO = '2027-01-15T23:59:59.999Z';

const BDT_TOPUP_PACKS = [500, 1000, 2000];
const USD_TOPUP_PACKS = [5, 10, 25];

const SUBSCRIPTION_HEADERS = [
  'Email',
  'Plan',
  'Status',
  'Gateway',
  'Payment_Ref',
  'Amount',
  'Currency',
  'Expires_At',
  'Updated_At',
];

const PAYMENT_HEADERS = [
  'Payment_ID',
  'Email',
  'Gateway',
  'Invoice_ID',
  'Amount',
  'Currency',
  'Status',
  'Created_At',
  'Verified_At',
  'Raw_Plan',
];

const PLAN_HEADERS = [
  'Plan_ID',
  'Name',
  'Price_BDT',
  'Price_USD',
  'Duration_Days',
  'Mailbox_Limit',
  'Allow_Private',
  'Allow_CSV',
  'Polar_Product_ID',
  'Active',
];

const WALLET_LEDGER_HEADERS = [
  'Entry_ID',
  'Email',
  'Currency',
  'Type',
  'Amount',
  'Reference_ID',
  'Gateway',
  'Note',
  'Created_At',
];

const PROMO_CLAIMS_HEADERS = [
  'Claim_ID',
  'Type',
  'Email',
  'Referral_Code',
  'Referrer_Email',
  'Days_Awarded',
  'Created_At',
];

type ReqLike = IncomingMessage & {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
};

interface ResLike {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => { json: (payload: unknown) => void };
}

interface JwkKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
}

type PlanTier = 'FREE' | 'PRO';
type BillingGateway = 'UDDOKTAPAY' | 'POLAR' | 'WALLET' | 'ADMIN' | 'PROMO';
type SubscriptionState = 'FREE' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
type WalletCurrency = 'BDT' | 'USD';
type WalletEntryType = 'TOPUP' | 'PLAN_PURCHASE' | 'REFUND' | 'ADMIN_ADJUST' | 'DUPLICATE_IGNORED';

interface PromoClaimRow {
  claimId: string;
  type: string;
  email: string;
  referralCode: string;
  referrerEmail: string;
  daysAwarded: number;
  createdAt: string;
}

interface SheetUserSummary {
  email: string;
  createdAt: string;
}

interface PlanRow {
  planId: string;
  name: string;
  priceBdt: number;
  priceUsd: number;
  durationDays: number;
  mailboxLimit: number | 'UNLIMITED';
  allowPrivate: boolean;
  allowCsv: boolean;
  polarProductId: string;
  active: boolean;
}

interface WalletLedgerRow {
  rowIndex: number;
  entryId: string;
  email: string;
  currency: WalletCurrency;
  type: WalletEntryType;
  amount: number;
  referenceId: string;
  gateway: BillingGateway;
  note: string;
  createdAt: string;
}

interface SubscriptionRow {
  rowIndex: number;
  email: string;
  plan: string;
  status: SubscriptionState;
  gateway: BillingGateway | '';
  paymentRef: string;
  amount: number;
  currency: string;
  expiresAt: string;
  updatedAt: string;
}

interface PaymentRow {
  rowIndex: number;
  paymentId: string;
  email: string;
  gateway: BillingGateway;
  invoiceId: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: string;
  verifiedAt: string;
  plan: string;
}

let cachedJwks: { keys: JwkKey[]; expiresAt: number } | null = null;
let cachedSaToken: { token: string; expiresAt: number } | null = null;
const verifiedBillingTabs = new Set<string>();
const cachedPlans = new Map<string, { data: PlanRow[]; expiresAt: number }>();
const cachedAdminRoles = new Map<string, { isAdmin: boolean; expiresAt: number }>();
const BILLING_META_CACHE_TTL_MS = 30_000;

function getParam(val: string | string[] | undefined): string {
  return Array.isArray(val) ? String(val[0] ?? '') : String(val ?? '');
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw);
}

function sanitizeCell(value: unknown): string {
  const str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function encodeRange(sheetName: string, range: string): string {
  return encodeURIComponent(`'${sheetName.replace(/'/g, "''")}'!${range}`);
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function generateId(prefix: string): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${ts}-${rnd}`;
}

function getEmailListSet(raw: string | undefined): Set<string> {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((s) => normalizeEmail(s))
      .filter(Boolean)
  );
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < min || n > max) return fallback;
  return n;
}

function getPricing() {
  return {
    bdt: parsePositiveInt(process.env.PRO_PRICE_BDT, 299, 10, 100000),
    usd: parsePositiveInt(process.env.PRO_PRICE_USD, 5, 1, 1000),
    freeMailboxLimit: parsePositiveInt(process.env.FREE_MAILBOX_LIMIT, 5, 1, 1000),
  };
}

function isDisallowedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '0.0.0.0') {
    return true;
  }
  if (lower.startsWith('10.') || lower.startsWith('192.168.') || lower.startsWith('169.254.')) {
    return true;
  }
  const m172 = /^172\.(\d+)\./.exec(lower);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function getSafeHttpsUrl(raw: string | undefined): string | null {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || isDisallowedHost(parsed.hostname)) {
      return null;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function getSafeAppOrigin(): string {
  const envUrl = getSafeHttpsUrl(process.env.APP_URL);
  if (envUrl) {
    try {
      return new URL(envUrl).origin;
    } catch {
      return DEFAULT_APP_URL;
    }
  }
  return DEFAULT_APP_URL;
}

function getUddoktaPayConfig(): { apiKey: string; baseUrl: string } | null {
  const apiKey = (process.env.UDDOKTAPAY_API_KEY || '').trim();
  const baseUrl = getSafeHttpsUrl(process.env.UDDOKTAPAY_BASE_URL);
  if (!apiKey || !baseUrl) return null;
  return { apiKey, baseUrl };
}

function getPolarConfig(): {
  accessToken: string;
  productId: string;
  webhookSecret: string;
  apiBase: string;
} | null {
  const accessToken = (process.env.POLAR_ACCESS_TOKEN || '').trim();
  const productId = (process.env.POLAR_PRODUCT_ID || '').trim();
  const webhookSecret = (process.env.POLAR_WEBHOOK_SECRET || '').trim();
  const env = (process.env.POLAR_ENVIRONMENT || 'production').trim().toLowerCase();
  const apiBase = env === 'sandbox' ? POLAR_SANDBOX_API_BASE : POLAR_PROD_API_BASE;
  if (!accessToken || !productId || !webhookSecret) return null;
  return { accessToken, productId, webhookSecret, apiBase };
}

function verifyPolarWebhookSignature(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined> | undefined,
  secret: string
): boolean {
  const msgId = getParam(headers?.['webhook-id']).trim();
  const timestamp = getParam(headers?.['webhook-timestamp']).trim();
  const signatureHeader = getParam(headers?.['webhook-signature']).trim();
  if (!msgId || !timestamp || !signatureHeader) return false;

  const eventTime = Number.parseInt(timestamp, 10);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(eventTime) || Math.abs(nowSec - eventTime) > WEBHOOK_TOLERANCE_SECONDS) {
    return false;
  }

  try {
    // Polar Standard Webhooks secrets are prefixed with whsec_ (base64 encoded key bytes);
    // fall back to UTF-8 bytes for legacy polar_whs_ secrets.
    const keyBuffer = secret.startsWith('whsec_')
      ? Buffer.from(secret.slice(6), 'base64')
      : Buffer.from(secret, 'utf8');

    const signedContent = `${msgId}.${timestamp}.${rawBody.toString('utf8')}`;
    const expected = createHmac('sha256', keyBuffer).update(signedContent).digest('base64');

    const parts = signatureHeader.split(/\s+/);
    for (const part of parts) {
      const commaIdx = part.indexOf(',');
      if (commaIdx <= 0) continue;
      const version = part.slice(0, commaIdx);
      const sigHash = part.slice(commaIdx + 1);
      if (version === 'v1' && sigHash && safeEqual(sigHash, expected)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

async function readRawBody(req: ReqLike): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  if (req.body && typeof req.body === 'object') {
    return Buffer.from(JSON.stringify(req.body), 'utf8');
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request payload too large.'));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseJsonObject(raw: Buffer): Record<string, unknown> {
  if (!raw.length) return {};
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function getFirebaseJwks(): Promise<JwkKey[]> {
  if (cachedJwks && Date.now() < cachedJwks.expiresAt) return cachedJwks.keys;
  const res = await fetch(FIREBASE_JWK_URL);
  if (!res.ok) throw new Error('Unable to load Google signing certificates.');
  const data = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  const cc = res.headers.get('cache-control') || '';
  const m = /max-age=(\d+)/i.exec(cc);
  const ttlMs = m ? Math.max(60, Math.min(3600, Number(m[1]))) * 1000 : 1800_000;
  cachedJwks = { keys, expiresAt: Date.now() + ttlMs };
  return keys;
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<{ email: string; name: string; uid: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid authentication token.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported authentication token.');
  }
  const keys = await getFirebaseJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Signing key not found.');

  const pubKey = createPublicKey({
    key: { kty: jwk.kty, n: jwk.n, e: jwk.e },
    format: 'jwk',
  });
  const ok = verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    pubKey,
    base64UrlDecode(sigB64)
  );
  if (!ok) throw new Error('Token signature verification failed.');

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    name?: string;
    email_verified?: boolean;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Invalid token issuer.');
  }
  if (payload.aud !== projectId) throw new Error('Invalid token audience.');
  if (!payload.sub) throw new Error('Invalid token subject.');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Session expired. Sign in again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Invalid token timestamp.');
  }
  const email = normalizeEmail(payload.email);
  if (!email || payload.email_verified !== true) {
    throw new Error('A verified Google email is required.');
  }
  return { email, name: String(payload.name || '').trim() || email.split('@')[0], uid: payload.sub };
}

function getServiceAccountCreds(): { email: string; privateKey: string } | null {
  const email = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const rawKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || '';
  if (!email || !rawKey) return null;
  const privateKey = rawKey.replace(/^"|"$/g, '').replace(/\\n/g, '\n');
  if (!privateKey.includes('BEGIN PRIVATE KEY')) return null;
  return { email, privateKey };
}

async function getServiceAccountAccessToken(): Promise<string> {
  if (cachedSaToken && Date.now() < cachedSaToken.expiresAt) {
    return cachedSaToken.token;
  }
  const creds = getServiceAccountCreds();
  if (!creds) {
    throw new Error('Service account credentials are not configured.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: GOOGLE_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  const assertion = `${header}.${claim}.${signature}`;

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  const tokenData = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(
      tokenData.error_description || tokenData.error || 'Unable to authenticate service account.'
    );
  }
  const ttlSec = Math.max(300, (tokenData.expires_in || 3600) - 300);
  cachedSaToken = { token: tokenData.access_token, expiresAt: Date.now() + ttlSec * 1000 };
  return tokenData.access_token;
}

async function sheetsFetch<T>(url: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg = json?.error?.message || `Google Sheets error (${res.status}).`;
    throw new Error(msg);
  }
  return json as T;
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function isPaidPlanId(planRaw: string): boolean {
  const p = String(planRaw || '').trim().toUpperCase();
  return p === 'PRO' || p.startsWith('PRO_') || p.startsWith('BUSINESS_');
}

function getPolarCreditPackProductIds(): Record<number, string> {
  const out: Record<number, string> = {};
  const p5 = (process.env.POLAR_CREDIT_5_PRODUCT_ID || '').trim();
  const p10 = (process.env.POLAR_CREDIT_10_PRODUCT_ID || '').trim();
  const p25 = (process.env.POLAR_CREDIT_25_PRODUCT_ID || '').trim();
  if (p5) out[5] = p5;
  if (p10) out[10] = p10;
  if (p25) out[25] = p25;
  return out;
}

function parseCentsField(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function extractPolarAmounts(
  obj: Record<string, unknown>,
  fallbackUsd: number
): { preTaxAmount: number; taxAmount: number; totalAmount: number } {
  const subtotalCents = parseCentsField(obj.subtotal_amount);
  const netCents = parseCentsField(obj.net_amount);
  const taxCents = parseCentsField(obj.tax_amount);
  const amountCents = parseCentsField(obj.amount);
  const totalCents = parseCentsField(obj.total_amount);

  const taxAmount = taxCents !== null ? roundMoney(taxCents / 100) : 0;
  const totalAmount =
    totalCents !== null
      ? roundMoney(totalCents / 100)
      : amountCents !== null
        ? roundMoney(amountCents / 100 + taxAmount)
        : fallbackUsd;

  let preTaxCents: number | null = null;
  if (netCents !== null && netCents > 0) {
    preTaxCents = netCents;
  } else if (subtotalCents !== null && subtotalCents > 0) {
    preTaxCents = subtotalCents;
  } else if (totalCents !== null && taxCents !== null && totalCents >= taxCents) {
    preTaxCents = totalCents - taxCents;
  } else if (amountCents !== null && amountCents > 0) {
    preTaxCents = amountCents;
  } else if (totalCents !== null && totalCents > 0) {
    preTaxCents = totalCents;
  }

  const preTaxAmount =
    preTaxCents !== null && preTaxCents > 0 ? roundMoney(preTaxCents / 100) : fallbackUsd;

  return { preTaxAmount, taxAmount, totalAmount };
}

function resolvePolarWalletCreditAmount(
  obj: Record<string, unknown>,
  meta: Record<string, unknown>,
  creditPackEntry: [string, string] | undefined,
  fallbackUsd: number
): { creditAmount: number; taxAmount: number } {
  const { preTaxAmount, taxAmount } = extractPolarAmounts(obj, 0);
  const packFromProduct = creditPackEntry ? Number(creditPackEntry[0]) : 0;
  const metaCreditRaw = Number(meta.credit_usd);
  const packFromMeta =
    Number.isFinite(metaCreditRaw) && USD_TOPUP_PACKS.includes(metaCreditRaw) ? metaCreditRaw : 0;

  if (packFromProduct > 0) {
    // Credit face value of the pack — never include Polar sales tax, and never over-credit a discounted order.
    const creditAmount =
      preTaxAmount > 0 ? roundMoney(Math.min(packFromProduct, preTaxAmount)) : packFromProduct;
    return { creditAmount, taxAmount };
  }

  if (packFromMeta > 0) {
    const creditAmount =
      preTaxAmount > 0 ? roundMoney(Math.min(packFromMeta, preTaxAmount)) : packFromMeta;
    return { creditAmount, taxAmount };
  }

  return {
    creditAmount: preTaxAmount > 0 ? preTaxAmount : fallbackUsd,
    taxAmount,
  };
}

async function lookupPolarOrderIdByCheckout(
  cfg: { accessToken: string; apiBase: string },
  checkoutId: string
): Promise<string> {
  if (!checkoutId) return '';
  try {
    const res = await fetch(
      `${cfg.apiBase}/orders/?checkout_id=${encodeURIComponent(checkoutId)}&limit=1`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${cfg.accessToken}`,
        },
      }
    );
    if (!res.ok) return '';
    const data = (await res.json().catch(() => ({}))) as { items?: Array<{ id?: unknown }> };
    const firstId = Array.isArray(data?.items) ? String(data.items[0]?.id || '').trim() : '';
    return firstId;
  } catch {
    return '';
  }
}

const inFlightWalletTopups = new Map<string, Promise<unknown>>();


function getDefaultPlans(pricing: { bdt: number; usd: number; freeMailboxLimit: number }): PlanRow[] {
  const defaultPolarProductId = (process.env.POLAR_PRODUCT_ID || '').trim();
  return [
    {
      planId: 'FREE',
      name: 'Free',
      priceBdt: 0,
      priceUsd: 0,
      durationDays: 0,
      mailboxLimit: pricing.freeMailboxLimit,
      allowPrivate: false,
      allowCsv: false,
      polarProductId: '',
      active: true,
    },
    {
      planId: 'PRO_MONTHLY',
      name: 'Pro Monthly',
      priceBdt: pricing.bdt,
      priceUsd: pricing.usd,
      durationDays: 30,
      mailboxLimit: 'UNLIMITED',
      allowPrivate: true,
      allowCsv: true,
      polarProductId: defaultPolarProductId,
      active: true,
    },
    {
      planId: 'BUSINESS_MONTHLY',
      name: 'Business / Agency (Monthly)',
      priceBdt: 999,
      priceUsd: 12,
      durationDays: 30,
      mailboxLimit: 'UNLIMITED',
      allowPrivate: true,
      allowCsv: true,
      polarProductId: '',
      active: true,
    },
    {
      planId: 'BUSINESS_YEARLY',
      name: 'Business / Agency (Yearly)',
      priceBdt: 9999,
      priceUsd: 120,
      durationDays: 365,
      mailboxLimit: 'UNLIMITED',
      allowPrivate: true,
      allowCsv: true,
      polarProductId: '',
      active: true,
    },
  ];
}

function planToRowValues(p: PlanRow): string[] {
  return [
    p.planId,
    p.name,
    String(p.priceBdt),
    String(p.priceUsd),
    String(p.durationDays),
    p.mailboxLimit === 'UNLIMITED' ? 'UNLIMITED' : String(p.mailboxLimit),
    p.allowPrivate ? 'YES' : 'NO',
    p.allowCsv ? 'YES' : 'NO',
    p.polarProductId,
    p.active ? 'YES' : 'NO',
  ];
}

function parseBoolYes(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toUpperCase();
  return s === 'YES' || s === 'TRUE' || s === '1';
}

function parsePlans(rows: string[][], pricing: { bdt: number; usd: number; freeMailboxLimit: number }): PlanRow[] {
  const defaultPolarId = (process.env.POLAR_PRODUCT_ID || '').trim();
  const parsed = rows
    .slice(1)
    .map((r): PlanRow | null => {
      const planId = String(r[0] ?? '').trim().toUpperCase();
      if (!planId) return null;
      const limitRaw = String(r[5] ?? 'UNLIMITED').trim().toUpperCase();
      const limitNum = Number(limitRaw);
      const mailboxLimit: number | 'UNLIMITED' =
        limitRaw === 'UNLIMITED' || !Number.isFinite(limitNum) || limitNum <= 0
          ? 'UNLIMITED'
          : Math.round(limitNum);
      const sheetPolarId = String(r[8] ?? '').trim();
      return {
        planId,
        name: String(r[1] ?? planId).trim() || planId,
        priceBdt: Math.max(0, roundMoney(Number(r[2] ?? 0) || 0)),
        priceUsd: Math.max(0, roundMoney(Number(r[3] ?? 0) || 0)),
        durationDays: Math.max(0, Math.round(Number(r[4] ?? 30) || 0)),
        mailboxLimit,
        allowPrivate: parseBoolYes(r[6]),
        allowCsv: parseBoolYes(r[7]),
        polarProductId: sheetPolarId || (planId === 'PRO_MONTHLY' ? defaultPolarId : ''),
        active: r[9] === undefined || String(r[9]).trim() === '' ? true : parseBoolYes(r[9]),
      };
    })
    .filter((p): p is PlanRow => p !== null);

  return parsed.length > 0 ? parsed : getDefaultPlans(pricing);
}

function parseWalletLedger(rows: string[][]): WalletLedgerRow[] {
  return rows
    .slice(1)
    .map((r, i) => {
      const curRaw = String(r[2] ?? 'BDT').trim().toUpperCase();
      const currency: WalletCurrency = curRaw === 'USD' ? 'USD' : 'BDT';
      const typeRaw = String(r[3] ?? 'TOPUP').trim().toUpperCase();
      const type: WalletEntryType =
        typeRaw === 'PLAN_PURCHASE' ||
        typeRaw === 'REFUND' ||
        typeRaw === 'ADMIN_ADJUST' ||
        typeRaw === 'DUPLICATE_IGNORED'
          ? typeRaw
          : 'TOPUP';
      const gwRaw = String(r[6] ?? 'ADMIN').trim().toUpperCase();
      const gateway: BillingGateway =
        gwRaw === 'UDDOKTAPAY' || gwRaw === 'POLAR' || gwRaw === 'WALLET' ? gwRaw : 'ADMIN';
      return {
        rowIndex: i + 2,
        entryId: String(r[0] ?? '').trim(),
        email: normalizeEmail(r[1]),
        currency,
        type,
        amount: Number(r[4] ?? 0) || 0,
        referenceId: String(r[5] ?? '').trim(),
        gateway,
        note: String(r[7] ?? '').trim(),
        createdAt: String(r[8] ?? '').trim(),
      };
    })
    .filter((w) => w.entryId.length > 0 && w.email.length > 0);
}

function getEffectiveLedgerRows(ledger: WalletLedgerRow[]): WalletLedgerRow[] {
  const seenTopupRefs = new Set<string>();
  const out: WalletLedgerRow[] = [];
  for (const row of ledger) {
    if (row.type === 'DUPLICATE_IGNORED') continue;
    if (row.type === 'TOPUP' && row.referenceId) {
      const key = `${row.gateway}::${row.referenceId}`;
      if (seenTopupRefs.has(key)) continue;
      seenTopupRefs.add(key);
    }
    out.push(row);
  }
  return out;
}

function getEffectiveCompletedCashPayments(payments: PaymentRow[]): PaymentRow[] {
  const seenRefs = new Set<string>();
  const out: PaymentRow[] = [];
  for (const p of payments) {
    if (p.status !== 'COMPLETED' || p.gateway === 'WALLET') continue;
    if (p.invoiceId) {
      const key = `${p.gateway}::${p.invoiceId}`;
      if (seenRefs.has(key)) continue;
      seenRefs.add(key);
    }
    out.push(p);
  }
  return out;
}

function computeWalletBalances(ledger: WalletLedgerRow[], email: string): { bdt: number; usd: number } {
  let bdt = 0;
  let usd = 0;
  for (const row of getEffectiveLedgerRows(ledger)) {
    if (row.email !== email) continue;
    if (row.currency === 'USD') usd += row.amount;
    else bdt += row.amount;
  }
  return { bdt: roundMoney(bdt), usd: roundMoney(usd) };
}

function toPublicPlan(p: PlanRow) {
  return {
    planId: p.planId,
    name: p.name,
    priceBdt: p.priceBdt,
    priceUsd: p.priceUsd,
    durationDays: p.durationDays,
    mailboxLimit: p.mailboxLimit,
    allowPrivate: p.allowPrivate,
    allowCsv: p.allowCsv,
    hasPolarProduct: Boolean(p.polarProductId),
    active: p.active,
  };
}

function resolvePlanById(plans: PlanRow[], rawPlanId: string | undefined): PlanRow | undefined {
  const normalized = String(rawPlanId || '').trim().toUpperCase();
  if (!normalized || normalized === 'PRO') {
    return plans.find((p) => p.planId === 'PRO_MONTHLY' && p.active) || plans.find((p) => p.active && p.planId !== 'FREE');
  }
  return plans.find((p) => p.planId === normalized);
}

async function ensureBillingTabs(
  spreadsheetId: string,
  token: string,
  pricing: { bdt: number; usd: number; freeMailboxLimit: number }
): Promise<void> {
  if (verifiedBillingTabs.has(spreadsheetId)) return;
  const meta = await sheetsFetch<{ sheets: Array<{ properties: { sheetId: number; title: string } }> }>(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    token
  );
  const titles = new Set(meta.sheets.map((s) => s.properties.title));
  const missing: Array<{ name: string; headers: string[]; seedRows?: string[][] }> = [];
  if (!titles.has(TAB_SUBSCRIPTIONS)) {
    missing.push({ name: TAB_SUBSCRIPTIONS, headers: SUBSCRIPTION_HEADERS });
  }
  if (!titles.has(TAB_PAYMENTS)) {
    missing.push({ name: TAB_PAYMENTS, headers: PAYMENT_HEADERS });
  }
  if (!titles.has(TAB_PLANS)) {
    missing.push({
      name: TAB_PLANS,
      headers: PLAN_HEADERS,
      seedRows: getDefaultPlans(pricing).map(planToRowValues),
    });
  }
  if (!titles.has(TAB_WALLET_LEDGER)) {
    missing.push({ name: TAB_WALLET_LEDGER, headers: WALLET_LEDGER_HEADERS });
  }
  if (!titles.has(TAB_PROMO_CLAIMS)) {
    missing.push({ name: TAB_PROMO_CLAIMS, headers: PROMO_CLAIMS_HEADERS });
  }
  if (missing.length === 0) {
    verifiedBillingTabs.add(spreadsheetId);
    return;
  }

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, token, {
    method: 'POST',
    body: JSON.stringify({
      requests: missing.map((m) => ({
        addSheet: {
          properties: {
            title: m.name,
            gridProperties: { frozenRowCount: 1, columnCount: m.headers.length, rowCount: 1000 },
          },
        },
      })),
    }),
  });

  for (const m of missing) {
    const values = [m.headers, ...(m.seedRows || [])].map((row) => row.map((c) => sanitizeCell(c)));
    await sheetsFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(m.name, 'A1')}?valueInputOption=RAW`,
      token,
      { method: 'PUT', body: JSON.stringify({ values }) }
    );
  }
  verifiedBillingTabs.add(spreadsheetId);
}

async function appendRow(spreadsheetId: string, token: string, sheetName: string, values: string[]) {
  const range = encodeRange(sheetName, 'A:J');
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ values: [values.map((c) => sanitizeCell(c))] }),
    }
  );
}

async function updateRow(
  spreadsheetId: string,
  token: string,
  sheetName: string,
  rowIndex: number,
  endCol: string,
  values: string[]
) {
  const range = encodeRange(sheetName, `A${rowIndex}:${endCol}${rowIndex}`);
  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}/values/${range}?valueInputOption=RAW`, token, {
    method: 'PUT',
    body: JSON.stringify({ values: [values.map((c) => sanitizeCell(c))] }),
  });
}

function parseSubscriptions(rows: string[][]): SubscriptionRow[] {
  return rows
    .slice(1)
    .map((r, i) => {
      const planRaw = String(r[1] ?? 'FREE').trim().toUpperCase() || 'FREE';
      const statusRaw = String(r[2] ?? 'FREE').trim().toUpperCase();
      const gatewayRaw = String(r[3] ?? '').trim().toUpperCase();
      const status: SubscriptionState =
        statusRaw === 'ACTIVE' || statusRaw === 'CANCELLED' || statusRaw === 'EXPIRED'
          ? statusRaw
          : 'FREE';
      const gateway: BillingGateway | '' =
        gatewayRaw === 'UDDOKTAPAY' ||
        gatewayRaw === 'POLAR' ||
        gatewayRaw === 'WALLET' ||
        gatewayRaw === 'ADMIN' ||
        gatewayRaw === 'PROMO'
          ? gatewayRaw
          : '';
      return {
        rowIndex: i + 2,
        email: normalizeEmail(r[0]),
        plan: planRaw,
        status,
        gateway,
        paymentRef: String(r[4] ?? '').trim(),
        amount: Math.max(0, Number(r[5] ?? 0) || 0),
        currency: String(r[6] ?? '').trim().toUpperCase(),
        expiresAt: String(r[7] ?? '').trim(),
        updatedAt: String(r[8] ?? '').trim(),
      };
    })
    .filter((s) => s.email.length > 0);
}

function parsePayments(rows: string[][]): PaymentRow[] {
  return rows
    .slice(1)
    .map((r, i) => {
      const gatewayRaw = String(r[2] ?? 'UDDOKTAPAY').trim().toUpperCase();
      const gateway: BillingGateway =
        gatewayRaw === 'POLAR' || gatewayRaw === 'WALLET' || gatewayRaw === 'ADMIN'
          ? gatewayRaw
          : 'UDDOKTAPAY';
      return {
        rowIndex: i + 2,
        paymentId: String(r[0] ?? '').trim(),
        email: normalizeEmail(r[1]),
        gateway,
        invoiceId: String(r[3] ?? '').trim(),
        amount: Math.max(0, Number(r[4] ?? 0) || 0),
        currency: String(r[5] ?? '').trim().toUpperCase(),
        status: String(r[6] ?? '').trim().toUpperCase(),
        createdAt: String(r[7] ?? '').trim(),
        verifiedAt: String(r[8] ?? '').trim(),
        plan: String(r[9] ?? 'PRO_MONTHLY').trim().toUpperCase(),
      };
    })
    .filter((p) => p.paymentId.length > 0 || p.invoiceId.length > 0);
}

async function readSubscriptions(spreadsheetId: string, token: string): Promise<SubscriptionRow[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_SUBSCRIPTIONS, 'A1:I')}`,
    token
  );
  return parseSubscriptions(res.values || []);
}

async function readPayments(spreadsheetId: string, token: string): Promise<PaymentRow[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_PAYMENTS, 'A1:J')}`,
    token
  );
  return parsePayments(res.values || []);
}

async function readPlans(
  spreadsheetId: string,
  token: string,
  pricing: { bdt: number; usd: number; freeMailboxLimit: number }
): Promise<PlanRow[]> {
  const cached = cachedPlans.get(spreadsheetId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.data;
  }
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_PLANS, 'A1:J')}`,
    token
  );
  const parsed = parsePlans(res.values || [], pricing);
  cachedPlans.set(spreadsheetId, { data: parsed, expiresAt: Date.now() + BILLING_META_CACHE_TTL_MS });
  return parsed;
}

async function readWalletLedger(spreadsheetId: string, token: string): Promise<WalletLedgerRow[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_WALLET_LEDGER, 'A1:I')}`,
    token
  );
  return parseWalletLedger(res.values || []);
}

async function isCallerAdminInSheet(
  spreadsheetId: string,
  token: string,
  email: string
): Promise<boolean> {
  if (getEmailListSet(process.env.CUSTOM_INBOX_ADMIN_EMAILS).has(email)) {
    return true;
  }
  const cacheKey = `${spreadsheetId}::${email}`;
  const cached = cachedAdminRoles.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.isAdmin;
  }
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_USERS, 'A1:E2000')}`,
    token
  );
  const rows = res.values || [];
  let isAdmin = false;
  for (const r of rows.slice(1)) {
    const rowEmail = normalizeEmail(r[1]);
    const role = String(r[3] ?? '').trim().toUpperCase();
    const status = String(r[4] ?? '').trim().toUpperCase();
    if (rowEmail === email && role === 'ADMIN' && status === 'ACTIVE') {
      isAdmin = true;
      break;
    }
  }
  cachedAdminRoles.set(cacheKey, { isAdmin, expiresAt: Date.now() + BILLING_META_CACHE_TTL_MS });
  return isAdmin;
}

function isNewYearPromoActive(nowMs = Date.now()): boolean {
  const startMs = Date.parse(NEWYEAR_PROMO_START_ISO);
  const endMs = Date.parse(NEWYEAR_PROMO_END_ISO);
  return nowMs >= startMs && nowMs <= endMs;
}

function deriveReferralCode(email: string): string {
  const salt = (process.env.REFERRAL_CODE_SALT || 'newmail-ny2027-ref').trim();
  return createHash('sha256')
    .update(`${salt}:${normalizeEmail(email)}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
}

function isPreCampaignUser(userRow: SheetUserSummary | undefined): boolean {
  if (!userRow?.createdAt) return false;
  const createdMs = Date.parse(userRow.createdAt);
  const startMs = Date.parse(NEWYEAR_PROMO_START_ISO);
  return Number.isFinite(createdMs) && createdMs < startMs;
}

async function readPromoClaims(spreadsheetId: string, token: string): Promise<PromoClaimRow[]> {
  try {
    const res = await sheetsFetch<{ values?: string[][] }>(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_PROMO_CLAIMS, 'A1:G5000')}`,
      token
    );
    return (res.values || [])
      .slice(1)
      .map((r) => ({
        claimId: String(r[0] ?? '').trim(),
        type: String(r[1] ?? '').trim().toUpperCase(),
        email: normalizeEmail(r[2]),
        referralCode: String(r[3] ?? '').trim().toUpperCase(),
        referrerEmail: normalizeEmail(r[4]),
        daysAwarded: Number(r[5] ?? 0) || 0,
        createdAt: String(r[6] ?? '').trim(),
      }))
      .filter((row) => row.claimId && row.email);
  } catch {
    return [];
  }
}

async function readUsersSummary(spreadsheetId: string, token: string): Promise<SheetUserSummary[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_USERS, 'A1:F2000')}`,
    token
  );
  return (res.values || [])
    .slice(1)
    .map((r) => ({
      email: normalizeEmail(r[1]),
      createdAt: String(r[5] ?? '').trim(),
    }))
    .filter((u) => u.email.length > 0);
}

function isSubscriptionCurrentlyActive(sub?: SubscriptionRow): boolean {
  if (!sub || !isPaidPlanId(sub.plan) || sub.status !== 'ACTIVE') return false;
  if (!sub.expiresAt) return false;
  const expMs = new Date(sub.expiresAt).getTime();
  return Number.isFinite(expMs) && expMs > Date.now();
}

function computeNextExpiry(existing: SubscriptionRow | undefined, daysToAdd: number): string {
  const nowMs = Date.now();
  const baseMs =
    existing && isSubscriptionCurrentlyActive(existing)
      ? Math.max(nowMs, new Date(existing.expiresAt).getTime())
      : nowMs;
  return new Date(baseMs + daysToAdd * 24 * 60 * 60 * 1000).toISOString();
}

async function upsertSubscription(
  spreadsheetId: string,
  token: string,
  existing: SubscriptionRow | undefined,
  next: Omit<SubscriptionRow, 'rowIndex'>
): Promise<SubscriptionRow> {
  const rowValues = [
    next.email,
    next.plan,
    next.status,
    next.gateway,
    next.paymentRef,
    String(next.amount),
    next.currency,
    next.expiresAt,
    next.updatedAt,
  ];
  if (existing) {
    await updateRow(spreadsheetId, token, TAB_SUBSCRIPTIONS, existing.rowIndex, 'I', rowValues);
    return { ...next, rowIndex: existing.rowIndex };
  }
  await appendRow(spreadsheetId, token, TAB_SUBSCRIPTIONS, rowValues);
  return { ...next, rowIndex: 0 };
}

async function recordOrUpdateCompletedPayment(
  spreadsheetId: string,
  token: string,
  payments: PaymentRow[],
  data: {
    email: string;
    gateway: BillingGateway;
    invoiceId: string;
    alternateInvoiceIds?: string[];
    amount: number;
    currency: string;
    status: string;
    plan?: string;
  }
): Promise<{ alreadyCompleted: boolean }> {
  const now = new Date().toISOString();
  const matchIds = new Set(
    [data.invoiceId, ...(data.alternateInvoiceIds || [])].map((id) => id.trim()).filter(Boolean)
  );
  const existing = payments.find(
    (p) => p.gateway === data.gateway && p.invoiceId.length > 0 && matchIds.has(p.invoiceId)
  );
  if (existing && existing.status === 'COMPLETED') {
    return { alreadyCompleted: true };
  }
  if (existing) {
    await updateRow(spreadsheetId, token, TAB_PAYMENTS, existing.rowIndex, 'J', [
      existing.paymentId,
      data.email || existing.email,
      data.gateway,
      data.invoiceId,
      String(data.amount),
      data.currency,
      data.status,
      existing.createdAt || now,
      now,
      data.plan || 'PRO',
    ]);
    return { alreadyCompleted: false };
  }
  await appendRow(spreadsheetId, token, TAB_PAYMENTS, [
    generateId('PAY'),
    data.email,
    data.gateway,
    data.invoiceId,
    String(data.amount),
    data.currency,
    data.status,
    now,
    now,
    data.plan || 'PRO',
  ]);
  return { alreadyCompleted: false };
}

async function activateProFromVerifiedPayment(
  spreadsheetId: string,
  token: string,
  params: {
    email: string;
    planId?: string;
    gateway: BillingGateway;
    invoiceId: string;
    alternateInvoiceIds?: string[];
    amount: number;
    currency: string;
    days?: number;
    customExpiresAt?: string;
    preserveExistingActiveExpiry?: boolean;
  }
): Promise<{ activated: boolean; alreadyProcessed: boolean; expiresAt: string; planId: string }> {
  const planId = isPaidPlanId(params.planId || '') ? String(params.planId).trim().toUpperCase() : 'PRO_MONTHLY';
  const [subscriptions, payments] = await Promise.all([
    readSubscriptions(spreadsheetId, token),
    readPayments(spreadsheetId, token),
  ]);
  const res = await recordOrUpdateCompletedPayment(spreadsheetId, token, payments, {
    email: params.email,
    gateway: params.gateway,
    invoiceId: params.invoiceId,
    alternateInvoiceIds: params.alternateInvoiceIds,
    amount: params.amount,
    currency: params.currency,
    status: 'COMPLETED',
    plan: planId,
  });
  const existingSub = subscriptions.find((s) => s.email === params.email);
  if (res.alreadyCompleted) {
    return {
      activated: false,
      alreadyProcessed: true,
      expiresAt: existingSub?.expiresAt || '',
      planId: existingSub?.plan || planId,
    };
  }
  const now = new Date().toISOString();
  const hasValidCustomExpiry =
    Boolean(params.customExpiresAt) && Number.isFinite(new Date(params.customExpiresAt!).getTime());
  const expiresAt = hasValidCustomExpiry
    ? new Date(params.customExpiresAt!).toISOString()
    : params.preserveExistingActiveExpiry && isSubscriptionCurrentlyActive(existingSub)
      ? existingSub!.expiresAt
      : computeNextExpiry(existingSub, params.days || PRO_DURATION_DAYS);

  await upsertSubscription(spreadsheetId, token, existingSub, {
    email: params.email,
    plan: planId,
    status: 'ACTIVE',
    gateway: params.gateway,
    paymentRef: params.invoiceId,
    amount: params.amount,
    currency: params.currency,
    expiresAt,
    updatedAt: now,
  });

  return { activated: true, alreadyProcessed: false, expiresAt, planId };
}

async function runTopupWithMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = inFlightWalletTopups.get(key);
  if (prev) {
    await prev.catch(() => undefined);
  }
  const next = fn();
  inFlightWalletTopups.set(key, next);
  try {
    return await next;
  } finally {
    if (inFlightWalletTopups.get(key) === next) {
      inFlightWalletTopups.delete(key);
    }
  }
}

async function creditWalletFromVerifiedTopup(
  spreadsheetId: string,
  token: string,
  params: {
    email: string;
    currency: WalletCurrency;
    amount: number;
    gateway: BillingGateway;
    referenceId: string;
    alternateReferenceIds?: string[];
    note?: string;
  }
): Promise<{ credited: boolean; alreadyProcessed: boolean; balance: number }> {
  const positiveAmount = roundMoney(Math.abs(params.amount));
  const matchIdList = Array.from(
    new Set([params.referenceId, ...(params.alternateReferenceIds || [])].map((s) => s.trim()).filter(Boolean))
  );
  const matchIds = new Set(matchIdList);
  const lockKey = `${params.gateway}::${matchIdList.sort().join('|')}`;

  return runTopupWithMutex(lockKey, async () => {
    const [ledger, payments] = await Promise.all([
      readWalletLedger(spreadsheetId, token),
      readPayments(spreadsheetId, token),
    ]);
    const existingLedgerEntry = ledger.find(
      (row) =>
        row.type !== 'DUPLICATE_IGNORED' &&
        row.gateway === params.gateway &&
        row.referenceId.length > 0 &&
        matchIds.has(row.referenceId)
    );
    const existingPaymentEntry = payments.find(
      (p) =>
        p.status === 'COMPLETED' &&
        p.gateway === params.gateway &&
        p.invoiceId.length > 0 &&
        matchIds.has(p.invoiceId)
    );
    if (existingLedgerEntry || existingPaymentEntry) {
      const balances = computeWalletBalances(ledger, params.email);
      return {
        credited: false,
        alreadyProcessed: true,
        balance: params.currency === 'USD' ? balances.usd : balances.bdt,
      };
    }

    const now = new Date().toISOString();
    await appendRow(spreadsheetId, token, TAB_WALLET_LEDGER, [
      generateId('WLT'),
      params.email,
      params.currency,
      'TOPUP',
      String(positiveAmount),
      params.referenceId,
      params.gateway,
      params.note || `Prepaid ${params.currency} credit top-up`,
      now,
    ]);
    await recordOrUpdateCompletedPayment(spreadsheetId, token, payments, {
      email: params.email,
      gateway: params.gateway,
      invoiceId: params.referenceId,
      alternateInvoiceIds: params.alternateReferenceIds,
      amount: positiveAmount,
      currency: params.currency,
      status: 'COMPLETED',
      plan: 'WALLET_TOPUP',
    });

    // Post-write reconciliation guards against concurrent writes from separate serverless instances.
    const [freshLedger, freshPayments] = await Promise.all([
      readWalletLedger(spreadsheetId, token),
      readPayments(spreadsheetId, token),
    ]);

    const matchingLedgerRows = freshLedger
      .filter(
        (row) =>
          row.type !== 'DUPLICATE_IGNORED' &&
          row.gateway === params.gateway &&
          row.referenceId.length > 0 &&
          matchIds.has(row.referenceId)
      )
      .sort((a, b) => a.rowIndex - b.rowIndex);

    const dupLedgerRows = matchingLedgerRows.slice(1);
    for (const dup of dupLedgerRows) {
      await updateRow(spreadsheetId, token, TAB_WALLET_LEDGER, dup.rowIndex, 'I', [
        dup.entryId,
        dup.email,
        dup.currency,
        'DUPLICATE_IGNORED',
        '0',
        dup.referenceId,
        dup.gateway,
        `Duplicate ignored (kept row ${matchingLedgerRows[0].rowIndex})`,
        dup.createdAt || now,
      ]);
      dup.type = 'DUPLICATE_IGNORED';
      dup.amount = 0;
    }

    const matchingPaymentRows = freshPayments
      .filter(
        (p) =>
          p.status === 'COMPLETED' &&
          p.gateway === params.gateway &&
          p.invoiceId.length > 0 &&
          matchIds.has(p.invoiceId)
      )
      .sort((a, b) => a.rowIndex - b.rowIndex);

    for (const dupPay of matchingPaymentRows.slice(1)) {
      await updateRow(spreadsheetId, token, TAB_PAYMENTS, dupPay.rowIndex, 'J', [
        dupPay.paymentId,
        dupPay.email,
        dupPay.gateway,
        dupPay.invoiceId,
        String(dupPay.amount),
        dupPay.currency,
        'DUPLICATE',
        dupPay.createdAt || now,
        now,
        dupPay.plan || 'WALLET_TOPUP',
      ]);
    }

    const reconciledBalances = computeWalletBalances(freshLedger, params.email);
    return {
      credited: dupLedgerRows.length === 0 || matchingLedgerRows[0]?.referenceId === params.referenceId,
      alreadyProcessed: dupLedgerRows.length > 0 && matchingLedgerRows[0]?.referenceId !== params.referenceId,
      balance: params.currency === 'USD' ? reconciledBalances.usd : reconciledBalances.bdt,
    };
  });
}

async function verifyUddoktaPayInvoice(
  cfg: { apiKey: string; baseUrl: string },
  invoiceId: string
): Promise<{
  status: string;
  amount: number;
  metadataEmail: string;
  metadataPurpose: string;
  metadataPlanId: string;
  invoiceId: string;
  raw: Record<string, unknown>;
}> {
  const verifyRes = await fetch(`${cfg.baseUrl}/api/verify-payment`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'RT-UDDOKTAPAY-API-KEY': cfg.apiKey,
    },
    body: JSON.stringify({ invoice_id: invoiceId }),
  });
  const payload = (await verifyRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!verifyRes.ok) {
    throw new Error(String(payload.message || 'Could not verify payment with UddoktaPay.'));
  }
  const metadata =
    payload.metadata && typeof payload.metadata === 'object'
      ? (payload.metadata as Record<string, unknown>)
      : {};
  return {
    status: String(payload.status || '').trim().toUpperCase(),
    amount: Number(payload.amount ?? 0) || 0,
    metadataEmail: normalizeEmail(metadata.email || metadata.user_email || ''),
    metadataPurpose: String(metadata.purpose || '').trim().toUpperCase(),
    metadataPlanId: String(metadata.plan_id || metadata.plan || '').trim().toUpperCase(),
    invoiceId: String(payload.invoice_id || invoiceId).trim(),
    raw: payload,
  };
}

const ALLOWED_ACTIONS = new Set([
  'status',
  'create-checkout',
  'create-topup',
  'wallet-purchase',
  'claim-newyear-trial',
  'claim-referral',
  'verify-uddoktapay',
  'verify-polar',
  'webhook-uddoktapay',
  'webhook-polar',
  'admin-overview',
  'admin-set-plan',
  'admin-adjust-wallet',
]);

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Cache-Control', 'no-store');

  const action = getParam(req.query?.action).trim();
  if (!ALLOWED_ACTIONS.has(action)) {
    res.status(400).json({ error: 'Invalid billing action.' });
    return;
  }

  if (!getServiceAccountCreds()) {
    res.status(503).json({
      code: 'NOT_CONFIGURED',
      error: 'Server database credentials are not configured yet.',
    });
    return;
  }

  const spreadsheetId = (process.env.GOOGLE_SPREADSHEET_ID || DEFAULT_SPREADSHEET_ID).trim();
  const pricing = getPricing();

  let rawBody: Buffer;
  try {
    rawBody = await readRawBody(req);
  } catch (err) {
    res.status(413).json({ error: err instanceof Error ? err.message : 'Payload too large.' });
    return;
  }

  // ---- WEBHOOK 1: UddoktaPay (server-to-server, API key + server re-verify) ----
  if (action === 'webhook-uddoktapay') {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }
    const cfg = getUddoktaPayConfig();
    if (!cfg) {
      res.status(503).json({ error: 'UddoktaPay webhook is not configured.' });
      return;
    }
    const providedKey = getParam(req.headers?.['rt-uddoktapay-api-key']).trim();
    if (!providedKey || !safeEqual(providedKey, cfg.apiKey)) {
      res.status(401).json({ error: 'Unauthorized webhook signature.' });
      return;
    }
    try {
      const body = parseJsonObject(rawBody);
      const invoiceId = String(body.invoice_id || '').trim();
      if (!invoiceId || invoiceId.length > 160) {
        res.status(400).json({ error: 'Missing invoice_id.' });
        return;
      }
      const verified = await verifyUddoktaPayInvoice(cfg, invoiceId);
      if (verified.status !== 'COMPLETED') {
        res.status(200).json({ ok: true, status: verified.status });
        return;
      }
      const saToken = await getServiceAccountAccessToken();
      await ensureBillingTabs(spreadsheetId, saToken, pricing);
      const [payments, plans] = await Promise.all([
        readPayments(spreadsheetId, saToken),
        readPlans(spreadsheetId, saToken, pricing),
      ]);
      const existingRow = payments.find(
        (p) => p.gateway === 'UDDOKTAPAY' && p.invoiceId === verified.invoiceId
      );
      const targetEmail = verified.metadataEmail || existingRow?.email || '';
      if (!isValidEmail(targetEmail)) {
        res.status(400).json({ error: 'Verified payment has no associated user email.' });
        return;
      }

      if (verified.metadataPurpose === 'WALLET_TOPUP') {
        if (verified.amount < 10) {
          res.status(400).json({ error: 'Invalid top-up amount.' });
          return;
        }
        const credited = await creditWalletFromVerifiedTopup(spreadsheetId, saToken, {
          email: targetEmail,
          currency: 'BDT',
          amount: verified.amount,
          gateway: 'UDDOKTAPAY',
          referenceId: verified.invoiceId,
          note: `UddoktaPay BDT top-up (৳${verified.amount})`,
        });
        res.status(200).json({ ok: true, purpose: 'WALLET_TOPUP', ...credited });
        return;
      }

      const targetPlan = resolvePlanById(plans, verified.metadataPlanId);
      const minPrice = targetPlan?.priceBdt || pricing.bdt;
      if (verified.amount < minPrice) {
        res.status(400).json({ error: 'Verified payment amount is below the selected plan price.' });
        return;
      }
      const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
        email: targetEmail,
        planId: targetPlan?.planId || 'PRO_MONTHLY',
        gateway: 'UDDOKTAPAY',
        invoiceId: verified.invoiceId,
        amount: verified.amount,
        currency: 'BDT',
        days: targetPlan?.durationDays || PRO_DURATION_DAYS,
      });
      res.status(200).json({ ok: true, ...result });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Webhook processing failed.' });
      return;
    }
  }

  // ---- WEBHOOK 2: Polar.sh (Standard Webhooks HMAC-SHA256 raw body verification) ----
  if (action === 'webhook-polar') {
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }
    const cfg = getPolarConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Polar webhook is not configured.' });
      return;
    }
    const isValidSig = verifyPolarWebhookSignature(rawBody, req.headers, cfg.webhookSecret);
    if (!isValidSig) {
      res.status(403).json({ error: 'Invalid Polar webhook signature.' });
      return;
    }
    try {
      const event = parseJsonObject(rawBody);
      const eventType = String(event.type || '').trim().toLowerCase();
      const dataObj =
        event.data && typeof event.data === 'object'
          ? (event.data as Record<string, unknown>)
          : {};
      const customer =
        dataObj.customer && typeof dataObj.customer === 'object'
          ? (dataObj.customer as Record<string, unknown>)
          : {};
      const metadata =
        dataObj.metadata && typeof dataObj.metadata === 'object'
          ? (dataObj.metadata as Record<string, unknown>)
          : {};
      const customerMeta =
        customer.metadata && typeof customer.metadata === 'object'
          ? (customer.metadata as Record<string, unknown>)
          : {};

      const eventEmail = normalizeEmail(
        metadata.user_email || customerMeta.user_email || customer.email || dataObj.customer_email || ''
      );
      if (!isValidEmail(eventEmail)) {
        res.status(200).json({ ok: true, ignored: 'No valid email in Polar event.' });
        return;
      }

      const saToken = await getServiceAccountAccessToken();
      await ensureBillingTabs(spreadsheetId, saToken, pricing);
      const plans = await readPlans(spreadsheetId, saToken, pricing);

      const productObj =
        dataObj.product && typeof dataObj.product === 'object'
          ? (dataObj.product as Record<string, unknown>)
          : {};
      const refId = String(dataObj.id || '').trim();
      const checkoutId = String(dataObj.checkout_id || '').trim();
      const productId = String(dataObj.product_id || productObj.id || '').trim();
      const metaPurpose = String(metadata.purpose || '').trim().toUpperCase();
      const metaPlanId = String(metadata.plan_id || metadata.plan || '').trim().toUpperCase();
      const creditPackMap = getPolarCreditPackProductIds();
      const creditPackEntry = Object.entries(creditPackMap).find(([, pid]) => pid === productId);
      const isWalletTopup = metaPurpose === 'WALLET_TOPUP' || Boolean(creditPackEntry);

      const subObj =
        dataObj.subscription && typeof dataObj.subscription === 'object'
          ? (dataObj.subscription as Record<string, unknown>)
          : {};
      const billingReason = String(dataObj.billing_reason || '').trim().toLowerCase();
      const currency = String(dataObj.currency || 'USD').trim().toUpperCase();
      const { preTaxAmount: amount } = extractPolarAmounts(dataObj, pricing.usd);
      const periodEnd = String(dataObj.current_period_end || subObj.current_period_end || '').trim();

      const matchedPlan =
        plans.find((p) => productId && p.polarProductId === productId) ||
        resolvePlanById(plans, metaPlanId);

      // Only order.paid records a payment entry so a single purchase is never double-counted.
      if (eventType === 'order.paid') {
        const invoiceKey = refId ? `order:${refId}` : `order.paid:${Date.now()}`;
        const alternateInvoiceIds = [
          checkoutId ? `checkout:${checkoutId}` : '',
          refId ? `order.paid:${refId}` : '',
        ].filter(Boolean);

        if (isWalletTopup) {
          const { creditAmount, taxAmount } = resolvePolarWalletCreditAmount(
            dataObj,
            metadata,
            creditPackEntry,
            pricing.usd
          );
          const note =
            taxAmount > 0
              ? `Polar USD credit pack ($${creditAmount} credit; $${taxAmount.toFixed(2)} tax collected by Polar)`
              : `Polar USD credit pack ($${creditAmount})`;
          const credited = await creditWalletFromVerifiedTopup(spreadsheetId, saToken, {
            email: eventEmail,
            currency: 'USD',
            amount: creditAmount,
            gateway: 'POLAR',
            referenceId: invoiceKey,
            alternateReferenceIds: alternateInvoiceIds,
            note,
          });
          res.status(200).json({ ok: true, purpose: 'WALLET_TOPUP', ...credited });
          return;
        }

        const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
          email: eventEmail,
          planId: matchedPlan?.planId || 'PRO_MONTHLY',
          gateway: 'POLAR',
          invoiceId: invoiceKey,
          alternateInvoiceIds,
          amount: amount > 0 ? amount : matchedPlan?.priceUsd || pricing.usd,
          currency,
          days: matchedPlan?.durationDays || PRO_DURATION_DAYS,
          customExpiresAt: periodEnd || undefined,
          // Keep existing expiry when Polar emits order.paid for the same initial checkout
          // after subscription.active/verify-polar already set the period end.
          preserveExistingActiveExpiry: billingReason !== 'subscription_cycle',
        });
        res.status(200).json({ ok: true, ...result });
        return;
      }

      // Subscription lifecycle events update the user's authoritative period end without adding a payment row.
      if (eventType === 'subscription.active' || eventType === 'subscription.created') {
        const lsStatus = String(dataObj.status || '').trim().toLowerCase();
        if (eventType === 'subscription.created' && lsStatus && lsStatus !== 'active' && lsStatus !== 'trialing') {
          res.status(200).json({ ok: true, ignored: `Subscription status ${lsStatus}` });
          return;
        }
        const subs = await readSubscriptions(spreadsheetId, saToken);
        const existingSub = subs.find((s) => s.email === eventEmail);
        const hasValidPeriodEnd = Boolean(periodEnd) && Number.isFinite(new Date(periodEnd).getTime());
        const nextPlanId =
          matchedPlan && isPaidPlanId(matchedPlan.planId)
            ? matchedPlan.planId
            : existingSub && isPaidPlanId(existingSub.plan)
              ? existingSub.plan
              : 'PRO_MONTHLY';
        const expiresAt = hasValidPeriodEnd
          ? new Date(periodEnd).toISOString()
          : isSubscriptionCurrentlyActive(existingSub)
            ? existingSub!.expiresAt
            : computeNextExpiry(existingSub, matchedPlan?.durationDays || PRO_DURATION_DAYS);

        await upsertSubscription(spreadsheetId, saToken, existingSub, {
          email: eventEmail,
          plan: nextPlanId,
          status: 'ACTIVE',
          gateway: 'POLAR',
          paymentRef: existingSub?.paymentRef || (refId ? `sub:${refId}` : ''),
          amount: existingSub?.amount || (amount > 0 ? amount : matchedPlan?.priceUsd || pricing.usd),
          currency: existingSub?.currency || currency,
          expiresAt,
          updatedAt: new Date().toISOString(),
        });
        res.status(200).json({ ok: true, activated: true, expiresAt, planId: nextPlanId });
        return;
      }

      if (
        eventType === 'subscription.updated' ||
        eventType === 'subscription.canceled' ||
        eventType === 'subscription.revoked'
      ) {
        const subs = await readSubscriptions(spreadsheetId, saToken);
        const existingSub = subs.find((s) => s.email === eventEmail);
        const statusRaw = String(dataObj.status || '').trim().toLowerCase();
        const cancelAtEnd = Boolean(dataObj.cancel_at_period_end);

        let nextState: SubscriptionState = existingSub?.status || 'FREE';
        if (
          eventType === 'subscription.revoked' ||
          statusRaw === 'revoked' ||
          statusRaw === 'unpaid' ||
          statusRaw === 'incomplete_expired'
        ) {
          nextState = 'EXPIRED';
        } else if (
          eventType === 'subscription.canceled' ||
          statusRaw === 'canceled' ||
          cancelAtEnd
        ) {
          nextState = 'CANCELLED';
        } else if (statusRaw === 'active' || statusRaw === 'trialing') {
          nextState = 'ACTIVE';
        }

        await upsertSubscription(spreadsheetId, saToken, existingSub, {
          email: eventEmail,
          plan: nextState === 'EXPIRED' ? 'FREE' : (existingSub && isPaidPlanId(existingSub.plan) ? existingSub.plan : 'PRO_MONTHLY'),
          status: nextState,
          gateway: 'POLAR',
          paymentRef: refId || existingSub?.paymentRef || '',
          amount: existingSub?.amount || pricing.usd,
          currency: existingSub?.currency || currency,
          expiresAt: periodEnd || existingSub?.expiresAt || '',
          updatedAt: new Date().toISOString(),
        });
        res.status(200).json({ ok: true, status: nextState });
        return;
      }

      res.status(200).json({ ok: true, ignored: eventType });
      return;
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Polar webhook error.' });
      return;
    }
  }

  // ---- Authenticated User & Admin Routes ----
  const authHeader = getParam(req.headers?.authorization);
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
  let identity: { email: string; name: string; uid: string };
  try {
    identity = await verifyFirebaseIdToken(idToken, projectId);
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Authentication failed.' });
    return;
  }

  const body = parseJsonObject(rawBody);
  const uddoktaCfg = getUddoktaPayConfig();
  const polarCfg = getPolarConfig();
  const creditPackMap = getPolarCreditPackProductIds();

  try {
    const saToken = await getServiceAccountAccessToken();
    await ensureBillingTabs(spreadsheetId, saToken, pricing);
    const [isAdmin, plans] = await Promise.all([
      isCallerAdminInSheet(spreadsheetId, saToken, identity.email),
      readPlans(spreadsheetId, saToken, pricing),
    ]);

    if (action === 'status') {
      const [subscriptions, payments, ledger, promoClaims, usersList] = await Promise.all([
        readSubscriptions(spreadsheetId, saToken),
        readPayments(spreadsheetId, saToken),
        readWalletLedger(spreadsheetId, saToken),
        readPromoClaims(spreadsheetId, saToken),
        readUsersSummary(spreadsheetId, saToken),
      ]);
      const mine = subscriptions.find((s) => s.email === identity.email);
      let isActivePro = isSubscriptionCurrentlyActive(mine);
      let activePlanId = isActivePro && mine ? mine.plan : 'FREE';
      let effectiveSub = mine;
      let teamOwnerEmail = '';

      if (!isActivePro && !isAdmin) {
        try {
          const teamRes = await sheetsFetch<{ values?: string[][] }>(
            `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange('Team_Members', 'A1:F')}`,
            saToken
          );
          const teamRows = (teamRes.values || []).slice(1);
          const activeMembership = teamRows.find(
            (r) =>
              normalizeEmail(r[2]) === identity.email &&
              String(r[5] ?? 'ACTIVE').trim().toUpperCase() === 'ACTIVE'
          );
          if (activeMembership) {
            const ownerEmail = normalizeEmail(activeMembership[1]);
            const ownerSub = subscriptions.find(
              (s) =>
                s.email === ownerEmail &&
                s.plan.startsWith('BUSINESS_') &&
                isSubscriptionCurrentlyActive(s)
            );
            if (ownerSub) {
              isActivePro = true;
              activePlanId = ownerSub.plan;
              effectiveSub = ownerSub;
              teamOwnerEmail = ownerEmail;
            }
          }
        } catch {
          // Team_Members tab may not exist yet before first Business team visit
        }
      }

      const activePlanObj =
        plans.find((p) => p.planId === activePlanId) ||
        (activePlanId === 'PRO' ? plans.find((p) => p.planId === 'PRO_MONTHLY') : undefined);
      const effectivePlan: PlanTier = isAdmin || isActivePro ? 'PRO' : 'FREE';
      const status: SubscriptionState = isActivePro
        ? 'ACTIVE'
        : mine?.status === 'CANCELLED'
          ? 'CANCELLED'
          : mine && isPaidPlanId(mine.plan)
            ? 'EXPIRED'
            : 'FREE';

      const myPayments = payments
        .filter((p) => p.email === identity.email && p.status !== 'DUPLICATE')
        .reverse()
        .slice(0, 25)
        .map(({ rowIndex: _r, ...rest }) => rest);

      const effectiveLedger = getEffectiveLedgerRows(ledger);
      const balances = computeWalletBalances(ledger, identity.email);
      const myLedger = effectiveLedger
        .filter((w) => w.email === identity.email)
        .reverse()
        .slice(0, 25)
        .map(({ rowIndex: _r, ...rest }) => rest);

      const availableUsdPacks = USD_TOPUP_PACKS.filter((amt) => Boolean(creditPackMap[amt]));
      const basePlanName = activePlanObj?.name || (isActivePro ? 'Pro Monthly' : 'Free');

      const promoActive = isNewYearPromoActive();
      const myUserRow = usersList.find((u) => u.email === identity.email);
      const hasPreCampaignAccount = isPreCampaignUser(myUserRow);
      const hasPriorSub = Boolean(mine && isPaidPlanId(mine.plan));
      const hasPriorPayment = payments.some(
        (p) => p.email === identity.email && p.status === 'COMPLETED'
      );
      const trialClaimed = promoClaims.some(
        (c) => c.type === 'NEWYEAR_2027_TRIAL' && c.email === identity.email
      );
      const referralClaimed = promoClaims.some(
        (c) => c.type === 'REFERRAL_BONUS' && c.email === identity.email
      );
      const referralsCompleted = promoClaims.filter(
        (c) => c.type === 'REFERRAL_BONUS' && c.referrerEmail === identity.email
      ).length;
      const trialEligible =
        promoActive &&
        !isAdmin &&
        !trialClaimed &&
        !hasPriorSub &&
        !hasPriorPayment &&
        !hasPreCampaignAccount;
      const trialIneligibleReason = trialClaimed
        ? 'You have already claimed your New Year 2027 trial.'
        : hasPriorSub || hasPriorPayment
          ? 'Reserved for new accounts with no prior subscription.'
          : hasPreCampaignAccount
            ? 'Reserved for new Google accounts registered between Dec 29, 2026 and Jan 15, 2027.'
            : !promoActive
              ? 'This New Year 2027 promotion has ended.'
              : '';
      const referralEligibleToClaim =
        promoActive &&
        !isAdmin &&
        !referralClaimed &&
        !hasPriorPayment &&
        !hasPreCampaignAccount;

      res.status(200).json({
        plan: isActivePro ? 'PRO' : 'FREE',
        planId: isAdmin ? 'ADMIN' : activePlanId,
        planName: isAdmin
          ? 'Admin (Full Access)'
          : teamOwnerEmail
            ? `${basePlanName} (Team Seat)`
            : basePlanName,
        effectivePlan,
        isAdmin,
        status,
        gateway: effectiveSub?.gateway || '',
        expiresAt: effectiveSub?.expiresAt || '',
        pricing,
        plans: plans.filter((p) => p.active).map(toPublicPlan),
        wallet: {
          bdt: balances.bdt,
          usd: balances.usd,
          ledger: myLedger,
        },
        promo: {
          active: promoActive,
          code: NEWYEAR_PROMO_CODE,
          discountPercent: NEWYEAR_DISCOUNT_PERCENT,
          trialDays: NEWYEAR_TRIAL_DAYS,
          referralDays: NEWYEAR_REFERRAL_DAYS,
          startsAt: NEWYEAR_PROMO_START_ISO,
          endsAt: NEWYEAR_PROMO_END_ISO,
          trialEligible,
          trialClaimed,
          trialIneligibleReason,
          referralCode: deriveReferralCode(identity.email),
          referralEligibleToClaim,
          referralClaimed,
          referralsCompleted,
        },
        creditPacks: {
          bdt: BDT_TOPUP_PACKS,
          usd: availableUsdPacks,
        },
        gateways: {
          uddoktapay: Boolean(uddoktaCfg),
          polar: Boolean(polarCfg),
        },
        payments: myPayments,
        ...(teamOwnerEmail ? { teamOwnerEmail } : {}),
      });
      return;
    }

    if (action === 'create-checkout') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const gateway = String(body.gateway || '').trim().toUpperCase();
      const targetPlan = resolvePlanById(plans, String(body.planId || 'PRO_MONTHLY'));
      if (!targetPlan || !targetPlan.active || targetPlan.planId === 'FREE') {
        res.status(400).json({ error: 'Selected plan is unavailable.' });
        return;
      }
      const origin = getSafeAppOrigin();

      if (gateway === 'UDDOKTAPAY') {
        if (!uddoktaCfg) {
          res.status(503).json({
            code: 'NOT_CONFIGURED',
            error: 'UddoktaPay is not configured yet. Add UDDOKTAPAY_API_KEY and UDDOKTAPAY_BASE_URL in Vercel.',
          });
          return;
        }
        const checkoutRes = await fetch(`${uddoktaCfg.baseUrl}/api/checkout-v2`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'RT-UDDOKTAPAY-API-KEY': uddoktaCfg.apiKey,
          },
          body: JSON.stringify({
            full_name: identity.name,
            email: identity.email,
            amount: String(targetPlan.priceBdt),
            metadata: {
              email: identity.email,
              purpose: 'PLAN_PURCHASE',
              plan_id: targetPlan.planId,
            },
            redirect_url: `${origin}/?billing=success&gateway=uddoktapay`,
            cancel_url: `${origin}/?billing=cancel&gateway=uddoktapay`,
            webhook_url: `${origin}/api/billing?action=webhook-uddoktapay`,
            return_type: 'GET',
          }),
        });
        const payload = (await checkoutRes.json().catch(() => ({}))) as Record<string, unknown>;
        const paymentUrl = getSafeHttpsUrl(String(payload.payment_url || ''));
        if (!checkoutRes.ok || !paymentUrl) {
          res.status(502).json({
            error: String(payload.message || 'Unable to start UddoktaPay checkout session.'),
          });
          return;
        }
        res.status(200).json({ checkoutUrl: paymentUrl, gateway: 'UDDOKTAPAY' });
        return;
      }

      if (gateway === 'POLAR') {
        if (!polarCfg) {
          res.status(503).json({
            code: 'NOT_CONFIGURED',
            error:
              'Polar is not configured yet. Add POLAR_ACCESS_TOKEN, POLAR_PRODUCT_ID, and POLAR_WEBHOOK_SECRET in Vercel.',
          });
          return;
        }
        if (!targetPlan.polarProductId) {
          res.status(400).json({
            error: `No Polar Product ID is set for ${targetPlan.name} yet. Add it in the Plans sheet tab.`,
          });
          return;
        }
        const polarRes = await fetch(`${polarCfg.apiBase}/checkouts/`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${polarCfg.accessToken}`,
          },
          body: JSON.stringify({
            products: [targetPlan.polarProductId],
            success_url: `${origin}/?billing=success&gateway=polar&checkout_id={CHECKOUT_ID}`,
            customer_email: identity.email,
            allow_discount_codes: true,
            metadata: {
              user_email: identity.email,
              purpose: 'PLAN_PURCHASE',
              plan_id: targetPlan.planId,
            },
          }),
        });
        const payload = (await polarRes.json().catch(() => ({}))) as {
          url?: string;
          detail?: string | Array<{ msg?: string }>;
          error?: string;
          error_description?: string;
        };
        const checkoutUrl = getSafeHttpsUrl(payload?.url);
        if (!polarRes.ok || !checkoutUrl) {
          const detail = Array.isArray(payload?.detail)
            ? payload.detail.map((d) => d.msg).filter(Boolean).join(', ')
            : typeof payload?.detail === 'string'
              ? payload.detail
              : payload?.error_description || payload?.error || 'Unable to start Polar checkout session.';
          const isUnavailable = /unavailable|not allowed|review|payout|disabled/i.test(detail);
          res.status(502).json({
            error: isUnavailable
              ? `${detail} You can still pay in BDT via UddoktaPay or contact support@newmail.store.`
              : detail,
          });
          return;
        }
        res.status(200).json({ checkoutUrl, gateway: 'POLAR' });
        return;
      }

      res.status(400).json({ error: 'Select a valid payment gateway (UDDOKTAPAY or POLAR).' });
      return;
    }

    if (action === 'create-topup') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const gateway = String(body.gateway || '').trim().toUpperCase();
      const amount = Math.round(Number(body.amount));
      const origin = getSafeAppOrigin();

      if (gateway === 'UDDOKTAPAY') {
        if (!uddoktaCfg) {
          res.status(503).json({
            code: 'NOT_CONFIGURED',
            error: 'UddoktaPay is not configured yet. Add UDDOKTAPAY_API_KEY and UDDOKTAPAY_BASE_URL in Vercel.',
          });
          return;
        }
        if (!BDT_TOPUP_PACKS.includes(amount)) {
          res.status(400).json({ error: 'Choose a valid BDT top-up pack (৳500, ৳1,000, or ৳2,000).' });
          return;
        }
        const checkoutRes = await fetch(`${uddoktaCfg.baseUrl}/api/checkout-v2`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'RT-UDDOKTAPAY-API-KEY': uddoktaCfg.apiKey,
          },
          body: JSON.stringify({
            full_name: identity.name,
            email: identity.email,
            amount: String(amount),
            metadata: {
              email: identity.email,
              purpose: 'WALLET_TOPUP',
              amount_bdt: String(amount),
            },
            redirect_url: `${origin}/?billing=success&gateway=uddoktapay&purpose=topup`,
            cancel_url: `${origin}/?billing=cancel&gateway=uddoktapay`,
            webhook_url: `${origin}/api/billing?action=webhook-uddoktapay`,
            return_type: 'GET',
          }),
        });
        const payload = (await checkoutRes.json().catch(() => ({}))) as Record<string, unknown>;
        const paymentUrl = getSafeHttpsUrl(String(payload.payment_url || ''));
        if (!checkoutRes.ok || !paymentUrl) {
          res.status(502).json({
            error: String(payload.message || 'Unable to start BDT wallet top-up.'),
          });
          return;
        }
        res.status(200).json({ checkoutUrl: paymentUrl, gateway: 'UDDOKTAPAY' });
        return;
      }

      if (gateway === 'POLAR') {
        if (!polarCfg) {
          res.status(503).json({
            code: 'NOT_CONFIGURED',
            error: 'Polar is not configured yet.',
          });
          return;
        }
        if (!USD_TOPUP_PACKS.includes(amount)) {
          res.status(400).json({ error: 'Choose a valid USD credit pack ($5, $10, or $25).' });
          return;
        }
        const packProductId = creditPackMap[amount];
        if (!packProductId) {
          res.status(400).json({
            error: `The $${amount} Polar credit pack is not configured yet (set POLAR_CREDIT_${amount}_PRODUCT_ID in Vercel).`,
          });
          return;
        }
        const polarRes = await fetch(`${polarCfg.apiBase}/checkouts/`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${polarCfg.accessToken}`,
          },
          body: JSON.stringify({
            products: [packProductId],
            success_url: `${origin}/?billing=success&gateway=polar&purpose=topup&checkout_id={CHECKOUT_ID}`,
            customer_email: identity.email,
            allow_discount_codes: false,
            metadata: {
              user_email: identity.email,
              purpose: 'WALLET_TOPUP',
              credit_usd: String(amount),
            },
          }),
        });
        const payload = (await polarRes.json().catch(() => ({}))) as {
          url?: string;
          detail?: string | Array<{ msg?: string }>;
          error?: string;
          error_description?: string;
        };
        const checkoutUrl = getSafeHttpsUrl(payload?.url);
        if (!polarRes.ok || !checkoutUrl) {
          const detail = Array.isArray(payload?.detail)
            ? payload.detail.map((d) => d.msg).filter(Boolean).join(', ')
            : typeof payload?.detail === 'string'
              ? payload.detail
              : payload?.error_description || payload?.error || 'Unable to start Polar credit pack checkout.';
          const isUnavailable = /unavailable|not allowed|review|payout|disabled/i.test(detail);
          res.status(502).json({
            error: isUnavailable
              ? `${detail} You can still top up in BDT via UddoktaPay or contact support@newmail.store.`
              : detail,
          });
          return;
        }
        res.status(200).json({ checkoutUrl, gateway: 'POLAR' });
        return;
      }

      res.status(400).json({ error: 'Select a valid top-up gateway (UDDOKTAPAY or POLAR).' });
      return;
    }

    if (action === 'wallet-purchase') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const currencyRaw = String(body.currency || '').trim().toUpperCase();
      if (currencyRaw !== 'BDT' && currencyRaw !== 'USD') {
        res.status(400).json({ error: 'Select BDT or USD wallet balance.' });
        return;
      }
      const currency: WalletCurrency = currencyRaw;
      const targetPlan = resolvePlanById(plans, String(body.planId || 'PRO_MONTHLY'));
      if (!targetPlan || !targetPlan.active || targetPlan.planId === 'FREE') {
        res.status(400).json({ error: 'Selected plan is unavailable.' });
        return;
      }
      const price = currency === 'USD' ? targetPlan.priceUsd : targetPlan.priceBdt;
      if (price <= 0) {
        res.status(400).json({ error: 'This plan cannot be purchased with that currency.' });
        return;
      }

      const [ledger, subscriptions, payments] = await Promise.all([
        readWalletLedger(spreadsheetId, saToken),
        readSubscriptions(spreadsheetId, saToken),
        readPayments(spreadsheetId, saToken),
      ]);
      const balances = computeWalletBalances(ledger, identity.email);
      const available = currency === 'USD' ? balances.usd : balances.bdt;
      if (available < price) {
        res.status(400).json({
          error: `Insufficient ${currency} wallet balance (${currency === 'USD' ? `$${available}` : `৳${available}`} available, need ${currency === 'USD' ? `$${price}` : `৳${price}`}).`,
        });
        return;
      }

      const now = new Date().toISOString();
      const purchaseRef = generateId('WPAY');
      const existingSub = subscriptions.find((s) => s.email === identity.email);
      const expiresAt = computeNextExpiry(existingSub, targetPlan.durationDays || PRO_DURATION_DAYS);

      await appendRow(spreadsheetId, saToken, TAB_WALLET_LEDGER, [
        generateId('WLT'),
        identity.email,
        currency,
        'PLAN_PURCHASE',
        String(-price),
        purchaseRef,
        'WALLET',
        `Purchased ${targetPlan.name} (${targetPlan.durationDays || PRO_DURATION_DAYS}d)`,
        now,
      ]);

      await upsertSubscription(spreadsheetId, saToken, existingSub, {
        email: identity.email,
        plan: targetPlan.planId,
        status: 'ACTIVE',
        gateway: 'WALLET',
        paymentRef: purchaseRef,
        amount: price,
        currency,
        expiresAt,
        updatedAt: now,
      });

      await recordOrUpdateCompletedPayment(spreadsheetId, saToken, payments, {
        email: identity.email,
        gateway: 'WALLET',
        invoiceId: purchaseRef,
        amount: price,
        currency,
        status: 'COMPLETED',
        plan: targetPlan.planId,
      });

      res.status(200).json({
        ok: true,
        planId: targetPlan.planId,
        expiresAt,
        newBalance: roundMoney(available - price),
        currency,
        message: `${targetPlan.name} activated using your ${currency} wallet balance!`,
      });
      return;
    }

    if (action === 'verify-uddoktapay') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!uddoktaCfg) {
        res.status(503).json({ code: 'NOT_CONFIGURED', error: 'UddoktaPay is not configured yet.' });
        return;
      }
      const invoiceId = String(body.invoiceId || '').trim();
      if (!invoiceId || invoiceId.length > 160) {
        res.status(400).json({ error: 'Valid invoiceId is required.' });
        return;
      }
      const verified = await verifyUddoktaPayInvoice(uddoktaCfg, invoiceId);
      if (verified.status !== 'COMPLETED') {
        res.status(400).json({
          error: `Payment is currently ${verified.status || 'PENDING'}. Please complete payment and try again.`,
        });
        return;
      }
      if (verified.metadataEmail && verified.metadataEmail !== identity.email && !isAdmin) {
        res.status(403).json({ error: 'This payment belongs to a different account.' });
        return;
      }

      if (verified.metadataPurpose === 'WALLET_TOPUP') {
        if (verified.amount < 10) {
          res.status(400).json({ error: 'Invalid top-up amount.' });
          return;
        }
        const credited = await creditWalletFromVerifiedTopup(spreadsheetId, saToken, {
          email: verified.metadataEmail || identity.email,
          currency: 'BDT',
          amount: verified.amount,
          gateway: 'UDDOKTAPAY',
          referenceId: verified.invoiceId,
          note: `UddoktaPay BDT top-up (৳${verified.amount})`,
        });
        res.status(200).json({
          ok: true,
          purpose: 'WALLET_TOPUP',
          ...credited,
          message: credited.alreadyProcessed
            ? 'This top-up was already added to your BDT wallet.'
            : `৳${verified.amount} added to your BDT wallet balance!`,
        });
        return;
      }

      const targetPlan = resolvePlanById(plans, verified.metadataPlanId);
      const minPrice = targetPlan?.priceBdt || pricing.bdt;
      if (verified.amount < minPrice) {
        res.status(400).json({ error: 'Payment amount does not match the selected plan price.' });
        return;
      }
      const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
        email: verified.metadataEmail || identity.email,
        planId: targetPlan?.planId || 'PRO_MONTHLY',
        gateway: 'UDDOKTAPAY',
        invoiceId: verified.invoiceId,
        amount: verified.amount,
        currency: 'BDT',
        days: targetPlan?.durationDays || PRO_DURATION_DAYS,
      });
      res.status(200).json({
        ok: true,
        ...result,
        message: result.alreadyProcessed
          ? 'This payment was already applied to your plan.'
          : `Payment verified! ${targetPlan?.name || 'Pro Monthly'} is now active.`,
      });
      return;
    }

    if (action === 'verify-polar') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!polarCfg) {
        res.status(503).json({ code: 'NOT_CONFIGURED', error: 'Polar is not configured yet.' });
        return;
      }
      const checkoutId = String(body.checkoutId || '').trim();
      if (!/^[a-zA-Z0-9_-]{8,128}$/.test(checkoutId)) {
        res.status(400).json({ error: 'Valid checkoutId is required.' });
        return;
      }
      const verifyRes = await fetch(`${polarCfg.apiBase}/checkouts/${encodeURIComponent(checkoutId)}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${polarCfg.accessToken}`,
        },
      });
      const checkout = (await verifyRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (!verifyRes.ok) {
        res.status(502).json({ error: 'Could not verify checkout with Polar.' });
        return;
      }
      const statusStr = String(checkout.status || '').trim().toLowerCase();
      if (statusStr !== 'succeeded' && statusStr !== 'confirmed') {
        res.status(400).json({
          error: `Polar checkout is currently ${statusStr || 'pending'}. Please wait a moment and refresh.`,
        });
        return;
      }
      const meta =
        checkout.metadata && typeof checkout.metadata === 'object'
          ? (checkout.metadata as Record<string, unknown>)
          : {};
      const checkoutEmail = normalizeEmail(meta.user_email || checkout.customer_email || '');
      if (checkoutEmail && checkoutEmail !== identity.email && !isAdmin) {
        res.status(403).json({ error: 'This checkout belongs to a different account.' });
        return;
      }
      const { preTaxAmount: amount } = extractPolarAmounts(checkout, pricing.usd);
      const currency = String(checkout.currency || 'USD').trim().toUpperCase();
      let orderId = String(checkout.order_id || '').trim();
      if (!orderId) {
        orderId = await lookupPolarOrderIdByCheckout(polarCfg, checkoutId);
      }
      const checkoutProductObj =
        checkout.product && typeof checkout.product === 'object'
          ? (checkout.product as Record<string, unknown>)
          : {};
      const productId = String(checkout.product_id || checkoutProductObj.id || '').trim();
      const invoiceId = orderId ? `order:${orderId}` : `checkout:${checkoutId}`;
      const alternateInvoiceIds = orderId
        ? [`checkout:${checkoutId}`, `order.paid:${orderId}`]
        : [];
      const metaPurpose = String(meta.purpose || '').trim().toUpperCase();
      const creditPackEntry = Object.entries(creditPackMap).find(([, pid]) => pid === productId);

      if (metaPurpose === 'WALLET_TOPUP' || creditPackEntry) {
        const { creditAmount, taxAmount } = resolvePolarWalletCreditAmount(
          checkout,
          meta,
          creditPackEntry,
          pricing.usd
        );
        const note =
          taxAmount > 0
            ? `Polar USD credit pack ($${creditAmount} credit; $${taxAmount.toFixed(2)} tax collected by Polar)`
            : `Polar USD credit pack ($${creditAmount})`;
        const credited = await creditWalletFromVerifiedTopup(spreadsheetId, saToken, {
          email: checkoutEmail || identity.email,
          currency: 'USD',
          amount: creditAmount,
          gateway: 'POLAR',
          referenceId: invoiceId,
          alternateReferenceIds: alternateInvoiceIds,
          note,
        });
        res.status(200).json({
          ok: true,
          purpose: 'WALLET_TOPUP',
          ...credited,
          message: credited.alreadyProcessed
            ? 'This credit pack was already added to your USD wallet.'
            : `$${creditAmount} added to your USD wallet balance!`,
        });
        return;
      }

      const matchedPlan =
        plans.find((p) => productId && p.polarProductId === productId) ||
        resolvePlanById(plans, String(meta.plan_id || meta.plan || ''));

      const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
        email: checkoutEmail || identity.email,
        planId: matchedPlan?.planId || 'PRO_MONTHLY',
        gateway: 'POLAR',
        invoiceId,
        alternateInvoiceIds,
        amount,
        currency,
        days: matchedPlan?.durationDays || PRO_DURATION_DAYS,
        preserveExistingActiveExpiry: true,
      });
      res.status(200).json({
        ok: true,
        ...result,
        message: result.alreadyProcessed
          ? 'This payment was already applied to your plan.'
          : `Polar payment verified! ${matchedPlan?.name || 'Pro Monthly'} is now active.`,
      });
      return;
    }

    if (action === 'claim-newyear-trial') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!isNewYearPromoActive()) {
        res.status(400).json({ error: 'The New Year 2027 Gift offer is active from Dec 29, 2026 to Jan 15, 2027.' });
        return;
      }
      const outcome = await runTopupWithMutex(`ny2027-trial:${identity.email}`, async () => {
        const [claims, subscriptions, payments, usersList] = await Promise.all([
          readPromoClaims(spreadsheetId, saToken),
          readSubscriptions(spreadsheetId, saToken),
          readPayments(spreadsheetId, saToken),
          readUsersSummary(spreadsheetId, saToken),
        ]);
        if (claims.some((c) => c.type === 'NEWYEAR_2027_TRIAL' && c.email === identity.email)) {
          return { status: 409, body: { error: 'You have already claimed your New Year 2027 7-day Pro trial.' } };
        }
        const mine = subscriptions.find((s) => s.email === identity.email);
        if (mine && isPaidPlanId(mine.plan)) {
          return { status: 403, body: { error: 'This New Year gift is reserved for accounts with no prior subscription.' } };
        }
        if (payments.some((p) => p.email === identity.email && p.status === 'COMPLETED')) {
          return { status: 403, body: { error: 'This New Year gift is reserved for accounts with no prior payment.' } };
        }
        const myUser = usersList.find((u) => u.email === identity.email);
        if (isPreCampaignUser(myUser)) {
          return {
            status: 403,
            body: { error: 'This New Year gift is reserved for new Google accounts registered between Dec 29, 2026 and Jan 15, 2027.' },
          };
        }
        const now = new Date().toISOString();
        const expiresAt = computeNextExpiry(mine, NEWYEAR_TRIAL_DAYS);
        await appendRow(spreadsheetId, saToken, TAB_PROMO_CLAIMS, [
          generateId('PRM'),
          'NEWYEAR_2027_TRIAL',
          identity.email,
          '',
          '',
          String(NEWYEAR_TRIAL_DAYS),
          now,
        ]);
        await upsertSubscription(spreadsheetId, saToken, mine, {
          email: identity.email,
          plan: 'PRO_MONTHLY',
          status: 'ACTIVE',
          gateway: 'PROMO',
          paymentRef: 'NEWYEAR2027-TRIAL',
          amount: 0,
          currency: 'USD',
          expiresAt,
          updatedAt: now,
        });
        return {
          status: 200,
          body: {
            ok: true,
            expiresAt,
            message: 'New Year 2027 Gift activated! You now have 7 days of Pro access (no card required).',
          },
        };
      });
      res.status(outcome.status).json(outcome.body);
      return;
    }

    if (action === 'claim-referral') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!isNewYearPromoActive()) {
        res.status(400).json({ error: 'The New Year 2027 referral bonus is active from Dec 29, 2026 to Jan 15, 2027.' });
        return;
      }
      const rawCode = String(body.referralCode || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      if (rawCode.length < 6 || rawCode.length > 16) {
        res.status(400).json({ error: 'Enter a valid friend referral code.' });
        return;
      }
      const outcome = await runTopupWithMutex(`ny2027-ref:${identity.email}`, async () => {
        const [claims, subscriptions, payments, usersList] = await Promise.all([
          readPromoClaims(spreadsheetId, saToken),
          readSubscriptions(spreadsheetId, saToken),
          readPayments(spreadsheetId, saToken),
          readUsersSummary(spreadsheetId, saToken),
        ]);
        if (claims.some((c) => c.type === 'REFERRAL_BONUS' && c.email === identity.email)) {
          return { status: 409, body: { error: 'Your account has already redeemed a friend referral bonus.' } };
        }
        const myUser = usersList.find((u) => u.email === identity.email);
        if (isPreCampaignUser(myUser)) {
          return {
            status: 403,
            body: { error: 'Referral bonuses apply to new Google accounts registered between Dec 29, 2026 and Jan 15, 2027.' },
          };
        }
        if (payments.some((p) => p.email === identity.email && p.status === 'COMPLETED')) {
          return { status: 403, body: { error: 'Referral bonuses are for new accounts with no prior payment.' } };
        }
        const referrer = usersList.find((u) => deriveReferralCode(u.email) === rawCode);
        if (!referrer) {
          return { status: 404, body: { error: 'Referral code not found. Double-check the link from your friend.' } };
        }
        if (referrer.email === identity.email) {
          return { status: 400, body: { error: 'You cannot use your own referral code.' } };
        }
        const isCircular = claims.some(
          (c) =>
            c.type === 'REFERRAL_BONUS' &&
            c.email === referrer.email &&
            c.referrerEmail === identity.email
        );
        if (isCircular) {
          return { status: 400, body: { error: 'Mutual circular referrals are not permitted.' } };
        }
        const now = new Date().toISOString();
        const friendSub = subscriptions.find((s) => s.email === identity.email);
        const referrerSub = subscriptions.find((s) => s.email === referrer.email);
        const friendExpiresAt = computeNextExpiry(friendSub, NEWYEAR_REFERRAL_DAYS);
        const referrerExpiresAt = computeNextExpiry(referrerSub, NEWYEAR_REFERRAL_DAYS);

        await appendRow(spreadsheetId, saToken, TAB_PROMO_CLAIMS, [
          generateId('REF'),
          'REFERRAL_BONUS',
          identity.email,
          rawCode,
          referrer.email,
          String(NEWYEAR_REFERRAL_DAYS),
          now,
        ]);

        const keepFriendPaid = Boolean(friendSub && isSubscriptionCurrentlyActive(friendSub));
        await upsertSubscription(spreadsheetId, saToken, friendSub, {
          email: identity.email,
          plan: keepFriendPaid && friendSub ? friendSub.plan : 'PRO_MONTHLY',
          status: 'ACTIVE',
          gateway: keepFriendPaid && friendSub ? friendSub.gateway : 'PROMO',
          paymentRef: keepFriendPaid && friendSub ? friendSub.paymentRef : `REF-${rawCode}`,
          amount: keepFriendPaid && friendSub ? friendSub.amount : 0,
          currency: keepFriendPaid && friendSub ? friendSub.currency : 'USD',
          expiresAt: friendExpiresAt,
          updatedAt: now,
        });

        const keepReferrerPaid = Boolean(referrerSub && isSubscriptionCurrentlyActive(referrerSub));
        await upsertSubscription(spreadsheetId, saToken, referrerSub, {
          email: referrer.email,
          plan: keepReferrerPaid && referrerSub ? referrerSub.plan : 'PRO_MONTHLY',
          status: 'ACTIVE',
          gateway: keepReferrerPaid && referrerSub ? referrerSub.gateway : 'PROMO',
          paymentRef: keepReferrerPaid && referrerSub ? referrerSub.paymentRef : `REF-HOST-${rawCode}`,
          amount: keepReferrerPaid && referrerSub ? referrerSub.amount : 0,
          currency: keepReferrerPaid && referrerSub ? referrerSub.currency : 'USD',
          expiresAt: referrerExpiresAt,
          updatedAt: now,
        });

        return {
          status: 200,
          body: {
            ok: true,
            expiresAt: friendExpiresAt,
            message: 'Bonus applied! Both you and your friend received +7 days of Free Pro.',
          },
        };
      });
      res.status(outcome.status).json(outcome.body);
      return;
    }

    // ---- Admin-Only Routes ----
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }

    if (action === 'admin-overview') {
      const [subscriptions, payments, ledger] = await Promise.all([
        readSubscriptions(spreadsheetId, saToken),
        readPayments(spreadsheetId, saToken),
        readWalletLedger(spreadsheetId, saToken),
      ]);
      const activeProUsers = subscriptions.filter((s) => isSubscriptionCurrentlyActive(s)).length;
      const effectiveCashPayments = getEffectiveCompletedCashPayments(payments);
      let revenueBdt = 0;
      let revenueUsd = 0;
      for (const p of effectiveCashPayments) {
        if (p.currency === 'BDT') revenueBdt += p.amount;
        else if (p.currency === 'USD') revenueUsd += p.amount;
      }
      const effectiveLedger = getEffectiveLedgerRows(ledger);
      let totalWalletBdt = 0;
      let totalWalletUsd = 0;
      for (const w of effectiveLedger) {
        if (w.currency === 'USD') totalWalletUsd += w.amount;
        else totalWalletBdt += w.amount;
      }
      res.status(200).json({
        summary: {
          activeProUsers,
          totalPayments: effectiveCashPayments.length,
          revenueBdt: roundMoney(revenueBdt),
          revenueUsd: roundMoney(revenueUsd),
          totalWalletBdt: roundMoney(totalWalletBdt),
          totalWalletUsd: roundMoney(totalWalletUsd),
        },
        plans: plans.map(toPublicPlan),
        subscriptions: subscriptions
          .map(({ rowIndex: _r, ...rest }) => rest)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        payments: payments
          .filter((p) => p.status !== 'DUPLICATE')
          .slice()
          .reverse()
          .slice(0, 100)
          .map(({ rowIndex: _r, ...rest }) => rest),
        walletLedger: effectiveLedger
          .slice()
          .reverse()
          .slice(0, 100)
          .map(({ rowIndex: _r, ...rest }) => rest),
      });
      return;
    }

    if (action === 'admin-set-plan') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const targetEmail = normalizeEmail(body.email);
      const rawPlanInput = String(body.planId || body.plan || '').trim().toUpperCase();
      const isFree = rawPlanInput === 'FREE' || !rawPlanInput;
      const targetPlanObj = isFree ? undefined : resolvePlanById(plans, rawPlanInput);
      const days = parsePositiveInt(
        String(body.days ?? targetPlanObj?.durationDays ?? 30),
        targetPlanObj?.durationDays || 30,
        1,
        3650
      );
      if (!isValidEmail(targetEmail)) {
        res.status(400).json({ error: 'Enter a valid user Google email.' });
        return;
      }
      const [subscriptions, payments] = await Promise.all([
        readSubscriptions(spreadsheetId, saToken),
        readPayments(spreadsheetId, saToken),
      ]);
      const existing = subscriptions.find((s) => s.email === targetEmail);
      const now = new Date().toISOString();

      if (!isFree) {
        const finalPlanId = targetPlanObj?.planId || 'PRO_MONTHLY';
        const expiresAt = computeNextExpiry(existing, days);
        await upsertSubscription(spreadsheetId, saToken, existing, {
          email: targetEmail,
          plan: finalPlanId,
          status: 'ACTIVE',
          gateway: 'ADMIN',
          paymentRef: `ADMIN-${identity.email}`,
          amount: 0,
          currency: 'BDT',
          expiresAt,
          updatedAt: now,
        });
        await recordOrUpdateCompletedPayment(spreadsheetId, saToken, payments, {
          email: targetEmail,
          gateway: 'ADMIN',
          invoiceId: generateId('GRANT'),
          amount: 0,
          currency: 'BDT',
          status: 'COMPLETED',
          plan: `${finalPlanId} (${days}d)`,
        });
        res.status(200).json({
          ok: true,
          message: `Granted ${targetPlanObj?.name || finalPlanId} to ${targetEmail} for ${days} days.`,
          expiresAt,
        });
        return;
      }

      await upsertSubscription(spreadsheetId, saToken, existing, {
        email: targetEmail,
        plan: 'FREE',
        status: 'FREE',
        gateway: 'ADMIN',
        paymentRef: `REVOKED-${identity.email}`,
        amount: 0,
        currency: 'BDT',
        expiresAt: '',
        updatedAt: now,
      });
      res.status(200).json({
        ok: true,
        message: `Updated ${targetEmail} back to the Free plan.`,
      });
      return;
    }

    if (action === 'admin-adjust-wallet') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const targetEmail = normalizeEmail(body.email);
      const currencyRaw = String(body.currency || '').trim().toUpperCase();
      const amount = roundMoney(Number(body.amount));
      const note = String(body.note || '').trim().slice(0, 120) || `Admin adjustment by ${identity.email}`;
      if (!isValidEmail(targetEmail)) {
        res.status(400).json({ error: 'Enter a valid user Google email.' });
        return;
      }
      if (currencyRaw !== 'BDT' && currencyRaw !== 'USD') {
        res.status(400).json({ error: 'Currency must be BDT or USD.' });
        return;
      }
      if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 100000) {
        res.status(400).json({ error: 'Enter a valid non-zero adjustment amount.' });
        return;
      }
      const ledger = await readWalletLedger(spreadsheetId, saToken);
      const balances = computeWalletBalances(ledger, targetEmail);
      const currentBal = currencyRaw === 'USD' ? balances.usd : balances.bdt;
      const nextBal = roundMoney(currentBal + amount);
      if (nextBal < 0) {
        res.status(400).json({ error: 'Adjustment would make the user wallet balance negative.' });
        return;
      }
      await appendRow(spreadsheetId, saToken, TAB_WALLET_LEDGER, [
        generateId('WLT'),
        targetEmail,
        currencyRaw,
        'ADMIN_ADJUST',
        String(amount),
        generateId('ADJ'),
        'ADMIN',
        note,
        new Date().toISOString(),
      ]);
      res.status(200).json({
        ok: true,
        newBalance: nextBal,
        currency: currencyRaw,
        message: `Updated ${targetEmail} ${currencyRaw} wallet to ${currencyRaw === 'USD' ? `$${nextBal}` : `৳${nextBal}`}.`,
      });
      return;
    }

  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Billing service error.',
    });
  }
}
