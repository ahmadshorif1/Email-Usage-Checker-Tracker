// Vercel Serverless Function — Private Google Sheets backend via Service Account.
// Regular users authenticate with plain Google Sign-In (Firebase ID Token) with ZERO
// Google Sheets OAuth permission prompt and ZERO access to the raw spreadsheet URL.
import { createPublicKey, createSign, verify } from 'node:crypto';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const DEFAULT_PROJECT_ID = 'email-usage-checker---tracker';
const DEFAULT_SPREADSHEET_ID = '1D0k9QmJIEthteXby0loXJgkJFWSBxCD2ViCoo227mAU';

const SHEET_NAMES = {
  USERS: 'Users',
  SECTORS: 'Sectors',
  EMAIL_RECORDS: 'Email_Records',
  ACTIVITY_LOGS: 'Activity_Logs',
  SETTINGS: 'Settings',
  DAILY_STATS: 'Daily_Stats',
} as const;

const TAB_TEAM_MEMBERS = 'Team_Members';

const DEFAULT_B2B_SECTORS: Array<{ name: string; description: string }> = [
  { name: 'Sales', description: 'Prospective client outreach and active sales pipeline contacts.' },
  { name: 'Marketing', description: 'Campaign contacts, newsletter leads, and event attendees.' },
  { name: 'Customer Support', description: 'Client support inquiries, escalations, and account contacts.' },
  { name: 'Operations', description: 'Internal project coordination, vendors, and daily operations.' },
  { name: 'Billing', description: 'Invoicing, accounts payable, and subscription contacts.' },
  { name: 'Partner Relations', description: 'Agencies, vendors, affiliates, and strategic partners.' },
  { name: 'General', description: 'General team contacts not assigned to a specific department.' },
];

const LEGACY_RESTRICTED_SECTOR_NAMES = new Set([
  'smailpro.com',
  'smailpro',
  'brinks',
  'netspend',
  'facebook',
  'youtube',
  'fiverr',
  'google account',
  'software registration',
  'website registration',
  'social media',
  'online services',
  'other',
]);

function isLegacyRestrictedSector(sector: { normalizedSectorName: string; description: string }): boolean {
  const name = sector.normalizedSectorName.trim().toLowerCase();
  if (!name) return true;
  if (LEGACY_RESTRICTED_SECTOR_NAMES.has(name)) return true;
  if (/(smailpro|tempmail|temp.?mail|guerrilla|disposable|brinks|netspend|venmo|cashapp|chime)/i.test(name)) {
    return true;
  }
  const desc = (sector.description || '').toLowerCase();
  if (/(temp\s*mail|disposable|otp|verification inbox|freelance buyer|youtube channels|facebook)/i.test(desc)) {
    return true;
  }
  return false;
}

const SHEET_HEADERS: Record<string, string[]> = {
  [SHEET_NAMES.USERS]: [
    'User_ID',
    'Google_Email',
    'Display_Name',
    'Role',
    'Status',
    'Created_At',
    'Last_Login',
    'Added_By',
  ],
  [SHEET_NAMES.SECTORS]: [
    'Sector_ID',
    'Sector_Name',
    'Normalized_Sector_Name',
    'Description',
    'Status',
    'Created_At',
    'Created_By',
    'Updated_At',
  ],
  [SHEET_NAMES.EMAIL_RECORDS]: [
    'Record_ID',
    'Email',
    'Normalized_Email',
    'Sector_ID',
    'Sector_Name',
    'Notes',
    'Status',
    'Created_At',
    'Created_By',
    'Created_By_Email',
    'Updated_At',
  ],
  [SHEET_NAMES.ACTIVITY_LOGS]: [
    'Log_ID',
    'Action',
    'Email',
    'Sector_Name',
    'Result',
    'User_Email',
    'Timestamp',
    'Details',
  ],
  [SHEET_NAMES.SETTINGS]: ['Setting_Key', 'Setting_Value', 'Description'],
  [SHEET_NAMES.DAILY_STATS]: [
    'Date',
    'Worker_Email',
    'Worker_Name',
    'New_Count',
    'Duplicate_Count',
    'Updated_At',
  ],
};

interface ReqLike {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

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

type UserRole = 'ADMIN' | 'USER';
type UserStatus = 'ACTIVE' | 'INACTIVE' | 'PENDING';
type SectorStatus = 'ACTIVE' | 'INACTIVE';
type RecordStatus = 'ACTIVE' | 'ARCHIVED';

interface SheetUser {
  rowIndex: number;
  userId: string;
  googleEmail: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  lastLogin: string;
  addedBy: string;
}

interface SheetSector {
  rowIndex: number;
  sectorId: string;
  sectorName: string;
  normalizedSectorName: string;
  description: string;
  status: SectorStatus;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

interface SheetEmailRecord {
  rowIndex: number;
  recordId: string;
  email: string;
  normalizedEmail: string;
  sectorId: string;
  sectorName: string;
  notes: string;
  status: RecordStatus;
  createdAt: string;
  createdBy: string;
  createdByEmail: string;
  updatedAt: string;
}

interface SheetActivityLog {
  rowIndex: number;
  logId: string;
  action: string;
  email: string;
  sectorName: string;
  result: string;
  userEmail: string;
  timestamp: string;
  details: string;
}

interface SheetSetting {
  rowIndex: number;
  key: string;
  value: string;
  description: string;
}

interface SheetDailyStat {
  rowIndex: number;
  date: string;
  workerEmail: string;
  workerName: string;
  newCount: number;
  duplicateCount: number;
  updatedAt: string;
}

let cachedJwks: { keys: JwkKey[]; expiresAt: number } | null = null;
let cachedSaToken: { token: string; expiresAt: number } | null = null;

function getParam(val: string | string[] | undefined): string {
  return Array.isArray(val) ? String(val[0] ?? '') : String(val ?? '');
}

function parseBody(body: unknown): Record<string, unknown> {
  if (!body) return {};
  if (typeof body === 'string') {
    try {
      const parsed = JSON.parse(body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

function normalizeSectorName(raw: unknown): string {
  return String(raw ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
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

function generateId(prefix: string): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${ts}-${rnd}`;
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

function getEmailListSet(raw: string | undefined): Set<string> {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((s) => normalizeEmail(s))
      .filter(Boolean)
  );
}

function getLocalDateKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function normalizeUserStatus(raw: string | undefined): UserStatus {
  const upper = String(raw ?? 'PENDING').trim().toUpperCase();
  if (upper === 'ACTIVE') return 'ACTIVE';
  if (upper === 'INACTIVE') return 'INACTIVE';
  return 'PENDING';
}

function parseUsers(rows: string[][]): SheetUser[] {
  return rows
    .slice(1)
    .map((r, i) => ({
      rowIndex: i + 2,
      userId: String(r[0] ?? '').trim(),
      googleEmail: normalizeEmail(r[1] ?? ''),
      displayName: String(r[2] ?? '').trim(),
      role: (String(r[3] ?? 'USER').trim().toUpperCase() === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
      status: normalizeUserStatus(r[4]),
      createdAt: String(r[5] ?? '').trim(),
      lastLogin: String(r[6] ?? '').trim(),
      addedBy: String(r[7] ?? '').trim(),
    }))
    .filter((u) => u.googleEmail.length > 0);
}

function parseSectors(rows: string[][]): SheetSector[] {
  return rows
    .slice(1)
    .map((r, i) => {
      const sectorName = String(r[1] ?? '').trim();
      return {
        rowIndex: i + 2,
        sectorId: String(r[0] ?? '').trim(),
        sectorName,
        normalizedSectorName: String(r[2] ?? normalizeSectorName(sectorName)).trim().toLowerCase(),
        description: String(r[3] ?? '').trim(),
        status: (String(r[4] ?? 'ACTIVE').trim().toUpperCase() === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE') as SectorStatus,
        createdAt: String(r[5] ?? '').trim(),
        createdBy: String(r[6] ?? '').trim(),
        updatedAt: String(r[7] ?? '').trim(),
      };
    })
    .filter((s) => s.sectorId.length > 0 && s.sectorName.length > 0);
}

function parseEmailRecords(rows: string[][]): SheetEmailRecord[] {
  return rows
    .slice(1)
    .map((r, i) => {
      const email = String(r[1] ?? '').trim();
      return {
        rowIndex: i + 2,
        recordId: String(r[0] ?? '').trim(),
        email,
        normalizedEmail: String(r[2] ?? normalizeEmail(email)).trim().toLowerCase(),
        sectorId: String(r[3] ?? '').trim(),
        sectorName: String(r[4] ?? '').trim(),
        notes: String(r[5] ?? '').trim(),
        status: (String(r[6] ?? 'ACTIVE').trim().toUpperCase() === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE') as RecordStatus,
        createdAt: String(r[7] ?? '').trim(),
        createdBy: String(r[8] ?? '').trim(),
        createdByEmail: String(r[9] ?? '').trim(),
        updatedAt: String(r[10] ?? '').trim(),
      };
    })
    .filter((rec) => rec.recordId.length > 0 && rec.normalizedEmail.length > 0);
}

function parseActivityLogs(rows: string[][]): SheetActivityLog[] {
  return rows
    .slice(1)
    .map((r, i) => ({
      rowIndex: i + 2,
      logId: String(r[0] ?? '').trim(),
      action: String(r[1] ?? 'EMAIL_CHECK').trim().toUpperCase(),
      email: String(r[2] ?? '').trim(),
      sectorName: String(r[3] ?? '').trim(),
      result: String(r[4] ?? '').trim(),
      userEmail: String(r[5] ?? '').trim(),
      timestamp: String(r[6] ?? '').trim(),
      details: String(r[7] ?? '').trim(),
    }))
    .filter((l) => l.logId.length > 0 || l.timestamp.length > 0);
}

function parseSettings(rows: string[][]): SheetSetting[] {
  return rows
    .slice(1)
    .map((r, i) => ({
      rowIndex: i + 2,
      key: String(r[0] ?? '').trim(),
      value: String(r[1] ?? '').trim(),
      description: String(r[2] ?? '').trim(),
    }))
    .filter((s) => s.key.length > 0);
}

function parseDailyStats(rows: string[][]): SheetDailyStat[] {
  return rows
    .slice(1)
    .map((r, i) => ({
      rowIndex: i + 2,
      date: String(r[0] ?? '').trim(),
      workerEmail: normalizeEmail(r[1] ?? ''),
      workerName: String(r[2] ?? '').trim(),
      newCount: Math.max(0, Number(r[3] ?? 0) || 0),
      duplicateCount: Math.max(0, Number(r[4] ?? 0) || 0),
      updatedAt: String(r[5] ?? '').trim(),
    }))
    .filter((s) => s.date.length > 0 && s.workerEmail.length > 0);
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
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Invalid token issuer.');
  if (payload.aud !== projectId) throw new Error('Invalid token audience.');
  if (!payload.sub) throw new Error('Invalid token subject.');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('Session expired. Sign in again.');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('Invalid token timestamp.');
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

async function appendRow(spreadsheetId: string, token: string, sheetName: string, values: string[]) {
  const range = encodeRange(sheetName, 'A:Z');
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

async function recordLog(
  spreadsheetId: string,
  token: string,
  entry: { action: string; email?: string; sectorName?: string; result: string; userEmail: string; details: string }
) {
  try {
    await appendRow(spreadsheetId, token, SHEET_NAMES.ACTIVITY_LOGS, [
      generateId('LOG'),
      entry.action,
      entry.email || '',
      entry.sectorName || '',
      entry.result,
      normalizeEmail(entry.userEmail),
      new Date().toISOString(),
      entry.details,
    ]);
  } catch {
    // Non-fatal logging
  }
}

async function ensureTab(spreadsheetId: string, token: string, tabName: string) {
  const meta = await sheetsFetch<{ sheets: Array<{ properties: { sheetId: number; title: string } }> }>(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    token
  );
  if (meta.sheets.some((s) => s.properties.title === tabName)) return;
  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, token, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          addSheet: {
            properties: {
              title: tabName,
              gridProperties: { frozenRowCount: 1, columnCount: Math.max((SHEET_HEADERS[tabName] || []).length, 12), rowCount: 1000 },
            },
          },
        },
      ],
    }),
  });
  if (SHEET_HEADERS[tabName]) {
    await sheetsFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(tabName, 'A1')}?valueInputOption=RAW`,
      token,
      { method: 'PUT', body: JSON.stringify({ values: [SHEET_HEADERS[tabName]] }) }
    );
  }
}

async function incrementDailyStat(
  spreadsheetId: string,
  token: string,
  workerEmail: string,
  workerName: string,
  kind: 'NEW' | 'DUPLICATE'
) {
  try {
    await ensureTab(spreadsheetId, token, SHEET_NAMES.DAILY_STATS);
    const res = await sheetsFetch<{ values?: string[][] }>(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(SHEET_NAMES.DAILY_STATS, 'A1:F')}`,
      token
    );
    const today = getLocalDateKey();
    const now = new Date().toISOString();
    const stats = parseDailyStats(res.values || []);
    const existing = stats.find((s) => s.date === today && s.workerEmail === workerEmail);
    if (existing) {
      await updateRow(spreadsheetId, token, SHEET_NAMES.DAILY_STATS, existing.rowIndex, 'F', [
        existing.date,
        existing.workerEmail,
        workerName || existing.workerName,
        String(existing.newCount + (kind === 'NEW' ? 1 : 0)),
        String(existing.duplicateCount + (kind === 'DUPLICATE' ? 1 : 0)),
        now,
      ]);
    } else {
      await appendRow(spreadsheetId, token, SHEET_NAMES.DAILY_STATS, [
        today,
        workerEmail,
        workerName,
        String(kind === 'NEW' ? 1 : 0),
        String(kind === 'DUPLICATE' ? 1 : 0),
        now,
      ]);
    }
  } catch {
    // Non-fatal daily counter
  }
}

async function upsertSetting(
  spreadsheetId: string,
  token: string,
  key: string,
  value: string,
  defaultDescription: string
): Promise<SheetSetting> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(SHEET_NAMES.SETTINGS, 'A1:C200')}`,
    token
  );
  const settings = parseSettings(res.values || []);
  const target = settings.find((s) => s.key === key);
  const cleaned = value.trim();
  if (!target) {
    await appendRow(spreadsheetId, token, SHEET_NAMES.SETTINGS, [key, cleaned, defaultDescription]);
    return { rowIndex: settings.length + 2, key, value: cleaned, description: defaultDescription };
  }
  await updateRow(spreadsheetId, token, SHEET_NAMES.SETTINGS, target.rowIndex, 'C', [
    target.key,
    cleaned,
    target.description,
  ]);
  return { ...target, value: cleaned };
}

async function readSettings(spreadsheetId: string, token: string): Promise<SheetSetting[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(SHEET_NAMES.SETTINGS, 'A1:C200')}`,
    token
  );
  return parseSettings(res.values || []);
}

async function readUsers(spreadsheetId: string, token: string): Promise<SheetUser[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(SHEET_NAMES.USERS, 'A1:H2000')}`,
    token
  );
  return parseUsers(res.values || []);
}

async function readSectors(spreadsheetId: string, token: string): Promise<SheetSector[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(SHEET_NAMES.SECTORS, 'A1:H2000')}`,
    token
  );
  return parseSectors(res.values || []);
}

async function readRecords(spreadsheetId: string, token: string): Promise<SheetEmailRecord[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(SHEET_NAMES.EMAIL_RECORDS, 'A1:K')}`,
    token
  );
  return parseEmailRecords(res.values || []);
}

async function readWorkspaceMembers(
  spreadsheetId: string,
  token: string,
  callerEmail: string
): Promise<Set<string>> {
  const normCaller = normalizeEmail(callerEmail);
  const members = new Set<string>([normCaller]);
  try {
    const res = await sheetsFetch<{ values?: string[][] }>(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_TEAM_MEMBERS, 'A1:F2000')}`,
      token
    );
    const activeEdges: Array<{ owner: string; member: string }> = [];
    for (const r of (res.values || []).slice(1)) {
      const owner = normalizeEmail(r[1]);
      const member = normalizeEmail(r[2]);
      const status = String(r[5] ?? 'ACTIVE').trim().toUpperCase();
      if (owner && member && status === 'ACTIVE') {
        activeEdges.push({ owner, member });
      }
    }
    // Owners see all their active team members; members see their owner and teammates
    const ownerEmails = new Set<string>();
    for (const edge of activeEdges) {
      if (edge.owner === normCaller) {
        ownerEmails.add(edge.owner);
        members.add(edge.member);
      } else if (edge.member === normCaller) {
        ownerEmails.add(edge.owner);
        members.add(edge.owner);
      }
    }
    if (ownerEmails.size > 0) {
      for (const edge of activeEdges) {
        if (ownerEmails.has(edge.owner)) {
          members.add(edge.member);
        }
      }
    }
  } catch {
    // Team_Members tab may not exist yet; solo workspace contains only caller
  }
  return members;
}

async function ensureDefaultB2BSectors(
  spreadsheetId: string,
  token: string,
  existingSectors: SheetSector[]
): Promise<SheetSector[]> {
  const cleanActive = existingSectors.filter(
    (s) => s.status === 'ACTIVE' && !isLegacyRestrictedSector(s)
  );
  if (cleanActive.length > 0) return existingSectors;

  const existingNames = new Set(existingSectors.map((s) => s.normalizedSectorName));
  const now = new Date().toISOString();
  const toAppend: string[][] = [];
  for (const def of DEFAULT_B2B_SECTORS) {
    const norm = normalizeSectorName(def.name);
    if (!existingNames.has(norm)) {
      toAppend.push([
        generateId('SEC'),
        def.name,
        norm,
        def.description,
        'ACTIVE',
        now,
        'SYSTEM_DEFAULT',
        now,
      ]);
    }
  }
  if (toAppend.length === 0) return existingSectors;
  try {
    const range = encodeRange(SHEET_NAMES.SECTORS, 'A:H');
    await sheetsFetch(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      token,
      {
        method: 'POST',
        body: JSON.stringify({ values: toAppend.map((row) => row.map((c) => sanitizeCell(c))) }),
      }
    );
    return await readSectors(spreadsheetId, token);
  } catch {
    return existingSectors;
  }
}

async function deleteRowsByIndices(
  spreadsheetId: string,
  token: string,
  sheetName: string,
  rowIndices: number[]
): Promise<number> {
  const uniqueDesc = Array.from(new Set(rowIndices.filter((n) => Number.isInteger(n) && n >= 2))).sort(
    (a, b) => b - a
  );
  if (uniqueDesc.length === 0) return 0;

  const meta = await sheetsFetch<{ sheets: Array<{ properties: { sheetId: number; title: string } }> }>(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    token
  );
  const sheet = meta.sheets.find((s) => s.properties.title === sheetName);
  if (!sheet) throw new Error(`Worksheet "${sheetName}" not found.`);

  const requests: Array<{
    deleteDimension: { range: { sheetId: number; dimension: 'ROWS'; startIndex: number; endIndex: number } };
  }> = [];

  let end = uniqueDesc[0];
  let start = uniqueDesc[0];
  for (let i = 1; i < uniqueDesc.length; i++) {
    if (uniqueDesc[i] === start - 1) {
      start = uniqueDesc[i];
    } else {
      requests.push({
        deleteDimension: { range: { sheetId: sheet.properties.sheetId, dimension: 'ROWS', startIndex: start - 1, endIndex: end } },
      });
      end = uniqueDesc[i];
      start = uniqueDesc[i];
    }
  }
  requests.push({
    deleteDimension: { range: { sheetId: sheet.properties.sheetId, dimension: 'ROWS', startIndex: start - 1, endIndex: end } },
  });

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, token, {
    method: 'POST',
    body: JSON.stringify({ requests }),
  });
  return uniqueDesc.length;
}

async function getOrAutoCreateCaller(
  spreadsheetId: string,
  token: string,
  identity: { email: string; name: string },
  autoCreate: boolean
): Promise<{ authorized: boolean; caller?: SheetUser; allUsers: SheetUser[]; isNewUser: boolean; reason?: string }> {
  const allUsers = await readUsers(spreadsheetId, token);
  const bootstrapAdmins = new Set([
    ...getEmailListSet(process.env.ADMIN_EMAILS),
    ...getEmailListSet(process.env.CUSTOM_INBOX_ADMIN_EMAILS),
  ]);
  let found = allUsers.find((u) => u.googleEmail === identity.email);
  let isNewUser = false;

  if (!found && autoCreate) {
    const now = new Date().toISOString();
    const role: UserRole = bootstrapAdmins.has(identity.email) ? 'ADMIN' : 'USER';
    const userId = generateId('USR');
    await appendRow(spreadsheetId, token, SHEET_NAMES.USERS, [
      userId,
      identity.email,
      identity.name,
      role,
      'ACTIVE',
      now,
      now,
      role === 'ADMIN' ? 'SYSTEM_BOOTSTRAP' : 'SELF_SIGNIN',
    ]);
    found = {
      rowIndex: allUsers.length + 2,
      userId,
      googleEmail: identity.email,
      displayName: identity.name,
      role,
      status: 'ACTIVE',
      createdAt: now,
      lastLogin: now,
      addedBy: role === 'ADMIN' ? 'SYSTEM_BOOTSTRAP' : 'SELF_SIGNIN',
    };
    allUsers.push(found);
    isNewUser = true;
    await recordLog(spreadsheetId, token, {
      action: 'LOGIN',
      result: 'AUTO_JOINED',
      userEmail: identity.email,
      details: `First sign-in registered automatically as ${role}.`,
    });
  }

  if (!found) {
    return { authorized: false, allUsers, isNewUser, reason: 'Account not found.' };
  }
  if (found.status !== 'ACTIVE') {
    return {
      authorized: false,
      caller: found,
      allUsers,
      isNewUser,
      reason: `Your account is currently ${found.status}. Contact an administrator to restore access.`,
    };
  }
  return { authorized: true, caller: found, allUsers, isNewUser };
}

const ALLOWED_ACTIONS = new Set([
  'snapshot',
  'check',
  'register',
  'update-record',
  'delete-logs',
  'delete-records',
  'create-sector',
  'update-sector',
  'create-user',
  'update-user',
  'update-setting',
  'request-sheet-access',
  'resolve-sheet-access',
  'repair-schema',
]);

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Cache-Control', 'no-store');

  const action = getParam(req.query?.action).trim();
  if (!ALLOWED_ACTIONS.has(action)) {
    res.status(400).json({ success: false, status: 'ERROR', message: 'Invalid database action.' });
    return;
  }

  if (!getServiceAccountCreds()) {
    res.status(503).json({
      success: false,
      status: 'ERROR',
      code: 'NOT_CONFIGURED',
      message:
        'Server database is not configured yet. Add GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY in Vercel Environment Variables.',
    });
    return;
  }

  const authHeader = getParam(req.headers?.authorization);
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    res.status(401).json({ success: false, status: 'UNAUTHORIZED', message: 'Sign in required.' });
    return;
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
  const spreadsheetId = (process.env.GOOGLE_SPREADSHEET_ID || DEFAULT_SPREADSHEET_ID).trim();

  let identity: { email: string; name: string; uid: string };
  try {
    identity = await verifyFirebaseIdToken(idToken, projectId);
  } catch (err) {
    res.status(401).json({
      success: false,
      status: 'UNAUTHORIZED',
      message: err instanceof Error ? err.message : 'Authentication failed.',
    });
    return;
  }

  try {
    const saToken = await getServiceAccountAccessToken();
    const body = parseBody(req.body);

    const callerCheck = await getOrAutoCreateCaller(spreadsheetId, saToken, identity, action === 'snapshot');
    if (!callerCheck.authorized || !callerCheck.caller) {
      res.status(403).json({
        success: false,
        status: 'UNAUTHORIZED',
        message: callerCheck.reason || 'Access denied.',
      });
      return;
    }

    const caller = callerCheck.caller;
    const isAdmin = caller.role === 'ADMIN';

    if (action === 'snapshot') {
      const meta = await sheetsFetch<{
        spreadsheetId: string;
        spreadsheetUrl?: string;
        properties: { title: string };
        sheets: Array<{ properties: { title: string } }>;
      }>(
        `${SHEETS_API_BASE}/${spreadsheetId}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
        saToken
      );
      const tabTitles = new Set(meta.sheets.map((s) => s.properties.title));
      const baseTabs = [
        SHEET_NAMES.USERS,
        SHEET_NAMES.SECTORS,
        SHEET_NAMES.EMAIL_RECORDS,
        SHEET_NAMES.ACTIVITY_LOGS,
        SHEET_NAMES.SETTINGS,
      ];
      // Auto-recreate any missing required worksheet (e.g. if deleted or renamed in Google Sheets)
      for (const tabName of baseTabs) {
        if (!tabTitles.has(tabName)) {
          await ensureTab(spreadsheetId, saToken, tabName);
          tabTitles.add(tabName);
        }
      }
      const tabRangeMap: Record<string, string> = {
        [SHEET_NAMES.USERS]: 'A1:H',
        [SHEET_NAMES.SECTORS]: 'A1:H',
        [SHEET_NAMES.EMAIL_RECORDS]: 'A1:K',
        [SHEET_NAMES.ACTIVITY_LOGS]: 'A1:H',
        [SHEET_NAMES.SETTINGS]: 'A1:C',
        [SHEET_NAMES.DAILY_STATS]: 'A1:F',
      };
      const hasDaily = tabTitles.has(SHEET_NAMES.DAILY_STATS);
      const fetchTabs = hasDaily ? [...baseTabs, SHEET_NAMES.DAILY_STATS] : baseTabs;
      const ranges = fetchTabs
        .map((t) => `ranges=${encodeRange(t, tabRangeMap[t] || 'A1:K')}`)
        .join('&');
      const data = await sheetsFetch<{ valueRanges: Array<{ values?: string[][] }> }>(
        `${SHEETS_API_BASE}/${spreadsheetId}/values:batchGet?${ranges}`,
        saToken
      );

      const settings = parseSettings(data.valueRanges?.[4]?.values || []);
      const allowedViewers = getEmailListSet(settings.find((s) => s.key === 'SHEET_VIEWER_EMAILS')?.value);
      const canViewSheet = isAdmin || allowedViewers.has(caller.googleEmail);

      // Update lastLogin on non-silent load
      if (getParam(req.query?.touchLogin) === '1' && !callerCheck.isNewUser) {
        updateRow(spreadsheetId, saToken, SHEET_NAMES.USERS, caller.rowIndex, 'H', [
          caller.userId,
          caller.googleEmail,
          caller.displayName || identity.name,
          caller.role,
          caller.status,
          caller.createdAt,
          new Date().toISOString(),
          caller.addedBy,
        ]).catch(() => undefined);
      }

      const rawUrl =
        meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`;

      const rawUsers = parseUsers(data.valueRanges?.[0]?.values || []);
      const rawSectors = parseSectors(data.valueRanges?.[1]?.values || []);
      const rawRecords = parseEmailRecords(data.valueRanges?.[2]?.values || []);
      const rawLogs = parseActivityLogs(data.valueRanges?.[3]?.values || []).reverse();
      const rawDailyStats = hasDaily ? parseDailyStats(data.valueRanges?.[5]?.values || []) : [];

      const sectorsWithDefaults = await ensureDefaultB2BSectors(spreadsheetId, saToken, rawSectors);

      if (isAdmin) {
        res.status(200).json({
          success: true,
          status: 'OK',
          message: 'Synchronized.',
          data: {
            spreadsheetId: canViewSheet ? meta.spreadsheetId : 'PRIVATE',
            spreadsheetTitle: meta.properties?.title || 'TeamWorkspace.site Team Workspace',
            spreadsheetUrl: canViewSheet ? rawUrl : '',
            users: rawUsers,
            sectors: sectorsWithDefaults,
            records: rawRecords,
            logs: rawLogs,
            settings,
            dailyStats: rawDailyStats,
            lastSyncedAt: new Date().toISOString(),
          },
        });
        return;
      }

      // Strict per-workspace data isolation for standard users (and new sign-ins / reviewers)
      const workspaceMembers = await readWorkspaceMembers(spreadsheetId, saToken, caller.googleEmail);
      const visibleUsers = rawUsers.filter((u) => workspaceMembers.has(normalizeEmail(u.googleEmail)));
      const visibleSectors = sectorsWithDefaults.filter((s) => !isLegacyRestrictedSector(s));
      const visibleRecords = rawRecords.filter((r) =>
        workspaceMembers.has(normalizeEmail(r.createdByEmail))
      );
      const visibleLogs = rawLogs.filter((l) =>
        workspaceMembers.has(normalizeEmail(l.userEmail))
      );
      const visibleDailyStats = rawDailyStats.filter((d) =>
        workspaceMembers.has(normalizeEmail(d.workerEmail))
      );
      const visibleSettings = settings
        .filter((s) => s.key !== 'SHEET_VIEWER_EMAILS')
        .map((s) =>
          s.key === 'APP_NAME' ? { ...s, value: 'TeamWorkspace.site Team Workspace' } : s
        );

      res.status(200).json({
        success: true,
        status: 'OK',
        message: 'Synchronized.',
        data: {
          spreadsheetId: 'PRIVATE',
          spreadsheetTitle: 'TeamWorkspace.site Team Workspace',
          spreadsheetUrl: '',
          users: visibleUsers,
          sectors: visibleSectors,
          records: visibleRecords,
          logs: visibleLogs,
          settings: visibleSettings,
          dailyStats: visibleDailyStats,
          lastSyncedAt: new Date().toISOString(),
        },
      });
      return;
    }

    if (action === 'check') {
      const rawEmail = String(body.email ?? '').trim();
      const normEmail = normalizeEmail(rawEmail);
      const sectorId = String(body.sectorId ?? '').trim();
      const notes = String(body.notes ?? '').trim();
      if (!isValidEmail(normEmail)) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'Enter a valid email address.' });
        return;
      }
      const [sectors, records, workspaceMembers] = await Promise.all([
        readSectors(spreadsheetId, saToken),
        readRecords(spreadsheetId, saToken),
        isAdmin ? Promise.resolve(new Set<string>()) : readWorkspaceMembers(spreadsheetId, saToken, caller.googleEmail),
      ]);
      const sector = sectors.find((s) => s.sectorId === sectorId);
      if (!sector || sector.status !== 'ACTIVE' || (!isAdmin && isLegacyRestrictedSector(sector))) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'Selected department is missing or inactive.' });
        return;
      }
      const scopedRecords = isAdmin
        ? records
        : records.filter((r) => workspaceMembers.has(normalizeEmail(r.createdByEmail)));
      const existing = scopedRecords.find((r) => r.normalizedEmail === normEmail && r.sectorId === sector.sectorId);
      const now = new Date().toISOString();
      if (existing) {
        await incrementDailyStat(spreadsheetId, saToken, caller.googleEmail, caller.displayName || caller.googleEmail, 'DUPLICATE');
        res.status(200).json({
          success: true,
          status: 'DUPLICATE',
          message: 'This contact email is already assigned to this department.',
          data: {
            email: rawEmail,
            normalizedEmail: normEmail,
            sectorId: sector.sectorId,
            sectorName: sector.sectorName,
            notes,
            checkedAt: now,
            checkedBy: caller.displayName || caller.googleEmail,
            existingRecord: existing,
          },
        });
        return;
      }
      res.status(200).json({
        success: true,
        status: 'AVAILABLE',
        message: 'This contact email is not yet assigned in the selected department.',
        data: {
          email: rawEmail,
          normalizedEmail: normEmail,
          sectorId: sector.sectorId,
          sectorName: sector.sectorName,
          notes,
          checkedAt: now,
          checkedBy: caller.displayName || caller.googleEmail,
        },
      });
      return;
    }

    if (action === 'register') {
      const rawEmail = String(body.email ?? '').trim();
      const normEmail = normalizeEmail(rawEmail);
      const sectorId = String(body.sectorId ?? '').trim();
      const notes = String(body.notes ?? '').trim().slice(0, 500);
      if (!isValidEmail(normEmail)) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'Enter a valid email address.' });
        return;
      }
      const [sectors, records, workspaceMembers] = await Promise.all([
        readSectors(spreadsheetId, saToken),
        readRecords(spreadsheetId, saToken),
        isAdmin ? Promise.resolve(new Set<string>()) : readWorkspaceMembers(spreadsheetId, saToken, caller.googleEmail),
      ]);
      const sector = sectors.find((s) => s.sectorId === sectorId);
      if (!sector || sector.status !== 'ACTIVE' || (!isAdmin && isLegacyRestrictedSector(sector))) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'Selected department is missing or inactive.' });
        return;
      }
      const scopedRecords = isAdmin
        ? records
        : records.filter((r) => workspaceMembers.has(normalizeEmail(r.createdByEmail)));
      const dup = scopedRecords.find((r) => r.normalizedEmail === normEmail && r.sectorId === sector.sectorId);
      if (dup) {
        await incrementDailyStat(spreadsheetId, saToken, caller.googleEmail, caller.displayName || caller.googleEmail, 'DUPLICATE');
        res.status(200).json({
          success: true,
          status: 'DUPLICATE',
          message: 'Already assigned: this contact email is already saved in this department.',
          data: {
            email: rawEmail,
            normalizedEmail: normEmail,
            sectorId: sector.sectorId,
            sectorName: sector.sectorName,
            notes,
            checkedAt: new Date().toISOString(),
            checkedBy: caller.displayName || caller.googleEmail,
            existingRecord: dup,
          },
        });
        return;
      }
      const now = new Date().toISOString();
      const recordId = generateId('REC');
      const createdBy = caller.displayName || caller.googleEmail;
      await appendRow(spreadsheetId, saToken, SHEET_NAMES.EMAIL_RECORDS, [
        recordId,
        rawEmail,
        normEmail,
        sector.sectorId,
        sector.sectorName,
        notes,
        'ACTIVE',
        now,
        createdBy,
        caller.googleEmail,
        now,
      ]);
      await recordLog(spreadsheetId, saToken, {
        action: 'EMAIL_REGISTER',
        email: normEmail,
        sectorName: sector.sectorName,
        result: 'REGISTERED',
        userEmail: caller.googleEmail,
        details: `Registered record ${recordId}${notes ? ' with notes' : ''}.`,
      });
      await incrementDailyStat(spreadsheetId, saToken, caller.googleEmail, createdBy, 'NEW');
      res.status(200).json({
        success: true,
        status: 'OK',
        message: `${normEmail} has been assigned to ${sector.sectorName}.`,
        data: {
          rowIndex: records.length + 2,
          recordId,
          email: rawEmail,
          normalizedEmail: normEmail,
          sectorId: sector.sectorId,
          sectorName: sector.sectorName,
          notes,
          status: 'ACTIVE',
          createdAt: now,
          createdBy,
          createdByEmail: caller.googleEmail,
          updatedAt: now,
        },
      });
      return;
    }

    if (action === 'update-record') {
      const recordId = String(body.recordId ?? '').trim();
      const newStatus: RecordStatus = body.status === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE';
      const updatedNotes = body.notes !== undefined ? String(body.notes ?? '').trim().slice(0, 500) : undefined;
      if (newStatus === 'ACTIVE' && !isAdmin && updatedNotes === undefined) {
        res.status(403).json({ success: false, status: 'UNAUTHORIZED', message: 'Only administrators can restore archived records.' });
        return;
      }
      const [records, workspaceMembers] = await Promise.all([
        readRecords(spreadsheetId, saToken),
        isAdmin ? Promise.resolve(new Set<string>()) : readWorkspaceMembers(spreadsheetId, saToken, caller.googleEmail),
      ]);
      const target = records.find((r) => r.recordId === recordId);
      if (!target) {
        res.status(404).json({ success: false, status: 'ERROR', message: 'Record not found.' });
        return;
      }
      if (!isAdmin && !workspaceMembers.has(normalizeEmail(target.createdByEmail))) {
        res.status(403).json({ success: false, status: 'UNAUTHORIZED', message: 'You do not have permission to modify this record.' });
        return;
      }
      if (target.status === 'ARCHIVED' && newStatus === 'ACTIVE' && !isAdmin) {
        res.status(403).json({ success: false, status: 'UNAUTHORIZED', message: 'Only administrators can restore archived records.' });
        return;
      }
      const now = new Date().toISOString();
      const notesToSave = updatedNotes !== undefined ? updatedNotes : target.notes;
      await updateRow(spreadsheetId, saToken, SHEET_NAMES.EMAIL_RECORDS, target.rowIndex, 'K', [
        target.recordId,
        target.email,
        target.normalizedEmail,
        target.sectorId,
        target.sectorName,
        notesToSave,
        newStatus,
        target.createdAt,
        target.createdBy,
        target.createdByEmail,
        now,
      ]);
      await recordLog(spreadsheetId, saToken, {
        action: newStatus === 'ARCHIVED' ? 'EMAIL_ARCHIVE' : updatedNotes !== undefined ? 'EMAIL_UPDATE' : 'EMAIL_RESTORE',
        email: target.normalizedEmail,
        sectorName: target.sectorName,
        result: newStatus,
        userEmail: caller.googleEmail,
        details: `Updated record ${target.recordId} status to ${newStatus}.`,
      });
      res.status(200).json({
        success: true,
        status: 'OK',
        message: `Record ${target.recordId} updated to ${newStatus}.`,
        data: { ...target, status: newStatus, notes: notesToSave, updatedAt: now },
      });
      return;
    }

    // All actions below require ADMIN role
    if (!isAdmin) {
      res.status(403).json({
        success: false,
        status: 'UNAUTHORIZED',
        message: 'Administrator permission is required for this action.',
      });
      return;
    }

    if (action === 'delete-logs') {
      const ids = Array.isArray(body.logIds) ? body.logIds.map((x) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'No logs selected.' });
        return;
      }
      const idSet = new Set(ids);
      const raw = await sheetsFetch<{ values?: string[][] }>(
        `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(SHEET_NAMES.ACTIVITY_LOGS, 'A1:H')}`,
        saToken
      );
      const logs = parseActivityLogs(raw.values || []);
      const rows = logs.filter((l) => l.logId && idSet.has(l.logId)).map((l) => l.rowIndex);
      const deletedCount = await deleteRowsByIndices(spreadsheetId, saToken, SHEET_NAMES.ACTIVITY_LOGS, rows);
      await recordLog(spreadsheetId, saToken, {
        action: 'LOG_CLEANUP',
        result: 'DELETED',
        userEmail: caller.googleEmail,
        details: `Permanently deleted ${deletedCount} activity history log(s).`,
      });
      res.status(200).json({ success: true, status: 'OK', message: `Deleted ${deletedCount} activity log(s).`, data: { deletedCount } });
      return;
    }

    if (action === 'delete-records') {
      const ids = Array.isArray(body.recordIds) ? body.recordIds.map((x) => String(x).trim()).filter(Boolean) : [];
      if (ids.length === 0) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'No records selected.' });
        return;
      }
      const idSet = new Set(ids);
      const records = await readRecords(spreadsheetId, saToken);
      const rows = records.filter((r) => r.recordId && idSet.has(r.recordId)).map((r) => r.rowIndex);
      const deletedCount = await deleteRowsByIndices(spreadsheetId, saToken, SHEET_NAMES.EMAIL_RECORDS, rows);
      await recordLog(spreadsheetId, saToken, {
        action: 'EMAIL_DELETE',
        result: 'DELETED',
        userEmail: caller.googleEmail,
        details: `Permanently deleted ${deletedCount} email record(s).`,
      });
      res.status(200).json({ success: true, status: 'OK', message: `Deleted ${deletedCount} email record(s).`, data: { deletedCount } });
      return;
    }

    if (action === 'create-sector') {
      const sectorName = String(body.sectorName ?? '').trim();
      const description = String(body.description ?? '').trim().slice(0, 240);
      const norm = normalizeSectorName(sectorName);
      if (!sectorName || sectorName.length > 80) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'Enter a valid sector name.' });
        return;
      }
      const sectors = await readSectors(spreadsheetId, saToken);
      if (sectors.some((s) => s.normalizedSectorName === norm)) {
        res.status(200).json({ success: false, status: 'DUPLICATE', message: `Sector "${sectorName}" already exists.` });
        return;
      }
      const now = new Date().toISOString();
      const sectorId = generateId('SEC');
      await appendRow(spreadsheetId, saToken, SHEET_NAMES.SECTORS, [
        sectorId,
        sectorName,
        norm,
        description,
        'ACTIVE',
        now,
        caller.googleEmail,
        now,
      ]);
      await recordLog(spreadsheetId, saToken, {
        action: 'SECTOR_CREATE',
        sectorName,
        result: 'CREATED',
        userEmail: caller.googleEmail,
        details: `Created sector ${sectorId}.`,
      });
      res.status(200).json({ success: true, status: 'OK', message: `Sector "${sectorName}" created.` });
      return;
    }

    if (action === 'update-sector') {
      const sectorId = String(body.sectorId ?? '').trim();
      const sectorName = String(body.sectorName ?? '').trim();
      const description = String(body.description ?? '').trim().slice(0, 240);
      const status: SectorStatus = body.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
      const norm = normalizeSectorName(sectorName);
      const sectors = await readSectors(spreadsheetId, saToken);
      const target = sectors.find((s) => s.sectorId === sectorId);
      if (!target) {
        res.status(404).json({ success: false, status: 'ERROR', message: 'Sector not found.' });
        return;
      }
      if (sectors.some((s) => s.sectorId !== sectorId && s.normalizedSectorName === norm)) {
        res.status(200).json({ success: false, status: 'DUPLICATE', message: `Another sector named "${sectorName}" exists.` });
        return;
      }
      const now = new Date().toISOString();
      await updateRow(spreadsheetId, saToken, SHEET_NAMES.SECTORS, target.rowIndex, 'H', [
        target.sectorId,
        sectorName,
        norm,
        description,
        status,
        target.createdAt,
        target.createdBy,
        now,
      ]);
      await recordLog(spreadsheetId, saToken, {
        action: 'SECTOR_UPDATE',
        sectorName,
        result: status,
        userEmail: caller.googleEmail,
        details: `Updated sector ${sectorId} (status: ${status}).`,
      });
      res.status(200).json({ success: true, status: 'OK', message: `Sector "${sectorName}" updated.` });
      return;
    }

    if (action === 'create-user') {
      const email = normalizeEmail(body.googleEmail);
      const displayName = String(body.displayName ?? '').trim() || email.split('@')[0];
      const role: UserRole = body.role === 'ADMIN' ? 'ADMIN' : 'USER';
      const status: UserStatus = normalizeUserStatus(String(body.status ?? 'ACTIVE'));
      if (!isValidEmail(email)) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'Enter a valid Google email.' });
        return;
      }
      if (callerCheck.allUsers.some((u) => u.googleEmail === email)) {
        res.status(200).json({ success: false, status: 'DUPLICATE', message: `${email} is already listed.` });
        return;
      }
      const now = new Date().toISOString();
      await appendRow(spreadsheetId, saToken, SHEET_NAMES.USERS, [
        generateId('USR'),
        email,
        displayName,
        role,
        status,
        now,
        '',
        caller.googleEmail,
      ]);
      await recordLog(spreadsheetId, saToken, {
        action: 'USER_CREATE',
        email,
        result: `${role}/${status}`,
        userEmail: caller.googleEmail,
        details: `Added user ${email} as ${role} (${status}).`,
      });
      res.status(200).json({ success: true, status: 'OK', message: `Added ${email} as ${role}.` });
      return;
    }

    if (action === 'update-user') {
      const userId = String(body.userId ?? '').trim();
      const role: UserRole = body.role === 'ADMIN' ? 'ADMIN' : 'USER';
      const status: UserStatus = normalizeUserStatus(String(body.status ?? 'ACTIVE'));
      const target = callerCheck.allUsers.find((u) => u.userId === userId);
      if (!target) {
        res.status(404).json({ success: false, status: 'ERROR', message: 'User not found.' });
        return;
      }
      const isCurrentlyActiveAdmin = target.role === 'ADMIN' && target.status === 'ACTIVE';
      const willRemainActiveAdmin = role === 'ADMIN' && status === 'ACTIVE';
      if (isCurrentlyActiveAdmin && !willRemainActiveAdmin) {
        const count = callerCheck.allUsers.filter((u) => u.role === 'ADMIN' && u.status === 'ACTIVE').length;
        if (count <= 1) {
          res.status(400).json({ success: false, status: 'ERROR', message: 'Cannot deactivate or demote the last active administrator.' });
          return;
        }
      }
      await updateRow(spreadsheetId, saToken, SHEET_NAMES.USERS, target.rowIndex, 'H', [
        target.userId,
        target.googleEmail,
        target.displayName,
        role,
        status,
        target.createdAt,
        target.lastLogin,
        target.addedBy,
      ]);
      await recordLog(spreadsheetId, saToken, {
        action: 'USER_STATUS_CHANGE',
        email: target.googleEmail,
        result: `${role}/${status}`,
        userEmail: caller.googleEmail,
        details: `Updated ${target.googleEmail} to ${role}/${status}.`,
      });
      res.status(200).json({ success: true, status: 'OK', message: `Updated ${target.googleEmail} (${role} · ${status}).` });
      return;
    }

    if (action === 'update-setting') {
      const key = String(body.key ?? '').trim();
      const value = String(body.value ?? '');
      const desc = String(body.defaultDescription ?? 'Application setting.');
      if (!key) {
        res.status(400).json({ success: false, status: 'ERROR', message: 'Setting key is required.' });
        return;
      }
      const saved = await upsertSetting(spreadsheetId, saToken, key, value, desc);
      await recordLog(spreadsheetId, saToken, {
        action: 'SETTINGS_UPDATE',
        result: 'UPDATED',
        userEmail: caller.googleEmail,
        details: `Updated setting ${key}.`,
      });
      res.status(200).json({ success: true, status: 'OK', message: `Saved setting ${key}.`, data: saved });
      return;
    }

    if (action === 'repair-schema') {
      for (const tabName of Object.values(SHEET_NAMES)) {
        await ensureTab(spreadsheetId, saToken, tabName);
      }
      res.status(200).json({ success: true, status: 'OK', message: 'All required worksheets are verified.' });
      return;
    }
  } catch (err) {
    res.status(500).json({
      success: false,
      status: 'ERROR',
      message: err instanceof Error ? err.message : 'Unable to complete database request.',
    });
  }
}
