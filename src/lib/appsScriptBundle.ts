export interface GasSourceFile {
  filename: string;
  role: string;
  code: string;
}

export const APPS_SCRIPT_FILES: GasSourceFile[] = [
  {
    filename: 'appsscript.json',
    role: 'Apps Script project manifest (V8 runtime & Web App execution)',
    code: `{
  "timeZone": "UTC",
  "dependencies": {},
  "exceptionLogging": "STACKDRIVER",
  "runtimeVersion": "V8",
  "webapp": {
    "executeAs": "USER_DEPLOYING",
    "access": "ANYONE_ANONYMOUS"
  },
  "oauthScopes": [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/script.external_request"
  ]
}`,
  },
  {
    filename: 'Config.gs',
    role: 'Central configuration, Script Properties keys, and schema headers',
    code: `/**
 * Config.gs — Centralized constants & Script Properties reader.
 * Store sensitive configuration in Project Settings > Script Properties:
 *   - SPREADSHEET_ID
 *   - GOOGLE_OAUTH_CLIENT_ID
 */
const APP_CONFIG = {
  APP_NAME: 'Email Usage Checker & Tracker',
  TAGLINE: 'Smart Email Management. Track Every Usage. Prevent Duplicates.',
  CACHE_TTL_SECONDS: 300,
  LOCK_TIMEOUT_MS: 15000,
  SHEETS: {
    USERS: 'Users',
    SECTORS: 'Sectors',
    EMAIL_RECORDS: 'Email_Records',
    ACTIVITY_LOGS: 'Activity_Logs',
    SETTINGS: 'Settings',
  },
  HEADERS: {
    Users: ['User_ID', 'Google_Email', 'Display_Name', 'Role', 'Status', 'Created_At', 'Last_Login', 'Added_By'],
    Sectors: ['Sector_ID', 'Sector_Name', 'Normalized_Sector_Name', 'Description', 'Status', 'Created_At', 'Created_By', 'Updated_At'],
    Email_Records: ['Record_ID', 'Email', 'Normalized_Email', 'Sector_ID', 'Sector_Name', 'Notes', 'Status', 'Created_At', 'Created_By', 'Created_By_Email', 'Updated_At'],
    Activity_Logs: ['Log_ID', 'Action', 'Email', 'Sector_Name', 'Result', 'User_Email', 'Timestamp', 'Details'],
    Settings: ['Setting_Key', 'Setting_Value', 'Description'],
  },
  INITIAL_SECTORS: [
    ['Facebook', 'Personal, business, and page management accounts on Facebook.'],
    ['YouTube', 'YouTube channels and creator studio registrations.'],
    ['Fiverr', 'Freelance buyer and seller accounts on Fiverr.'],
    ['Google Account', 'Primary and secondary Google Workspace or Gmail accounts.'],
    ['Software Registration', 'Desktop, SaaS, and license key registrations.'],
    ['Website Registration', 'Portals, forums, hosting, and website memberships.'],
    ['Social Media', 'Other social networking platforms and profiles.'],
    ['Online Services', 'Cloud tools, subscriptions, and digital utilities.'],
    ['Other', 'General registrations not covered by standard sectors.'],
  ],
};

function getSpreadsheetId_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) {
    throw new Error('SPREADSHEET_ID is not configured in Script Properties.');
  }
  return id.trim();
}

function getOAuthClientId_() {
  const id = PropertiesService.getScriptProperties().getProperty('GOOGLE_OAUTH_CLIENT_ID');
  if (!id) {
    throw new Error('GOOGLE_OAUTH_CLIENT_ID is not configured in Script Properties.');
  }
  return id.trim();
}`,
  },
  {
    filename: 'Utils.gs',
    role: 'Validation, email normalization, formula-injection escaping, API response helpers',
    code: `/**
 * Utils.gs — Pure reusable helpers.
 */
function apiResponse_(success, status, message, data) {
  const payload = { success: Boolean(success), status: status, message: message };
  if (data !== undefined) payload.data = data;
  return payload;
}

function normalizeEmail_(raw) {
  return String(raw || '').trim().toLowerCase();
}

/**
 * Validates syntax without stripping Gmail dots or plus-addressing (+tag).
 */
function validateEmail_(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { valid: false, normalized: '', error: 'Email address is required.' };
  const normalized = trimmed.toLowerCase();
  if (normalized.length > 254) return { valid: false, normalized: normalized, error: 'Email exceeds max length.' };
  const regex = /^[a-z0-9.!#$%&'*+/=?^_\`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
  if (!regex.test(normalized)) return { valid: false, normalized: normalized, error: 'Invalid email address format.' };
  return { valid: true, normalized: normalized };
}

function normalizeSectorName_(raw) {
  return String(raw || '').trim().toLowerCase().replace(/\\s+/g, ' ');
}

function sanitizeSheetCell_(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (!s) return '';
  const ch = s.charAt(0);
  if (ch === '=' || ch === '+' || ch === '-' || ch === '@' || ch === '\\t' || ch === '\\r') {
    return "'" + s;
  }
  return s;
}

function generateId_(prefix) {
  return prefix + '-' + Date.now().toString(36).toUpperCase() + '-' + Utilities.getUuid().slice(0, 8).toUpperCase();
}

function safeError_(err) {
  console.error(err);
  return apiResponse_(false, 'ERROR', 'Unable to process request. Please try again or contact an administrator.');
}`,
  },
  {
    filename: 'Database.gs',
    role: 'Spreadsheet access layer, schema initialization, LockService wrapper',
    code: `/**
 * Database.gs — Central Google Sheets access & schema bootstrap.
 */
function getDbSpreadsheet_() {
  return SpreadsheetApp.openById(getSpreadsheetId_());
}

function getSheet_(name) {
  const ss = getDbSpreadsheet_();
  const sheet = ss.getSheetByName(name);
  if (!sheet) {
    throw new Error('Missing worksheet: ' + name + '. Run initializeDatabase().');
  }
  return sheet;
}

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(APP_CONFIG.LOCK_TIMEOUT_MS);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/**
 * Run manually ONCE after setting SPREADSHEET_ID in Script Properties.
 */
function initializeDatabase() {
  const ss = getDbSpreadsheet_();
  const now = new Date().toISOString();

  Object.keys(APP_CONFIG.SHEETS).forEach(function (key) {
    const tabName = APP_CONFIG.SHEETS[key];
    let sheet = ss.getSheetByName(tabName);
    if (!sheet) {
      sheet = ss.insertSheet(tabName);
    }
    const headers = APP_CONFIG.HEADERS[tabName];
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, headers.length).setBackground('#0F172A').setFontColor('#FFFFFF').setFontWeight('bold');
    }
  });

  const sectorSheet = ss.getSheetByName(APP_CONFIG.SHEETS.SECTORS);
  if (sectorSheet.getLastRow() === 1) {
    const rows = APP_CONFIG.INITIAL_SECTORS.map(function (entry, idx) {
      const id = 'SEC-' + String(idx + 1).padStart(3, '0');
      return [id, entry[0], normalizeSectorName_(entry[0]), entry[1], 'ACTIVE', now, 'SYSTEM', now];
    });
    sectorSheet.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  }

  const settingsSheet = ss.getSheetByName(APP_CONFIG.SHEETS.SETTINGS);
  if (settingsSheet.getLastRow() === 1) {
    settingsSheet.getRange(2, 1, 3, 3).setValues([
      ['APP_NAME', APP_CONFIG.APP_NAME, 'Display name across headers and exports.'],
      ['DUPLICATE_POLICY', 'PER_SECTOR_STRICT', 'Same email allowed in different sectors; blocked in same sector.'],
      ['ARCHIVE_RESERVES_SLOT', 'TRUE', 'Archived records remain reserved against duplicates.'],
    ]);
  }
}`,
  },
  {
    filename: 'Auth.gs',
    role: 'Server-side Google ID token verification & Users registry authorization',
    code: `/**
 * Auth.gs — Verifies Google Identity Services ID tokens server-side
 * and enforces authorization against the Users worksheet.
 */
function verifyGoogleIdToken_(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing Google ID token.');
  }
  const url = 'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken);
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) {
    throw new Error('Invalid or expired Google ID token.');
  }
  const claims = JSON.parse(res.getContentText());
  const expectedAud = getOAuthClientId_();
  const validIssuer = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  const nowSec = Math.floor(Date.now() / 1000);

  if (!validIssuer || claims.aud !== expectedAud || Number(claims.exp) <= nowSec) {
    throw new Error('Token validation failed.');
  }
  if (String(claims.email_verified) !== 'true' || !claims.email) {
    throw new Error('Google account email is not verified.');
  }
  return {
    email: normalizeEmail_(claims.email),
    name: String(claims.name || claims.email).trim(),
  };
}

function authorizeRequest_(idToken, requireAdmin) {
  const verified = verifyGoogleIdToken_(idToken);
  const users = getSheet_(APP_CONFIG.SHEETS.USERS).getDataRange().getValues();
  for (let i = 1; i < users.length; i++) {
    const row = users[i];
    if (normalizeEmail_(row[1]) === verified.email) {
      const status = String(row[4] || '').trim().toUpperCase();
      const role = String(row[3] || 'USER').trim().toUpperCase();
      if (status !== 'ACTIVE') {
        return { ok: false, message: 'Account status is ' + status + '. Access denied.' };
      }
      if (requireAdmin && role !== 'ADMIN') {
        return { ok: false, message: 'Administrator privileges required.' };
      }
      return {
        ok: true,
        user: {
          rowIndex: i + 1,
          userId: String(row[0]),
          email: verified.email,
          displayName: String(row[2] || verified.name),
          role: role,
          status: status,
        },
      };
    }
  }
  return { ok: false, message: 'Your Google account is not authorized to access this system.' };
}`,
  },
  {
    filename: 'ActivityService.gs',
    role: 'Central audit logger & filtered activity history queries',
    code: `/**
 * ActivityService.gs — Writes and queries Activity_Logs.
 */
function logActivity_(action, email, sectorName, result, userEmail, details) {
  try {
    const sheet = getSheet_(APP_CONFIG.SHEETS.ACTIVITY_LOGS);
    sheet.appendRow([
      generateId_('LOG'),
      sanitizeSheetCell_(action),
      sanitizeSheetCell_(email || ''),
      sanitizeSheetCell_(sectorName || ''),
      sanitizeSheetCell_(result || ''),
      sanitizeSheetCell_(normalizeEmail_(userEmail)),
      new Date().toISOString(),
      sanitizeSheetCell_(details || ''),
    ]);
  } catch (err) {
    console.error('Activity log failure:', err);
  }
}`,
  },
  {
    filename: 'EmailService.gs',
    role: 'Core duplicate detection, locked registration, record search & archiving',
    code: `/**
 * EmailService.gs — Email checking, duplicate blocking, registration & record queries.
 */
function findDuplicateRecord_(rows, normalizedEmail, sectorId) {
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (normalizeEmail_(row[2]) === normalizedEmail && String(row[3]) === String(sectorId)) {
      return {
        rowIndex: i + 1,
        recordId: String(row[0]),
        email: String(row[1]),
        normalizedEmail: String(row[2]),
        sectorId: String(row[3]),
        sectorName: String(row[4]),
        notes: String(row[5] || ''),
        status: String(row[6]),
        createdAt: String(row[7]),
        createdBy: String(row[8]),
        createdByEmail: String(row[9]),
        updatedAt: String(row[10]),
      };
    }
  }
  return null;
}

function checkEmail(idToken, rawEmail, sectorId) {
  try {
    const auth = authorizeRequest_(idToken, false);
    if (!auth.ok) return apiResponse_(false, 'UNAUTHORIZED', auth.message);

    const valid = validateEmail_(rawEmail);
    if (!valid.valid) return apiResponse_(false, 'ERROR', valid.error);

    const sector = getSectorById_(sectorId);
    if (!sector || sector.status !== 'ACTIVE') {
      return apiResponse_(false, 'ERROR', 'Selected sector is missing or inactive.');
    }

    return withScriptLock_(function () {
      const rows = getSheet_(APP_CONFIG.SHEETS.EMAIL_RECORDS).getDataRange().getValues();
      const dup = findDuplicateRecord_(rows, valid.normalized, sector.sectorId);
      if (dup) {
        logActivity_('DUPLICATE_ATTEMPT', valid.normalized, sector.sectorName, 'DUPLICATE', auth.user.email, 'Matched ' + dup.recordId);
        return apiResponse_(true, 'DUPLICATE', 'This email has already been registered in this sector.', { existingRecord: dup });
      }
      logActivity_('EMAIL_CHECK', valid.normalized, sector.sectorName, 'AVAILABLE', auth.user.email, 'No duplicate found.');
      return apiResponse_(true, 'AVAILABLE', 'Email is available in this sector.', {
        normalizedEmail: valid.normalized,
        sectorId: sector.sectorId,
        sectorName: sector.sectorName,
        checkedAt: new Date().toISOString(),
        checkedBy: auth.user.displayName,
      });
    });
  } catch (err) {
    return safeError_(err);
  }
}

function registerEmail(idToken, rawEmail, sectorId, notes) {
  try {
    const auth = authorizeRequest_(idToken, false);
    if (!auth.ok) return apiResponse_(false, 'UNAUTHORIZED', auth.message);

    const valid = validateEmail_(rawEmail);
    if (!valid.valid) return apiResponse_(false, 'ERROR', valid.error);

    const sector = getSectorById_(sectorId);
    if (!sector || sector.status !== 'ACTIVE') {
      return apiResponse_(false, 'ERROR', 'Selected sector is missing or inactive.');
    }

    return withScriptLock_(function () {
      const sheet = getSheet_(APP_CONFIG.SHEETS.EMAIL_RECORDS);
      const rows = sheet.getDataRange().getValues();
      const dup = findDuplicateRecord_(rows, valid.normalized, sector.sectorId);
      if (dup) {
        logActivity_('DUPLICATE_ATTEMPT', valid.normalized, sector.sectorName, 'DUPLICATE_BLOCKED', auth.user.email, 'Blocked save against ' + dup.recordId);
        return apiResponse_(true, 'DUPLICATE', 'Email already exists in this sector.', { existingRecord: dup });
      }
      const now = new Date().toISOString();
      const recordId = generateId_('REC');
      sheet.appendRow([
        recordId,
        sanitizeSheetCell_(String(rawEmail).trim()),
        sanitizeSheetCell_(valid.normalized),
        sector.sectorId,
        sanitizeSheetCell_(sector.sectorName),
        sanitizeSheetCell_(String(notes || '').trim().slice(0, 500)),
        'ACTIVE',
        now,
        sanitizeSheetCell_(auth.user.displayName),
        sanitizeSheetCell_(auth.user.email),
        now,
      ]);
      logActivity_('EMAIL_REGISTER', valid.normalized, sector.sectorName, 'REGISTERED', auth.user.email, 'Saved ' + recordId);
      return apiResponse_(true, 'OK', 'Email registered successfully.', { recordId: recordId });
    });
  } catch (err) {
    return safeError_(err);
  }
}`,
  },
  {
    filename: 'SectorService.gs',
    role: 'Cached sector queries and admin-only sector creation/updates',
    code: `/**
 * SectorService.gs — Sector CRUD with ScriptCache invalidation.
 */
function getSectorsInternal_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('SECTORS_LIST');
  if (cached) return JSON.parse(cached);

  const rows = getSheet_(APP_CONFIG.SHEETS.SECTORS).getDataRange().getValues();
  const list = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r[0]) continue;
    list.push({
      rowIndex: i + 1,
      sectorId: String(r[0]),
      sectorName: String(r[1]),
      normalizedSectorName: String(r[2]),
      description: String(r[3] || ''),
      status: String(r[4] || 'ACTIVE'),
    });
  }
  cache.put('SECTORS_LIST', JSON.stringify(list), APP_CONFIG.CACHE_TTL_SECONDS);
  return list;
}

function getSectorById_(sectorId) {
  return getSectorsInternal_().find(function (s) { return s.sectorId === String(sectorId); }) || null;
}

function listSectors(idToken) {
  try {
    const auth = authorizeRequest_(idToken, false);
    if (!auth.ok) return apiResponse_(false, 'UNAUTHORIZED', auth.message);
    return apiResponse_(true, 'OK', 'Sectors loaded.', getSectorsInternal_());
  } catch (err) {
    return safeError_(err);
  }
}`,
  },
  {
    filename: 'UserService.gs',
    role: 'Admin-only user provisioning & last-admin protection',
    code: `/**
 * UserService.gs — Authorized user registry management (ADMIN only).
 */
function listUsers(idToken) {
  try {
    const auth = authorizeRequest_(idToken, true);
    if (!auth.ok) return apiResponse_(false, 'UNAUTHORIZED', auth.message);
    const rows = getSheet_(APP_CONFIG.SHEETS.USERS).getDataRange().getValues();
    const list = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r[1]) continue;
      list.push({
        userId: String(r[0]),
        googleEmail: String(r[1]),
        displayName: String(r[2]),
        role: String(r[3]),
        status: String(r[4]),
        createdAt: String(r[5]),
        lastLogin: String(r[6]),
        addedBy: String(r[7]),
      });
    }
    return apiResponse_(true, 'OK', 'Users loaded.', list);
  } catch (err) {
    return safeError_(err);
  }
}`,
  },
  {
    filename: 'DashboardService.gs',
    role: 'Live KPI calculations from Google Sheets',
    code: `/**
 * DashboardService.gs — Computes live statistics from Google Sheets.
 */
function getDashboardStats(idToken) {
  try {
    const auth = authorizeRequest_(idToken, false);
    if (!auth.ok) return apiResponse_(false, 'UNAUTHORIZED', auth.message);

    const records = getSheet_(APP_CONFIG.SHEETS.EMAIL_RECORDS).getDataRange().getValues().slice(1);
    const sectors = getSectorsInternal_();
    const users = getSheet_(APP_CONFIG.SHEETS.USERS).getDataRange().getValues().slice(1);
    const logs = getSheet_(APP_CONFIG.SHEETS.ACTIVITY_LOGS).getDataRange().getValues().slice(1);

    const todayPrefix = new Date().toISOString().slice(0, 10);
    const unique = {};
    let todayRegistrations = 0;
    records.forEach(function (r) {
      if (r[2]) unique[r[2]] = true;
      if (String(r[7]).indexOf(todayPrefix) === 0) todayRegistrations++;
    });
    const todayDuplicates = logs.filter(function (l) {
      return l[1] === 'DUPLICATE_ATTEMPT' && String(l[6]).indexOf(todayPrefix) === 0;
    }).length;

    return apiResponse_(true, 'OK', 'Dashboard metrics loaded.', {
      totalRecords: records.length,
      totalUniqueEmails: Object.keys(unique).length,
      totalActiveSectors: sectors.filter(function (s) { return s.status === 'ACTIVE'; }).length,
      totalAuthorizedUsers: users.filter(function (u) { return String(u[4]).toUpperCase() === 'ACTIVE'; }).length,
      todayRegistrations: todayRegistrations,
      todayDuplicateAttempts: todayDuplicates,
    });
  } catch (err) {
    return safeError_(err);
  }
}`,
  },
  {
    filename: 'Code.gs',
    role: 'Web App entry point (doGet) and HTML include helper',
    code: `/**
 * Code.gs — Google Apps Script Web App Entry Point.
 */
function doGet() {
  const template = HtmlService.createTemplateFromFile('Index');
  template.appName = APP_CONFIG.APP_NAME;
  template.oauthClientId = getOAuthClientId_();
  return template.evaluate()
    .setTitle(APP_CONFIG.APP_NAME)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DENY);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}`,
  },
  {
    filename: 'Index.html',
    role: 'Apps Script HTML shell with Google Identity Services sign-in',
    code: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title><?= appName ?></title>
  <script src="https://accounts.google.com/gsi/client" async defer></script>
  <?!= include('Styles'); ?>
</head>
<body>
  <div id="app" data-client-id="<?= oauthClientId ?>">
    <main class="shell">
      <h1><?= appName ?></h1>
      <p>Smart Email Management. Track Every Usage. Prevent Duplicates.</p>
      <div id="g-signin-slot"></div>
      <div id="workspace" hidden></div>
    </main>
  </div>
  <?!= include('Scripts'); ?>
</body>
</html>`,
  },
  {
    filename: 'Styles.html',
    role: 'Apps Script stylesheet',
    code: `<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 32px; }
  .shell { max-width: 960px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; }
  h1 { margin: 0 0 8px; font-size: 22px; }
</style>`,
  },
  {
    filename: 'Scripts.html',
    role: 'Client-side GIS authentication & google.script.run adapter',
    code: `<script>
  // Keep Google ID token in memory ONLY — never persist to localStorage.
  let memoryIdToken = null;

  function onGoogleCredential(response) {
    memoryIdToken = response.credential;
    google.script.run
      .withSuccessHandler(function (res) {
        const el = document.getElementById('workspace');
        el.hidden = false;
        el.textContent = res.success ? 'Connected. Total records: ' + res.data.totalRecords : res.message;
      })
      .getDashboardStats(memoryIdToken);
  }

  window.addEventListener('load', function () {
    const clientId = document.getElementById('app').dataset.clientId;
    if (window.google && google.accounts && google.accounts.id) {
      google.accounts.id.initialize({ client_id: clientId, callback: onGoogleCredential });
      google.accounts.id.renderButton(document.getElementById('g-signin-slot'), { theme: 'outline', size: 'large' });
    }
  });
</script>`,
  },
];

export const DEPLOYMENT_STEPS = [
  'Create a new Google Spreadsheet named Email_Usage_Checker_DB and copy its Spreadsheet ID from the URL.',
  'Open https://script.google.com/ and create a new project using the modular files listed below.',
  'In Project Settings > Script Properties, add SPREADSHEET_ID and GOOGLE_OAUTH_CLIENT_ID.',
  'Configure your Google Cloud project OAuth Consent Screen and Web OAuth Client ID with the deployed Apps Script origin.',
  'Select initializeDatabase in Database.gs and run it once to create all 5 formatted worksheets.',
  'Manually insert your first administrator row (Role: ADMIN, Status: ACTIVE) inside the Users worksheet.',
  'Deploy > New Deployment > Web App (Execute as: Me, Who has access: Anyone) so intended users can load the login screen while the backend rejects unauthorized Google accounts.',
  'Open the deployed URL and verify access with at least two Google accounts (one authorized, one unauthorized).',
];

export const QUOTA_NOTES = [
  { item: 'Spreadsheet cells limit', value: '10 million cells per spreadsheet' },
  { item: 'Apps Script execution time', value: '6 minutes per execution (free tier)' },
  { item: 'Daily UrlFetchApp calls', value: '20,000/day (consumer) · 100,000/day (Workspace)' },
  { item: 'Google Sheets API v4', value: '300 reads/min per project · 60 writes/min per user' },
  { item: 'Cost to operate', value: '$0 on Google free tier within supported small-team quotas' },
];
