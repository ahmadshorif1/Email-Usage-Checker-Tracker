const MAIL_TM_BASE = 'https://api.mail.tm';
const PROXY_BASE = '/api/temp-mail';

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

async function tryProxyFetch<T>(
  proxyUrl: string,
  proxyInit: RequestInit,
  fallbackFn: () => Promise<T>
): Promise<T> {
  try {
    const res = await fetch(proxyUrl, proxyInit);
    const contentType = res.headers.get('content-type') || '';
    // Static Vite dev server returns HTML (index.html) or 404 when /api/temp-mail isn't mounted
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
    // Only fall back when the proxy route itself is unreachable; rethrow real API errors
    if (err instanceof TypeError) {
      return await fallbackFn();
    }
    throw err;
  }
}

export async function fetchTempMailDomains(): Promise<string[]> {
  const data = await tryProxyFetch<{ 'hydra:member'?: Array<{ domain: string; isActive?: boolean }> }>(
    `${PROXY_BASE}?action=domains`,
    { method: 'GET' },
    async () => {
      const res = await fetch(`${MAIL_TM_BASE}/domains?page=1`);
      if (!res.ok) throw new Error('Unable to load temporary email domains.');
      return res.json();
    }
  );
  const members = data?.['hydra:member'] || [];
  const active = members.filter((m) => m.isActive !== false && m.domain).map((m) => m.domain);
  if (active.length === 0) {
    throw new Error('No temporary email domains are currently available. Please retry shortly.');
  }
  return active;
}

function generateRandomString(length: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const buf = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < length; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(buf, (b) => chars[b % chars.length]).join('');
}

export async function createTempMailAccount(
  domain: string,
  customPrefix?: string
): Promise<TempMailAccount> {
  const cleanedPrefix = (customPrefix || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const prefix = cleanedPrefix.length >= 3 ? cleanedPrefix : `tmp${generateRandomString(8)}`;
  const address = `${prefix}@${domain}`;
  const password = `Pw!${generateRandomString(14)}`;

  const payload = await tryProxyFetch<{ account: { id: string; address: string }; token: string }>(
    `${PROXY_BASE}?action=create`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, password }),
    },
    async () => {
      const createRes = await fetch(`${MAIL_TM_BASE}/accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, password }),
      });
      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok) {
        throw new Error(createData?.detail || createData?.message || 'Unable to create temp mailbox. Try another prefix.');
      }
      const tokenRes = await fetch(`${MAIL_TM_BASE}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, password }),
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData?.token) {
        throw new Error('Mailbox created, but token could not be issued. Please try again.');
      }
      return { account: createData, token: tokenData.token };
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
  const data = await tryProxyFetch<{ 'hydra:member'?: TempMailMessageSummary[] }>(
    `${PROXY_BASE}?action=messages`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    async () => {
      const res = await fetch(`${MAIL_TM_BASE}/messages?page=1`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        throw new Error('MAILBOX_EXPIRED');
      }
      if (!res.ok) throw new Error(`Unable to refresh inbox (${res.status}).`);
      return res.json();
    }
  );
  return data?.['hydra:member'] || [];
}

export async function fetchTempMailMessageDetail(
  token: string,
  messageId: string
): Promise<TempMailMessageDetail> {
  const data = await tryProxyFetch<TempMailMessageDetail & { html?: string[] }>(
    `${PROXY_BASE}?action=message&id=${encodeURIComponent(messageId)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    async () => {
      const res = await fetch(`${MAIL_TM_BASE}/messages/${encodeURIComponent(messageId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Unable to open message (${res.status}).`);
      return res.json();
    }
  );

  let plainText = typeof data.text === 'string' && data.text.trim() ? data.text.trim() : '';

  if (!plainText && Array.isArray(data.html) && data.html.length > 0) {
    plainText = extractPlainTextFromHtml(data.html.join('\n'));
  }
  if (!plainText) {
    plainText = data.intro || '(No plain-text body provided.)';
  }

  return {
    id: data.id,
    from: data.from,
    subject: data.subject || '(No Subject)',
    intro: data.intro || '',
    createdAt: data.createdAt,
    seen: data.seen,
    text: plainText,
  };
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

export async function deleteTempMailAccount(token: string, accountId: string): Promise<void> {
  await tryProxyFetch(
    `${PROXY_BASE}?action=delete&id=${encodeURIComponent(accountId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    },
    async () => {
      const res = await fetch(`${MAIL_TM_BASE}/accounts/${encodeURIComponent(accountId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok && res.status !== 204) {
        throw new Error('Unable to remove mailbox.');
      }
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

  // Prioritize numbers near OTP/code/verification keywords
  const keywordRegex =
    /(?:otp|code|verify|verification|pin|passcode|token|one[- ]time)[^0-9]{0,24}(\d{4,8})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = keywordRegex.exec(text)) !== null) {
    if (m[1]) matches.add(m[1]);
  }

  // Fallback: standalone 6-digit codes
  if (matches.size === 0) {
    const fallbackRegex = /\b(\d{6})\b/g;
    while ((m = fallbackRegex.exec(text)) !== null) {
      if (m[1]) matches.add(m[1]);
    }
  }

  return Array.from(matches).slice(0, 3);
}

export interface CustomDomainMessage {
  id: string;
  to: string;
  from: string;
  subject: string;
  text: string;
  receivedAt: string;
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

export const CLOUDFLARE_WORKER_TEMPLATE = `// Cloudflare Email Worker + D1 (Free Tier) for 1,000+ Custom Domain Emails
// 1. Bind a D1 database named INBOX_DB
// 2. Set secret variable INBOX_API_KEY in Worker Settings (never hardcode it!)
// 3. Route Catch-All (*@yourdomain.com) in Cloudflare Email Routing -> this Worker
//
// D1 Schema (run once in Cloudflare D1 Console):
// CREATE TABLE IF NOT EXISTS emails (
//   id TEXT PRIMARY KEY,
//   recipient TEXT NOT NULL,
//   sender TEXT NOT NULL,
//   subject TEXT NOT NULL,
//   body_text TEXT NOT NULL,
//   received_at TEXT NOT NULL
// );
// CREATE INDEX IF NOT EXISTS idx_emails_recipient ON emails(recipient, received_at DESC);

export default {
  async email(message, env) {
    const raw = await new Response(message.raw).text();
    // Simple plain-text fallback extraction (use postal-mime package for full MIME parsing)
    const bodyPart = raw.split(/\\r?\\n\\r?\\n/).slice(1).join('\\n').slice(0, 8000);
    const id = crypto.randomUUID();
    const subject = message.headers.get('subject') || '(No Subject)';
    await env.INBOX_DB.prepare(
      'INSERT INTO emails (id, recipient, sender, subject, body_text, received_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(id, (message.to || '').toLowerCase(), message.from || '', subject, bodyPart, new Date().toISOString())
      .run();
  },

  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '*';
    const cors = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Content-Type, X-Inbox-Key',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Content-Type': 'application/json',
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    if (env.INBOX_API_KEY && request.headers.get('X-Inbox-Key') !== env.INBOX_API_KEY) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: cors });
    }

    const url = new URL(request.url);
    if (url.pathname === '/messages') {
      const to = (url.searchParams.get('to') || '').trim().toLowerCase();
      const query = to
        ? env.INBOX_DB.prepare(
            'SELECT id, recipient AS "to", sender AS "from", subject, body_text AS "text", received_at AS receivedAt FROM emails WHERE recipient = ? ORDER BY received_at DESC LIMIT 50'
          ).bind(to)
        : env.INBOX_DB.prepare(
            'SELECT id, recipient AS "to", sender AS "from", subject, body_text AS "text", received_at AS receivedAt FROM emails ORDER BY received_at DESC LIMIT 50'
          );
      const { results } = await query.all();
      return new Response(JSON.stringify({ messages: results || [] }), { headers: cors });
    }

    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: cors });
  },
};`;
