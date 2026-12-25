// Vercel Serverless Function — Dual-gateway monetization & subscriptions backend.
// Supports UddoktaPay (Bangladesh: bKash, Nagad, Rocket, Cards) and Polar.sh (International).
// Stores authoritative Subscriptions and Payments tabs in the private Google Sheets database.
import { createHmac, createPublicKey, createSign, randomBytes, timingSafeEqual, verify } from 'node:crypto';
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
type BillingGateway = 'UDDOKTAPAY' | 'POLAR' | 'ADMIN';
type SubscriptionState = 'FREE' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';

interface SubscriptionRow {
  rowIndex: number;
  email: string;
  plan: PlanTier;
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

async function ensureBillingTabs(spreadsheetId: string, token: string): Promise<void> {
  const meta = await sheetsFetch<{ sheets: Array<{ properties: { sheetId: number; title: string } }> }>(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    token
  );
  const titles = new Set(meta.sheets.map((s) => s.properties.title));
  const missing: Array<{ name: string; headers: string[] }> = [];
  if (!titles.has(TAB_SUBSCRIPTIONS)) {
    missing.push({ name: TAB_SUBSCRIPTIONS, headers: SUBSCRIPTION_HEADERS });
  }
  if (!titles.has(TAB_PAYMENTS)) {
    missing.push({ name: TAB_PAYMENTS, headers: PAYMENT_HEADERS });
  }
  if (missing.length === 0) return;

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
    await sheetsFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(m.name, 'A1')}?valueInputOption=RAW`,
      token,
      { method: 'PUT', body: JSON.stringify({ values: [m.headers] }) }
    );
  }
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
      const planRaw = String(r[1] ?? 'FREE').trim().toUpperCase();
      const statusRaw = String(r[2] ?? 'FREE').trim().toUpperCase();
      const gatewayRaw = String(r[3] ?? '').trim().toUpperCase();
      const status: SubscriptionState =
        statusRaw === 'ACTIVE' || statusRaw === 'CANCELLED' || statusRaw === 'EXPIRED'
          ? statusRaw
          : 'FREE';
      const gateway: BillingGateway | '' =
        gatewayRaw === 'UDDOKTAPAY' || gatewayRaw === 'POLAR' || gatewayRaw === 'ADMIN'
          ? gatewayRaw
          : '';
      return {
        rowIndex: i + 2,
        email: normalizeEmail(r[0]),
        plan: (planRaw === 'PRO' ? 'PRO' : 'FREE') as PlanTier,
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
        gatewayRaw === 'POLAR' || gatewayRaw === 'ADMIN' ? gatewayRaw : 'UDDOKTAPAY';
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
        plan: String(r[9] ?? 'PRO').trim().toUpperCase(),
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

async function isCallerAdminInSheet(
  spreadsheetId: string,
  token: string,
  email: string
): Promise<boolean> {
  if (getEmailListSet(process.env.CUSTOM_INBOX_ADMIN_EMAILS).has(email)) {
    return true;
  }
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_USERS, 'A1:E2000')}`,
    token
  );
  const rows = res.values || [];
  for (const r of rows.slice(1)) {
    const rowEmail = normalizeEmail(r[1]);
    const role = String(r[3] ?? '').trim().toUpperCase();
    const status = String(r[4] ?? '').trim().toUpperCase();
    if (rowEmail === email && role === 'ADMIN' && status === 'ACTIVE') {
      return true;
    }
  }
  return false;
}

function isSubscriptionCurrentlyActive(sub?: SubscriptionRow): boolean {
  if (!sub || sub.plan !== 'PRO' || sub.status !== 'ACTIVE') return false;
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
    gateway: BillingGateway;
    invoiceId: string;
    alternateInvoiceIds?: string[];
    amount: number;
    currency: string;
    days?: number;
    customExpiresAt?: string;
    preserveExistingActiveExpiry?: boolean;
  }
): Promise<{ activated: boolean; alreadyProcessed: boolean; expiresAt: string }> {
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
    plan: 'PRO',
  });
  const existingSub = subscriptions.find((s) => s.email === params.email);
  if (res.alreadyCompleted) {
    return {
      activated: false,
      alreadyProcessed: true,
      expiresAt: existingSub?.expiresAt || '',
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
    plan: 'PRO',
    status: 'ACTIVE',
    gateway: params.gateway,
    paymentRef: params.invoiceId,
    amount: params.amount,
    currency: params.currency,
    expiresAt,
    updatedAt: now,
  });

  return { activated: true, alreadyProcessed: false, expiresAt };
}

async function verifyUddoktaPayInvoice(
  cfg: { apiKey: string; baseUrl: string },
  invoiceId: string
): Promise<{
  status: string;
  amount: number;
  metadataEmail: string;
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
    invoiceId: String(payload.invoice_id || invoiceId).trim(),
    raw: payload,
  };
}

const ALLOWED_ACTIONS = new Set([
  'status',
  'create-checkout',
  'verify-uddoktapay',
  'verify-polar',
  'webhook-uddoktapay',
  'webhook-polar',
  'admin-overview',
  'admin-set-plan',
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
      if (verified.amount < pricing.bdt) {
        res.status(400).json({ error: 'Verified payment amount is below the Pro plan price.' });
        return;
      }
      const saToken = await getServiceAccountAccessToken();
      await ensureBillingTabs(spreadsheetId, saToken);
      const payments = await readPayments(spreadsheetId, saToken);
      const existingRow = payments.find(
        (p) => p.gateway === 'UDDOKTAPAY' && p.invoiceId === verified.invoiceId
      );
      const targetEmail = verified.metadataEmail || existingRow?.email || '';
      if (!isValidEmail(targetEmail)) {
        res.status(400).json({ error: 'Verified payment has no associated user email.' });
        return;
      }
      const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
        email: targetEmail,
        gateway: 'UDDOKTAPAY',
        invoiceId: verified.invoiceId,
        amount: verified.amount,
        currency: 'BDT',
        days: PRO_DURATION_DAYS,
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
      await ensureBillingTabs(spreadsheetId, saToken);

      const refId = String(dataObj.id || '').trim();
      const checkoutId = String(dataObj.checkout_id || '').trim();
      const subObj =
        dataObj.subscription && typeof dataObj.subscription === 'object'
          ? (dataObj.subscription as Record<string, unknown>)
          : {};
      const billingReason = String(dataObj.billing_reason || '').trim().toLowerCase();
      const currency = String(dataObj.currency || 'USD').trim().toUpperCase();
      const amountCents = Number(dataObj.total_amount ?? dataObj.amount ?? pricing.usd * 100);
      const amount = Number.isFinite(amountCents)
        ? Math.round((amountCents / 100) * 100) / 100
        : pricing.usd;
      const periodEnd = String(dataObj.current_period_end || subObj.current_period_end || '').trim();

      // Only order.paid records a payment entry so a single purchase is never double-counted.
      if (eventType === 'order.paid') {
        const invoiceKey = refId ? `order:${refId}` : `order.paid:${Date.now()}`;
        const alternateInvoiceIds = [
          checkoutId ? `checkout:${checkoutId}` : '',
          refId ? `order.paid:${refId}` : '',
        ].filter(Boolean);
        const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
          email: eventEmail,
          gateway: 'POLAR',
          invoiceId: invoiceKey,
          alternateInvoiceIds,
          amount: amount > 0 ? amount : pricing.usd,
          currency,
          days: PRO_DURATION_DAYS,
          customExpiresAt: periodEnd || undefined,
          // Keep existing expiry when Polar emits order.paid for the same initial checkout
          // after subscription.active/verify-polar already set the 30-day period end.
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
        const expiresAt = hasValidPeriodEnd
          ? new Date(periodEnd).toISOString()
          : isSubscriptionCurrentlyActive(existingSub)
            ? existingSub!.expiresAt
            : computeNextExpiry(existingSub, PRO_DURATION_DAYS);

        await upsertSubscription(spreadsheetId, saToken, existingSub, {
          email: eventEmail,
          plan: 'PRO',
          status: 'ACTIVE',
          gateway: 'POLAR',
          paymentRef: existingSub?.paymentRef || (refId ? `sub:${refId}` : ''),
          amount: existingSub?.amount || (amount > 0 ? amount : pricing.usd),
          currency: existingSub?.currency || currency,
          expiresAt,
          updatedAt: new Date().toISOString(),
        });
        res.status(200).json({ ok: true, activated: true, expiresAt });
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
          plan: nextState === 'EXPIRED' ? 'FREE' : 'PRO',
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

  try {
    const saToken = await getServiceAccountAccessToken();
    await ensureBillingTabs(spreadsheetId, saToken);
    const isAdmin = await isCallerAdminInSheet(spreadsheetId, saToken, identity.email);

    if (action === 'status') {
      const [subscriptions, payments] = await Promise.all([
        readSubscriptions(spreadsheetId, saToken),
        readPayments(spreadsheetId, saToken),
      ]);
      const mine = subscriptions.find((s) => s.email === identity.email);
      const isActivePro = isSubscriptionCurrentlyActive(mine);
      const effectivePlan: PlanTier = isAdmin || isActivePro ? 'PRO' : 'FREE';
      const status: SubscriptionState = isActivePro
        ? 'ACTIVE'
        : mine?.status === 'CANCELLED'
          ? 'CANCELLED'
          : mine && mine.plan === 'PRO'
            ? 'EXPIRED'
            : 'FREE';

      const myPayments = payments
        .filter((p) => p.email === identity.email)
        .reverse()
        .slice(0, 25)
        .map(({ rowIndex: _r, ...rest }) => rest);

      res.status(200).json({
        plan: isActivePro ? 'PRO' : 'FREE',
        effectivePlan,
        isAdmin,
        status,
        gateway: mine?.gateway || '',
        expiresAt: mine?.expiresAt || '',
        pricing,
        gateways: {
          uddoktapay: Boolean(uddoktaCfg),
          polar: Boolean(polarCfg),
        },
        payments: myPayments,
      });
      return;
    }

    if (action === 'create-checkout') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const gateway = String(body.gateway || '').trim().toUpperCase();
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
            amount: String(pricing.bdt),
            metadata: {
              email: identity.email,
              plan: 'PRO',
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
        const polarRes = await fetch(`${polarCfg.apiBase}/checkouts/`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${polarCfg.accessToken}`,
          },
          body: JSON.stringify({
            products: [polarCfg.productId],
            success_url: `${origin}/?billing=success&gateway=polar&checkout_id={CHECKOUT_ID}`,
            customer_email: identity.email,
            metadata: {
              user_email: identity.email,
              plan: 'PRO',
            },
          }),
        });
        const payload = (await polarRes.json().catch(() => ({}))) as {
          url?: string;
          detail?: string | Array<{ msg?: string }>;
        };
        const checkoutUrl = getSafeHttpsUrl(payload?.url);
        if (!polarRes.ok || !checkoutUrl) {
          const detail = Array.isArray(payload?.detail)
            ? payload.detail.map((d) => d.msg).filter(Boolean).join(', ')
            : typeof payload?.detail === 'string'
              ? payload.detail
              : 'Unable to start Polar checkout session.';
          res.status(502).json({ error: detail });
          return;
        }
        res.status(200).json({ checkoutUrl, gateway: 'POLAR' });
        return;
      }

      res.status(400).json({ error: 'Select a valid payment gateway (UDDOKTAPAY or POLAR).' });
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
      if (verified.amount < pricing.bdt) {
        res.status(400).json({ error: 'Payment amount does not match the Pro plan price.' });
        return;
      }
      if (verified.metadataEmail && verified.metadataEmail !== identity.email && !isAdmin) {
        res.status(403).json({ error: 'This payment belongs to a different account.' });
        return;
      }
      const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
        email: verified.metadataEmail || identity.email,
        gateway: 'UDDOKTAPAY',
        invoiceId: verified.invoiceId,
        amount: verified.amount,
        currency: 'BDT',
        days: PRO_DURATION_DAYS,
      });
      res.status(200).json({
        ok: true,
        ...result,
        message: result.alreadyProcessed
          ? 'This payment was already applied to your Pro plan.'
          : 'Payment verified! Your Pro plan is now active.',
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
      const totalCents = Number(checkout.total_amount ?? checkout.amount ?? pricing.usd * 100);
      const amount = Number.isFinite(totalCents) && totalCents > 0
        ? Math.round((totalCents / 100) * 100) / 100
        : pricing.usd;
      const currency = String(checkout.currency || 'USD').trim().toUpperCase();
      const orderId = String(checkout.order_id || '').trim();
      const invoiceId = orderId ? `order:${orderId}` : `checkout:${checkoutId}`;
      const alternateInvoiceIds = orderId
        ? [`checkout:${checkoutId}`, `order.paid:${orderId}`]
        : [];
      const result = await activateProFromVerifiedPayment(spreadsheetId, saToken, {
        email: checkoutEmail || identity.email,
        gateway: 'POLAR',
        invoiceId,
        alternateInvoiceIds,
        amount,
        currency,
        days: PRO_DURATION_DAYS,
        preserveExistingActiveExpiry: true,
      });
      res.status(200).json({
        ok: true,
        ...result,
        message: result.alreadyProcessed
          ? 'This payment was already applied to your Pro plan.'
          : 'Polar payment verified! Your Pro plan is now active.',
      });
      return;
    }

    // ---- Admin-Only Routes ----
    if (!isAdmin) {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }

    if (action === 'admin-overview') {
      const [subscriptions, payments] = await Promise.all([
        readSubscriptions(spreadsheetId, saToken),
        readPayments(spreadsheetId, saToken),
      ]);
      const activeProUsers = subscriptions.filter((s) => isSubscriptionCurrentlyActive(s)).length;
      let revenueBdt = 0;
      let revenueUsd = 0;
      for (const p of payments) {
        if (p.status !== 'COMPLETED') continue;
        if (p.currency === 'BDT') revenueBdt += p.amount;
        else if (p.currency === 'USD') revenueUsd += p.amount;
      }
      res.status(200).json({
        summary: {
          activeProUsers,
          totalPayments: payments.filter((p) => p.status === 'COMPLETED').length,
          revenueBdt: Math.round(revenueBdt * 100) / 100,
          revenueUsd: Math.round(revenueUsd * 100) / 100,
        },
        subscriptions: subscriptions
          .map(({ rowIndex: _r, ...rest }) => rest)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        payments: payments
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
      const targetPlan = String(body.plan || '').trim().toUpperCase() === 'PRO' ? 'PRO' : 'FREE';
      const days = parsePositiveInt(String(body.days ?? 30), 30, 1, 3650);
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

      if (targetPlan === 'PRO') {
        const expiresAt = computeNextExpiry(existing, days);
        await upsertSubscription(spreadsheetId, saToken, existing, {
          email: targetEmail,
          plan: 'PRO',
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
          plan: `PRO (${days}d)`,
        });
        res.status(200).json({
          ok: true,
          message: `Granted Pro plan to ${targetEmail} for ${days} days.`,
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
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Billing service error.',
    });
  }
}
