// Vercel Serverless Function proxy for Mail.tm public free API (zero secrets, zero CORS issues).
const MAIL_TM_BASE = 'https://api.mail.tm';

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
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authHeader.startsWith('Bearer ')) {
    headers.Authorization = authHeader;
  }

  try {
    let targetUrl = '';
    let method = 'GET';
    let body: string | undefined;

    if (action === 'domains') {
      targetUrl = `${MAIL_TM_BASE}/domains?page=1`;
    } else if (action === 'create') {
      if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed.' });
        return;
      }
      const parsed = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body as Record<string, unknown> | undefined);
      const address = String(parsed?.address ?? '').trim().toLowerCase();
      const password = String(parsed?.password ?? '');
      if (!address || !password) {
        res.status(400).json({ error: 'Address and password are required.' });
        return;
      }
      const createRes = await fetch(`${MAIL_TM_BASE}/accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, password }),
      });
      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok) {
        res.status(createRes.status).json(createData);
        return;
      }
      const tokenRes = await fetch(`${MAIL_TM_BASE}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, password }),
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok) {
        res.status(tokenRes.status).json(tokenData);
        return;
      }
      res.status(200).json({ account: createData, token: tokenData.token });
      return;
    } else if (action === 'messages') {
      targetUrl = `${MAIL_TM_BASE}/messages?page=1`;
    } else if (action === 'message') {
      const id = getParam(req.query?.id).trim();
      if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) {
        res.status(400).json({ error: 'Valid message id is required.' });
        return;
      }
      targetUrl = `${MAIL_TM_BASE}/messages/${encodeURIComponent(id)}`;
    } else if (action === 'delete') {
      const id = getParam(req.query?.id).trim();
      if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) {
        res.status(400).json({ error: 'Valid account id is required.' });
        return;
      }
      targetUrl = `${MAIL_TM_BASE}/accounts/${encodeURIComponent(id)}`;
      method = 'DELETE';
    }

    const upstream = await fetch(targetUrl, { method, headers, body });
    if (upstream.status === 204) {
      res.status(200).json({ ok: true });
      return;
    }
    const payload = await upstream.json().catch(() => ({}));
    res.status(upstream.status).json(payload);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to reach Mail.tm service.',
    });
  }
}
