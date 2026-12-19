/**
 * Strict email normalization & validation rules:
 * - Trim whitespace
 * - Convert to lowercase
 * - Validate email syntax
 * - Reject empty or invalid addresses
 * - NEVER strip Gmail dots
 * - NEVER strip plus-addressing (+tag)
 */
const EMAIL_REGEX =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeEmail(raw: string): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function validateEmail(raw: string): { valid: boolean; normalized: string; error?: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'Please enter an email address.' };
  }
  const normalized = trimmed.toLowerCase();
  if (normalized.length > 254) {
    return { valid: false, normalized, error: 'Email address exceeds the maximum allowed length.' };
  }
  if (!EMAIL_REGEX.test(normalized)) {
    return { valid: false, normalized, error: 'Please enter a valid email address (for example: name@example.com).' };
  }
  const [localPart] = normalized.split('@');
  if (!localPart || localPart.length > 64 || localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) {
    return { valid: false, normalized, error: 'The local part of the email address is invalid.' };
  }
  return { valid: true, normalized };
}

export function normalizeSectorName(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * Extract a Google Spreadsheet ID from either a raw ID or full Google Sheets URL.
 */
export function extractSpreadsheetId(input: string): string | null {
  const trimmed = String(input ?? '').trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1];
  }

  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Neutralize spreadsheet formula injection when exporting CSV or writing values.
 */
export function sanitizeFormulaCell(value: unknown): string {
  const str = String(value ?? '');
  if (!str) return '';
  const firstChar = str.charAt(0);
  if (firstChar === '=' || firstChar === '+' || firstChar === '-' || firstChar === '@' || firstChar === '\t' || firstChar === '\r') {
    return `'${str}`;
  }
  return str;
}

export function escapeCsvCell(value: unknown): string {
  const safe = sanitizeFormulaCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatDateTime(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDate(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export function isTodayIso(iso: string | undefined | null): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function generateId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8).toUpperCase()
    : Math.random().toString(36).slice(2, 10).toUpperCase();
  const stamp = Date.now().toString(36).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}
