const GM_BASE = 'https://api.guerrillamail.com/ajax.php';
const PROXY_BASE = '/api/temp-mail';

export const TEMP_MAIL_DOMAINS = [
  'sharklasers.com',
  'guerrillamailblock.com',
  'guerrillamail.info',
  'grr.la',
  'spam4.me',
  'pokemail.net',
  'guerrillamail.com',
];

export interface TempMailAccount {
  id: string;
  address: string;
  token: string;
  createdAt: string;
}

export interface TempMailMessageSummary {
  id: string;
  from: { address: string; name?: string };
  subject: string;
  intro: string;
  createdAt: string;
  seen?: boolean;
}

export interface TempMailMessageDetail extends TempMailMessageSummary {
  text: string;
}

interface GmListItem {
  mail_id?: string | number;
  mail_from?: string;
  mail_subject?: string;
  mail_excerpt?: string;
  mail_body?: string;
  mail_timestamp?: string | number;
  mail_read?: string | number;
}

interface GmCheckResponse {
  list?: GmListItem[];
  auth?: { success?: boolean };
  error?: string;
}

interface GmFetchResponse {
  mail_id?: string | number;
  mail_from?: string;
  mail_subject?: string;
  mail_excerpt?: string;
  mail_body?: string;
  mail_timestamp?: string | number;
  mail_read?: string | number;
  error?: string;
}

async function tryProxyFetch<T>(
  proxyUrl: string,
  proxyInit: RequestInit,
  fallbackFn: () => Promise<T>
): Promise<T> {
  try {
    const res = await fetch(proxyUrl, proxyInit);
    const contentType = res.headers.get('content-type') || '';
    // Static Vite dev server returns HTML or 404 when /api/temp-mail isn't mounted
    if (res.status === 404 || !contentType.includes('json')) {
      return await fallbackFn();
    }
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 401) {
        throw new Error('MAILBOX_EXPIRED');
      }
      throw new Error(data?.detail || data?.message || data?.error || `Temp mail request failed (${res.status}).`);
    }
    return data as T;
  } catch (err) {
    if (err instanceof TypeError) {
      return await fallbackFn();
    }
    throw err;
  }
}

export async function fetchTempMailDomains(): Promise<string[]> {
  return [...TEMP_MAIL_DOMAINS];
}

function gmTimestampToIso(ts?: string | number): string {
  const num = Number(ts ?? 0);
  if (Number.isFinite(num) && num > 100000000) {
    return new Date(num * 1000).toISOString();
  }
  return new Date().toISOString();
}

/**
 * Safely convert HTML email body to plain text without rendering or executing HTML.
 */
function extractPlainTextFromHtml(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
    return (doc.body?.textContent || '').replace(/\n\s*\n\s*\n/g, '\n\n').trim();
  }
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeGmBody(raw?: string, fallback?: string): string {
  const content = (raw || '').trim();
  if (!content) return (fallback || '').trim() || '(No message body provided.)';
  if (/<[a-z][\s\S]*>/i.test(content)) {
    const stripped = extractPlainTextFromHtml(content);
    if (stripped) return stripped;
  }
  return content;
}

export async function createTempMailAccount(
  domain: string,
  customPrefix?: string
): Promise<TempMailAccount> {
  const cleanedPrefix = (customPrefix || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const chosenDomain = TEMP_MAIL_DOMAINS.includes(domain) ? domain : TEMP_MAIL_DOMAINS[0];

  const payload = await tryProxyFetch<{ account: { id: string; address: string }; token: string }>(
    `${PROXY_BASE}?action=create`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: cleanedPrefix, domain: chosenDomain }),
    },
    async () => {
      const initRes = await fetch(`${GM_BASE}?f=get_email_address&lang=en`);
      const initData = (await initRes.json().catch(() => ({}))) as {
        email_addr?: string;
        sid_token?: string;
      };
      if (!initRes.ok || !initData.sid_token || !initData.email_addr) {
        throw new Error('Unable to create temporary mailbox right now. Please try again.');
      }

      let token = initData.sid_token;
      let userPart = initData.email_addr.split('@')[0];

      if (cleanedPrefix.length >= 3) {
        const setRes = await fetch(
          `${GM_BASE}?f=set_email_user&email_user=${encodeURIComponent(cleanedPrefix)}&lang=en&sid_token=${encodeURIComponent(token)}`
        );
        const setData = (await setRes.json().catch(() => ({}))) as {
          email_addr?: string;
          sid_token?: string;
        };
        if (setRes.ok && setData.email_addr) {
          userPart = setData.email_addr.split('@')[0];
          if (setData.sid_token) token = setData.sid_token;
        }
      }

      return {
        account: {
          id: userPart,
          address: `${userPart}@${chosenDomain}`,
        },
        token,
      };
    }
  );

  return {
    id: payload.account.id,
    address: payload.account.address,
    token: payload.token,
    createdAt: new Date().toISOString(),
  };
}

export async function fetchTempMailMessages(token: string): Promise<TempMailMessageSummary[]> {
  const data = await tryProxyFetch<GmCheckResponse>(
    `${PROXY_BASE}?action=messages`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    async () => {
      const listRes = await fetch(
        `${GM_BASE}?f=get_email_list&offset=0&sid_token=${encodeURIComponent(token)}`
      );
      if (listRes.status === 401) {
        throw new Error('MAILBOX_EXPIRED');
      }
      if (listRes.ok) {
        const listJson = (await listRes.json().catch(() => ({}))) as GmCheckResponse;
        if (Array.isArray(listJson?.list)) return listJson;
      }
      const res = await fetch(
        `${GM_BASE}?f=check_email&seq=0&sid_token=${encodeURIComponent(token)}`
      );
      if (res.status === 401) {
        throw new Error('MAILBOX_EXPIRED');
      }
      if (!res.ok) throw new Error(`Unable to refresh inbox (${res.status}).`);
      return res.json();
    }
  );

  if (data?.auth?.success === false) {
    throw new Error('MAILBOX_EXPIRED');
  }

  const list = Array.isArray(data?.list) ? data.list : [];
  return list
    .filter((item) => item.mail_id !== undefined && item.mail_id !== null)
    .map((item) => ({
      id: String(item.mail_id),
      from: { address: String(item.mail_from || 'Unknown sender') },
      subject: String(item.mail_subject || '(No Subject)'),
      intro: String(item.mail_excerpt || ''),
      createdAt: gmTimestampToIso(item.mail_timestamp),
      seen: String(item.mail_read) === '1',
    }));
}

export async function fetchTempMailMessageDetail(
  token: string,
  messageId: string
): Promise<TempMailMessageDetail> {
  const data = await tryProxyFetch<GmFetchResponse>(
    `${PROXY_BASE}?action=message&id=${encodeURIComponent(messageId)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    async () => {
      const res = await fetch(
        `${GM_BASE}?f=fetch_email&email_id=${encodeURIComponent(messageId)}&sid_token=${encodeURIComponent(token)}`
      );
      if (res.status === 401) {
        throw new Error('MAILBOX_EXPIRED');
      }
      if (!res.ok) throw new Error(`Unable to open message (${res.status}).`);
      return res.json();
    }
  );

  return {
    id: String(data.mail_id ?? messageId),
    from: { address: String(data.mail_from || 'Unknown sender') },
    subject: String(data.mail_subject || '(No Subject)'),
    intro: String(data.mail_excerpt || ''),
    createdAt: gmTimestampToIso(data.mail_timestamp),
    seen: String(data.mail_read) === '1',
    text: normalizeGmBody(data.mail_body, data.mail_excerpt),
  };
}

export async function deleteTempMailAccount(token: string, accountId: string): Promise<void> {
  await tryProxyFetch(
    `${PROXY_BASE}?action=delete&id=${encodeURIComponent(accountId)}&addr=${encodeURIComponent(accountId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    },
    async () => {
      await fetch(
        `${GM_BASE}?f=forget_me&email_addr=${encodeURIComponent(accountId)}&sid_token=${encodeURIComponent(token)}`
      ).catch(() => undefined);
      return { ok: true };
    }
  );
}

/**
 * Extract likely 4-8 digit OTP / verification codes from email subject or body.
 */
export function extractOtpCodes(text: string): string[] {
  if (!text) return [];
  const matches = new Set<string>();

  const keywordRegex =
    /(?:otp|code|verify|verification|pin|passcode|token|one[- ]time)[^0-9]{0,24}(\d{4,8})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = keywordRegex.exec(text)) !== null) {
    if (m[1]) matches.add(m[1]);
  }

  if (matches.size === 0) {
    const fallbackRegex = /\b(\d{6})\b/g;
    while ((m = fallbackRegex.exec(text)) !== null) {
      if (m[1]) matches.add(m[1]);
    }
  }

  return Array.from(matches).slice(0, 3);
}

export const DEFAULT_CUSTOM_DOMAIN = 'newmail.store';

export type MailboxVisibility = 'SHARED' | 'PRIVATE';

export interface CustomDomainMessage {
  id: string;
  to: string;
  from: string;
  subject: string;
  text: string;
  receivedAt: string;
}

export interface CustomMailbox {
  address: string;
  ownerEmail: string;
  assignedBy: string;
  visibility: MailboxVisibility;
  note: string;
  createdAt: string;
  isFavorite: boolean;
}

export class CustomMailNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CustomMailNotConfiguredError';
  }
}

export class CustomMailPlanLimitError extends Error {
  limit: number;
  constructor(message: string, limit: number) {
    super(message);
    this.name = 'CustomMailPlanLimitError';
    this.limit = limit;
  }
}

async function callCustomMailApi<T>(
  idToken: string,
  action: string,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  }
): Promise<T> {
  const params = new URLSearchParams({ action });
  if (options?.query) {
    Object.entries(options.query).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
  }
  const res = await fetch(`/api/custom-mail?${params.toString()}`, {
    method: options?.method || 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const contentType = res.headers.get('content-type') || '';
  if (res.status === 404 || !contentType.includes('json')) {
    throw new CustomMailNotConfiguredError(
      'The @newmail.store server proxy is available on the deployed Vercel site once environment variables are configured.'
    );
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (res.status === 503 && data?.code === 'NOT_CONFIGURED') {
      throw new CustomMailNotConfiguredError(
        String(data.error || 'Custom domain inbox is not configured on the server yet.')
      );
    }
    if (res.status === 402 && data?.code === 'PLAN_LIMIT') {
      throw new CustomMailPlanLimitError(
        String(data.error || 'Free plan mailbox limit reached. Upgrade to Pro.'),
        Number(data.limit ?? 5) || 5
      );
    }
    throw new Error(String(data?.error || `Request failed (${res.status}).`));
  }
  return data as T;
}

export async function listCustomMailboxes(
  idToken: string
): Promise<{
  domain: string;
  domains?: string[];
  isAdmin: boolean;
  planTier?: 'FREE' | 'PRO';
  freeMailboxLimit?: number;
  dailyMailboxLimit?: number | null;
  mailboxes: CustomMailbox[];
}> {
  return callCustomMailApi(idToken, 'mailboxes');
}

export async function createOrAssignCustomMailbox(
  idToken: string,
  payload: {
    prefix: string;
    domain?: string;
    usernameType?: 'RANDOM' | 'SEQUENTIAL';
    note?: string;
    ownerEmail?: string;
    visibility?: MailboxVisibility;
  }
): Promise<{ mailbox: CustomMailbox; reused: boolean }> {
  return callCustomMailApi(idToken, 'create-mailbox', {
    method: 'POST',
    body: payload,
  });
}

export async function updateCustomMailboxAdmin(
  idToken: string,
  payload: {
    address: string;
    visibility?: MailboxVisibility;
    note?: string;
    ownerEmail?: string;
  }
): Promise<{ mailbox: CustomMailbox }> {
  return callCustomMailApi(idToken, 'update-mailbox', {
    method: 'PATCH',
    body: payload,
  });
}

export async function deleteCustomMailbox(
  idToken: string,
  address: string
): Promise<{ ok: boolean }> {
  return callCustomMailApi(idToken, 'delete-mailbox', {
    method: 'DELETE',
    query: { address },
  });
}

export async function setCustomMailboxFavorite(
  idToken: string,
  address: string,
  favorite: boolean
): Promise<{ ok: boolean; isFavorite: boolean }> {
  return callCustomMailApi(idToken, 'favorite', {
    method: 'POST',
    body: { address, favorite },
  });
}

export async function fetchCustomInboxMessages(
  idToken: string,
  address: string
): Promise<CustomDomainMessage[]> {
  const data = await callCustomMailApi<{ messages?: CustomDomainMessage[] }>(idToken, 'messages', {
    query: { to: address.trim().toLowerCase() },
  });
  return Array.isArray(data?.messages) ? data.messages : [];
}

export async function fetchCustomDomainMessages(
  workerUrl: string,
  accessKey: string,
  addressFilter?: string
): Promise<CustomDomainMessage[]> {
  const trimmed = workerUrl.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-zA-Z0-9.-]+/.test(trimmed)) {
    throw new Error('Worker URL must start with https://');
  }
  const url = addressFilter
    ? `${trimmed}/messages?to=${encodeURIComponent(addressFilter.trim().toLowerCase())}`
    : `${trimmed}/messages`;

  const headers: Record<string, string> = {};
  if (accessKey.trim()) {
    headers['X-Inbox-Key'] = accessKey.trim();
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Worker responded with status ${res.status}. Verify the URL and access key.`);
  }
  const data = await res.json();
  if (Array.isArray(data)) return data as CustomDomainMessage[];
  if (Array.isArray(data?.messages)) return data.messages as CustomDomainMessage[];
  return [];
}

export const CUSTOM_DOMAIN_SQL_STATEMENTS = [
  {
    label: 'Create mailboxes table (owner, visibility & notes)',
    sql: "CREATE TABLE IF NOT EXISTS mailboxes (address TEXT PRIMARY KEY, owner_email TEXT NOT NULL, assigned_by TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'SHARED', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);",
  },
  {
    label: 'Create mailbox_favorites table (per-user saved list)',
    sql: 'CREATE TABLE IF NOT EXISTS mailbox_favorites (user_email TEXT NOT NULL, address TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (user_email, address));',
  },
  {
    label: 'Index emails.received_at (fast auto-delete cleanup)',
    sql: 'CREATE INDEX IF NOT EXISTS idx_emails_received_at ON emails(received_at);',
  },
];

export const CLOUDFLARE_WORKER_TEMPLATE = `// Cloudflare Email Worker + D1 v3 (Free Tier) — Receive-Only Multi-Domain Team Inbox + Auto-Cleanup
// 1. Bind D1 database inbox_db as INBOX_DB
// 2. Keep secret variable INBOX_API_KEY in Worker Settings (Type: Secret)
// 3. Optional plain variable RETENTION_DAYS (default: 7) for automatic old-OTP deletion
// 4. Run the CREATE TABLE / CREATE INDEX statements in D1 Console once
// 5. Route Catch-All (*@domain.com) for each domain in Cloudflare Email Routing -> this Worker
// 6. Add a Cron Trigger (e.g. "0 3 * * *" daily at 03:00 UTC) under Worker Settings -> Triggers

function json(body, status, cors) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

export default {
  async email(message, env) {
    const raw = await new Response(message.raw).text();
    const bodyPart = raw.split(/\\r?\\n\\r?\\n/).slice(1).join('\\n').slice(0, 12000);
    const id = crypto.randomUUID();
    const subject = message.headers.get('subject') || '(No Subject)';
    await env.INBOX_DB.prepare(
      'INSERT INTO emails (id, recipient, sender, subject, body_text, received_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(id, normalizeEmail(message.to), String(message.from || ''), subject, bodyPart, new Date().toISOString())
      .run();
  },

  // Scheduled Cron Trigger: automatically purge expired OTP emails to protect privacy & D1 free-tier quota
  async scheduled(_event, env) {
    const rawDays = Number(env.RETENTION_DAYS || 7);
    const retentionDays = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 365 ? Math.round(rawDays) : 7;
    const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    await env.INBOX_DB.prepare('DELETE FROM emails WHERE received_at < ?').bind(cutoffIso).run();
  },

  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': request.headers.get('Origin') || '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-Inbox-Key, X-Actor-Email, X-Actor-Is-Admin, X-Actor-Can-Private',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'Content-Type': 'application/json',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    if (!env.INBOX_API_KEY || request.headers.get('X-Inbox-Key') !== env.INBOX_API_KEY) {
      return json({ error: 'Unauthorized' }, 401, cors);
    }

    const actorEmail = normalizeEmail(request.headers.get('X-Actor-Email'));
    const actorIsAdmin = request.headers.get('X-Actor-Is-Admin') === '1';
    const actorCanPrivate = actorIsAdmin || request.headers.get('X-Actor-Can-Private') === '1';
    const url = new URL(request.url);

    // List mailboxes visible to the current user (plus per-user favorite status)
    if (url.pathname === '/mailboxes' && request.method === 'GET') {
      if (!actorEmail && !actorIsAdmin) return json({ error: 'Actor email required' }, 400, cors);
      const stmt = actorIsAdmin
        ? env.INBOX_DB.prepare(
            'SELECT m.address, m.owner_email AS ownerEmail, m.assigned_by AS assignedBy, m.visibility, m.note, m.created_at AS createdAt, CASE WHEN f.address IS NOT NULL THEN 1 ELSE 0 END AS isFavorite FROM mailboxes m LEFT JOIN mailbox_favorites f ON f.address = m.address AND f.user_email = ? ORDER BY isFavorite DESC, m.created_at DESC'
          ).bind(actorEmail)
        : env.INBOX_DB.prepare(
            "SELECT m.address, m.owner_email AS ownerEmail, m.assigned_by AS assignedBy, m.visibility, m.note, m.created_at AS createdAt, CASE WHEN f.address IS NOT NULL THEN 1 ELSE 0 END AS isFavorite FROM mailboxes m LEFT JOIN mailbox_favorites f ON f.address = m.address AND f.user_email = ? WHERE m.visibility = 'SHARED' OR m.owner_email = ? ORDER BY isFavorite DESC, m.created_at DESC"
          ).bind(actorEmail, actorEmail);
      const { results } = await stmt.all();
      const mailboxes = (results || []).map((row) => ({ ...row, isFavorite: Boolean(row.isFavorite) }));
      return json({ mailboxes }, 200, cors);
    }

    // Create or assign a mailbox (reusing an existing SHARED address automatically favorites it instead of blocking)
    if (url.pathname === '/mailboxes' && request.method === 'POST') {
      if (!actorEmail) return json({ error: 'Actor email required' }, 400, cors);
      const body = await request.json().catch(() => ({}));
      const address = normalizeEmail(body.address);
      const note = String(body.note || '').trim().slice(0, 120);
      if (!address || !address.includes('@')) return json({ error: 'Valid email address required' }, 400, cors);

      const existing = await env.INBOX_DB.prepare(
        'SELECT address, owner_email AS ownerEmail, assigned_by AS assignedBy, visibility, note, created_at AS createdAt FROM mailboxes WHERE address = ?'
      ).bind(address).first();

      const now = new Date().toISOString();
      if (existing) {
        if (existing.visibility === 'PRIVATE' && !actorIsAdmin && existing.ownerEmail !== actorEmail) {
          return json({ error: 'This private address is reserved for another user by an administrator.' }, 403, cors);
        }
        if (actorIsAdmin && (body.ownerEmail || body.visibility || body.note !== undefined)) {
          const nextOwner = body.ownerEmail ? normalizeEmail(body.ownerEmail) : existing.ownerEmail;
          const nextVis = body.visibility === 'PRIVATE' ? 'PRIVATE' : body.visibility === 'SHARED' ? 'SHARED' : existing.visibility;
          const nextNote = body.note !== undefined ? note : existing.note;
          await env.INBOX_DB.prepare(
            'UPDATE mailboxes SET owner_email = ?, assigned_by = ?, visibility = ?, note = ? WHERE address = ?'
          ).bind(nextOwner, actorEmail, nextVis, nextNote, address).run();
          await env.INBOX_DB.prepare(
            'INSERT OR IGNORE INTO mailbox_favorites (user_email, address, created_at) VALUES (?, ?, ?)'
          ).bind(nextOwner, address, now).run();
          return json({ mailbox: { ...existing, ownerEmail: nextOwner, assignedBy: actorEmail, visibility: nextVis, note: nextNote, isFavorite: true }, reused: true }, 200, cors);
        }
        await env.INBOX_DB.prepare(
          'INSERT OR IGNORE INTO mailbox_favorites (user_email, address, created_at) VALUES (?, ?, ?)'
        ).bind(actorEmail, address, now).run();
        return json({ mailbox: { ...existing, isFavorite: true }, reused: true }, 200, cors);
      }

      const ownerEmail = actorIsAdmin && body.ownerEmail ? normalizeEmail(body.ownerEmail) : actorEmail;
      const visibility = actorCanPrivate && body.visibility === 'PRIVATE' ? 'PRIVATE' : 'SHARED';
      await env.INBOX_DB.prepare(
        'INSERT INTO mailboxes (address, owner_email, assigned_by, visibility, note, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(address, ownerEmail, actorEmail, visibility, note, now).run();

      await env.INBOX_DB.prepare(
        'INSERT OR IGNORE INTO mailbox_favorites (user_email, address, created_at) VALUES (?, ?, ?)'
      ).bind(ownerEmail, address, now).run();
      if (actorEmail !== ownerEmail) {
        await env.INBOX_DB.prepare(
          'INSERT OR IGNORE INTO mailbox_favorites (user_email, address, created_at) VALUES (?, ?, ?)'
        ).bind(actorEmail, address, now).run();
      }
      return json({ mailbox: { address, ownerEmail, assignedBy: actorEmail, visibility, note, createdAt: now, isFavorite: true }, reused: false }, 201, cors);
    }

    // Admin update visibility / owner / note
    if (url.pathname === '/mailboxes' && request.method === 'PATCH') {
      if (!actorIsAdmin) return json({ error: 'Admin access required' }, 403, cors);
      const body = await request.json().catch(() => ({}));
      const address = normalizeEmail(body.address);
      const existing = await env.INBOX_DB.prepare(
        'SELECT address, owner_email AS ownerEmail, assigned_by AS assignedBy, visibility, note, created_at AS createdAt FROM mailboxes WHERE address = ?'
      ).bind(address).first();
      if (!existing) return json({ error: 'Mailbox not found' }, 404, cors);

      const nextOwner = body.ownerEmail ? normalizeEmail(body.ownerEmail) : existing.ownerEmail;
      const nextVis = body.visibility === 'PRIVATE' ? 'PRIVATE' : body.visibility === 'SHARED' ? 'SHARED' : existing.visibility;
      const nextNote = body.note !== undefined ? String(body.note).trim().slice(0, 120) : existing.note;
      await env.INBOX_DB.prepare(
        'UPDATE mailboxes SET owner_email = ?, visibility = ?, note = ? WHERE address = ?'
      ).bind(nextOwner, nextVis, nextNote, address).run();
      return json({ mailbox: { ...existing, ownerEmail: nextOwner, visibility: nextVis, note: nextNote } }, 200, cors);
    }

    // Delete mailbox (Admin or original self-creator)
    if (url.pathname === '/mailboxes' && request.method === 'DELETE') {
      const address = normalizeEmail(url.searchParams.get('address'));
      const existing = await env.INBOX_DB.prepare(
        'SELECT owner_email AS ownerEmail, assigned_by AS assignedBy FROM mailboxes WHERE address = ?'
      ).bind(address).first();
      if (!existing) return json({ error: 'Mailbox not found' }, 404, cors);
      if (!actorIsAdmin && existing.ownerEmail !== actorEmail) {
        return json({ error: 'Only the creator or an admin can delete this mailbox.' }, 403, cors);
      }
      await env.INBOX_DB.prepare('DELETE FROM mailbox_favorites WHERE address = ?').bind(address).run();
      await env.INBOX_DB.prepare('DELETE FROM mailboxes WHERE address = ?').bind(address).run();
      return json({ ok: true }, 200, cors);
    }

    // Toggle per-user favorite/saved status
    if (url.pathname === '/favorites' && request.method === 'POST') {
      if (!actorEmail) return json({ error: 'Actor email required' }, 400, cors);
      const body = await request.json().catch(() => ({}));
      const address = normalizeEmail(body.address);
      const favorite = Boolean(body.favorite);
      const existing = await env.INBOX_DB.prepare(
        'SELECT owner_email AS ownerEmail, visibility FROM mailboxes WHERE address = ?'
      ).bind(address).first();
      if (!existing) return json({ error: 'Mailbox not found' }, 404, cors);
      if (existing.visibility === 'PRIVATE' && !actorIsAdmin && existing.ownerEmail !== actorEmail) {
        return json({ error: 'Access denied' }, 403, cors);
      }
      if (favorite) {
        await env.INBOX_DB.prepare(
          'INSERT OR IGNORE INTO mailbox_favorites (user_email, address, created_at) VALUES (?, ?, ?)'
        ).bind(actorEmail, address, new Date().toISOString()).run();
      } else {
        await env.INBOX_DB.prepare(
          'DELETE FROM mailbox_favorites WHERE user_email = ? AND address = ?'
        ).bind(actorEmail, address).run();
      }
      return json({ ok: true, isFavorite: favorite }, 200, cors);
    }

    // Fetch messages (enforces PRIVATE ownership for non-admins)
    if (url.pathname === '/messages' && request.method === 'GET') {
      const to = normalizeEmail(url.searchParams.get('to'));
      if (to) {
        const mb = await env.INBOX_DB.prepare(
          'SELECT owner_email AS ownerEmail, visibility FROM mailboxes WHERE address = ?'
        ).bind(to).first();
        if (mb && mb.visibility === 'PRIVATE' && !actorIsAdmin && mb.ownerEmail !== actorEmail) {
          return json({ error: 'This private mailbox can only be viewed by its assigned user or an admin.' }, 403, cors);
        }
        const { results } = await env.INBOX_DB.prepare(
          'SELECT id, recipient AS "to", sender AS "from", subject, body_text AS "text", received_at AS receivedAt FROM emails WHERE recipient = ? ORDER BY received_at DESC LIMIT 50'
        ).bind(to).all();
        return json({ messages: results || [] }, 200, cors);
      }

      if (!actorIsAdmin) {
        return json({ error: 'Select a specific mailbox address to load messages.' }, 400, cors);
      }
      const { results } = await env.INBOX_DB.prepare(
        'SELECT id, recipient AS "to", sender AS "from", subject, body_text AS "text", received_at AS receivedAt FROM emails ORDER BY received_at DESC LIMIT 50'
      ).all();
      return json({ messages: results || [] }, 200, cors);
    }

    return json({ error: 'Not found' }, 404, cors);
  },
};`;
