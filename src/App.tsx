import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  BarChart3,
  ClipboardList,
  CreditCard,
  Database,
  ExternalLink,
  FolderKanban,
  Globe,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Mail,
  Menu,
  RefreshCw,
  SearchCheck,
  Settings,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import {
  ApiResponse,
  BillingStatus,
  CheckResultData,
  ConfirmationState,
  DatabaseSnapshot,
  NavPage,
  PlanTier,
  SectorStatus,
  SheetEmailRecord,
  SheetSector,
  SheetSetting,
  SheetUser,
  UserRole,
  UserStatus,
} from './types';
import {
  completeRedirectSignIn,
  googleSignIn,
  initAuth,
  logout,
} from './lib/googleAuth';
import {
  BackendNotConfiguredError,
  SessionExpiredError,
  apiCheckEmail,
  apiCreateSector,
  apiCreateUser,
  apiDeleteLogs,
  apiDeleteRecords,
  apiLoadSnapshot,
  apiRegisterEmail,
  apiRepairSchema,
  apiUpdateRecord,
  apiUpdateSector,
  apiUpdateSetting,
  apiUpdateUser,
} from './lib/sheetsApiClient';
import { formatDateTime, normalizeEmail } from './lib/validation';
import {
  AccessDeniedScreen,
  CentralDatabaseErrorScreen,
  SignedOutScreen,
} from './components/AuthGate';
const DashboardView = lazy(() => import('./components/DashboardView').then((m) => ({ default: m.DashboardView })));
const EmailCheckerView = lazy(() => import('./components/EmailCheckerView').then((m) => ({ default: m.EmailCheckerView })));
const RecordsView = lazy(() => import('./components/RecordsView').then((m) => ({ default: m.RecordsView })));
const SectorsView = lazy(() => import('./components/SectorsView').then((m) => ({ default: m.SectorsView })));
const UsersView = lazy(() => import('./components/UsersView').then((m) => ({ default: m.UsersView })));
const ActivityView = lazy(() => import('./components/ActivityView').then((m) => ({ default: m.ActivityView })));
const DailyWorkView = lazy(() => import('./components/DailyWorkView').then((m) => ({ default: m.DailyWorkView })));
const TempMailView = lazy(() => import('./components/TempMailView').then((m) => ({ default: m.TempMailView })));
const CustomDomainInbox = lazy(() => import('./components/CustomDomainInbox').then((m) => ({ default: m.CustomDomainInbox })));
const CustomDomainAdminView = lazy(() => import('./components/CustomDomainAdminView').then((m) => ({ default: m.CustomDomainAdminView })));
const BillingView = lazy(() => import('./components/BillingView').then((m) => ({ default: m.BillingView })));
const TeamView = lazy(() => import('./components/TeamView').then((m) => ({ default: m.TeamView })));
const TeamReportView = lazy(() => import('./components/TeamReportView').then((m) => ({ default: m.TeamReportView })));
const SupportView = lazy(() => import('./components/SupportView').then((m) => ({ default: m.SupportView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
const RecordDetailModal = lazy(() => import('./components/RecordDetailModal').then((m) => ({ default: m.RecordDetailModal })));
import { ConfirmDialog } from './components/ConfirmDialog';
import { ToastMessage, ToastStack } from './components/Toast';
import { apiGetBillingStatus } from './lib/billingClient';
import { apiPingWorkSession } from './lib/agencyClient';

const ACTIVE_PAGE_STORAGE_KEY = 'email_tracker_active_page';
const VALID_PAGES: NavPage[] = ['dashboard', 'checker', 'records', 'daily', 'domaininbox', 'tempmail', 'customdomain', 'billing', 'team', 'teamreport', 'support', 'sectors', 'users', 'activity', 'settings'];

const PAGE_META: Record<NavPage, { title: string; subtitle: string; adminOnly?: boolean }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Live email usage overview and recent duplicate protection activity.',
  },
  checker: {
    title: 'Email Checker',
    subtitle: 'Verify email availability per sector before registering new accounts.',
  },
  records: {
    title: 'Email Records',
    subtitle: 'Search, filter, audit, archive, and export every registered email-sector pair.',
  },
  daily: {
    title: 'Daily Work Report',
    subtitle: 'Track each worker’s daily new registrations, duplicate counts, and totals.',
  },
  domaininbox: {
    title: '@newmail.store Inbox',
    subtitle: 'Create @newmail.store addresses, open your assigned mailboxes, and receive OTP codes.',
  },
  tempmail: {
    title: 'Temp Mail',
    subtitle: 'Generate instant free disposable email addresses (Guerrilla Mail) for quick OTP verification.',
  },
  customdomain: {
    title: 'Custom Domain (1,000+)',
    subtitle: 'Add and assign @newmail.store addresses to Gmail accounts and manage Cloudflare Worker settings.',
    adminOnly: true,
  },
  billing: {
    title: 'Billing & Pro Plan',
    subtitle: 'Upgrade with bKash/Nagad (UddoktaPay) or international cards (Polar) to unlock Pro features.',
  },
  team: {
    title: 'My Team',
    subtitle: 'Invite team members under your Business / Agency plan to share Pro & private mailbox access.',
  },
  teamreport: {
    title: 'Team Report',
    subtitle: 'Member-by-member email checks, blocked duplicates, active records, and CSV export.',
  },
  support: {
    title: 'Priority Support',
    subtitle: 'Direct support tickets and status tracking for Business / Agency teams.',
  },
  sectors: {
    title: 'Sector Management',
    subtitle: 'Manage usage categories used across email checks and reports.',
    adminOnly: true,
  },
  users: {
    title: 'User Management',
    subtitle: 'Control which Google accounts can access the shared database and their roles.',
    adminOnly: true,
  },
  activity: {
    title: 'Activity History',
    subtitle: 'Immutable audit trail of logins, checks, registrations, duplicates, and edits.',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Configure database preferences, export Apps Script files, and review deployment steps.',
    adminOnly: true,
  },
};

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [isConnectingDb, setIsConnectingDb] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<DatabaseSnapshot | null>(null);
  const [currentUser, setCurrentUser] = useState<SheetUser | null>(null);
  const [accessDeniedReason, setAccessDeniedReason] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const [activePage, setActivePage] = useState<NavPage>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('billing')) return 'billing';
      const saved = window.sessionStorage.getItem(ACTIVE_PAGE_STORAGE_KEY) as NavPage | null;
      return saved && VALID_PAGES.includes(saved) ? saved : 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(null);

  const [checkerSeed, setCheckerSeed] = useState<{ email: string; sectorId: string }>({
    email: '',
    sectorId: '',
  });
  const [checkerExternalResult, setCheckerExternalResult] =
    useState<ApiResponse<CheckResultData> | null>(null);
  const [recordsSectorFilter, setRecordsSectorFilter] = useState<string>('ALL');
  const [detailRecord, setDetailRecord] = useState<SheetEmailRecord | null>(null);

  const [confirmState, setConfirmState] = useState<ConfirmationState | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const loginLoggedForSessionRef = useRef<string>('');
  const snapshotRef = useRef<DatabaseSnapshot | null>(null);
  snapshotRef.current = snapshot;

  const pushToast = useCallback(
    (type: ToastMessage['type'], title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, title, description }]);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handleAuthExpired = useCallback(() => {
    setSnapshot(null);
    setCurrentUser(null);
    setNeedsAuth(true);
    setAuthNotice('Your Google session expired. Please sign in again to continue.');
  }, []);

  const syncDatabase = useCallback(
    async (
      userEmail: string,
      options?: { silent?: boolean; touchLogin?: boolean }
    ) => {
      if (!options?.silent) {
        setIsSyncing(true);
        setDbError(null);
        setAccessDeniedReason(null);
      }
      try {
        const sessionKey = `${normalizeEmail(userEmail)}`;
        const shouldTouchLogin =
          options?.touchLogin ?? loginLoggedForSessionRef.current !== sessionKey;
        const res = await apiLoadSnapshot(shouldTouchLogin);

        if (!res.success || !res.data) {
          if (res.status === 'UNAUTHORIZED') {
            setSnapshot(null);
            setCurrentUser(null);
            setAccessDeniedReason(
              res.message || 'Your Google account is currently restricted by the administrator.'
            );
            return;
          }
          throw new Error(res.message || 'Unable to load database snapshot.');
        }

        const data = res.data;
        const normEmail = normalizeEmail(userEmail);
        const matchedUser = data.users.find((u) => u.googleEmail === normEmail);

        if (!matchedUser) {
          setSnapshot(null);
          setCurrentUser(null);
          setAccessDeniedReason(
            'Your Google account could not be verified in the Users worksheet.'
          );
          return;
        }
        if (matchedUser.status !== 'ACTIVE') {
          setSnapshot(null);
          setCurrentUser(null);
          setAccessDeniedReason(
            `Your account is currently marked as ${matchedUser.status}. Only ACTIVE users may access this workspace.`
          );
          return;
        }

        loginLoggedForSessionRef.current = sessionKey;
        setSnapshot(data);
        setCurrentUser(matchedUser);
      } catch (err) {
        if (err instanceof SessionExpiredError) {
          handleAuthExpired();
          return;
        }
        const message =
          err instanceof BackendNotConfiguredError
            ? err.message
            : err instanceof Error
            ? err.message
            : 'Unable to connect to the central database.';
        // Never wipe an active workspace on a transient network hiccup or rate limit.
        if (options?.silent && snapshotRef.current) {
          return;
        }
        if (snapshotRef.current) {
          pushToast('error', 'Sync paused', message);
          return;
        }
        setDbError(message);
        setSnapshot(null);
        setCurrentUser(null);
      } finally {
        if (!options?.silent) {
          setIsSyncing(false);
        }
        setIsConnectingDb(false);
      }
    },
    [handleAuthExpired, pushToast]
  );

  useEffect(() => {
    try {
      window.sessionStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, activePage);
    } catch {
      // Ignore storage errors
    }
  }, [activePage]);

  // Silent work-session heartbeat for Business/Agency active time tracking (every 5 minutes when tab is visible)
  useEffect(() => {
    if (!currentUser?.googleEmail) return;
    let active = true;
    const ping = () => {
      if (!active || document.visibilityState !== 'visible') return;
      apiPingWorkSession().catch(() => {
        // Ignore silently so tracking never disrupts normal app usage
      });
    };
    ping();
    const timer = window.setInterval(ping, 5 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [currentUser?.googleEmail]);

  useEffect(() => {
    let active = true;
    let initialAuthDone = false;
    let redirectDone = false;
    let sawAuthenticatedUser = false;

    const markSignedOut = () => {
      setFirebaseUser(null);
      setNeedsAuth(true);
      setSnapshot(null);
      setCurrentUser(null);
      setAccessDeniedReason(null);
      setIsCheckingAuth(false);
    };

    completeRedirectSignIn()
      .then((result) => {
        if (!active) return;
        if (result?.user) {
          sawAuthenticatedUser = true;
          setFirebaseUser(result.user);
          setNeedsAuth(false);
          setAuthNotice(null);
          setIsCheckingAuth(false);
        } else if (initialAuthDone && !sawAuthenticatedUser) {
          markSignedOut();
        }
      })
      .catch((err: any) => {
        if (!active) return;
        const code = typeof err?.code === 'string' ? err.code : '';
        if (code === 'auth/unauthorized-domain') {
          setAuthNotice(
            'This domain is not yet authorized in Firebase Authentication (Settings → Authorized domains).'
          );
        } else if (code === 'auth/operation-not-allowed') {
          setAuthNotice(
            'Google Sign-In is not enabled yet in your Firebase project (Authentication → Sign-in method).'
          );
        } else if (code && code !== 'auth/null-user') {
          setAuthNotice('Sign-in could not be completed. Please try again.');
        }
        if (initialAuthDone && !sawAuthenticatedUser) {
          markSignedOut();
        }
      })
      .finally(() => {
        redirectDone = true;
      });

    const unsubscribe = initAuth(
      (user) => {
        if (!active) return;
        sawAuthenticatedUser = true;
        initialAuthDone = true;
        setFirebaseUser(user);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        if (!active) return;
        initialAuthDone = true;
        if (!redirectDone) {
          return;
        }
        markSignedOut();
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Automatically sync whenever Firebase user is signed in.
  useEffect(() => {
    if (!needsAuth && firebaseUser?.email && !snapshot && !accessDeniedReason && !dbError && !isSyncing) {
      syncDatabase(firebaseUser.email);
    }
  }, [needsAuth, firebaseUser, snapshot, accessDeniedReason, dbError, isSyncing, syncDatabase]);

  // Silently fetch subscription plan tier after sign-in without blocking the app.
  useEffect(() => {
    if (!currentUser) {
      setBillingStatus(null);
      return;
    }
    let cancelled = false;
    apiGetBillingStatus()
      .then((res) => {
        if (!cancelled) setBillingStatus(res);
      })
      .catch(() => {
        // Keep app usable even if billing env vars are not configured yet.
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.googleEmail]);

  const handleLogin = async (loginHint?: string) => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    setDbError(null);
    try {
      const result = await googleSignIn(loginHint ? { loginHint } : undefined);
      if (result) {
        setFirebaseUser(result.user);
        setNeedsAuth(false);
        if (result.user.email) {
          await syncDatabase(result.user.email, {
            silent: Boolean(snapshotRef.current),
            touchLogin: true,
          });
        }
      }
    } catch (err: any) {
      const code = typeof err?.code === 'string' ? err.code : '';
      if (code === 'auth/unauthorized-domain') {
        setAuthNotice(
          'This domain is not yet authorized in Firebase Authentication (Settings → Authorized domains).'
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthNotice('Sign-in pop-up was blocked by the browser. Please allow pop-ups and try again.');
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthNotice('Sign-in window was closed before finishing. Please try again.');
      } else if (code === 'auth/operation-not-allowed') {
        setAuthNotice(
          'Google Sign-In is not enabled yet in your Firebase project (Authentication → Sign-in method).'
        );
      } else if (code === 'auth/cancelled-popup-request') {
        setAuthNotice('A sign-in window is already open. Please complete it and try again.');
      } else {
        setAuthNotice('Sign-in could not be completed. Please try again.');
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    loginLoggedForSessionRef.current = '';
    setSnapshot(null);
    setCurrentUser(null);
    setAccessDeniedReason(null);
    setDbError(null);
    setActivePage('dashboard');
    try {
      window.sessionStorage.removeItem(ACTIVE_PAGE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    await logout();
  };

  const handleSwitchSpreadsheet = () => {
    if (firebaseUser?.email) {
      syncDatabase(firebaseUser.email);
      pushToast(
        'info',
        'Central Server Database',
        'The spreadsheet ID is managed securely via GOOGLE_SPREADSHEET_ID on Vercel.'
      );
    }
  };

  const handleManualSync = async () => {
    if (!firebaseUser?.email || !snapshot) {
      handleAuthExpired();
      return;
    }
    await syncDatabase(firebaseUser.email);
    pushToast('info', 'Synchronized', 'Loaded latest records from Google Sheets.');
  };

  const runConfirmed = useCallback(async (action: () => Promise<void>) => {
    setConfirmState((prev) => (prev ? { ...prev, isProcessing: true } : null));
    try {
      await action();
    } finally {
      setConfirmState(null);
    }
  }, []);

  const handleCheckEmail = async (
    email: string,
    sectorId: string,
    notes: string
  ): Promise<ApiResponse<CheckResultData>> => {
    if (!firebaseUser?.email || !snapshot) {
      handleAuthExpired();
      return { success: false, status: 'UNAUTHORIZED', message: 'Session expired.' };
    }
    try {
      const response = await apiCheckEmail(email, sectorId, notes);
      // Refresh logs & records silently so dashboard counters stay accurate without disrupting work
      syncDatabase(firebaseUser.email, { silent: true }).catch(() => undefined);
      return response;
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        handleAuthExpired();
        return { success: false, status: 'UNAUTHORIZED', message: 'Session expired.' };
      }
      return {
        success: false,
        status: 'ERROR',
        message: err instanceof Error ? err.message : 'Unable to check email right now.',
      };
    }
  };

  const handleRequestRegister = async (data: CheckResultData) => {
    setConfirmState({
      isOpen: true,
      title: 'Confirm Email Registration',
      description:
        'This will append a new record to the Email_Records worksheet after repeating the duplicate check.',
      details: [
        { label: 'Normalized Email', value: data.normalizedEmail },
        { label: 'Usage Sector', value: data.sectorName },
        { label: 'Notes', value: data.notes || 'None' },
      ],
      confirmLabel: 'Confirm & Register',
      variant: 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) {
            handleAuthExpired();
            return;
          }
          try {
            const res = await apiRegisterEmail(data.email, data.sectorId, data.notes);
            if (res.status === 'DUPLICATE') {
              pushToast('error', 'Duplicate Blocked', res.message);
              setCheckerExternalResult(res as ApiResponse<CheckResultData>);
            } else if (res.success) {
              pushToast('success', 'Email Registered', res.message);
              setCheckerExternalResult(null);
            } else {
              pushToast('error', 'Registration Failed', res.message);
            }
            await syncDatabase(firebaseUser.email);
          } catch (err) {
            if (err instanceof SessionExpiredError) {
              handleAuthExpired();
              return;
            }
            pushToast('error', 'Unable to save record', err instanceof Error ? err.message : 'Try again.');
          }
        }),
    });
  };

  const handleArchiveRecord = (record: SheetEmailRecord) => {
    setConfirmState({
      isOpen: true,
      title: 'Archive Email Record',
      description:
        'Archived records remain visible in searches and continue to reserve this email-sector combination so it cannot be accidentally re-registered.',
      details: [
        { label: 'Record ID', value: record.recordId },
        { label: 'Email', value: record.normalizedEmail },
        { label: 'Sector', value: record.sectorName },
      ],
      confirmLabel: 'Archive Record',
      variant: 'warning',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiUpdateRecord(record.recordId, 'ARCHIVED');
            if (res.success) {
              pushToast('success', 'Record Archived', res.message);
              setDetailRecord(null);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Archive Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const handleRestoreRecord = (record: SheetEmailRecord) => {
    setConfirmState({
      isOpen: true,
      title: 'Restore Archived Record',
      description: 'Return this email-sector record to ACTIVE status.',
      details: [
        { label: 'Record ID', value: record.recordId },
        { label: 'Email', value: record.normalizedEmail },
        { label: 'Sector', value: record.sectorName },
      ],
      confirmLabel: 'Restore Record',
      variant: 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiUpdateRecord(record.recordId, 'ACTIVE');
            if (res.success) {
              pushToast('success', 'Record Restored', res.message);
              setDetailRecord(null);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Restore Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const handleSaveNotes = (record: SheetEmailRecord, notes: string) => {
    setConfirmState({
      isOpen: true,
      title: 'Update Record Notes',
      description: 'Save the updated notes directly to Google Sheets.',
      details: [
        { label: 'Record ID', value: record.recordId },
        { label: 'Email', value: record.normalizedEmail },
      ],
      confirmLabel: 'Save Notes',
      variant: 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiUpdateRecord(record.recordId, record.status, notes);
            if (res.success && res.data) {
              pushToast('success', 'Notes Updated', res.message);
              setDetailRecord(res.data);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Update Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const handleDeleteLogs = (logIds: string[], label: string) => {
    setConfirmState({
      isOpen: true,
      title: 'Delete Activity History',
      description:
        'Permanently remove the selected history rows from the Activity_Logs worksheet in Google Sheets. This action cannot be undone.',
      details: [
        { label: 'Selection', value: label },
        { label: 'Rows to Delete', value: `${logIds.length} event${logIds.length === 1 ? '' : 's'}` },
      ],
      confirmLabel: `Delete ${logIds.length} Log${logIds.length === 1 ? '' : 's'}`,
      variant: 'danger',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) {
            handleAuthExpired();
            return;
          }
          try {
            const res = await apiDeleteLogs(logIds);
            if (res.success) {
              pushToast('success', 'History Cleaned Up', res.message);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Delete Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete logs.');
          }
        }),
    });
  };

  const handleDeleteRecords = (recordIds: string[], label: string) => {
    setConfirmState({
      isOpen: true,
      title: 'Permanently Delete Email Records',
      description:
        'This removes the selected rows from the Email_Records worksheet permanently. Unlike archiving, deleted email-sector pairs will no longer be blocked as duplicates and this cannot be undone.',
      details: [
        { label: 'Selection', value: label },
        { label: 'Records to Delete', value: `${recordIds.length} record${recordIds.length === 1 ? '' : 's'}` },
      ],
      confirmLabel: `Delete ${recordIds.length} Record${recordIds.length === 1 ? '' : 's'}`,
      variant: 'danger',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) {
            handleAuthExpired();
            return;
          }
          try {
            const res = await apiDeleteRecords(recordIds);
            if (res.success) {
              pushToast('success', 'Records Deleted', res.message);
              setDetailRecord(null);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Delete Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete records.');
          }
        }),
    });
  };

  const handleCreateSector = (name: string, description: string) => {
    setConfirmState({
      isOpen: true,
      title: 'Create New Sector',
      description: 'Add a new active sector to the Sectors worksheet.',
      details: [
        { label: 'Sector Name', value: name },
        { label: 'Description', value: description || 'None' },
      ],
      confirmLabel: 'Create Sector',
      variant: 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiCreateSector(name, description);
            if (res.success) {
              pushToast('success', 'Sector Created', res.message);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Unable to Create Sector', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Create failed.');
          }
        }),
    });
  };

  const handleUpdateSector = (
    sector: SheetSector,
    name: string,
    description: string,
    status: SectorStatus
  ) => {
    const isDeactivating = status === 'INACTIVE' && sector.status === 'ACTIVE';
    setConfirmState({
      isOpen: true,
      title: isDeactivating ? 'Deactivate Sector' : 'Update Sector',
      description: isDeactivating
        ? 'Inactive sectors cannot accept new email registrations, but existing records remain intact.'
        : 'Save changes to this sector in the Sectors worksheet.',
      details: [
        { label: 'Sector ID', value: sector.sectorId },
        { label: 'Sector Name', value: name },
        { label: 'Status', value: status },
      ],
      confirmLabel: isDeactivating ? 'Deactivate' : 'Save Changes',
      variant: isDeactivating ? 'warning' : 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiUpdateSector(sector.sectorId, name, description, status);
            if (res.success) {
              pushToast('success', 'Sector Updated', res.message);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Update Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const handleAddUser = (
    email: string,
    displayName: string,
    role: UserRole,
    status: UserStatus
  ) => {
    setConfirmState({
      isOpen: true,
      title: 'Add Authorized User',
      description: 'Grant this Google account access rules inside the Users worksheet.',
      details: [
        { label: 'Google Email', value: email },
        { label: 'Display Name', value: displayName || email.split('@')[0] },
        { label: 'Role', value: role },
        { label: 'Status', value: status },
      ],
      confirmLabel: 'Add User',
      variant: 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiCreateUser(email, displayName, role, status);
            if (res.success) {
              pushToast('success', 'User Added', res.message);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Unable to Add User', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Add failed.');
          }
        }),
    });
  };

  const handleUpdateUser = (user: SheetUser, role: UserRole, status: UserStatus) => {
    const isRisky = status !== 'ACTIVE' || (user.role === 'ADMIN' && role === 'USER');
    setConfirmState({
      isOpen: true,
      title: 'Update User Access',
      description: 'Changes take effect immediately on the next verified request.',
      details: [
        { label: 'Google Email', value: user.googleEmail },
        { label: 'New Role', value: role },
        { label: 'New Status', value: status },
      ],
      confirmLabel: 'Update Access',
      variant: isRisky ? 'warning' : 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiUpdateUser(user.userId, role, status);
            if (res.success) {
              pushToast('success', 'User Updated', res.message);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Update Blocked', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const handleSaveSetting = (setting: SheetSetting, value: string) => {
    setConfirmState({
      isOpen: true,
      title: 'Update Application Setting',
      description: 'Persist this setting inside the Settings worksheet.',
      details: [
        { label: 'Key', value: setting.key },
        { label: 'New Value', value },
      ],
      confirmLabel: 'Save Setting',
      variant: 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiUpdateSetting(setting.key, value);
            if (res.success) {
              pushToast('success', 'Setting Saved', res.message);
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Update Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const handleUpdateSheetViewers = (emails: string[], targetEmail: string, grant: boolean) => {
    setConfirmState({
      isOpen: true,
      title: grant ? 'Allow Sheet Button Access' : 'Hide Sheet Button Access',
      description: grant
        ? 'Allow this user to see the Sheet link button in the top navigation bar.'
        : 'Hide the Sheet link button from this user inside the app.',
      details: [{ label: 'User Email', value: targetEmail }],
      confirmLabel: grant ? 'Allow Access' : 'Hide Button',
      variant: grant ? 'primary' : 'warning',
      onConfirm: () =>
        runConfirmed(async () => {
          if (!firebaseUser?.email || !snapshot) return;
          try {
            const res = await apiUpdateSetting(
              'SHEET_VIEWER_EMAILS',
              emails.join(','),
              'Comma-separated USER emails allowed to see the Google Sheet link button.'
            );
            if (res.success) {
              pushToast(
                'success',
                grant ? 'Sheet Access Granted' : 'Sheet Access Hidden',
                `${targetEmail} ${grant ? 'can now see' : 'will no longer see'} the Sheet button.`
              );
              await syncDatabase(firebaseUser.email);
            } else {
              pushToast('error', 'Update Failed', res.message);
            }
          } catch (err) {
            if (err instanceof SessionExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const canViewSheetButton = useMemo(() => {
    if (!currentUser || !snapshot?.spreadsheetUrl) return false;
    if (currentUser.role === 'ADMIN') return true;
    const raw = snapshot.settings.find((s) => s.key === 'SHEET_VIEWER_EMAILS')?.value || '';
    const allowed = new Set(
      raw
        .split(',')
        .map((e) => normalizeEmail(e))
        .filter(Boolean)
    );
    return allowed.has(normalizeEmail(currentUser.googleEmail));
  }, [currentUser, snapshot?.settings, snapshot?.spreadsheetUrl]);

  const navItems = useMemo(() => {
    const isAdmin = currentUser?.role === 'ADMIN';
    const items: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }>; adminOnly?: boolean }> = [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'checker', label: 'Email Checker', icon: SearchCheck },
      { id: 'records', label: 'Email Records', icon: Database },
      { id: 'daily', label: 'Daily Work', icon: ClipboardList },
      { id: 'domaininbox', label: '@newmail.store Inbox', icon: Inbox },
      { id: 'tempmail', label: 'Temp Mail', icon: Mail },
      { id: 'customdomain', label: 'Custom Domain', icon: Globe, adminOnly: true },
      { id: 'billing', label: 'Billing & Pro', icon: CreditCard },
      { id: 'team', label: 'My Team', icon: UsersRound },
      { id: 'teamreport', label: 'Team Report', icon: BarChart3 },
      { id: 'support', label: 'Priority Support', icon: LifeBuoy },
      { id: 'sectors', label: 'Sector Management', icon: FolderKanban, adminOnly: true },
      { id: 'users', label: 'User Management', icon: Users, adminOnly: true },
      { id: 'activity', label: 'Activity History', icon: Activity },
      { id: 'settings', label: 'Settings', icon: Settings, adminOnly: true },
    ];
    return items.filter((item) => !item.adminOnly || isAdmin);
  }, [currentUser?.role]);

  // Ensure non-admins cannot remain on an admin-only view
  useEffect(() => {
    if (currentUser && currentUser.role !== 'ADMIN' && PAGE_META[activePage].adminOnly) {
      setActivePage('dashboard');
    }
  }, [currentUser, activePage]);

  if (isCheckingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-blue-700" />
          <p className="text-sm font-medium text-slate-600">Checking Google session...</p>
        </div>
      </div>
    );
  }

  if (needsAuth || !firebaseUser) {
    return (
      <SignedOutScreen
        onSignIn={() => handleLogin()}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  if (accessDeniedReason) {
    return (
      <AccessDeniedScreen
        userEmail={firebaseUser.email || 'Unknown'}
        reason={accessDeniedReason}
        onRetry={() => {
          if (firebaseUser.email) {
            syncDatabase(firebaseUser.email);
          }
        }}
        onSignOut={handleLogout}
      />
    );
  }

  if (!snapshot || !currentUser) {
    if (dbError) {
      return (
        <CentralDatabaseErrorScreen
          userEmail={firebaseUser.email || 'Unknown'}
          error={dbError}
          isRetrying={isConnectingDb || isSyncing}
          onRetry={() => {
            if (firebaseUser.email) {
              syncDatabase(firebaseUser.email);
            }
          }}
          onSignOut={handleLogout}
        />
      );
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="flex flex-col items-center gap-3">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-blue-700" />
          <p className="text-sm font-medium text-slate-600">
            Synchronizing with Email_Usage_Checker_DB...
          </p>
        </div>
      </div>
    );
  }

  const pageMeta = PAGE_META[activePage];

  const handleNavClick = (id: NavPage) => {
    setActivePage(id);
    setMobileMenuOpen(false);
    if (id === 'records' && activePage !== 'sectors') {
      setRecordsSectorFilter('ALL');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r border-slate-200 bg-white">
        <div className="flex h-16 items-center border-b border-slate-100 px-4">
          <img
            src="/newmail-logo.png"
            alt="NewMail.store — Smart Email Management, Track Every Usage, Receive OTPs Instantly"
            className="h-12 w-auto max-w-full shrink-0 object-contain bg-white"
          />
        </div>

        <nav aria-label="Primary" className="flex-1 space-y-1 px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 p-4">
          <div className="mb-3">
            <p className="truncate text-xs font-semibold text-slate-900">
              {currentUser.displayName}
            </p>
            <p className="truncate font-mono text-xs text-slate-500">
              {currentUser.googleEmail}
            </p>
            <p className="mt-1 text-xs font-medium text-slate-500">
              Role: <span className="text-slate-800">{currentUser.role}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Logout
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-slate-100 px-5">
              <div className="flex items-center min-w-0">
                <img
                  src="/newmail-logo.png"
                  alt="NewMail.store — Smart Email Management, Track Every Usage, Receive OTPs Instantly"
                  className="h-11 w-auto max-w-full shrink-0 object-contain bg-white"
                />
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 px-3 py-4">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-blue-50 text-blue-800'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-100 p-4">
              <p className="truncate text-xs font-semibold text-slate-900">
                {currentUser.displayName}
              </p>
              <p className="truncate text-xs text-slate-500">
                {currentUser.googleEmail} · {currentUser.role}
              </p>
              <button
                type="button"
                onClick={handleLogout}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Logout
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">
                {pageMeta.title}
              </h1>
              <p className="hidden truncate text-xs text-slate-500 sm:block">
                {pageMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden font-mono text-xs text-slate-400 md:inline tabular-nums">
              Synced {formatDateTime(snapshot.lastSyncedAt)}
            </span>
            <button
              type="button"
              onClick={handleManualSync}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Sync
            </button>
            {canViewSheetButton && (
              <a
                href={snapshot.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Sheet
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          <Suspense
            fallback={
              <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
                <RefreshCw className="mr-2 h-4 w-4 animate-spin text-blue-700" aria-hidden="true" />
                Loading view...
              </div>
            }
          >
          {activePage === 'dashboard' && (
            <DashboardView
              snapshot={snapshot}
              currentUser={currentUser}
              isLoading={isSyncing}
              onNavigate={handleNavClick}
              onQuickCheck={(email, sectorId) => {
                setCheckerSeed({ email, sectorId });
                setCheckerExternalResult(null);
                setActivePage('checker');
              }}
              onViewRecord={(rec) => setDetailRecord(rec)}
            />
          )}

          {activePage === 'checker' && (
            <EmailCheckerView
              snapshot={snapshot}
              currentUser={currentUser}
              initialEmail={checkerSeed.email}
              initialSectorId={checkerSeed.sectorId}
              onCheckEmail={handleCheckEmail}
              onRequestRegister={handleRequestRegister}
              onViewRecord={(rec) => setDetailRecord(rec)}
              externalResult={checkerExternalResult}
              onClearExternalResult={() => setCheckerExternalResult(null)}
            />
          )}

          {activePage === 'records' && (
            <RecordsView
              snapshot={snapshot}
              currentUser={currentUser}
              planTier={(currentUser.role === 'ADMIN' || billingStatus?.effectivePlan === 'PRO' ? 'PRO' : 'FREE') as PlanTier}
              onRequirePro={(feature) => {
                pushToast('info', 'Pro Feature', `Upgrade to Pro to unlock ${feature}.`);
                setActivePage('billing');
              }}
              initialSectorFilter={recordsSectorFilter}
              onViewRecord={(rec) => setDetailRecord(rec)}
              onArchiveRecord={handleArchiveRecord}
              onRestoreRecord={handleRestoreRecord}
              onDeleteRecords={currentUser.role === 'ADMIN' ? handleDeleteRecords : undefined}
            />
          )}

          {activePage === 'daily' && (
            <DailyWorkView
              snapshot={snapshot}
              currentUser={currentUser}
              planTier={(currentUser.role === 'ADMIN' || billingStatus?.effectivePlan === 'PRO' ? 'PRO' : 'FREE') as PlanTier}
              onRequirePro={(feature) => {
                pushToast('info', 'Pro Feature', `Upgrade to Pro to unlock ${feature}.`);
                setActivePage('billing');
              }}
              onViewRecord={(rec) => setDetailRecord(rec)}
            />
          )}

          {activePage === 'domaininbox' && (
            <CustomDomainInbox
              currentUser={currentUser}
              planTier={(currentUser.role === 'ADMIN' || billingStatus?.effectivePlan === 'PRO' ? 'PRO' : 'FREE') as PlanTier}
              onNavigateBilling={() => setActivePage('billing')}
              onNotify={pushToast}
            />
          )}

          {activePage === 'tempmail' && (
            <TempMailView
              currentUser={currentUser}
              planTier={(currentUser.role === 'ADMIN' || billingStatus?.effectivePlan === 'PRO' ? 'PRO' : 'FREE') as PlanTier}
              onNavigateBilling={() => setActivePage('billing')}
              onNotify={pushToast}
            />
          )}

          {activePage === 'customdomain' && currentUser.role === 'ADMIN' && (
            <CustomDomainAdminView users={snapshot.users} onNotify={pushToast} />
          )}

          {activePage === 'billing' && (
            <BillingView
              currentUser={currentUser}
              onNotify={pushToast}
              onStatusChange={(next) => setBillingStatus(next)}
            />
          )}

          {activePage === 'team' && (
            <TeamView
              currentUser={currentUser}
              workspaceUsers={snapshot.users}
              onNotify={pushToast}
              onNavigateBilling={() => setActivePage('billing')}
            />
          )}

          {activePage === 'teamreport' && (
            <TeamReportView
              snapshot={snapshot}
              currentUser={currentUser}
              onNotify={pushToast}
              onNavigateBilling={() => setActivePage('billing')}
            />
          )}

          {activePage === 'support' && (
            <SupportView
              currentUser={currentUser}
              onNotify={pushToast}
              onNavigateBilling={() => setActivePage('billing')}
            />
          )}

          {activePage === 'sectors' && currentUser.role === 'ADMIN' && (
            <SectorsView
              snapshot={snapshot}
              onCreateSector={handleCreateSector}
              onUpdateSector={handleUpdateSector}
              onViewSectorRecords={(sectorId) => {
                setRecordsSectorFilter(sectorId);
                setActivePage('records');
              }}
            />
          )}

          {activePage === 'users' && currentUser.role === 'ADMIN' && (
            <UsersView
              snapshot={snapshot}
              currentUser={currentUser}
              onAddUser={handleAddUser}
              onUpdateUser={handleUpdateUser}
            />
          )}

          {activePage === 'activity' && (
            <ActivityView
              snapshot={snapshot}
              currentUser={currentUser}
              onDeleteLogs={currentUser.role === 'ADMIN' ? handleDeleteLogs : undefined}
            />
          )}

          {activePage === 'settings' && currentUser.role === 'ADMIN' && (
            <SettingsView
              snapshot={snapshot}
              onSaveSetting={handleSaveSetting}
              onUpdateSheetViewers={handleUpdateSheetViewers}
              onSwitchSpreadsheet={handleSwitchSpreadsheet}
              onRepairSchema={async () => {
                if (!firebaseUser.email) return;
                try {
                  const res = await apiRepairSchema();
                  if (res.success) {
                    await syncDatabase(firebaseUser.email);
                    pushToast('success', 'Schema Verified', 'All required worksheets are present.');
                  } else {
                    pushToast('error', 'Schema Check Failed', res.message);
                  }
                } catch (err) {
                  if (err instanceof SessionExpiredError) handleAuthExpired();
                  else pushToast('error', 'Error', err instanceof Error ? err.message : 'Verification failed.');
                }
              }}
            />
          )}
          </Suspense>
        </main>
      </div>

      {detailRecord && (
        <Suspense fallback={null}>
          <RecordDetailModal
            record={detailRecord}
            snapshot={snapshot}
            currentUser={currentUser}
            onClose={() => setDetailRecord(null)}
            onArchive={handleArchiveRecord}
            onRestore={handleRestoreRecord}
            onSaveNotes={handleSaveNotes}
          />
        </Suspense>
      )}

      <ConfirmDialog
        state={confirmState}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => {
          if (confirmState && !confirmState.isProcessing) {
            confirmState.onConfirm();
          }
        }}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
