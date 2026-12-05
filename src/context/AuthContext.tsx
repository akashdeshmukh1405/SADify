import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getOrCreateDeviceId } from '../lib/activityTracker';
import { markDeviceOffline } from '../lib/analytics';
import { isAuthOrRlsFailure, registerSessionRevalidateHandler } from '../lib/authGuard';
import {
  checkRegistrationAvailability,
  fetchUserProfile,
  invokeManageUsers,
  lookupEmailByIdentifier,
  requestAdminPasswordResetInDb,
} from '../lib/database';
import {
  completeDevMandatoryPasswordChange,
  lookupDevUserByIdentifier,
  registerDevPendingUser,
  requestDevPasswordReset,
  verifyDevPassword,
} from '../lib/devAuthStore';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { UserProfile } from '../types';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  resolvedEmail?: string;
}

export interface RegisterInput {
  fullName: string;
  email: string;
  mobileNumber: string;
  password: string;
  confirmPassword: string;
}

export interface AuthContextValue {
  user: UserProfile | null;
  isAdmin: boolean;
  isOfflineSession: boolean;
  initializing: boolean;
  mustChangePassword: boolean;
  authError: string | null;
  clearAuthError: () => void;
  login: (identifier: string, password: string) => Promise<AuthActionResult>;
  register: (input: RegisterInput) => Promise<AuthActionResult>;
  requestAdminPasswordReset: (identifier: string) => Promise<AuthActionResult>;
  completeMandatoryPasswordChange: (
    newPassword: string,
    confirmPassword: string
  ) => Promise<AuthActionResult>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PENDING_MSG = 'Your registration is pending Admin approval from Akash.';
const REJECTED_MSG = 'Your registration request was declined by the Admin.';
const SUSPENDED_MSG = 'Access suspended or unauthorized. Contact Akash.';
const NOT_FOUND_MSG = 'No account found for this Email ID or Mobile Number.';
const OFFLINE_AUTH_CACHE_KEY = 'sadify_cached_approved_profile_v1';
const OFFLINE_AUTH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface CachedApprovedProfilePayload {
  userId?: string;
  profile?: UserProfile;
  cachedAt?: number;
}

function readCachedApprovedProfile(expectedUserId?: string): UserProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_AUTH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedApprovedProfilePayload;
    const profile = parsed?.profile;
    const cachedAt = typeof parsed?.cachedAt === 'number' ? parsed.cachedAt : 0;
    const isFresh = cachedAt > 0 && Date.now() - cachedAt <= OFFLINE_AUTH_MAX_AGE_MS;
    if (
      !isFresh ||
      !profile ||
      profile.status !== 'approved' ||
      profile.is_active !== true ||
      profile.must_change_password === true ||
      (expectedUserId && parsed.userId !== expectedUserId)
    ) {
      window.localStorage.removeItem(OFFLINE_AUTH_CACHE_KEY);
      return null;
    }
    return profile;
  } catch {
    return null;
  }
}

function writeCachedApprovedProfile(profile: UserProfile): void {
  if (typeof window === 'undefined') return;
  try {
    if (
      profile.status !== 'approved' ||
      profile.is_active !== true ||
      profile.must_change_password === true
    ) {
      window.localStorage.removeItem(OFFLINE_AUTH_CACHE_KEY);
      return;
    }
    window.localStorage.setItem(
      OFFLINE_AUTH_CACHE_KEY,
      JSON.stringify({ userId: profile.id, profile, cachedAt: Date.now() })
    );
  } catch {
    // Ignore storage quota errors
  }
}

function clearCachedApprovedProfile(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(OFFLINE_AUTH_CACHE_KEY);
  } catch {
    // Ignore
  }
}

function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('fetch') ||
    msg.includes('timeout') ||
    msg.includes('offline') ||
    msg.includes('load failed')
  );
}

function getProfileRejectionMessage(profile: UserProfile | null): string | null {
  if (!profile) return SUSPENDED_MSG;
  if (profile.status === 'pending') return PENDING_MSG;
  if (profile.status === 'rejected') return REJECTED_MSG;
  if (!profile.is_active) return SUSPENDED_MSG;
  if (
    profile.must_change_password &&
    profile.temp_password_expires_at &&
    Date.parse(profile.temp_password_expires_at) < Date.now()
  ) {
    return 'Your temporary password has expired. Please submit a new Forgot Password request to Akash.';
  }
  return null;
}

function getLookupRejectionMessage(
  lookup: { status: string; is_active: boolean } | null
): string | null {
  if (!lookup) return NOT_FOUND_MSG;
  if (lookup.status === 'pending') return PENDING_MSG;
  if (lookup.status === 'rejected') return REJECTED_MSG;
  if (!lookup.is_active) return SUSPENDED_MSG;
  return null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [isOfflineSession, setIsOfflineSession] = useState<boolean>(false);
  const [initializing, setInitializing] = useState<boolean>(isSupabaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);
  const registrationInProgressRef = useRef<boolean>(false);
  const syncInFlightRef = useRef<{
    userId: string;
    forceOnline: boolean;
    token: symbol;
    promise: Promise<{ profile: UserProfile | null; error: string | null }>;
  } | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const syncProfileForUser = useCallback(
    (
      authUserId: string,
      options?: { forceOnline?: boolean }
    ): Promise<{ profile: UserProfile | null; error: string | null }> => {
      const forceOnline = Boolean(options?.forceOnline);
      if (
        syncInFlightRef.current &&
        syncInFlightRef.current.userId === authUserId &&
        (!forceOnline || syncInFlightRef.current.forceOnline)
      ) {
        return syncInFlightRef.current.promise;
      }

      const token = Symbol('syncProfile');
      const promise = (async (): Promise<{ profile: UserProfile | null; error: string | null }> => {
        try {
          if (
            !forceOnline &&
            typeof navigator !== 'undefined' &&
            navigator.onLine === false
          ) {
            const cachedOffline = readCachedApprovedProfile(authUserId);
            if (cachedOffline) {
              setAuthError(null);
              setIsOfflineSession(true);
              setUser(cachedOffline);
              return { profile: cachedOffline, error: null };
            }
            clearCachedApprovedProfile();
            setUser(null);
            setIsOfflineSession(false);
            const msg = 'Offline session unavailable or expired. Connect to the internet to verify your account.';
            setAuthError(msg);
            return { profile: null, error: msg };
          }

          const {
            data: { session },
          } = await supabase.auth.getSession();

          if (!session?.user || session.user.id !== authUserId) {
            console.warn('[SADify Auth] Supabase session missing or mismatched before profile fetch.', {
              requestedUserId: authUserId,
              sessionUserId: session?.user?.id ?? null,
            });
            clearCachedApprovedProfile();
            setUser(null);
            setIsOfflineSession(false);
            const msg = 'Authentication session expired. Please sign in again.';
            setAuthError(msg);
            return { profile: null, error: msg };
          }

          const profile = await fetchUserProfile(authUserId);
          const rejectionReason = getProfileRejectionMessage(profile);
          if (rejectionReason || !profile) {
            console.warn('[SADify Auth] Access blocked by profile validation:', {
              userId: authUserId,
              profileFound: Boolean(profile),
              role: profile?.role ?? null,
              status: profile?.status ?? null,
              isActive: profile?.is_active ?? null,
            });
            clearCachedApprovedProfile();
            await supabase.auth.signOut();
            setUser(null);
            setIsOfflineSession(false);
            const msg = rejectionReason ?? SUSPENDED_MSG;
            setAuthError(msg);
            return { profile: null, error: msg };
          }

          writeCachedApprovedProfile(profile);
          setAuthError(null);
          setIsOfflineSession(false);
          setUser(profile);
          return { profile, error: null };
        } catch (err) {
          const errObj = err as { code?: string; status?: number; message?: string } | null;
          console.error('[SADify Auth] Failed to fetch user profile from public.users:', {
            userId: authUserId,
            code: errObj?.code ?? null,
            status: errObj?.status ?? null,
            message: errObj?.message ?? String(err),
          });

          if (isLikelyNetworkError(err)) {
            const cached = readCachedApprovedProfile(authUserId);
            if (cached) {
              setAuthError(null);
              setIsOfflineSession(true);
              setUser(cached);
              return { profile: cached, error: null };
            }
          }

          clearCachedApprovedProfile();
          await supabase.auth.signOut();
          setUser(null);
          setIsOfflineSession(false);

          const msg = isAuthOrRlsFailure(err)
            ? SUSPENDED_MSG
            : `Unable to verify user profile (${errObj?.code ? `${errObj.code}: ` : ''}${errObj?.message || 'Unexpected database error'}). Contact Akash.`;
          setAuthError(msg);
          return { profile: null, error: msg };
        } finally {
          if (syncInFlightRef.current?.token === token) {
            syncInFlightRef.current = null;
          }
        }
      })();

      syncInFlightRef.current = { userId: authUserId, forceOnline, token, promise };
      return promise;
    },
    []
  );

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setInitializing(false);
      return;
    }

    let mounted = true;

    const bootstrapSession = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!mounted) return;
        if (session?.user && !registrationInProgressRef.current) {
          await syncProfileForUser(session.user.id);
        } else if (!session?.user) {
          const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
          const cached = isOffline ? readCachedApprovedProfile() : null;
          if (cached) {
            setIsOfflineSession(true);
            setUser(cached);
          } else {
            setIsOfflineSession(false);
            setUser(null);
          }
        }
      } catch (err) {
        if (mounted && isLikelyNetworkError(err)) {
          const cached = readCachedApprovedProfile();
          if (cached) {
            setIsOfflineSession(true);
            setUser(cached);
          }
        }
      } finally {
        if (mounted) {
          setInitializing(false);
        }
      }
    };

    void bootstrapSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (registrationInProgressRef.current) {
        return;
      }

      if (event === 'SIGNED_OUT') {
        clearCachedApprovedProfile();
        setIsOfflineSession(false);
        setUser(null);
        return;
      }

      if (!session?.user) {
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const cached = isOffline ? readCachedApprovedProfile() : null;
        if (!cached) {
          setIsOfflineSession(false);
          setUser(null);
        }
        return;
      }

      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        void syncProfileForUser(session.user.id);
      }
    });

    const revalidateCurrentSession = async (forceCheck = false) => {
      if (registrationInProgressRef.current) return;
      if (!forceCheck && typeof navigator !== 'undefined' && navigator.onLine === false) return;

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!mounted) return;

        if (session?.user) {
          await syncProfileForUser(session.user.id, { forceOnline: forceCheck });
        } else {
          // Connectivity returned without a valid Supabase session -> clear offline cache
          clearCachedApprovedProfile();
          setIsOfflineSession(false);
          setUser(null);
        }
      } catch (err) {
        console.warn('[SADify Auth] Revalidate session failed:', err);
      }
    };

    registerSessionRevalidateHandler(revalidateCurrentSession);

    const handleWindowFocus = () => {
      void revalidateCurrentSession();
    };
    const handleOnline = () => {
      void revalidateCurrentSession(true);
    };
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('online', handleOnline);

    const appListenerPromise = Capacitor.isNativePlatform()
      ? App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) {
            void revalidateCurrentSession();
          }
        })
      : null;

    return () => {
      mounted = false;
      registerSessionRevalidateHandler(null);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('online', handleOnline);
      void appListenerPromise?.then((handle) => handle.remove());
      subscription.unsubscribe();
    };
  }, [syncProfileForUser]);

  const mustChangePassword = Boolean(user && user.must_change_password === true);
  const isAdmin = Boolean(
    user &&
      user.role === 'admin' &&
      user.status === 'approved' &&
      user.is_active &&
      !user.must_change_password
  );

  const resolveApprovedUser = useCallback(
    async (
      identifier: string
    ): Promise<
      | { ok: true; email: string; devProfile?: UserProfile }
      | { ok: false; error: string }
    > => {
      const trimmed = identifier.trim();
      if (!trimmed) {
        return { ok: false, error: 'Enter your Email ID or Mobile Number.' };
      }

      if (!isSupabaseConfigured) {
        if (!import.meta.env.DEV) {
          return { ok: false, error: 'Supabase is not configured. Contact Akash.' };
        }
        const matched = lookupDevUserByIdentifier(trimmed);
        const err = getLookupRejectionMessage(matched);
        if (err || !matched) {
          return { ok: false, error: err ?? NOT_FOUND_MSG };
        }
        return { ok: true, email: matched.email, devProfile: matched };
      }

      try {
        const lookup = await lookupEmailByIdentifier(trimmed);
        const err = getLookupRejectionMessage(lookup);
        if (err || !lookup) {
          console.warn('[SADify Auth] Pre-login identifier lookup rejected:', {
            identifierType: trimmed.includes('@') ? 'email' : 'mobile',
            found: Boolean(lookup),
            status: lookup?.status ?? null,
            isActive: lookup?.is_active ?? null,
          });
          return { ok: false, error: err ?? NOT_FOUND_MSG };
        }
        return { ok: true, email: lookup.email };
      } catch (err) {
        const errObj = err as { code?: string; status?: number; message?: string } | null;
        console.error('[SADify Auth] Identifier lookup failed:', {
          identifierType: trimmed.includes('@') ? 'email' : 'mobile',
          code: errObj?.code ?? null,
          status: errObj?.status ?? null,
          message: errObj?.message ?? String(err),
        });
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to look up account.',
        };
      }
    },
    []
  );

  const login = useCallback(
    async (identifier: string, password: string): Promise<AuthActionResult> => {
      if (!identifier.trim() || !password.trim()) {
        return { ok: false, error: 'Enter your Email ID or Mobile Number and password.' };
      }

      setAuthError(null);

      const resolved = await resolveApprovedUser(identifier);
      if (!resolved.ok) {
        return { ok: false, error: resolved.error };
      }

      if (!isSupabaseConfigured) {
        if (!verifyDevPassword(resolved.email, password)) {
          return { ok: false, error: 'Incorrect password.' };
        }
        setUser(resolved.devProfile ?? null);
        return { ok: true };
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: resolved.email,
        password,
      });

      if (error || !data.user || !data.session) {
        const errObj = error as { code?: string; status?: number; message?: string } | null;
        console.warn('[SADify Auth] signInWithPassword failed:', {
          identifierType: identifier.includes('@') ? 'email' : 'mobile',
          code: errObj?.code ?? null,
          status: errObj?.status ?? null,
          message: errObj?.message ?? 'Missing session',
        });
        return {
          ok: false,
          error: error?.message || 'Invalid credentials.',
        };
      }

      const synced = await syncProfileForUser(data.user.id);
      if (!synced.profile) {
        return { ok: false, error: synced.error ?? SUSPENDED_MSG };
      }

      return { ok: true };
    },
    [resolveApprovedUser, syncProfileForUser]
  );

  const register = useCallback(async (input: RegisterInput): Promise<AuthActionResult> => {
    const fullName = input.fullName.trim();
    const email = input.email.trim().toLowerCase();
    const mobileDigits = input.mobileNumber.replace(/\D/g, '');
    const normalizedMobile =
      mobileDigits.length === 12 && mobileDigits.startsWith('91')
        ? mobileDigits.slice(2)
        : mobileDigits;
    const password = input.password;
    const confirmPassword = input.confirmPassword;

    if (!fullName) {
      return { ok: false, error: 'Full Name is required.' };
    }
    if (!email || !email.includes('@')) {
      return { ok: false, error: 'Enter a valid Email ID.' };
    }
    if (!/^\d{10}$/.test(normalizedMobile)) {
      return { ok: false, error: 'Enter a valid 10-digit Mobile Number.' };
    }
    if (password.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters.' };
    }
    if (password !== confirmPassword) {
      return { ok: false, error: 'Passwords do not match.' };
    }

    setAuthError(null);

    if (!isSupabaseConfigured) {
      if (!import.meta.env.DEV) {
        return { ok: false, error: 'Supabase is not configured. Contact Akash.' };
      }
      const res = registerDevPendingUser({
        fullName,
        email,
        mobileNumber: normalizedMobile,
        password,
      });
      if (!res.ok) {
        return { ok: false, error: res.error ?? 'Registration failed.' };
      }
      return { ok: true, resolvedEmail: email };
    }

    const availability = await checkRegistrationAvailability(email, normalizedMobile);
    if (availability.email_taken) {
      return { ok: false, error: 'An account with this Email ID is already registered.' };
    }
    if (availability.mobile_taken) {
      return { ok: false, error: 'This mobile number is already registered.' };
    }

    registrationInProgressRef.current = true;
    try {
      const { data, error: signUpError } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            display_name: fullName,
            mobile_number: normalizedMobile,
          },
        },
      });

      if (signUpError || !data.user) {
        return {
          ok: false,
          error: signUpError?.message || 'Registration failed. Try again.',
        };
      }

      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        return {
          ok: false,
          error: 'This Email ID is already registered. Please log in or contact Akash.',
        };
      }

      if (!data.session) {
        return {
          ok: false,
          error:
            'Registration requires "Confirm email" to be disabled in Supabase Auth settings. Ask Akash to check Supabase configuration.',
        };
      }

      const { error: insertError } = await supabase.from('users').insert({
        id: data.user.id,
        email,
        mobile_number: normalizedMobile,
        display_name: fullName,
        role: 'user',
        status: 'pending',
        is_active: true,
      });

      await supabase.auth.signOut();
      setUser(null);

      if (insertError) {
        const msg = insertError.message.toLowerCase();
        if (msg.includes('mobile_number')) {
          return { ok: false, error: 'This mobile number is already registered.' };
        }
        if (msg.includes('email') || msg.includes('duplicate')) {
          return { ok: false, error: 'This Email ID is already registered.' };
        }
        return { ok: false, error: insertError.message };
      }

      return { ok: true, resolvedEmail: email };
    } finally {
      registrationInProgressRef.current = false;
    }
  }, []);

  const requestAdminPasswordReset = useCallback(
    async (identifier: string): Promise<AuthActionResult> => {
      const cleaned = identifier.trim();
      if (!cleaned) {
        return { ok: false, error: 'Enter your Email ID or Mobile Number.' };
      }

      setAuthError(null);

      if (!isSupabaseConfigured) {
        if (import.meta.env.DEV) {
          requestDevPasswordReset(cleaned);
        }
        return { ok: true };
      }

      try {
        await requestAdminPasswordResetInDb(cleaned);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Unable to submit reset request.',
        };
      }
    },
    []
  );

  const completeMandatoryPasswordChange = useCallback(
    async (newPassword: string, confirmPassword: string): Promise<AuthActionResult> => {
      const cleaned = newPassword.trim();
      if (cleaned.length < 6) {
        return { ok: false, error: 'New password must be at least 6 characters.' };
      }
      if (cleaned !== confirmPassword.trim()) {
        return { ok: false, error: 'Passwords do not match.' };
      }
      if (!user) {
        return { ok: false, error: 'You must be signed in to update your password.' };
      }

      if (!isSupabaseConfigured) {
        const updated = completeDevMandatoryPasswordChange(user.id, cleaned);
        if (!updated) {
          return { ok: false, error: 'Unable to update password.' };
        }
        setUser(updated);
        return { ok: true };
      }

      const res = await invokeManageUsers({
        action: 'complete_mandatory_password_change',
        new_password: cleaned,
      });

      if (!res.ok) {
        return { ok: false, error: res.error ?? 'Failed to update password.' };
      }

      const { error: refreshErr } = await supabase.auth.refreshSession();
      if (refreshErr) {
        // Session refresh is best-effort; fallback to fetching fresh profile
      }

      const synced = await syncProfileForUser(user.id);
      if (!synced.profile) {
        return { ok: false, error: synced.error ?? 'Unable to verify updated profile.' };
      }

      return { ok: true };
    },
    [user, syncProfileForUser]
  );

  const logout = useCallback(async () => {
    setAuthError(null);
    if (isSupabaseConfigured) {
      await markDeviceOffline(getOrCreateDeviceId());
      await supabase.auth.signOut();
    }
    clearCachedApprovedProfile();
    setIsOfflineSession(false);
    setUser(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAdmin,
      isOfflineSession,
      initializing,
      mustChangePassword,
      authError,
      clearAuthError,
      login,
      register,
      requestAdminPasswordReset,
      completeMandatoryPasswordChange,
      logout,
    }),
    [
      user,
      isAdmin,
      isOfflineSession,
      initializing,
      mustChangePassword,
      authError,
      clearAuthError,
      login,
      register,
      requestAdminPasswordReset,
      completeMandatoryPasswordChange,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
