/**
 * Central shared Google Sheets database ID used by all authorized users.
 * Can optionally be overridden via VITE_SPREADSHEET_ID in deployment settings.
 */
export const CENTRAL_SPREADSHEET_ID =
  (import.meta.env.VITE_SPREADSHEET_ID as string | undefined)?.trim() ||
  '1D0k9QmJIEthteXby0loXJgkJFWSBxCD2ViCoo227mAU';
