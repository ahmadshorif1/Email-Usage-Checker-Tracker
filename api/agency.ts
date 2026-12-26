// Vercel Serverless Function — Business/Agency features backend.
// Handles Team_Members (seat inheritance for Business plans) and Support_Tickets in private Google Sheets.
import { createPublicKey, createSign, randomBytes, verify } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const DEFAULT_PROJECT_ID = 'email-usage-checker---tracker';
const DEFAULT_SPREADSHEET_ID = '1D0k9QmJIEthteXby0loXJgkJFWSBxCD2ViCoo227mAU';

const TAB_USERS = 'Users';
const TAB_SUBSCRIPTIONS = 'Subscriptions';
const TAB_TEAM_MEMBERS = 'Team_Members';
const TAB_SUPPORT_TICKETS = 'Support_Tickets';
const TAB_WORK_SESSIONS = 'Work_Sessions';

const TEAM_HEADERS = ['Member_ID', 'Owner_Email', 'Member_Email', 'Note', 'Added_At', 'Status'];
const TICKET_HEADERS = [
  'Ticket_ID',
  'User_Email',
  'Plan_ID',
  'Priority',
  'Subject',
  'Message',
  'Status',
  'Admin_Reply',
  'Created_At',
  'Updated_At',
];
const SESSION_HEADERS = [
  'Session_ID',
  'User_Email',
  'Date',
  'Start_At',
  'Last_Active_At',
  'Duration_Minutes',
  'Actions_Count',
];

const SESSION_IDLE_GAP_MS = 30 * 60 * 1000; // 30-min idle gap splits into a new shift
const MAX_BODY_BYTES = 256 * 1024;
const VALID_TICKET_STATUSES = new Set(['OPEN', 'IN_PROGRESS', 'RESOLVED']);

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

interface TeamMemberRow {
  rowIndex: number;
  memberId: string;
  ownerEmail: string;
  memberEmail: string;
  note: string;
  addedAt: string;
  status: 'ACTIVE' | 'REMOVED';
}

interface TicketRow {
  rowIndex: number;
  ticketId: string;
  userEmail: string;
  planId: string;
  priority: 'HIGH' | 'NORMAL';
  subject: string;
  message: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
  adminReply: string;
  createdAt: string;
  updatedAt: string;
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
  return raw.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw);
}

function sanitizeCell(value: unknown): string {
  const str = String(value ?? '');
  if (!str) return '';
  const c = str.charAt(0);
  if (c === '=' || c === '+' || c === '-' || c === '@' || c === '\t' || c === '\r') {
    return `'${str}`;
  }
  return str;
}

function generateId(prefix: string): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = randomBytes(4).toString('hex').toUpperCase();
  return `${prefix}-${ts}-${rnd}`;
}

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function encodeRange(sheetName: string, a1: string): string {
  return encodeURIComponent(`'${sheetName.replace(/'/g, "''")}'!${a1}`);
}

function getEmailListSet(raw: string | undefined): Set<string> {
  return new Set(
    String(raw ?? '')
      .split(',')
      .map((s) => normalizeEmail(s))
      .filter(Boolean)
  );
}

function isBusinessPlanId(planRaw: string): boolean {
  return String(planRaw || '').trim().toUpperCase().startsWith('BUSINESS_');
}

function getSeatLimitForPlan(planId: string, isAdmin: boolean): number {
  if (isAdmin) return 999;
  const p = String(planId || '').trim().toUpperCase();
  if (p === 'BUSINESS_YEARLY') return 10;
  if (p.startsWith('BUSINESS_')) return 5;
  return 0;
}

async function readJsonBody(req: ReqLike): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    try {
      const p = JSON.parse(req.body);
      return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  await new Promise<void>((resolve, reject) => {
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request payload too large.'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => resolve());
    req.on('error', (err) => reject(err));
  });
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const p = JSON.parse(text);
    return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function getFirebaseJwks(): Promise<JwkKey[]> {
  if (cachedJwks && Date.now() < cachedJwks.expiresAt) return cachedJwks.keys;
  const res = await fetch(FIREBASE_JWK_URL);
  if (!res.ok) throw new Error('Failed to fetch Firebase public keys.');
  const json = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(json.keys) ? json.keys : [];
  cachedJwks = { keys, expiresAt: Date.now() + 60 * 60 * 1000 };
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
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported token algorithm.');
  const keys = await getFirebaseJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Token signing key not recognized.');
  const publicKey = createPublicKey({
    key: { kty: jwk.kty, n: jwk.n, e: jwk.e },
    format: 'jwk',
  });
  const validSig = verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    publicKey,
    base64UrlDecode(sigB64)
  );
  if (!validSig) throw new Error('Invalid token signature.');
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    exp?: number;
    iat?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) throw new Error('Invalid token audience.');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Invalid token issuer.');
  }
  if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Authentication session expired. Please sign in again.');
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
  if (cachedSaToken && Date.now() < cachedSaToken.expiresAt) return cachedSaToken.token;
  const creds = getServiceAccountCreds();
  if (!creds) throw new Error('Service account credentials are not configured.');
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
  const assertion = `${header}.${claim}.${base64UrlEncode(signer.sign(creds.privateKey))}`;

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
    throw new Error(tokenData.error_description || tokenData.error || 'Unable to authenticate service account.');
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
    throw new Error(json?.error?.message || `Google Sheets error (${res.status}).`);
  }
  return json as T;
}

async function ensureAgencyTabs(spreadsheetId: string, token: string): Promise<void> {
  const meta = await sheetsFetch<{ sheets: Array<{ properties: { title: string } }> }>(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=sheets.properties.title`,
    token
  );
  const titles = new Set(meta.sheets.map((s) => s.properties.title));
  const missing: Array<{ name: string; headers: string[] }> = [];
  if (!titles.has(TAB_TEAM_MEMBERS)) missing.push({ name: TAB_TEAM_MEMBERS, headers: TEAM_HEADERS });
  if (!titles.has(TAB_SUPPORT_TICKETS)) missing.push({ name: TAB_SUPPORT_TICKETS, headers: TICKET_HEADERS });
  if (!titles.has(TAB_WORK_SESSIONS)) missing.push({ name: TAB_WORK_SESSIONS, headers: SESSION_HEADERS });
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
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(sheetName, 'A:J')}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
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
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(sheetName, `A${rowIndex}:${endCol}${rowIndex}`)}?valueInputOption=RAW`,
    token,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [values.map((c) => sanitizeCell(c))] }),
    }
  );
}

async function isCallerAdminInSheet(spreadsheetId: string, token: string, email: string): Promise<boolean> {
  if (getEmailListSet(process.env.CUSTOM_INBOX_ADMIN_EMAILS).has(email)) return true;
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_USERS, 'A1:E2000')}`,
    token
  );
  for (const r of (res.values || []).slice(1)) {
    if (
      normalizeEmail(r[1]) === email &&
      String(r[3] ?? '').trim().toUpperCase() === 'ADMIN' &&
      String(r[4] ?? '').trim().toUpperCase() === 'ACTIVE'
    ) {
      return true;
    }
  }
  return false;
}

async function readActiveBusinessSubs(
  spreadsheetId: string,
  token: string
): Promise<Map<string, { planId: string; expiresAt: string }>> {
  const map = new Map<string, { planId: string; expiresAt: string }>();
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_SUBSCRIPTIONS, 'A1:I')}`,
    token
  );
  const nowMs = Date.now();
  for (const r of (res.values || []).slice(1)) {
    const email = normalizeEmail(r[0]);
    const planId = String(r[1] ?? '').trim().toUpperCase();
    const status = String(r[2] ?? '').trim().toUpperCase();
    const expiresAt = String(r[7] ?? '').trim();
    const expMs = new Date(expiresAt).getTime();
    if (email && isBusinessPlanId(planId) && status === 'ACTIVE' && Number.isFinite(expMs) && expMs > nowMs) {
      map.set(email, { planId, expiresAt });
    }
  }
  return map;
}

async function readTeamMembers(spreadsheetId: string, token: string): Promise<TeamMemberRow[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_TEAM_MEMBERS, 'A1:F')}`,
    token
  );
  return (res.values || [])
    .slice(1)
    .map((r, i) => ({
      rowIndex: i + 2,
      memberId: String(r[0] ?? '').trim(),
      ownerEmail: normalizeEmail(r[1]),
      memberEmail: normalizeEmail(r[2]),
      note: String(r[3] ?? '').trim(),
      addedAt: String(r[4] ?? '').trim(),
      status: (String(r[5] ?? 'ACTIVE').trim().toUpperCase() === 'REMOVED' ? 'REMOVED' : 'ACTIVE') as
        | 'ACTIVE'
        | 'REMOVED',
    }))
    .filter((m) => m.memberId && m.ownerEmail && m.memberEmail);
}

async function readSupportTickets(spreadsheetId: string, token: string): Promise<TicketRow[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_SUPPORT_TICKETS, 'A1:J')}`,
    token
  );
  return (res.values || [])
    .slice(1)
    .map((r, i) => {
      const statusRaw = String(r[6] ?? 'OPEN').trim().toUpperCase();
      const status: TicketRow['status'] =
        statusRaw === 'IN_PROGRESS' || statusRaw === 'RESOLVED' ? statusRaw : 'OPEN';
      const priority: TicketRow['priority'] =
        String(r[3] ?? 'NORMAL').trim().toUpperCase() === 'HIGH' ? 'HIGH' : 'NORMAL';
      return {
        rowIndex: i + 2,
        ticketId: String(r[0] ?? '').trim(),
        userEmail: normalizeEmail(r[1]),
        planId: String(r[2] ?? 'FREE').trim().toUpperCase(),
        priority,
        subject: String(r[4] ?? '').trim(),
        message: String(r[5] ?? '').trim(),
        status,
        adminReply: String(r[7] ?? '').trim(),
        createdAt: String(r[8] ?? '').trim(),
        updatedAt: String(r[9] ?? '').trim(),
      };
    })
    .filter((t) => t.ticketId && t.userEmail);
}

interface WorkSessionRow {
  rowIndex: number;
  sessionId: string;
  userEmail: string;
  date: string;
  startAt: string;
  lastActiveAt: string;
  durationMinutes: number;
  actionsCount: number;
}

async function readWorkSessions(spreadsheetId: string, token: string): Promise<WorkSessionRow[]> {
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${encodeRange(TAB_WORK_SESSIONS, 'A1:G')}`,
    token
  );
  return (res.values || [])
    .slice(1)
    .map((r, i) => ({
      rowIndex: i + 2,
      sessionId: String(r[0] ?? '').trim(),
      userEmail: normalizeEmail(r[1]),
      date: String(r[2] ?? '').trim(),
      startAt: String(r[3] ?? '').trim(),
      lastActiveAt: String(r[4] ?? '').trim(),
      durationMinutes: Math.max(0, Math.round(Number(r[5] ?? 0) || 0)),
      actionsCount: Math.max(0, Math.round(Number(r[6] ?? 1) || 1)),
    }))
    .filter((s) => s.sessionId && s.userEmail && s.startAt);
}

const ALLOWED_ACTIONS = new Set([
  'team-status',
  'team-add',
  'team-remove',
  'support-list',
  'support-create',
  'support-reply',
  'session-ping',
  'team-tracking',
]);

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Cache-Control', 'no-store');
  const action = getParam(req.query?.action).trim();
  if (!ALLOWED_ACTIONS.has(action)) {
    res.status(400).json({ error: 'Invalid agency action.' });
    return;
  }

  if (!getServiceAccountCreds()) {
    res.status(503).json({ error: 'Server database credentials are not configured yet.' });
    return;
  }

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

  const spreadsheetId = (process.env.GOOGLE_SPREADSHEET_ID || DEFAULT_SPREADSHEET_ID).trim();

  try {
    const saToken = await getServiceAccountAccessToken();
    await ensureAgencyTabs(spreadsheetId, saToken);
    const [isAdmin, bizSubs, teamRows] = await Promise.all([
      isCallerAdminInSheet(spreadsheetId, saToken, identity.email),
      readActiveBusinessSubs(spreadsheetId, saToken),
      readTeamMembers(spreadsheetId, saToken),
    ]);

    const activeTeamRows = teamRows.filter((m) => m.status === 'ACTIVE');
    const ownBiz = bizSubs.get(identity.email);
    const inheritedMembership = !ownBiz
      ? activeTeamRows.find((m) => m.memberEmail === identity.email && bizSubs.has(m.ownerEmail))
      : undefined;
    const inheritedBiz = inheritedMembership ? bizSubs.get(inheritedMembership.ownerEmail) : undefined;

    const isOwner = Boolean(isAdmin || ownBiz);
    const isTeamMember = Boolean(!isAdmin && !ownBiz && inheritedMembership && inheritedBiz);
    const effectiveOwnerEmail = isAdmin
      ? identity.email
      : ownBiz
        ? identity.email
        : inheritedMembership?.ownerEmail || '';
    const effectivePlanId = isAdmin ? 'ADMIN' : ownBiz?.planId || inheritedBiz?.planId || 'FREE';
    const hasBusinessAccess = Boolean(isAdmin || ownBiz || inheritedBiz);

    if (action === 'team-status') {
      const seatLimit = getSeatLimitForPlan(effectivePlanId, isAdmin);
      const visibleMembers = isAdmin
        ? activeTeamRows
        : effectiveOwnerEmail
          ? activeTeamRows.filter((m) => m.ownerEmail === effectiveOwnerEmail)
          : [];
      res.status(200).json({
        hasBusinessAccess,
        isAdmin,
        isOwner,
        isTeamMember,
        ownerEmail: effectiveOwnerEmail,
        planId: effectivePlanId,
        seatLimit,
        seatsUsed: visibleMembers.length,
        members: visibleMembers.map(({ rowIndex: _r, ...rest }) => rest),
      });
      return;
    }

    if (action === 'team-add') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!isOwner) {
        res.status(403).json({
          error: 'An active Business / Agency plan is required to invite team members.',
        });
        return;
      }
      const body = await readJsonBody(req);
      const memberEmail = normalizeEmail(body.memberEmail);
      const note = String(body.note || '').trim().slice(0, 120);
      if (!isValidEmail(memberEmail)) {
        res.status(400).json({ error: 'Enter a valid Gmail / email address.' });
        return;
      }
      if (memberEmail === identity.email && !isAdmin) {
        res.status(400).json({ error: 'You are already the owner of this team.' });
        return;
      }
      const alreadyActive = activeTeamRows.find((m) => m.memberEmail === memberEmail);
      if (alreadyActive) {
        res.status(409).json({
          error:
            alreadyActive.ownerEmail === identity.email
              ? 'This email is already in your team.'
              : 'This email is already assigned to another active team.',
        });
        return;
      }
      const seatLimit = getSeatLimitForPlan(effectivePlanId, isAdmin);
      const myCount = activeTeamRows.filter((m) => m.ownerEmail === identity.email).length;
      if (!isAdmin && myCount >= seatLimit) {
        res.status(400).json({
          error: `Seat limit reached (${seatLimit} members). Upgrade to Business Yearly for 10 seats.`,
        });
        return;
      }
      const now = new Date().toISOString();
      const memberId = generateId('TM');
      await appendRow(spreadsheetId, saToken, TAB_TEAM_MEMBERS, [
        memberId,
        identity.email,
        memberEmail,
        note,
        now,
        'ACTIVE',
      ]);
      res.status(200).json({
        ok: true,
        message: `${memberEmail} added to your team with Business/Pro access.`,
      });
      return;
    }

    if (action === 'team-remove') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const body = await readJsonBody(req);
      const memberEmail = normalizeEmail(body.memberEmail);
      const ownerParam = normalizeEmail(body.ownerEmail);
      const target = activeTeamRows.find(
        (m) =>
          m.memberEmail === memberEmail &&
          (isAdmin ? !ownerParam || m.ownerEmail === ownerParam : m.ownerEmail === identity.email)
      );
      if (!target) {
        res.status(404).json({ error: 'Active team member not found or access denied.' });
        return;
      }
      await updateRow(spreadsheetId, saToken, TAB_TEAM_MEMBERS, target.rowIndex, 'F', [
        target.memberId,
        target.ownerEmail,
        target.memberEmail,
        target.note,
        target.addedAt,
        'REMOVED',
      ]);
      res.status(200).json({
        ok: true,
        message: `${memberEmail} removed from the team.`,
      });
      return;
    }

    if (action === 'support-list') {
      const tickets = await readSupportTickets(spreadsheetId, saToken);
      const visible = (isAdmin ? tickets : tickets.filter((t) => t.userEmail === identity.email))
        .slice()
        .reverse()
        .slice(0, 100)
        .map(({ rowIndex: _r, ...rest }) => rest);
      res.status(200).json({
        hasPriorityAccess: hasBusinessAccess,
        isAdmin,
        planId: effectivePlanId,
        tickets: visible,
      });
      return;
    }

    if (action === 'support-create') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!hasBusinessAccess) {
        res.status(403).json({
          error: 'In-app Priority Support tickets require an active Business / Agency plan.',
        });
        return;
      }
      const body = await readJsonBody(req);
      const subject = String(body.subject || '').trim();
      const message = String(body.message || '').trim();
      if (subject.length < 3 || subject.length > 140) {
        res.status(400).json({ error: 'Subject must be between 3 and 140 characters.' });
        return;
      }
      if (message.length < 5 || message.length > 2000) {
        res.status(400).json({ error: 'Message must be between 5 and 2000 characters.' });
        return;
      }
      const now = new Date().toISOString();
      await appendRow(spreadsheetId, saToken, TAB_SUPPORT_TICKETS, [
        generateId('TKT'),
        identity.email,
        effectivePlanId,
        'HIGH',
        subject,
        message,
        'OPEN',
        '',
        now,
        now,
      ]);
      res.status(200).json({
        ok: true,
        message: 'Priority support ticket submitted. An administrator will respond shortly.',
      });
      return;
    }

    if (action === 'support-reply') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!isAdmin) {
        res.status(403).json({ error: 'Administrator access required.' });
        return;
      }
      const body = await readJsonBody(req);
      const ticketId = String(body.ticketId || '').trim();
      const statusRaw = String(body.status || '').trim().toUpperCase();
      const adminReply = String(body.adminReply ?? '').trim().slice(0, 2000);
      if (!ticketId) {
        res.status(400).json({ error: 'Ticket ID is required.' });
        return;
      }
      const tickets = await readSupportTickets(spreadsheetId, saToken);
      const target = tickets.find((t) => t.ticketId === ticketId);
      if (!target) {
        res.status(404).json({ error: 'Support ticket not found.' });
        return;
      }
      const nextStatus = VALID_TICKET_STATUSES.has(statusRaw) ? statusRaw : target.status;
      const now = new Date().toISOString();
      await updateRow(spreadsheetId, saToken, TAB_SUPPORT_TICKETS, target.rowIndex, 'J', [
        target.ticketId,
        target.userEmail,
        target.planId,
        target.priority,
        target.subject,
        target.message,
        nextStatus,
        adminReply,
        target.createdAt,
        now,
      ]);
      res.status(200).json({
        ok: true,
        message: `Ticket ${target.ticketId} updated to ${nextStatus}.`,
      });
      return;
    }

    if (action === 'session-ping') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const todayStr = nowIso.slice(0, 10);
      const sessions = await readWorkSessions(spreadsheetId, saToken);
      const latestForUser = sessions
        .slice()
        .reverse()
        .find((s) => s.userEmail === identity.email && s.date === todayStr);

      if (latestForUser) {
        const lastMs = new Date(latestForUser.lastActiveAt || latestForUser.startAt).getTime();
        const startMs = new Date(latestForUser.startAt).getTime();
        if (Number.isFinite(lastMs) && nowMs >= lastMs && nowMs - lastMs <= SESSION_IDLE_GAP_MS) {
          const durationMinutes = Number.isFinite(startMs)
            ? Math.max(1, Math.round((nowMs - startMs) / 60000))
            : latestForUser.durationMinutes + 1;
          await updateRow(spreadsheetId, saToken, TAB_WORK_SESSIONS, latestForUser.rowIndex, 'G', [
            latestForUser.sessionId,
            latestForUser.userEmail,
            latestForUser.date,
            latestForUser.startAt,
            nowIso,
            String(durationMinutes),
            String(latestForUser.actionsCount + 1),
          ]);
          res.status(200).json({ ok: true, sessionId: latestForUser.sessionId, durationMinutes });
          return;
        }
      }

      const sessionId = generateId('SES');
      await appendRow(spreadsheetId, saToken, TAB_WORK_SESSIONS, [
        sessionId,
        identity.email,
        todayStr,
        nowIso,
        nowIso,
        '1',
        '1',
      ]);
      res.status(200).json({ ok: true, sessionId, durationMinutes: 1 });
      return;
    }

    if (action === 'team-tracking') {
      if (!hasBusinessAccess) {
        res.status(200).json({
          hasBusinessAccess: false,
          isAdmin: false,
          isOwner: false,
          sessions: [],
        });
        return;
      }
      const sessions = await readWorkSessions(spreadsheetId, saToken);
      const allowedEmails = new Set<string>();
      if (!isAdmin) {
        allowedEmails.add(identity.email);
        if (isOwner) {
          for (const m of activeTeamRows) {
            if (m.ownerEmail === identity.email) allowedEmails.add(m.memberEmail);
          }
        }
      }
      const filtered = (isAdmin ? sessions : sessions.filter((s) => allowedEmails.has(s.userEmail)))
        .slice()
        .reverse()
        .slice(0, 300)
        .map(({ rowIndex: _r, ...rest }) => rest);

      res.status(200).json({
        hasBusinessAccess: true,
        isAdmin,
        isOwner,
        sessions: filtered,
      });
      return;
    }
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Agency service error.' });
  }
}
