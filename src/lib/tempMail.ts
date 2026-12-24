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
