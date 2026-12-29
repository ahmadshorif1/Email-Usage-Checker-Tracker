import { initializeApp, getApps } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  User,
} from 'firebase/auth';
import { firebaseConfig } from './firebaseConfig';

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Keep the Firebase sign-in session across page refreshes.
setPersistence(auth, browserLocalPersistence).catch(() => undefined);

function buildProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  if (loginHint) {
    provider.setCustomParameters({ login_hint: loginHint });
  } else {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  return provider;
}

export function isMobileBrowser(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  // iPadOS 13+ reports Macintosh in UA with multi-touch points.
  if (/Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1) {
    return true;
  }
  try {
    return window.matchMedia('(max-width: 767px) and (pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export const initAuth = (
  onAuthSuccess?: (user: User) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      onAuthSuccess?.(user);
    } else {
      onAuthFailure?.();
    }
  });
};

export const completeRedirectSignIn = async (): Promise<{ user: User } | null> => {
  const result = await getRedirectResult(auth);
  return result?.user ? { user: result.user } : null;
};

export const googleSignIn = async (options?: {
  loginHint?: string;
}): Promise<{ user: User; redirected?: boolean } | null> => {
  const provider = buildProvider(options?.loginHint);

  // Mobile browsers frequently kill/reload popup tabs; use same-tab redirect.
  if (isMobileBrowser()) {
    await signInWithRedirect(auth, provider);
    return null;
  }

  try {
    const result = await signInWithPopup(auth, provider);
    return { user: result.user };
  } catch (err: any) {
    const code = typeof err?.code === 'string' ? err.code : '';
    if (code === 'auth/popup-blocked') {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
};

export const getFirebaseIdToken = async (forceRefresh = false): Promise<string | null> => {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
};

export const logout = async (): Promise<void> => {
  await auth.signOut();
};
