// Vercel Serverless Function proxy for @newmail.store Cloudflare Email Worker + D1.
// Keeps CUSTOM_INBOX_WORKER_URL and CUSTOM_INBOX_API_KEY strictly on the server.
import { createPublicKey, createSign, verify } from 'node:crypto';

const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DEFAULT_PROJECT_ID = 'email-usage-checker---tracker';
const DEFAULT_SPREADSHEET_ID = '1D0k9QmJIEthteXby0loXJgkJFWSBxCD2ViCoo227mAU';
const DEFAULT_DOMAIN = 'newmail.store';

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
  alg?: string;
  use?: string;
}

let cachedJwks: { keys: JwkKey[]; expiresAt: number } | null = null;

function getParam(val: string | string[] | undefined): string {
  return Array.isArray(val) ? String(val[0] ?? '') : String(val ?? '');
}

function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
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

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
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

function getSafeWorkerBaseUrl(): string | null {
  const raw = (process.env.CUSTOM_INBOX_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || isDisallowedHost(parsed.hostname)) {
      return null;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function getFirebaseJwks(): Promise<JwkKey[]> {
  if (cachedJwks && Date.now() < cachedJwks.expiresAt) {
    return cachedJwks.keys;
  }
  const res = await fetch(FIREBASE_JWK_URL);
  if (!res.ok) {
    throw new Error('Unable to load Google signing certificates.');
  }
  const data = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
  const ttlMs = maxAgeMatch ? Math.max(60, Math.min(3600, Number(maxAgeMatch[1]))) * 1000 : 1800_000;
  cachedJwks = { keys, expiresAt: Date.now() + ttlMs };
  return keys;
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<{ email: string; uid: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid authentication token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported authentication token algorithm.');
  }

  const keys = await getFirebaseJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new Error('Signing key not found for token.');
  }

  const publicKey = createPublicKey({
    key: {
      kty: jwk.kty,
      n: jwk.n,
      e: jwk.e,
    },
    format: 'jwk',
  });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = base64UrlDecode(sigB64);
  const valid = verify('RSA-SHA256', signingInput, publicKey, signature);
  if (!valid) {
    throw new Error('Authentication token signature verification failed.');
  }

  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Token subject missing.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Authentication token expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issued-at timestamp invalid.');
  }
  const email = normalizeEmail(payload.email);
  if (!email || payload.email_verified !== true) {
    throw new Error('A verified Google email account is required.');
  }

  return { email, uid: payload.sub };
}

function getAdminSet(): Set<string> {
  const raw = process.env.CUSTOM_INBOX_ADMIN_EMAILS || '';
  return new Set(
    raw
      .split(',')
      .map((item) => normalizeEmail(item))
      .filter(Boolean)
  );
}

function getFreeMailboxLimit(): number {
  const n = Math.round(Number(process.env.FREE_MAILBOX_LIMIT));
  if (!Number.isFinite(n) || n < 1 || n > 1000) return 5;
  return n;
}

function getDailyMailboxLimit(tier: 'FREE' | 'PRO' | 'BUSINESS'): number {
  const parseCap = (raw: string | undefined, fallback: number, max: number) => {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < 1 || n > max) return fallback;
    return n;
  };
  if (tier === 'BUSINESS') {
    return parseCap(process.env.BUSINESS_DAILY_MAILBOX_LIMIT, 150, 2000);
  }
  if (tier === 'PRO') {
    return parseCap(process.env.PRO_DAILY_MAILBOX_LIMIT, 50, 1000);
  }
  return parseCap(process.env.FREE_DAILY_MAILBOX_LIMIT, 5, 100);
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let cachedSaToken: { token: string; expiresAt: number } | null = null;

async function getPlanTierForEmail(email: string): Promise<'FREE' | 'PRO' | 'BUSINESS'> {
  const saEmail = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const rawKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || '';
  if (!saEmail || !rawKey) return 'FREE';
  const privateKey = rawKey.replace(/^"|"$/g, '').replace(/\\n/g, '\n');
  if (!privateKey.includes('BEGIN PRIVATE KEY')) return 'FREE';

  try {
    let token: string;
    if (cachedSaToken && Date.now() < cachedSaToken.expiresAt) {
      token = cachedSaToken.token;
    } else {
      const nowSec = Math.floor(Date.now() / 1000);
      const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
      const claim = base64UrlEncode(
        JSON.stringify({
          iss: saEmail,
          scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
          aud: GOOGLE_TOKEN_URL,
          iat: nowSec,
          exp: nowSec + 3600,
        })
      );
      const signer = createSign('RSA-SHA256');
      signer.update(`${header}.${claim}`);
      const assertion = `${header}.${claim}.${base64UrlEncode(signer.sign(privateKey))}`;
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
      };
      if (!tokenRes.ok || !tokenData.access_token) return 'FREE';
      const ttlSec = Math.max(300, (tokenData.expires_in || 3600) - 300);
      cachedSaToken = { token: tokenData.access_token, expiresAt: Date.now() + ttlSec * 1000 };
      token = tokenData.access_token;
    }

    const spreadsheetId = (process.env.GOOGLE_SPREADSHEET_ID || DEFAULT_SPREADSHEET_ID).trim();
    const range = encodeURIComponent("'Subscriptions'!A1:I");
    const res = await fetch(`${SHEETS_API_BASE}/${spreadsheetId}/values/${range}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return 'FREE';
    const data = (await res.json().catch(() => ({}))) as { values?: string[][] };
    const rows = (data.values || []).slice(1);
    const nowMs = Date.now();
    const activeBizOwners = new Set<string>();
    let bestTier: 'FREE' | 'PRO' | 'BUSINESS' = 'FREE';
    for (const r of rows) {
      const rowEmail = normalizeEmail(r[0]);
      const plan = String(r[1] ?? '').trim().toUpperCase();
      const status = String(r[2] ?? '').trim().toUpperCase();
      const expMs = new Date(String(r[7] ?? '').trim()).getTime();
      const isActive = status === 'ACTIVE' && Number.isFinite(expMs) && expMs > nowMs;
      if (isActive && plan.startsWith('BUSINESS_')) {
        activeBizOwners.add(rowEmail);
      }
      if (rowEmail === email && isActive) {
        if (plan.startsWith('BUSINESS_')) {
          return 'BUSINESS';
        }
        if (plan === 'PRO' || plan.startsWith('PRO_')) {
          bestTier = 'PRO';
        }
      }
    }
    if (activeBizOwners.size > 0) {
      const teamRange = encodeURIComponent("'Team_Members'!A1:F");
      const teamRes = await fetch(`${SHEETS_API_BASE}/${spreadsheetId}/values/${teamRange}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (teamRes.ok) {
        const teamData = (await teamRes.json().catch(() => ({}))) as { values?: string[][] };
        for (const tr of (teamData.values || []).slice(1)) {
          const ownerEmail = normalizeEmail(tr[1]);
          const memberEmail = normalizeEmail(tr[2]);
          const memberStatus = String(tr[5] ?? 'ACTIVE').trim().toUpperCase();
          if (memberEmail === email && memberStatus === 'ACTIVE' && activeBizOwners.has(ownerEmail)) {
            return 'BUSINESS';
          }
        }
      }
    }
    return bestTier;
  } catch {
    return 'FREE';
  }
}

function normalizePrefix(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/@.*$/, '')
    .replace(/[^a-z0-9._-]/g, '');
}

const DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function normalizeDomain(raw: unknown): string {
  const cleaned = String(raw ?? '').trim().toLowerCase().replace(/^@+/, '');
  return DOMAIN_REGEX.test(cleaned) ? cleaned : '';
}

function getConfiguredDomains(): { primaryDomain: string; allowedDomains: string[] } {
  const primaryDomain = normalizeDomain(process.env.CUSTOM_INBOX_DOMAIN) || DEFAULT_DOMAIN;
  const seen = new Set<string>([primaryDomain]);
  const extraRaw = String(process.env.CUSTOM_INBOX_DOMAINS || '');
  for (const part of extraRaw.split(',')) {
    const d = normalizeDomain(part);
    if (d) seen.add(d);
  }
  return { primaryDomain, allowedDomains: Array.from(seen) };
}

function isAllowedAddress(address: string, allowedDomains: string[]): boolean {
  const parts = address.split('@');
  if (parts.length !== 2) return false;
  const [local, dom] = parts;
  return local.length > 0 && allowedDomains.includes(dom);
}

function makeRandomPrefix(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = 'mail-';
  for (let i = 0; i < 6; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function makeSequentialPrefix(
  baseRaw: string,
  targetDomain: string,
  existingAddresses: string[]
): string {
  const base = (baseRaw || 'box').replace(/\d+$/, '').slice(0, 38) || 'box';
  const usedNums = new Set<number>();
  const lowerDomain = targetDomain.toLowerCase();
  const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`^${escapedBase}(\\d+)$`, 'i');
  for (const addr of existingAddresses) {
    const [local, dom] = normalizeEmail(addr).split('@');
    if (dom !== lowerDomain || !local) continue;
    const m = matcher.exec(local);
    if (m && m[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > 0) usedNums.add(n);
    }
  }
  let next = 1;
  while (usedNums.has(next) && next < 100000) next += 1;
  const padWidth = next < 100 ? 2 : String(next).length;
  return `${base}${String(next).padStart(padWidth, '0')}`;
}

const ALLOWED_ACTIONS = new Set([
  'mailboxes',
  'create-mailbox',
  'update-mailbox',
  'delete-mailbox',
  'favorite',
  'messages',
]);

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Cache-Control', 'no-store');

  const action = getParam(req.query?.action).trim();
  if (!ALLOWED_ACTIONS.has(action)) {
    res.status(400).json({ error: 'Invalid custom-mail action.' });
    return;
  }

  const workerBase = getSafeWorkerBaseUrl();
  const workerKey = (process.env.CUSTOM_INBOX_API_KEY || '').trim();
  if (!workerBase || !workerKey) {
    res.status(503).json({
      code: 'NOT_CONFIGURED',
      error:
        'Custom domain inbox is not configured on the server yet. Add CUSTOM_INBOX_WORKER_URL and CUSTOM_INBOX_API_KEY in Vercel Environment Variables.',
    });
    return;
  }

  const authHeader = getParam(req.headers?.authorization);
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!idToken) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || DEFAULT_PROJECT_ID).trim();
  const { primaryDomain: domain, allowedDomains } = getConfiguredDomains();

  let actorEmail: string;
  try {
    const verified = await verifyFirebaseIdToken(idToken, projectId);
    actorEmail = verified.email;
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Invalid authentication session.',
    });
    return;
  }

  const isAdmin = getAdminSet().has(actorEmail);
  const rawTier = isAdmin ? 'BUSINESS' : await getPlanTierForEmail(actorEmail);
  const isPro = isAdmin || rawTier === 'PRO' || rawTier === 'BUSINESS';
  const freeMailboxLimit = getFreeMailboxLimit();
  const dailyMailboxLimit = getDailyMailboxLimit(rawTier);
  const workerHeaders: Record<string, string> = {
    'X-Inbox-Key': workerKey,
    'X-Actor-Email': actorEmail,
    'X-Actor-Is-Admin': isAdmin ? '1' : '0',
    'X-Actor-Can-Private': isAdmin || isPro ? '1' : '0',
    'Content-Type': 'application/json',
  };

  try {
    if (action === 'mailboxes') {
      const upstream = await fetch(`${workerBase}/mailboxes`, {
        method: 'GET',
        headers: workerHeaders,
      });
      const payload = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: payload.error || 'Unable to load mailboxes.' });
        return;
      }
      res.status(200).json({
        domain,
        domains: allowedDomains,
        isAdmin,
        planTier: isPro ? 'PRO' : 'FREE',
        freeMailboxLimit,
        dailyMailboxLimit: isAdmin ? null : dailyMailboxLimit,
        mailboxes: Array.isArray(payload.mailboxes) ? payload.mailboxes : [],
      });
      return;
    }

    if (action === 'create-mailbox') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const body = parseBody(req.body);
      const requestedDomain = body.domain ? normalizeDomain(body.domain) : domain;
      if (!requestedDomain || !allowedDomains.includes(requestedDomain)) {
        res.status(400).json({ error: 'Selected email domain is not allowed.' });
        return;
      }
      // Extra domains beyond the primary domain are reserved for Paid (Pro/Business) plans & admins.
      if (requestedDomain !== domain && !isAdmin && !isPro) {
        res.status(402).json({
          code: 'PLAN_LIMIT',
          limit: freeMailboxLimit,
          error: `Custom domain @${requestedDomain} is a Paid feature. Upgrade to Pro or Business to use extra domains.`,
        });
        return;
      }

      const usernameType = String(body.usernameType || 'RANDOM').trim().toUpperCase();
      if (usernameType === 'SEQUENTIAL' && !isAdmin && !isPro) {
        res.status(402).json({
          code: 'PLAN_LIMIT',
          limit: freeMailboxLimit,
          error: 'Sequential address numbering is a Paid feature. Upgrade to Pro or Business to unlock it.',
        });
        return;
      }

      const rawPrefix = normalizePrefix(body.prefix);
      let prefix = rawPrefix || makeRandomPrefix();

      let cachedMailboxes: Array<{ address?: string; ownerEmail?: string; createdAt?: string }> | null = null;
      if (usernameType === 'SEQUENTIAL' || !isAdmin) {
        const listRes = await fetch(`${workerBase}/mailboxes`, {
          method: 'GET',
          headers: workerHeaders,
        });
        if (listRes.ok) {
          const listData = (await listRes.json().catch(() => ({}))) as {
            mailboxes?: Array<{ address?: string; ownerEmail?: string; createdAt?: string }>;
          };
          cachedMailboxes = Array.isArray(listData.mailboxes) ? listData.mailboxes : [];
        }
      }

      if (usernameType === 'SEQUENTIAL' && (isAdmin || isPro)) {
        const existingAddrs = (cachedMailboxes || []).map((m) => String(m.address || ''));
        prefix = makeSequentialPrefix(rawPrefix || 'box', requestedDomain, existingAddrs);
      }

      if (!/^[a-z0-9][a-z0-9._-]{1,48}$/.test(prefix)) {
        res.status(400).json({
          error: 'Use 2–49 letters, numbers, dots, hyphens, or underscores for the email name.',
        });
        return;
      }
      const address = `${prefix}@${requestedDomain}`;
      const note = String(body.note ?? '').trim().slice(0, 120);
      const ownerEmail = isAdmin && body.ownerEmail ? normalizeEmail(body.ownerEmail) : actorEmail;
      const visibility = (isAdmin || isPro) && body.visibility === 'PRIVATE' ? 'PRIVATE' : 'SHARED';

      // Abuse-prevention caps for non-admins (never blocks opening/reusing an existing address)
      if (!isAdmin && cachedMailboxes) {
        const alreadyExists = cachedMailboxes.some((m) => normalizeEmail(m.address) === address);
        if (!alreadyExists) {
          if (!isPro) {
            const ownedCount = cachedMailboxes.filter(
              (m) => normalizeEmail(m.ownerEmail) === actorEmail
            ).length;
            if (ownedCount >= freeMailboxLimit) {
              res.status(402).json({
                code: 'PLAN_LIMIT',
                limit: freeMailboxLimit,
                error: `Free plan allows up to ${freeMailboxLimit} @${domain} addresses. Upgrade to Pro for unlimited & private mailboxes.`,
              });
              return;
            }
          }

          const cutoffMs = Date.now() - 24 * 60 * 60 * 1000;
          const createdLast24h = cachedMailboxes.filter((m) => {
            if (normalizeEmail(m.ownerEmail) !== actorEmail) return false;
            const ts = Date.parse(String(m.createdAt || ''));
            return Number.isFinite(ts) && ts >= cutoffMs;
          }).length;
          if (createdLast24h >= dailyMailboxLimit) {
            res.status(429).json({
              code: 'DAILY_RATE_LIMIT',
              limit: dailyMailboxLimit,
              error: `Daily safety limit reached (${dailyMailboxLimit} new addresses per 24 hours). You can still open existing addresses or try again later.`,
            });
            return;
          }
        }
      }

      const upstream = await fetch(`${workerBase}/mailboxes`, {
        method: 'POST',
        headers: workerHeaders,
        body: JSON.stringify({ address, note, ownerEmail, visibility }),
      });
      const payload = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(payload);
      return;
    }

    if (action === 'update-mailbox') {
      if (req.method !== 'PATCH') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      if (!isAdmin) {
        res.status(403).json({ error: 'Administrator access required.' });
        return;
      }
      const body = parseBody(req.body);
      const address = normalizeEmail(body.address);
      if (!isAllowedAddress(address, allowedDomains)) {
        res.status(400).json({ error: 'Address must use a configured custom domain.' });
        return;
      }
      const updatePayload: Record<string, unknown> = { address };
      if (body.visibility === 'PRIVATE' || body.visibility === 'SHARED') {
        updatePayload.visibility = body.visibility;
      }
      if (body.note !== undefined) {
        updatePayload.note = String(body.note ?? '').trim().slice(0, 120);
      }
      if (body.ownerEmail) {
        updatePayload.ownerEmail = normalizeEmail(body.ownerEmail);
      }

      const upstream = await fetch(`${workerBase}/mailboxes`, {
        method: 'PATCH',
        headers: workerHeaders,
        body: JSON.stringify(updatePayload),
      });
      const payload = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(payload);
      return;
    }

    if (action === 'delete-mailbox') {
      if (req.method !== 'DELETE') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const address = normalizeEmail(getParam(req.query?.address));
      if (!isAllowedAddress(address, allowedDomains)) {
        res.status(400).json({ error: 'Address must use a configured custom domain.' });
        return;
      }
      const upstream = await fetch(
        `${workerBase}/mailboxes?address=${encodeURIComponent(address)}`,
        {
          method: 'DELETE',
          headers: workerHeaders,
        }
      );
      const payload = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(payload);
      return;
    }

    if (action === 'favorite') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const body = parseBody(req.body);
      const address = normalizeEmail(body.address);
      if (!isAllowedAddress(address, allowedDomains)) {
        res.status(400).json({ error: 'Address must use a configured custom domain.' });
        return;
      }
      const upstream = await fetch(`${workerBase}/favorites`, {
        method: 'POST',
        headers: workerHeaders,
        body: JSON.stringify({ address, favorite: Boolean(body.favorite) }),
      });
      const payload = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(payload);
      return;
    }

    if (action === 'messages') {
      const to = normalizeEmail(getParam(req.query?.to));
      if (!to && !isAdmin) {
        res.status(400).json({ error: 'Select a mailbox address to view messages.' });
        return;
      }
      if (to && !isAllowedAddress(to, allowedDomains)) {
        res.status(400).json({ error: 'Address must use a configured custom domain.' });
        return;
      }
      const targetUrl = to
        ? `${workerBase}/messages?to=${encodeURIComponent(to)}`
        : `${workerBase}/messages`;
      const upstream = await fetch(targetUrl, {
        method: 'GET',
        headers: workerHeaders,
      });
      const payload = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(payload);
      return;
    }
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach custom domain inbox worker.',
    });
  }
}
