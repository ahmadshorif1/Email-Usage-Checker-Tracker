import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  Database,
  ExternalLink,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  SearchCheck,
  Settings,
  Users,
  X,
} from 'lucide-react';
import {
  ApiResponse,
  CheckResultData,
  ConfirmationState,
  DatabaseSnapshot,
  NavPage,
  SectorStatus,
  SheetEmailRecord,
  SheetSector,
  SheetSetting,
  SheetUser,
  UserRole,
  UserStatus,
} from './types';
import {
  clearAccessToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './lib/googleAuth';
import {
  AuthExpiredError,
  checkEmailAvailability,
  createAuthorizedUser,
  createDatabaseSpreadsheet,
  createSector,
  ensureDatabaseSchema,
  loadDatabaseSnapshot,
  registerEmailRecord,
  updateAuthorizedUser,
  updateEmailRecordStatus,
  updateSector,
  updateSettingValue,
  updateUserLastLogin,
} from './lib/sheetsDb';
import { formatDateTime, normalizeEmail } from './lib/validation';
import {
  AccessDeniedScreen,
  ConnectSpreadsheetScreen,
  SignedOutScreen,
} from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { EmailCheckerView } from './components/EmailCheckerView';
import { RecordsView } from './components/RecordsView';
import { SectorsView } from './components/SectorsView';
import { UsersView } from './components/UsersView';
import { ActivityView } from './components/ActivityView';
import { SettingsView } from './components/SettingsView';
import { RecordDetailModal } from './components/RecordDetailModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { ToastMessage, ToastStack } from './components/Toast';

const SPREADSHEET_STORAGE_KEY = 'email_tracker_spreadsheet_id';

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
  const [token, setToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [spreadsheetId, setSpreadsheetId] = useState<string>(() => {
    try {
      return window.localStorage.getItem(SPREADSHEET_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [isConnectingDb, setIsConnectingDb] = useState(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<DatabaseSnapshot | null>(null);
  const [currentUser, setCurrentUser] = useState<SheetUser | null>(null);
  const [accessDeniedReason, setAccessDeniedReason] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
    clearAccessToken();
    setToken(null);
    setNeedsAuth(true);
    setSnapshot(null);
    setCurrentUser(null);
    setAuthNotice('Your Google session expired. Please sign in again to continue.');
  }, []);

  const saveSpreadsheetId = useCallback((id: string) => {
    setSpreadsheetId(id);
    try {
      if (id) window.localStorage.setItem(SPREADSHEET_STORAGE_KEY, id);
      else window.localStorage.removeItem(SPREADSHEET_STORAGE_KEY);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const syncDatabase = useCallback(
    async (targetId: string, activeToken: string, userEmail: string, options?: { repairSchema?: boolean; userName?: string }) => {
      setIsSyncing(true);
      setDbError(null);
      setAccessDeniedReason(null);
      try {
        if (options?.repairSchema) {
          await ensureDatabaseSchema(targetId, activeToken, userEmail, options.userName || userEmail);
        }
        const data = await loadDatabaseSnapshot(targetId, activeToken);
        const normEmail = normalizeEmail(userEmail);
        const matchedUser = data.users.find((u) => u.googleEmail === normEmail);

        if (!matchedUser) {
          setSnapshot(null);
          setCurrentUser(null);
          setAccessDeniedReason(
            'Your Google account is not listed in the Users worksheet of this database.'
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

        setSnapshot(data);
        setCurrentUser(matchedUser);
        saveSpreadsheetId(data.spreadsheetId);

        // Log LOGIN once per spreadsheet/user session
        const sessionKey = `${data.spreadsheetId}:${matchedUser.googleEmail}`;
        if (loginLoggedForSessionRef.current !== sessionKey) {
          loginLoggedForSessionRef.current = sessionKey;
          updateUserLastLogin(data.spreadsheetId, activeToken, matchedUser).catch(() => undefined);
        }
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          handleAuthExpired();
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Unable to connect to the Google Spreadsheet.';
        setDbError(message);
        setSnapshot(null);
        setCurrentUser(null);
      } finally {
        setIsSyncing(false);
        setIsConnectingDb(false);
      }
    },
    [handleAuthExpired, saveSpreadsheetId]
  );

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, accessToken) => {
        setFirebaseUser(user);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setFirebaseUser(null);
        setToken(null);
        setNeedsAuth(true);
        setSnapshot(null);
        setCurrentUser(null);
        setAccessDeniedReason(null);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, []);

  // Automatically sync if user signs in and already has a saved spreadsheetId
  useEffect(() => {
    if (!needsAuth && token && firebaseUser?.email && spreadsheetId && !snapshot && !accessDeniedReason && !dbError && !isSyncing) {
      syncDatabase(spreadsheetId, token, firebaseUser.email, {
        userName: firebaseUser.displayName || undefined,
      });
    }
  }, [needsAuth, token, firebaseUser, spreadsheetId, snapshot, accessDeniedReason, dbError, isSyncing, syncDatabase]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    setDbError(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setFirebaseUser(result.user);
        setToken(result.accessToken);
        setNeedsAuth(false);
        if (spreadsheetId && result.user.email) {
          await syncDatabase(spreadsheetId, result.accessToken, result.user.email, {
            userName: result.user.displayName || undefined,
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
        setAuthNotice(
          err instanceof Error && err.message.includes('Google Sheets permission')
            ? err.message
            : 'Sign-in could not be completed. Please try again.'
        );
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
    await logout();
  };

  const handleCreateSpreadsheet = async () => {
    const activeToken = getAccessToken() || token;
    if (!activeToken || !firebaseUser?.email) {
      handleAuthExpired();
      return;
    }
    setIsConnectingDb(true);
    setDbError(null);
    try {
      const created = await createDatabaseSpreadsheet(
        activeToken,
        firebaseUser.email,
        firebaseUser.displayName || firebaseUser.email.split('@')[0]
      );
      saveSpreadsheetId(created.spreadsheetId);
      await syncDatabase(created.spreadsheetId, activeToken, firebaseUser.email);
      pushToast('success', 'Database created', 'Email_Usage_Checker_DB is ready with all 5 worksheets.');
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        handleAuthExpired();
        return;
      }
      setDbError(err instanceof Error ? err.message : 'Unable to create spreadsheet.');
      setIsConnectingDb(false);
    }
  };

  const handleConnectExisting = async (id: string) => {
    const activeToken = getAccessToken() || token;
    if (!activeToken || !firebaseUser?.email) {
      handleAuthExpired();
      return;
    }
    setIsConnectingDb(true);
    setDbError(null);
    try {
      await ensureDatabaseSchema(
        id,
        activeToken,
        firebaseUser.email,
        firebaseUser.displayName || firebaseUser.email.split('@')[0]
      );
      saveSpreadsheetId(id);
      await syncDatabase(id, activeToken, firebaseUser.email);
    } catch (err) {
      if (err instanceof AuthExpiredError) {
        handleAuthExpired();
        return;
      }
      setDbError(err instanceof Error ? err.message : 'Unable to connect to spreadsheet.');
      setIsConnectingDb(false);
    }
  };

  const handleSwitchSpreadsheet = () => {
    loginLoggedForSessionRef.current = '';
    setSnapshot(null);
    setCurrentUser(null);
    setAccessDeniedReason(null);
    setDbError(null);
    saveSpreadsheetId('');
  };

  const handleManualSync = async () => {
    const activeToken = getAccessToken() || token;
    if (!activeToken || !firebaseUser?.email || !snapshot) return;
    await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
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
    const activeToken = getAccessToken() || token;
    if (!activeToken || !firebaseUser?.email || !snapshot) {
      handleAuthExpired();
      return { success: false, status: 'UNAUTHORIZED', message: 'Session expired.' };
    }
    try {
      const response = await checkEmailAvailability(
        snapshot.spreadsheetId,
        activeToken,
        firebaseUser.email,
        email,
        sectorId,
        notes
      );
      // Refresh logs & records silently so dashboard counters stay accurate
      syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email).catch(() => undefined);
      return response;
    } catch (err) {
      if (err instanceof AuthExpiredError) {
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
        'This will append a new record to the Email_Records worksheet after repeating the duplicate check under a write lock.',
      details: [
        { label: 'Normalized Email', value: data.normalizedEmail },
        { label: 'Usage Sector', value: data.sectorName },
        { label: 'Notes', value: data.notes || 'None' },
      ],
      confirmLabel: 'Confirm & Register',
      variant: 'primary',
      onConfirm: () =>
        runConfirmed(async () => {
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) {
            handleAuthExpired();
            return;
          }
          try {
            const res = await registerEmailRecord(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              data.email,
              data.sectorId,
              data.notes
            );
            if (res.status === 'DUPLICATE') {
              pushToast('error', 'Duplicate Blocked', res.message);
              setCheckerExternalResult(res as ApiResponse<CheckResultData>);
            } else if (res.success) {
              pushToast('success', 'Email Registered', res.message);
              setCheckerExternalResult(null);
            } else {
              pushToast('error', 'Registration Failed', res.message);
            }
            await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
          } catch (err) {
            if (err instanceof AuthExpiredError) {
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await updateEmailRecordStatus(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              record.recordId,
              'ARCHIVED'
            );
            if (res.success) {
              pushToast('success', 'Record Archived', res.message);
              setDetailRecord(null);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Archive Failed', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await updateEmailRecordStatus(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              record.recordId,
              'ACTIVE'
            );
            if (res.success) {
              pushToast('success', 'Record Restored', res.message);
              setDetailRecord(null);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Restore Failed', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await updateEmailRecordStatus(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              record.recordId,
              record.status,
              notes
            );
            if (res.success && res.data) {
              pushToast('success', 'Notes Updated', res.message);
              setDetailRecord(res.data);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Update Failed', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await createSector(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              name,
              description
            );
            if (res.success) {
              pushToast('success', 'Sector Created', res.message);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Unable to Create Sector', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await updateSector(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              sector.sectorId,
              { sectorName: name, description, status }
            );
            if (res.success) {
              pushToast('success', 'Sector Updated', res.message);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Update Failed', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await createAuthorizedUser(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              email,
              displayName,
              role,
              status
            );
            if (res.success) {
              pushToast('success', 'User Added', res.message);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Unable to Add User', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await updateAuthorizedUser(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              user.userId,
              { role, status }
            );
            if (res.success) {
              pushToast('success', 'User Updated', res.message);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Update Blocked', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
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
          const activeToken = getAccessToken() || token;
          if (!activeToken || !firebaseUser?.email || !snapshot) return;
          try {
            const res = await updateSettingValue(
              snapshot.spreadsheetId,
              activeToken,
              firebaseUser.email,
              setting.key,
              value
            );
            if (res.success) {
              pushToast('success', 'Setting Saved', res.message);
              await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email);
            } else {
              pushToast('error', 'Update Failed', res.message);
            }
          } catch (err) {
            if (err instanceof AuthExpiredError) handleAuthExpired();
            else pushToast('error', 'Error', err instanceof Error ? err.message : 'Update failed.');
          }
        }),
    });
  };

  const navItems = useMemo(() => {
    const isAdmin = currentUser?.role === 'ADMIN';
    const items: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }>; adminOnly?: boolean }> = [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'checker', label: 'Email Checker', icon: SearchCheck },
      { id: 'records', label: 'Email Records', icon: Database },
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

  if (needsAuth || !firebaseUser || !token) {
    return (
      <SignedOutScreen
        onSignIn={handleLogin}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  if (accessDeniedReason) {
    return (
      <AccessDeniedScreen
        userEmail={firebaseUser.email || 'Unknown'}
        spreadsheetUrl={
          spreadsheetId
            ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`
            : 'https://sheets.google.com'
        }
        reason={accessDeniedReason}
        onRetry={() => {
          if (spreadsheetId && firebaseUser.email) {
            syncDatabase(spreadsheetId, token, firebaseUser.email);
          }
        }}
        onSwitchSpreadsheet={handleSwitchSpreadsheet}
        onSignOut={handleLogout}
      />
    );
  }

  if (!snapshot || !currentUser) {
    if (spreadsheetId && isSyncing && !dbError) {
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

    return (
      <ConnectSpreadsheetScreen
        userEmail={firebaseUser.email || ''}
        userName={firebaseUser.displayName || firebaseUser.email || ''}
        defaultInput={spreadsheetId}
        isLoading={isConnectingDb || isSyncing}
        error={dbError}
        onCreateNew={handleCreateSpreadsheet}
        onConnectExisting={handleConnectExisting}
        onSignOut={handleLogout}
      />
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
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-100 px-5">
          <img
            src="/assets/aistudio/Email_Usage_Checker__Tracker-100kb_71ef3743.jpg"
            alt="Email Usage Checker & Tracker logo"
            className="h-9 w-9 shrink-0 rounded-lg object-contain bg-white"
          />
          <span className="truncate text-sm font-bold tracking-tight text-slate-900">
            Email Usage Tracker
          </span>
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
              <div className="flex items-center gap-2">
                <img
                  src="/assets/aistudio/Email_Usage_Checker__Tracker-100kb_71ef3743.jpg"
                  alt="Email Usage Checker & Tracker logo"
                  className="h-8 w-8 shrink-0 rounded-lg object-contain bg-white"
                />
                <span className="text-sm font-bold text-slate-900">Email Usage Tracker</span>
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
            <a
              href={snapshot.spreadsheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Sheet
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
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
              initialSectorFilter={recordsSectorFilter}
              onViewRecord={(rec) => setDetailRecord(rec)}
              onArchiveRecord={handleArchiveRecord}
              onRestoreRecord={handleRestoreRecord}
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

          {activePage === 'activity' && <ActivityView snapshot={snapshot} />}

          {activePage === 'settings' && currentUser.role === 'ADMIN' && (
            <SettingsView
              snapshot={snapshot}
              onSaveSetting={handleSaveSetting}
              onSwitchSpreadsheet={handleSwitchSpreadsheet}
              onRepairSchema={async () => {
                const activeToken = getAccessToken() || token;
                if (!activeToken || !firebaseUser.email) return;
                await syncDatabase(snapshot.spreadsheetId, activeToken, firebaseUser.email, {
                  repairSchema: true,
                  userName: firebaseUser.displayName || undefined,
                });
                pushToast('success', 'Schema Verified', 'All 5 required worksheets are present.');
              }}
            />
          )}
        </main>
      </div>

      <RecordDetailModal
        record={detailRecord}
        snapshot={snapshot}
        currentUser={currentUser}
        onClose={() => setDetailRecord(null)}
        onArchive={handleArchiveRecord}
        onRestore={handleRestoreRecord}
        onSaveNotes={handleSaveNotes}
      />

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
