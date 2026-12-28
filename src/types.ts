export type UserRole = 'ADMIN' | 'USER';
export type UserStatus = 'ACTIVE' | 'INACTIVE' | 'PENDING';
export type SectorStatus = 'ACTIVE' | 'INACTIVE';
export type RecordStatus = 'ACTIVE' | 'ARCHIVED';

export type ActivityAction =
  | 'LOGIN'
  | 'EMAIL_CHECK'
  | 'EMAIL_REGISTER'
  | 'DUPLICATE_ATTEMPT'
  | 'EMAIL_SEARCH'
  | 'EMAIL_UPDATE'
  | 'EMAIL_ARCHIVE'
  | 'EMAIL_RESTORE'
  | 'SECTOR_CREATE'
  | 'SECTOR_UPDATE'
  | 'USER_CREATE'
  | 'USER_STATUS_CHANGE'
  | 'SETTINGS_UPDATE'
  | 'EMAIL_DELETE'
  | 'LOG_CLEANUP';

export type NavPage =
  | 'dashboard'
  | 'checker'
  | 'records'
  | 'daily'
  | 'domaininbox'
  | 'tempmail'
  | 'customdomain'
  | 'billing'
  | 'team'
  | 'teamreport'
  | 'support'
  | 'sectors'
  | 'users'
  | 'activity'
  | 'settings';

export interface SheetUser {
  rowIndex: number; // 1-indexed sheet row
  userId: string;
  googleEmail: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  lastLogin: string;
  addedBy: string;
}

export interface SheetSector {
  rowIndex: number;
  sectorId: string;
  sectorName: string;
  normalizedSectorName: string;
  description: string;
  status: SectorStatus;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
}

export interface SheetEmailRecord {
  rowIndex: number;
  recordId: string;
  email: string;
  normalizedEmail: string;
  sectorId: string;
  sectorName: string;
  notes: string;
  status: RecordStatus;
  createdAt: string;
  createdBy: string;
  createdByEmail: string;
  updatedAt: string;
}

export interface SheetActivityLog {
  rowIndex: number;
  logId: string;
  action: ActivityAction;
  email: string;
  sectorName: string;
  result: string;
  userEmail: string;
  timestamp: string;
  details: string;
}

export interface SheetSetting {
  rowIndex: number;
  key: string;
  value: string;
  description: string;
}

export interface ApiResponse<T = Record<string, unknown>> {
  success: boolean;
  status: 'AVAILABLE' | 'DUPLICATE' | 'OK' | 'UNAUTHORIZED' | 'ERROR';
  message: string;
  data?: T;
}

export interface CheckResultData {
  email: string;
  normalizedEmail: string;
  sectorId: string;
  sectorName: string;
  notes: string;
  checkedAt: string;
  checkedBy: string;
  existingRecord?: SheetEmailRecord;
}

export interface SheetDailyStat {
  rowIndex: number;
  date: string; // YYYY-MM-DD
  workerEmail: string;
  workerName: string;
  newCount: number;
  duplicateCount: number;
  updatedAt: string;
}

export interface DatabaseSnapshot {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  users: SheetUser[];
  sectors: SheetSector[];
  records: SheetEmailRecord[];
  logs: SheetActivityLog[];
  settings: SheetSetting[];
  dailyStats: SheetDailyStat[];
  lastSyncedAt: string;
}

export interface ConfirmationState {
  isOpen: boolean;
  title: string;
  description: string;
  details?: Array<{ label: string; value: string }>;
  confirmLabel: string;
  variant: 'primary' | 'danger' | 'warning';
  isProcessing?: boolean;
  onConfirm: () => Promise<void> | void;
}

export type PlanTier = 'FREE' | 'PRO';
export type BillingGateway = 'UDDOKTAPAY' | 'POLAR' | 'WALLET' | 'ADMIN' | 'PROMO';
export type SubscriptionState = 'FREE' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
export type WalletCurrency = 'BDT' | 'USD';
export type WalletEntryType = 'TOPUP' | 'PLAN_PURCHASE' | 'REFUND' | 'ADMIN_ADJUST';

export interface PlanConfig {
  planId: string;
  name: string;
  priceBdt: number;
  priceUsd: number;
  durationDays: number;
  mailboxLimit: number | 'UNLIMITED';
  allowPrivate: boolean;
  allowCsv: boolean;
  hasPolarProduct: boolean;
  active: boolean;
}

export interface WalletLedgerItem {
  entryId: string;
  email: string;
  currency: WalletCurrency;
  type: WalletEntryType;
  amount: number;
  referenceId: string;
  gateway: BillingGateway;
  note: string;
  createdAt: string;
}

export interface WalletStatus {
  bdt: number;
  usd: number;
  ledger: WalletLedgerItem[];
}

export interface PaymentItem {
  paymentId: string;
  email: string;
  gateway: BillingGateway;
  invoiceId: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: string;
  verifiedAt: string;
  plan: string;
}

export interface SubscriptionItem {
  email: string;
  plan: string;
  status: SubscriptionState;
  gateway: BillingGateway | '';
  paymentRef: string;
  amount: number;
  currency: string;
  expiresAt: string;
  updatedAt: string;
}

export interface BillingPricing {
  bdt: number;
  usd: number;
  freeMailboxLimit: number;
}

export interface BillingStatus {
  plan: PlanTier;
  planId: string;
  planName: string;
  effectivePlan: PlanTier;
  isAdmin: boolean;
  status: SubscriptionState;
  gateway: BillingGateway | '';
  expiresAt: string;
  pricing: BillingPricing;
  plans: PlanConfig[];
  wallet: WalletStatus;
  creditPacks: {
    bdt: number[];
    usd: number[];
  };
  gateways: {
    uddoktapay: boolean;
    polar: boolean;
  };
  payments: PaymentItem[];
  teamOwnerEmail?: string;
  promo?: NewYearPromoStatus;
}

export interface NewYearPromoStatus {
  active: boolean;
  code: string;
  discountPercent: number;
  trialDays: number;
  referralDays: number;
  startsAt: string;
  endsAt: string;
  trialEligible: boolean;
  trialClaimed: boolean;
  trialIneligibleReason?: string;
  referralCode: string;
  referralEligibleToClaim: boolean;
  referralClaimed: boolean;
  referralsCompleted: number;
}

export interface TeamMemberItem {
  memberId: string;
  ownerEmail: string;
  memberEmail: string;
  note: string;
  addedAt: string;
  status: 'ACTIVE' | 'REMOVED';
}

export interface TeamStatus {
  hasBusinessAccess: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  isTeamMember: boolean;
  ownerEmail: string;
  planId: string;
  seatLimit: number;
  seatsUsed: number;
  members: TeamMemberItem[];
}

export type SupportTicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';

export interface SupportTicketItem {
  ticketId: string;
  userEmail: string;
  planId: string;
  priority: 'HIGH' | 'NORMAL';
  subject: string;
  message: string;
  status: SupportTicketStatus;
  adminReply: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupportListResponse {
  hasPriorityAccess: boolean;
  isAdmin: boolean;
  planId: string;
  tickets: SupportTicketItem[];
}

export interface WorkSessionItem {
  sessionId: string;
  userEmail: string;
  date: string;
  startAt: string;
  lastActiveAt: string;
  durationMinutes: number;
  actionsCount: number;
}

export interface TeamTrackingResponse {
  hasBusinessAccess: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  sessions: WorkSessionItem[];
}

export interface AdminBillingOverview {
  summary: {
    activeProUsers: number;
    totalPayments: number;
    revenueBdt: number;
    revenueUsd: number;
    totalWalletBdt: number;
    totalWalletUsd: number;
  };
  plans: PlanConfig[];
  subscriptions: SubscriptionItem[];
  payments: PaymentItem[];
  walletLedger: WalletLedgerItem[];
}

