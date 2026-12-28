// Vercel Serverless Function proxy for Guerrilla Mail public free API (zero API keys, instant OTP inbox).
const GM_BASE = 'https://api.guerrillamail.com/ajax.php';

export const GM_DOMAINS = [
  'sharklasers.com',
  'guerrillamailblock.com',
  'guerrillamail.info',
  'grr.la',
  'spam4.me',
  'pokemail.net',
  'guerrillamail.com',
];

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

function getParam(val: string | string[] | undefined): string {
  return Array.isArray(val) ? String(val[0] ?? '') : String(val ?? '');
}

const ALLOWED_ACTIONS = new Set(['domains', 'create', 'messages', 'message', 'delete']);

export default async function handler(req: ReqLike, res: ResLike) {
  res.setHeader('Cache-Control', 'no-store');
  const action = getParam(req.query?.action);

  if (!ALLOWED_ACTIONS.has(action)) {
    res.status(400).json({ error: 'Invalid temp-mail action.' });
    return;
  }

  const authHeader = getParam(req.headers?.authorization);
  const sidToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  try {
    if (action === 'domains') {
      res.status(200).json({ domains: GM_DOMAINS });
      return;
    }

    if (action === 'create') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const parsed =
        typeof req.body === 'string'
          ? JSON.parse(req.body)
          : ((req.body as Record<string, unknown> | undefined) || {});
      const prefix = String(parsed.prefix ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '');
      const requestedDomain = String(parsed.domain ?? GM_DOMAINS[0]).trim().toLowerCase();
      const domain = GM_DOMAINS.includes(requestedDomain) ? requestedDomain : GM_DOMAINS[0];

      const initRes = await fetch(`${GM_BASE}?f=get_email_address&lang=en`);
      const initData = (await initRes.json().catch(() => ({}))) as {
        email_addr?: string;
        sid_token?: string;
        error?: string;
      };
      if (!initRes.ok || !initData.sid_token || !initData.email_addr) {
        res.status(502).json({ error: initData.error || 'Unable to create temporary mailbox.' });
        return;
      }

      let token = initData.sid_token;
      let userPart = initData.email_addr.split('@')[0];

      if (prefix.length >= 3) {
        const setRes = await fetch(
          `${GM_BASE}?f=set_email_user&email_user=${encodeURIComponent(prefix)}&lang=en&sid_token=${encodeURIComponent(token)}`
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

      res.status(200).json({
        account: {
          id: userPart,
          address: `${userPart}@${domain}`,
        },
        token,
      });
      return;
    }

    if (!sidToken) {
      res.status(401).json({ error: 'MAILBOX_EXPIRED' });
      return;
    }

    if (action === 'messages') {
      const listRes = await fetch(
        `${GM_BASE}?f=get_email_list&offset=0&sid_token=${encodeURIComponent(sidToken)}`
      );
      const listPayload = (await listRes.json().catch(() => ({}))) as { list?: unknown[] };
      if (listRes.ok && Array.isArray(listPayload?.list)) {
        res.status(200).json(listPayload);
        return;
      }
      const upstream = await fetch(
        `${GM_BASE}?f=check_email&seq=0&sid_token=${encodeURIComponent(sidToken)}`
      );
      const payload = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(payload);
      return;
    }

    if (action === 'message') {
      const id = getParam(req.query?.id).trim();
      if (!id || !/^[0-9]+$/.test(id)) {
        res.status(400).json({ error: 'Valid message id is required.' });
        return;
      }
      const upstream = await fetch(
        `${GM_BASE}?f=fetch_email&email_id=${encodeURIComponent(id)}&sid_token=${encodeURIComponent(sidToken)}`
      );
      const payload = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(payload);
      return;
    }

    if (action === 'delete') {
      const addr = getParam(req.query?.addr).trim();
      await fetch(
        `${GM_BASE}?f=forget_me&email_addr=${encodeURIComponent(addr)}&sid_token=${encodeURIComponent(sidToken)}`
      ).catch(() => undefined);
      res.status(200).json({ ok: true });
      return;
    }
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach temporary email service.',
    });
  }
}
