import {
  ActivityAction,
  ApiResponse,
  CheckResultData,
  DatabaseSnapshot,
  RecordStatus,
  SectorStatus,
  SheetActivityLog,
  SheetDailyStat,
  SheetEmailRecord,
  SheetSector,
  SheetSetting,
  SheetUser,
  UserRole,
  UserStatus,
} from '../types';
import {
  generateId,
  normalizeEmail,
  normalizeSectorName,
  sanitizeFormulaCell,
  validateEmail,
} from './validation';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export const SHEET_NAMES = {
  USERS: 'Users',
  SECTORS: 'Sectors',
  EMAIL_RECORDS: 'Email_Records',
  ACTIVITY_LOGS: 'Activity_Logs',
  SETTINGS: 'Settings',
  DAILY_STATS: 'Daily_Stats',
} as const;

export const SHEET_HEADERS = {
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
} as const;

export const INITIAL_SECTORS: Array<{ name: string; description: string }> = [
  { name: 'Facebook', description: 'Personal, business, and page management accounts on Facebook.' },
  { name: 'YouTube', description: 'YouTube channels and creator studio registrations.' },
  { name: 'Fiverr', description: 'Freelance buyer and seller accounts on Fiverr.' },
  { name: 'Google Account', description: 'Primary and secondary Google Workspace or Gmail accounts.' },
  { name: 'Software Registration', description: 'Desktop, SaaS, and license key registrations.' },
  { name: 'Website Registration', description: 'Portals, forums, hosting, and website memberships.' },
  { name: 'Social Media', description: 'Other social networking platforms and profiles.' },
  { name: 'Online Services', description: 'Cloud tools, subscriptions, and digital utilities.' },
  { name: 'Other', description: 'General registrations not covered by standard sectors.' },
];

export const DEFAULT_SETTINGS: Array<{ key: string; value: string; description: string }> = [
  {
    key: 'APP_NAME',
    value: 'Email Usage Checker & Tracker',
    description: 'Display name shown across headers and exports.',
  },
  {
    key: 'DUPLICATE_POLICY',
    value: 'PER_SECTOR_STRICT',
    description: 'Same email allowed across different sectors; blocked in same sector.',
  },
  {
    key: 'ARCHIVE_RESERVES_SLOT',
    value: 'TRUE',
    description: 'Archived email-sector records remain reserved against duplicates.',
  },
  {
    key: 'RECORDS_PER_PAGE',
    value: '15',
    description: 'Default pagination size for record and activity tables.',
  },
  {
    key: 'SHEET_VIEWER_EMAILS',
    value: '',
    description: 'Comma-separated USER emails allowed to see the Google Sheet link button.',
  },
];

export class AuthExpiredError extends Error {
  constructor(message = 'Your Google session has expired. Please sign in again.') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export class SheetsApiError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

// Simple async mutex to serialize write operations inside the client session
let writeQueue: Promise<unknown> = Promise.resolve();
function withWriteLock<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => undefined);
  return next;
}

async function sheetsFetch<T>(
  url: string,
  accessToken: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new AuthExpiredError();
  }

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const apiMessage = json?.error?.message || `Google Sheets request failed (${res.status}).`;
    if (res.status === 403) {
      throw new SheetsApiError(
        'Access to this spreadsheet was denied. Verify that your Google account has edit permission and Google Sheets access.',
        403
      );
    }
    if (res.status === 404) {
      throw new SheetsApiError(
        'Spreadsheet not found. Double-check the Spreadsheet ID or URL.',
        404
      );
    }
    if (res.status === 429) {
      throw new SheetsApiError(
        'Google Sheets request quota reached temporarily. Please wait a few seconds and try again.',
        429
      );
    }
    throw new SheetsApiError(apiMessage, res.status);
  }

  return json as T;
}

function encodeRange(sheetName: string, range: string): string {
  const escaped = `'${sheetName.replace(/'/g, "''")}'!${range}`;
  return encodeURIComponent(escaped);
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

function normalizeUserStatus(raw: string | undefined): UserStatus {
  const upper = String(raw ?? 'PENDING').trim().toUpperCase();
  if (upper === 'ACTIVE') return 'ACTIVE';
  if (upper === 'INACTIVE') return 'INACTIVE';
  return 'PENDING';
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
      action: (String(r[1] ?? 'EMAIL_CHECK').trim().toUpperCase() as ActivityAction),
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
    .map((r, i) => {
      const newCount = Number(r[3] ?? 0);
      const duplicateCount = Number(r[4] ?? 0);
      return {
        rowIndex: i + 2,
        date: String(r[0] ?? '').trim(),
        workerEmail: normalizeEmail(r[1] ?? ''),
        workerName: String(r[2] ?? '').trim(),
        newCount: Number.isFinite(newCount) && newCount >= 0 ? newCount : 0,
        duplicateCount: Number.isFinite(duplicateCount) && duplicateCount >= 0 ? duplicateCount : 0,
        updatedAt: String(r[5] ?? '').trim(),
      };
    })
    .filter((s) => s.date.length > 0 && s.workerEmail.length > 0);
}

export function getLocalDateKey(iso?: string | Date): string {
  const d = iso ? (iso instanceof Date ? iso : new Date(iso)) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function batchWriteValues(
  spreadsheetId: string,
  accessToken: string,
  data: Array<{ range: string; values: string[][] }>
): Promise<void> {
  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: data.map((d) => ({
        range: d.range,
        values: d.values.map((row) => row.map((cell) => sanitizeFormulaCell(cell))),
      })),
    }),
  });
}

async function appendRow(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  values: string[]
): Promise<void> {
  const safeValues = values.map((cell) => sanitizeFormulaCell(cell));
  const range = encodeRange(sheetName, 'A:Z');
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        values: [safeValues],
      }),
    }
  );
}

async function updateRow(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  rowIndex: number,
  endCol: string,
  values: string[]
): Promise<void> {
  const safeValues = values.map((cell) => sanitizeFormulaCell(cell));
  const range = encodeRange(sheetName, `A${rowIndex}:${endCol}${rowIndex}`);
  await sheetsFetch(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}?valueInputOption=RAW`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        values: [safeValues],
      }),
    }
  );
}

async function formatHeaderRows(
  spreadsheetId: string,
  accessToken: string,
  sheetIds: number[]
): Promise<void> {
  const requests = sheetIds.map((sheetId) => ({
    repeatCell: {
      range: {
        sheetId,
        startRowIndex: 0,
        endRowIndex: 1,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.059, green: 0.09, blue: 0.165 }, // #0F172A
          textFormat: {
            foregroundColor: { red: 1, green: 1, blue: 1 },
            bold: true,
            fontSize: 10,
          },
          verticalAlignment: 'MIDDLE',
          padding: { top: 6, bottom: 6, left: 8, right: 8 },
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment,padding)',
    },
  }));

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ requests }),
  });
}

/**
 * Create a brand-new central spreadsheet named Email_Usage_Checker_DB
 * with all 5 worksheets, formatted headers, initial 9 sectors, default settings,
 * and the creating Google account added as the initial ACTIVE ADMIN.
 */
export async function createDatabaseSpreadsheet(
  accessToken: string,
  creatorEmail: string,
  creatorDisplayName: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string }> {
  const title = 'Email_Usage_Checker_DB';
  const orderedTabs = [
    SHEET_NAMES.USERS,
    SHEET_NAMES.SECTORS,
    SHEET_NAMES.EMAIL_RECORDS,
    SHEET_NAMES.ACTIVITY_LOGS,
    SHEET_NAMES.SETTINGS,
    SHEET_NAMES.DAILY_STATS,
  ];

  const created = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties: { title: string };
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(SHEETS_API_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title },
      sheets: orderedTabs.map((tabName, idx) => ({
        properties: {
          title: tabName,
          index: idx,
          gridProperties: {
            frozenRowCount: 1,
            columnCount: Math.max(SHEET_HEADERS[tabName].length, 8),
            rowCount: 1000,
          },
        },
      })),
    }),
  });

  const now = new Date().toISOString();
  const normalizedCreator = normalizeEmail(creatorEmail);
  const adminName = creatorDisplayName.trim() || normalizedCreator.split('@')[0];

  const initialSectorRows = INITIAL_SECTORS.map((s, idx) => [
    `SEC-${String(idx + 1).padStart(3, '0')}`,
    s.name,
    normalizeSectorName(s.name),
    s.description,
    'ACTIVE',
    now,
    normalizedCreator,
    now,
  ]);

  const initialSettingsRows = DEFAULT_SETTINGS.map((st) => [st.key, st.value, st.description]);

  const initialAdminRow = [
    generateId('USR'),
    normalizedCreator,
    adminName,
    'ADMIN',
    'ACTIVE',
    now,
    now,
    'SYSTEM_BOOTSTRAP',
  ];

  const initLogRow = [
    generateId('LOG'),
    'LOGIN',
    '',
    '',
    'INITIALIZED',
    normalizedCreator,
    now,
    'Created Email_Usage_Checker_DB spreadsheet and registered initial administrator.',
  ];

  await batchWriteValues(created.spreadsheetId, accessToken, [
    {
      range: `'${SHEET_NAMES.USERS}'!A1`,
      values: [[...SHEET_HEADERS[SHEET_NAMES.USERS]], initialAdminRow],
    },
    {
      range: `'${SHEET_NAMES.SECTORS}'!A1`,
      values: [[...SHEET_HEADERS[SHEET_NAMES.SECTORS]], ...initialSectorRows],
    },
    {
      range: `'${SHEET_NAMES.EMAIL_RECORDS}'!A1`,
      values: [[...SHEET_HEADERS[SHEET_NAMES.EMAIL_RECORDS]]],
    },
    {
      range: `'${SHEET_NAMES.ACTIVITY_LOGS}'!A1`,
      values: [[...SHEET_HEADERS[SHEET_NAMES.ACTIVITY_LOGS]], initLogRow],
    },
    {
      range: `'${SHEET_NAMES.SETTINGS}'!A1`,
      values: [[...SHEET_HEADERS[SHEET_NAMES.SETTINGS]], ...initialSettingsRows],
    },
    {
      range: `'${SHEET_NAMES.DAILY_STATS}'!A1`,
      values: [[...SHEET_HEADERS[SHEET_NAMES.DAILY_STATS]]],
    },
  ]);

  try {
    const sheetIds = created.sheets.map((s) => s.properties.sheetId);
    await formatHeaderRows(created.spreadsheetId, accessToken, sheetIds);
  } catch {
    // Non-fatal: formatting is cosmetic and data is already persisted.
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl:
      created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
    title: created.properties?.title || title,
  };
}

/**
 * Inspect an existing spreadsheet and add any missing worksheets, headers,
 * or default sectors/settings WITHOUT overwriting existing rows.
 */
export async function ensureDatabaseSchema(
  spreadsheetId: string,
  accessToken: string,
  currentUserEmail: string,
  currentUserName: string
): Promise<{ createdTabs: string[]; initializedFirstAdmin: boolean }> {
  const meta = await sheetsFetch<{
    spreadsheetId: string;
    properties: { title: string };
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title)`,
    accessToken
  );

  const existingTitles = new Set(meta.sheets.map((s) => s.properties.title));
  const requiredTabs = [
    SHEET_NAMES.USERS,
    SHEET_NAMES.SECTORS,
    SHEET_NAMES.EMAIL_RECORDS,
    SHEET_NAMES.ACTIVITY_LOGS,
    SHEET_NAMES.SETTINGS,
    SHEET_NAMES.DAILY_STATS,
  ];

  const missingTabs = requiredTabs.filter((t) => !existingTitles.has(t));
  let addedSheetIds: number[] = [];

  if (missingTabs.length > 0) {
    const res = await sheetsFetch<{
      replies: Array<{ addSheet?: { properties: { sheetId: number; title: string } } }>;
    }>(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: missingTabs.map((tabName) => ({
          addSheet: {
            properties: {
              title: tabName,
              gridProperties: {
                frozenRowCount: 1,
                columnCount: Math.max(SHEET_HEADERS[tabName].length, 8),
                rowCount: 1000,
              },
            },
          },
        })),
      }),
    });
    addedSheetIds = res.replies
      .map((r) => r.addSheet?.properties.sheetId)
      .filter((id): id is number => typeof id === 'number');
  }

  // Batch read A1:K2 for all 5 tabs to check headers & empty state
  const ranges = requiredTabs.map((t) => `ranges=${encodeRange(t, 'A1:K5')}`).join('&');
  const existingData = await sheetsFetch<{
    valueRanges: Array<{ range: string; values?: string[][] }>;
  }>(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchGet?${ranges}`, accessToken);

  const updates: Array<{ range: string; values: string[][] }> = [];
  const now = new Date().toISOString();
  const normalizedUser = normalizeEmail(currentUserEmail);
  let initializedFirstAdmin = false;

  requiredTabs.forEach((tabName, idx) => {
    const values = existingData.valueRanges?.[idx]?.values || [];
    const hasHeader = values.length > 0 && values[0].some((cell) => String(cell ?? '').trim().length > 0);
    const hasDataRows = values.length > 1 && values.slice(1).some((row) => row.some((c) => String(c ?? '').trim().length > 0));

    if (!hasHeader) {
      const rowsToWrite: string[][] = [[...SHEET_HEADERS[tabName]]];
      if (tabName === SHEET_NAMES.SECTORS && !hasDataRows) {
        INITIAL_SECTORS.forEach((s, i) => {
          rowsToWrite.push([
            `SEC-${String(i + 1).padStart(3, '0')}`,
            s.name,
            normalizeSectorName(s.name),
            s.description,
            'ACTIVE',
            now,
            normalizedUser,
            now,
          ]);
        });
      } else if (tabName === SHEET_NAMES.SETTINGS && !hasDataRows) {
        DEFAULT_SETTINGS.forEach((st) => rowsToWrite.push([st.key, st.value, st.description]));
      }
      updates.push({ range: `'${tabName}'!A1`, values: rowsToWrite });
    } else if (tabName === SHEET_NAMES.SECTORS && !hasDataRows) {
      updates.push({
        range: `'${SHEET_NAMES.SECTORS}'!A2`,
        values: INITIAL_SECTORS.map((s, i) => [
          `SEC-${String(i + 1).padStart(3, '0')}`,
          s.name,
          normalizeSectorName(s.name),
          s.description,
          'ACTIVE',
          now,
          normalizedUser,
          now,
        ]),
      });
    } else if (tabName === SHEET_NAMES.SETTINGS && !hasDataRows) {
      updates.push({
        range: `'${SHEET_NAMES.SETTINGS}'!A2`,
        values: DEFAULT_SETTINGS.map((st) => [st.key, st.value, st.description]),
      });
    }
  });

  if (updates.length > 0) {
    await batchWriteValues(spreadsheetId, accessToken, updates);
  }
  if (addedSheetIds.length > 0) {
    try {
      await formatHeaderRows(spreadsheetId, accessToken, addedSheetIds);
    } catch {
      // Non-fatal
    }
  }

  return { createdTabs: missingTabs, initializedFirstAdmin };
}

/**
 * Batch-load the entire database snapshot in one metadata + one batchGet call.
 */
export async function loadDatabaseSnapshot(
  spreadsheetId: string,
  accessToken: string
): Promise<DatabaseSnapshot> {
  const meta = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl?: string;
    properties: { title: string };
    sheets: Array<{ properties: { title: string } }>;
  }>(
    `${SHEETS_API_BASE}/${spreadsheetId}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
    accessToken
  );

  const tabTitles = new Set(meta.sheets.map((s) => s.properties.title));
  const orderedTabs = [
    SHEET_NAMES.USERS,
    SHEET_NAMES.SECTORS,
    SHEET_NAMES.EMAIL_RECORDS,
    SHEET_NAMES.ACTIVITY_LOGS,
    SHEET_NAMES.SETTINGS,
  ];
  const missing = orderedTabs.filter((t) => !tabTitles.has(t));
  if (missing.length > 0) {
    throw new SheetsApiError(
      `This spreadsheet is missing required worksheets: ${missing.join(', ')}. Use "Verify & Initialize Schema" to create them.`,
      400
    );
  }

  const hasDailyStats = tabTitles.has(SHEET_NAMES.DAILY_STATS);
  const tabsToFetch = hasDailyStats
    ? [...orderedTabs, SHEET_NAMES.DAILY_STATS]
    : orderedTabs;
  const ranges = tabsToFetch.map((t) => `ranges=${encodeRange(t, 'A1:K')}`).join('&');
  const data = await sheetsFetch<{
    valueRanges: Array<{ values?: string[][] }>;
  }>(`${SHEETS_API_BASE}/${spreadsheetId}/values:batchGet?${ranges}`, accessToken);

  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetTitle: meta.properties?.title || 'Email_Usage_Checker_DB',
    spreadsheetUrl:
      meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
    users: parseUsers(data.valueRanges?.[0]?.values || []),
    sectors: parseSectors(data.valueRanges?.[1]?.values || []),
    records: parseEmailRecords(data.valueRanges?.[2]?.values || []),
    logs: parseActivityLogs(data.valueRanges?.[3]?.values || []).reverse(),
    settings: parseSettings(data.valueRanges?.[4]?.values || []),
    dailyStats: hasDailyStats ? parseDailyStats(data.valueRanges?.[5]?.values || []) : [],
    lastSyncedAt: new Date().toISOString(),
  };
}

export async function recordActivityLog(
  spreadsheetId: string,
  accessToken: string,
  entry: {
    action: ActivityAction;
    email?: string;
    sectorName?: string;
    result: string;
    userEmail: string;
    details: string;
  }
): Promise<void> {
  try {
    await appendRow(spreadsheetId, accessToken, SHEET_NAMES.ACTIVITY_LOGS, [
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
    // Logging failures should not mask core API responses or crash the UI.
  }
}

async function ensureDailyStatsTab(
  spreadsheetId: string,
  accessToken: string
): Promise<boolean> {
  const meta = await sheetsFetch<{
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(`${SHEETS_API_BASE}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`, accessToken);

  if (meta.sheets.some((s) => s.properties.title === SHEET_NAMES.DAILY_STATS)) {
    return true;
  }

  const res = await sheetsFetch<{
    replies: Array<{ addSheet?: { properties: { sheetId: number; title: string } } }>;
  }>(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        {
          addSheet: {
            properties: {
              title: SHEET_NAMES.DAILY_STATS,
              gridProperties: {
                frozenRowCount: 1,
                columnCount: 8,
                rowCount: 1000,
              },
            },
          },
        },
      ],
    }),
  });

  await batchWriteValues(spreadsheetId, accessToken, [
    {
      range: `'${SHEET_NAMES.DAILY_STATS}'!A1`,
      values: [[...SHEET_HEADERS[SHEET_NAMES.DAILY_STATS]]],
    },
  ]);

  const newSheetId = res.replies?.[0]?.addSheet?.properties?.sheetId;
  if (typeof newSheetId === 'number') {
    try {
      await formatHeaderRows(spreadsheetId, accessToken, [newSheetId]);
    } catch {
      // Non-fatal cosmetic formatting
    }
  }
  return true;
}

/**
 * Compact 1-row-per-worker-per-day counter inside Daily_Stats.
 * Must be called under withWriteLock to prevent duplicate rows for the same day/worker.
 */
async function incrementDailyStatUnlocked(
  spreadsheetId: string,
  accessToken: string,
  workerEmail: string,
  workerName: string,
  kind: 'NEW' | 'DUPLICATE'
): Promise<void> {
  try {
    const normEmail = normalizeEmail(workerEmail);
    if (!normEmail) return;
    const today = getLocalDateKey();
    const now = new Date().toISOString();

    await ensureDailyStatsTab(spreadsheetId, accessToken);

    const range = encodeRange(SHEET_NAMES.DAILY_STATS, 'A1:F');
    const res = await sheetsFetch<{ values?: string[][] }>(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}`,
      accessToken
    );
    const stats = parseDailyStats(res.values || []);
    const existing = stats.find((s) => s.date === today && s.workerEmail === normEmail);
    const displayName = workerName.trim() || normEmail.split('@')[0];

    if (existing) {
      await updateRow(
        spreadsheetId,
        accessToken,
        SHEET_NAMES.DAILY_STATS,
        existing.rowIndex,
        'F',
        [
          existing.date,
          existing.workerEmail,
          displayName || existing.workerName,
          String(existing.newCount + (kind === 'NEW' ? 1 : 0)),
          String(existing.duplicateCount + (kind === 'DUPLICATE' ? 1 : 0)),
          now,
        ]
      );
    } else {
      await appendRow(spreadsheetId, accessToken, SHEET_NAMES.DAILY_STATS, [
        today,
        normEmail,
        displayName,
        String(kind === 'NEW' ? 1 : 0),
        String(kind === 'DUPLICATE' ? 1 : 0),
        now,
      ]);
    }
  } catch {
    // Non-fatal: daily summary counter must never break core check/register operations.
  }
}

export async function incrementDailyStat(
  spreadsheetId: string,
  accessToken: string,
  workerEmail: string,
  workerName: string,
  kind: 'NEW' | 'DUPLICATE'
): Promise<void> {
  return withWriteLock(() =>
    incrementDailyStatUnlocked(spreadsheetId, accessToken, workerEmail, workerName, kind)
  );
}

export async function updateUserLastLogin(
  spreadsheetId: string,
  accessToken: string,
  user: SheetUser
): Promise<void> {
  const now = new Date().toISOString();
  await updateRow(spreadsheetId, accessToken, SHEET_NAMES.USERS, user.rowIndex, 'H', [
    user.userId,
    user.googleEmail,
    user.displayName,
    user.role,
    user.status,
    user.createdAt,
    now,
    user.addedBy,
  ]);
  await recordActivityLog(spreadsheetId, accessToken, {
    action: 'LOGIN',
    result: 'ACCESS_GRANTED',
    userEmail: user.googleEmail,
    details: `Signed in with role ${user.role}.`,
  });
}

async function verifyFreshCaller(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  requireAdmin = false
): Promise<{ authorized: boolean; caller?: SheetUser; allUsers: SheetUser[]; reason?: string }> {
  const range = encodeRange(SHEET_NAMES.USERS, 'A1:H2000');
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}`,
    accessToken
  );
  const allUsers = parseUsers(res.values || []);
  const norm = normalizeEmail(callerEmail);
  const found = allUsers.find((u) => u.googleEmail === norm);
  if (!found) {
    return {
      authorized: false,
      allUsers,
      reason: 'Your Google account is not registered in the Users worksheet.',
    };
  }
  if (found.status !== 'ACTIVE') {
    return {
      authorized: false,
      caller: found,
      allUsers,
      reason: `Your account status is ${found.status}. Contact an administrator to activate your access.`,
    };
  }
  if (requireAdmin && found.role !== 'ADMIN') {
    return {
      authorized: false,
      caller: found,
      allUsers,
      reason: 'Administrator role is required to perform this action.',
    };
  }
  return { authorized: true, caller: found, allUsers };
}

async function fetchFreshSectors(
  spreadsheetId: string,
  accessToken: string
): Promise<SheetSector[]> {
  const range = encodeRange(SHEET_NAMES.SECTORS, 'A1:H2000');
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}`,
    accessToken
  );
  return parseSectors(res.values || []);
}

async function fetchFreshRecords(
  spreadsheetId: string,
  accessToken: string
): Promise<SheetEmailRecord[]> {
  const range = encodeRange(SHEET_NAMES.EMAIL_RECORDS, 'A1:K');
  const res = await sheetsFetch<{ values?: string[][] }>(
    `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}`,
    accessToken
  );
  return parseEmailRecords(res.values || []);
}

/**
 * Core Duplicate Detection Engine (Read-only check against live Google Sheets)
 */
export async function checkEmailAvailability(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  rawEmail: string,
  sectorId: string,
  notes: string
): Promise<ApiResponse<CheckResultData>> {
  const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, false);
  if (!authCheck.authorized || !authCheck.caller) {
    return {
      success: false,
      status: 'UNAUTHORIZED',
      message: authCheck.reason || 'Access denied.',
    };
  }

  const emailCheck = validateEmail(rawEmail);
  if (!emailCheck.valid) {
    return {
      success: false,
      status: 'ERROR',
      message: emailCheck.error || 'Invalid email address.',
    };
  }

  if (!sectorId) {
    return {
      success: false,
      status: 'ERROR',
      message: 'Please select a usage sector.',
    };
  }

  const [sectors, records] = await Promise.all([
    fetchFreshSectors(spreadsheetId, accessToken),
    fetchFreshRecords(spreadsheetId, accessToken),
  ]);

  const sector = sectors.find((s) => s.sectorId === sectorId);
  if (!sector) {
    return {
      success: false,
      status: 'ERROR',
      message: 'The selected sector could not be found in the database.',
    };
  }
  if (sector.status !== 'ACTIVE') {
    return {
      success: false,
      status: 'ERROR',
      message: `The sector "${sector.sectorName}" is inactive and cannot accept new registrations.`,
    };
  }

  // Mandatory duplicate policy:
  // Normalized_Email + Sector_ID (archived records continue to reserve the slot)
  const existing = records.find(
    (r) => r.normalizedEmail === emailCheck.normalized && r.sectorId === sector.sectorId
  );

  const now = new Date().toISOString();

  if (existing) {
    // Track only 1 compact summary row per worker per day in Daily_Stats (never wastes Activity_Logs rows)
    await incrementDailyStat(
      spreadsheetId,
      accessToken,
      authCheck.caller.googleEmail,
      authCheck.caller.displayName || authCheck.caller.googleEmail,
      'DUPLICATE'
    );
    return {
      success: true,
      status: 'DUPLICATE',
      message: 'This email has already been registered in this sector.',
      data: {
        email: rawEmail.trim(),
        normalizedEmail: emailCheck.normalized,
        sectorId: sector.sectorId,
        sectorName: sector.sectorName,
        notes: notes.trim(),
        checkedAt: now,
        checkedBy: authCheck.caller.displayName || authCheck.caller.googleEmail,
        existingRecord: existing,
      },
    };
  }

  return {
    success: true,
    status: 'AVAILABLE',
    message: 'This email has not been registered in the selected sector.',
    data: {
      email: rawEmail.trim(),
      normalizedEmail: emailCheck.normalized,
      sectorId: sector.sectorId,
      sectorName: sector.sectorName,
      notes: notes.trim(),
      checkedAt: now,
      checkedBy: authCheck.caller.displayName || authCheck.caller.googleEmail,
    },
  };
}

/**
 * Register a new email-sector record.
 * Always re-verifies authorization, sector status, and duplicate state inside the write lock.
 */
export async function registerEmailRecord(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  rawEmail: string,
  sectorId: string,
  notes: string
): Promise<ApiResponse<SheetEmailRecord | CheckResultData>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, false);
    if (!authCheck.authorized || !authCheck.caller) {
      return {
        success: false,
        status: 'UNAUTHORIZED',
        message: authCheck.reason || 'Access denied.',
      };
    }

    const emailCheck = validateEmail(rawEmail);
    if (!emailCheck.valid) {
      return {
        success: false,
        status: 'ERROR',
        message: emailCheck.error || 'Invalid email address.',
      };
    }

    const [sectors, records] = await Promise.all([
      fetchFreshSectors(spreadsheetId, accessToken),
      fetchFreshRecords(spreadsheetId, accessToken),
    ]);

    const sector = sectors.find((s) => s.sectorId === sectorId);
    if (!sector || sector.status !== 'ACTIVE') {
      return {
        success: false,
        status: 'ERROR',
        message: 'Selected sector is missing or inactive.',
      };
    }

    // Re-check duplicates right before saving (never trust prior frontend checks)
    const duplicate = records.find(
      (r) => r.normalizedEmail === emailCheck.normalized && r.sectorId === sector.sectorId
    );
    if (duplicate) {
      await incrementDailyStatUnlocked(
        spreadsheetId,
        accessToken,
        authCheck.caller.googleEmail,
        authCheck.caller.displayName || authCheck.caller.googleEmail,
        'DUPLICATE'
      );
      return {
        success: true,
        status: 'DUPLICATE',
        message: 'Registration blocked: this email was already registered in this sector.',
        data: {
          email: rawEmail.trim(),
          normalizedEmail: emailCheck.normalized,
          sectorId: sector.sectorId,
          sectorName: sector.sectorName,
          notes: notes.trim(),
          checkedAt: new Date().toISOString(),
          checkedBy: authCheck.caller.displayName || authCheck.caller.googleEmail,
          existingRecord: duplicate,
        },
      };
    }

    const now = new Date().toISOString();
    const recordId = generateId('REC');
    const cleanEmail = rawEmail.trim();
    const cleanNotes = notes.trim().slice(0, 500);
    const createdBy = authCheck.caller.displayName || authCheck.caller.googleEmail;

    await appendRow(spreadsheetId, accessToken, SHEET_NAMES.EMAIL_RECORDS, [
      recordId,
      cleanEmail,
      emailCheck.normalized,
      sector.sectorId,
      sector.sectorName,
      cleanNotes,
      'ACTIVE',
      now,
      createdBy,
      authCheck.caller.googleEmail,
      now,
    ]);

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'EMAIL_REGISTER',
      email: emailCheck.normalized,
      sectorName: sector.sectorName,
      result: 'REGISTERED',
      userEmail: authCheck.caller.googleEmail,
      details: `Registered record ${recordId}${cleanNotes ? ' with notes' : ''}.`,
    });

    await incrementDailyStatUnlocked(
      spreadsheetId,
      accessToken,
      authCheck.caller.googleEmail,
      createdBy,
      'NEW'
    );

    const newRecord: SheetEmailRecord = {
      rowIndex: records.length + 2,
      recordId,
      email: cleanEmail,
      normalizedEmail: emailCheck.normalized,
      sectorId: sector.sectorId,
      sectorName: sector.sectorName,
      notes: cleanNotes,
      status: 'ACTIVE',
      createdAt: now,
      createdBy,
      createdByEmail: authCheck.caller.googleEmail,
      updatedAt: now,
    };

    return {
      success: true,
      status: 'OK',
      message: `${emailCheck.normalized} has been registered in ${sector.sectorName}.`,
      data: newRecord,
    };
  });
}

export async function updateEmailRecordStatus(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  recordId: string,
  newStatus: RecordStatus,
  updatedNotes?: string
): Promise<ApiResponse<SheetEmailRecord>> {
  return withWriteLock(async () => {
    const requireAdmin = newStatus === 'ACTIVE'; // Only admins can restore archived records
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, requireAdmin);
    if (!authCheck.authorized || !authCheck.caller) {
      return {
        success: false,
        status: 'UNAUTHORIZED',
        message: authCheck.reason || 'Access denied.',
      };
    }

    const records = await fetchFreshRecords(spreadsheetId, accessToken);
    const target = records.find((r) => r.recordId === recordId);
    if (!target) {
      return { success: false, status: 'ERROR', message: 'Record not found.' };
    }

    const now = new Date().toISOString();
    const notesToSave = updatedNotes !== undefined ? updatedNotes.trim().slice(0, 500) : target.notes;

    await updateRow(spreadsheetId, accessToken, SHEET_NAMES.EMAIL_RECORDS, target.rowIndex, 'K', [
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

    await recordActivityLog(spreadsheetId, accessToken, {
      action: newStatus === 'ARCHIVED' ? 'EMAIL_ARCHIVE' : updatedNotes !== undefined ? 'EMAIL_UPDATE' : 'EMAIL_RESTORE',
      email: target.normalizedEmail,
      sectorName: target.sectorName,
      result: newStatus,
      userEmail: authCheck.caller.googleEmail,
      details: `Updated record ${target.recordId} status to ${newStatus}.`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Record ${target.recordId} updated to ${newStatus}.`,
      data: { ...target, status: newStatus, notes: notesToSave, updatedAt: now },
    };
  });
}

export async function createSector(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  sectorName: string,
  description: string
): Promise<ApiResponse<SheetSector>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, true);
    if (!authCheck.authorized || !authCheck.caller) {
      return { success: false, status: 'UNAUTHORIZED', message: authCheck.reason || 'Access denied.' };
    }

    const cleanName = sectorName.trim();
    const normalized = normalizeSectorName(cleanName);
    if (!cleanName || cleanName.length > 80) {
      return { success: false, status: 'ERROR', message: 'Enter a valid sector name (1–80 characters).' };
    }

    const sectors = await fetchFreshSectors(spreadsheetId, accessToken);
    if (sectors.some((s) => s.normalizedSectorName === normalized)) {
      return {
        success: false,
        status: 'DUPLICATE',
        message: `A sector named "${cleanName}" already exists.`,
      };
    }

    const now = new Date().toISOString();
    const sectorId = generateId('SEC');
    const cleanDesc = description.trim().slice(0, 240);

    await appendRow(spreadsheetId, accessToken, SHEET_NAMES.SECTORS, [
      sectorId,
      cleanName,
      normalized,
      cleanDesc,
      'ACTIVE',
      now,
      authCheck.caller.googleEmail,
      now,
    ]);

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'SECTOR_CREATE',
      sectorName: cleanName,
      result: 'CREATED',
      userEmail: authCheck.caller.googleEmail,
      details: `Created sector ${sectorId}.`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Sector "${cleanName}" created.`,
      data: {
        rowIndex: sectors.length + 2,
        sectorId,
        sectorName: cleanName,
        normalizedSectorName: normalized,
        description: cleanDesc,
        status: 'ACTIVE',
        createdAt: now,
        createdBy: authCheck.caller.googleEmail,
        updatedAt: now,
      },
    };
  });
}

export async function updateSector(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  sectorId: string,
  updates: { sectorName: string; description: string; status: SectorStatus }
): Promise<ApiResponse<SheetSector>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, true);
    if (!authCheck.authorized || !authCheck.caller) {
      return { success: false, status: 'UNAUTHORIZED', message: authCheck.reason || 'Access denied.' };
    }

    const sectors = await fetchFreshSectors(spreadsheetId, accessToken);
    const target = sectors.find((s) => s.sectorId === sectorId);
    if (!target) {
      return { success: false, status: 'ERROR', message: 'Sector not found.' };
    }

    const cleanName = updates.sectorName.trim();
    const normalized = normalizeSectorName(cleanName);
    if (!cleanName || cleanName.length > 80) {
      return { success: false, status: 'ERROR', message: 'Enter a valid sector name (1–80 characters).' };
    }

    if (sectors.some((s) => s.sectorId !== sectorId && s.normalizedSectorName === normalized)) {
      return {
        success: false,
        status: 'DUPLICATE',
        message: `Another sector named "${cleanName}" already exists.`,
      };
    }

    const now = new Date().toISOString();
    const cleanDesc = updates.description.trim().slice(0, 240);

    await updateRow(spreadsheetId, accessToken, SHEET_NAMES.SECTORS, target.rowIndex, 'H', [
      target.sectorId,
      cleanName,
      normalized,
      cleanDesc,
      updates.status,
      target.createdAt,
      target.createdBy,
      now,
    ]);

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'SECTOR_UPDATE',
      sectorName: cleanName,
      result: updates.status,
      userEmail: authCheck.caller.googleEmail,
      details: `Updated sector ${target.sectorId} (status: ${updates.status}).`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Sector "${cleanName}" updated.`,
      data: {
        ...target,
        sectorName: cleanName,
        normalizedSectorName: normalized,
        description: cleanDesc,
        status: updates.status,
        updatedAt: now,
      },
    };
  });
}

export async function createAuthorizedUser(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  googleEmail: string,
  displayName: string,
  role: UserRole,
  status: UserStatus
): Promise<ApiResponse<SheetUser>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, true);
    if (!authCheck.authorized || !authCheck.caller) {
      return { success: false, status: 'UNAUTHORIZED', message: authCheck.reason || 'Access denied.' };
    }

    const emailCheck = validateEmail(googleEmail);
    if (!emailCheck.valid) {
      return { success: false, status: 'ERROR', message: emailCheck.error || 'Enter a valid Google email.' };
    }

    if (authCheck.allUsers.some((u) => u.googleEmail === emailCheck.normalized)) {
      return {
        success: false,
        status: 'DUPLICATE',
        message: `${emailCheck.normalized} is already listed in the Users worksheet.`,
      };
    }

    const now = new Date().toISOString();
    const userId = generateId('USR');
    const cleanName = displayName.trim() || emailCheck.normalized.split('@')[0];

    await appendRow(spreadsheetId, accessToken, SHEET_NAMES.USERS, [
      userId,
      emailCheck.normalized,
      cleanName,
      role,
      status,
      now,
      '',
      authCheck.caller.googleEmail,
    ]);

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'USER_CREATE',
      email: emailCheck.normalized,
      result: `${role}/${status}`,
      userEmail: authCheck.caller.googleEmail,
      details: `Added authorized user ${emailCheck.normalized} as ${role} (${status}).`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Added ${emailCheck.normalized} as ${role}.`,
      data: {
        rowIndex: authCheck.allUsers.length + 2,
        userId,
        googleEmail: emailCheck.normalized,
        displayName: cleanName,
        role,
        status,
        createdAt: now,
        lastLogin: '',
        addedBy: authCheck.caller.googleEmail,
      },
    };
  });
}

export async function updateAuthorizedUser(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  userId: string,
  updates: { role: UserRole; status: UserStatus; displayName?: string }
): Promise<ApiResponse<SheetUser>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, true);
    if (!authCheck.authorized || !authCheck.caller) {
      return { success: false, status: 'UNAUTHORIZED', message: authCheck.reason || 'Access denied.' };
    }

    const target = authCheck.allUsers.find((u) => u.userId === userId);
    if (!target) {
      return { success: false, status: 'ERROR', message: 'User not found.' };
    }

    // Prevent accidental deactivation or demotion of the last active administrator
    const isCurrentlyActiveAdmin = target.role === 'ADMIN' && target.status === 'ACTIVE';
    const willRemainActiveAdmin = updates.role === 'ADMIN' && updates.status === 'ACTIVE';
    if (isCurrentlyActiveAdmin && !willRemainActiveAdmin) {
      const activeAdminCount = authCheck.allUsers.filter(
        (u) => u.role === 'ADMIN' && u.status === 'ACTIVE'
      ).length;
      if (activeAdminCount <= 1) {
        return {
          success: false,
          status: 'ERROR',
          message: 'Cannot deactivate or demote the last active administrator.',
        };
      }
    }

    const cleanName = (updates.displayName ?? target.displayName).trim() || target.googleEmail.split('@')[0];

    await updateRow(spreadsheetId, accessToken, SHEET_NAMES.USERS, target.rowIndex, 'H', [
      target.userId,
      target.googleEmail,
      cleanName,
      updates.role,
      updates.status,
      target.createdAt,
      target.lastLogin,
      target.addedBy,
    ]);

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'USER_STATUS_CHANGE',
      email: target.googleEmail,
      result: `${updates.role}/${updates.status}`,
      userEmail: authCheck.caller.googleEmail,
      details: `Updated ${target.googleEmail} from ${target.role}/${target.status} to ${updates.role}/${updates.status}.`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Updated ${target.googleEmail} (${updates.role} · ${updates.status}).`,
      data: {
        ...target,
        displayName: cleanName,
        role: updates.role,
        status: updates.status,
      },
    };
  });
}

export async function updateSettingValue(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  settingKey: string,
  newValue: string,
  defaultDescription?: string
): Promise<ApiResponse<SheetSetting>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, true);
    if (!authCheck.authorized || !authCheck.caller) {
      return { success: false, status: 'UNAUTHORIZED', message: authCheck.reason || 'Access denied.' };
    }

    const range = encodeRange(SHEET_NAMES.SETTINGS, 'A1:C200');
    const res = await sheetsFetch<{ values?: string[][] }>(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}`,
      accessToken
    );
    const settings = parseSettings(res.values || []);
    const target = settings.find((s) => s.key === settingKey);
    const cleaned = newValue.trim();

    if (!target) {
      const desc = defaultDescription || 'Application setting.';
      await appendRow(spreadsheetId, accessToken, SHEET_NAMES.SETTINGS, [
        settingKey,
        cleaned,
        desc,
      ]);
      await recordActivityLog(spreadsheetId, accessToken, {
        action: 'SETTINGS_UPDATE',
        result: 'UPDATED',
        userEmail: authCheck.caller.googleEmail,
        details: `Created setting ${settingKey}.`,
      });
      return {
        success: true,
        status: 'OK',
        message: `Saved setting ${settingKey}.`,
        data: { rowIndex: settings.length + 2, key: settingKey, value: cleaned, description: desc },
      };
    }

    await updateRow(spreadsheetId, accessToken, SHEET_NAMES.SETTINGS, target.rowIndex, 'C', [
      target.key,
      cleaned,
      target.description,
    ]);

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'SETTINGS_UPDATE',
      result: 'UPDATED',
      userEmail: authCheck.caller.googleEmail,
      details: `Changed setting ${target.key} to "${cleaned}".`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Saved setting ${target.key}.`,
      data: { ...target, value: cleaned },
    };
  });
}

async function deleteSheetRowsByRowIndices(
  spreadsheetId: string,
  accessToken: string,
  sheetName: string,
  rowIndices: number[]
): Promise<number> {
  // Filter out header row (row 1) and deduplicate; sort descending so earlier deletions never shift later targets.
  const uniqueDesc = Array.from(
    new Set(rowIndices.filter((n) => Number.isInteger(n) && n >= 2))
  ).sort((a, b) => b - a);

  if (uniqueDesc.length === 0) return 0;

  const meta = await sheetsFetch<{
    sheets: Array<{ properties: { sheetId: number; title: string } }>;
  }>(`${SHEETS_API_BASE}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`, accessToken);

  const targetSheet = meta.sheets.find((s) => s.properties.title === sheetName);
  if (!targetSheet) {
    throw new SheetsApiError(`Worksheet "${sheetName}" not found.`, 404);
  }
  const sheetId = targetSheet.properties.sheetId;

  // Group contiguous descending row numbers into minimal deleteDimension requests
  const requests: Array<{
    deleteDimension: {
      range: { sheetId: number; dimension: 'ROWS'; startIndex: number; endIndex: number };
    };
  }> = [];

  let rangeEnd = uniqueDesc[0];
  let rangeStart = uniqueDesc[0];
  for (let i = 1; i < uniqueDesc.length; i++) {
    if (uniqueDesc[i] === rangeStart - 1) {
      rangeStart = uniqueDesc[i];
    } else {
      requests.push({
        deleteDimension: {
          range: {
            sheetId,
            dimension: 'ROWS',
            startIndex: rangeStart - 1, // 0-indexed inclusive
            endIndex: rangeEnd, // 0-indexed exclusive
          },
        },
      });
      rangeEnd = uniqueDesc[i];
      rangeStart = uniqueDesc[i];
    }
  }
  requests.push({
    deleteDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: rangeStart - 1,
        endIndex: rangeEnd,
      },
    },
  });

  await sheetsFetch(`${SHEETS_API_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ requests }),
  });

  return uniqueDesc.length;
}

/**
 * Permanently delete selected Activity_Logs rows (ADMIN only).
 * Matches strictly by non-empty Log_ID against a fresh sheet read inside the write lock.
 */
export async function deleteActivityLogs(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  logIds: string[]
): Promise<ApiResponse<{ deletedCount: number }>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, true);
    if (!authCheck.authorized || !authCheck.caller) {
      return {
        success: false,
        status: 'UNAUTHORIZED',
        message: authCheck.reason || 'Administrator role is required to delete history logs.',
      };
    }

    const idSet = new Set(logIds.map((id) => id.trim()).filter(Boolean));
    if (idSet.size === 0) {
      return { success: false, status: 'ERROR', message: 'No activity logs selected for deletion.' };
    }

    const range = encodeRange(SHEET_NAMES.ACTIVITY_LOGS, 'A1:H');
    const res = await sheetsFetch<{ values?: string[][] }>(
      `${SHEETS_API_BASE}/${spreadsheetId}/values/${range}`,
      accessToken
    );
    const logs = parseActivityLogs(res.values || []);
    const matchedRows = logs.filter((l) => l.logId && idSet.has(l.logId)).map((l) => l.rowIndex);

    if (matchedRows.length === 0) {
      return {
        success: false,
        status: 'ERROR',
        message: 'Selected activity logs were not found in the sheet.',
      };
    }

    const deletedCount = await deleteSheetRowsByRowIndices(
      spreadsheetId,
      accessToken,
      SHEET_NAMES.ACTIVITY_LOGS,
      matchedRows
    );

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'LOG_CLEANUP',
      result: 'DELETED',
      userEmail: authCheck.caller.googleEmail,
      details: `Permanently deleted ${deletedCount} activity history log(s).`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Deleted ${deletedCount} activity log${deletedCount === 1 ? '' : 's'}.`,
      data: { deletedCount },
    };
  });
}

/**
 * Permanently delete selected Email_Records rows (ADMIN only).
 * Note: Deleting an email record frees its email-sector combination for future registration.
 */
export async function deleteEmailRecords(
  spreadsheetId: string,
  accessToken: string,
  callerEmail: string,
  recordIds: string[]
): Promise<ApiResponse<{ deletedCount: number }>> {
  return withWriteLock(async () => {
    const authCheck = await verifyFreshCaller(spreadsheetId, accessToken, callerEmail, true);
    if (!authCheck.authorized || !authCheck.caller) {
      return {
        success: false,
        status: 'UNAUTHORIZED',
        message: authCheck.reason || 'Administrator role is required to delete email records.',
      };
    }

    const idSet = new Set(recordIds.map((id) => id.trim()).filter(Boolean));
    if (idSet.size === 0) {
      return { success: false, status: 'ERROR', message: 'No email records selected for deletion.' };
    }

    const records = await fetchFreshRecords(spreadsheetId, accessToken);
    const matchedRows = records
      .filter((r) => r.recordId && idSet.has(r.recordId))
      .map((r) => r.rowIndex);

    if (matchedRows.length === 0) {
      return {
        success: false,
        status: 'ERROR',
        message: 'Selected email records were not found in the sheet.',
      };
    }

    const deletedCount = await deleteSheetRowsByRowIndices(
      spreadsheetId,
      accessToken,
      SHEET_NAMES.EMAIL_RECORDS,
      matchedRows
    );

    await recordActivityLog(spreadsheetId, accessToken, {
      action: 'EMAIL_DELETE',
      result: 'DELETED',
      userEmail: authCheck.caller.googleEmail,
      details: `Permanently deleted ${deletedCount} email record(s) from Email_Records.`,
    });

    return {
      success: true,
      status: 'OK',
      message: `Deleted ${deletedCount} email record${deletedCount === 1 ? '' : 's'}.`,
      data: { deletedCount },
    };
  });
}

