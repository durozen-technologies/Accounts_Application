
'use client';

import React, { useEffect, useRef, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuthStore } from '../../store/auth.store';
import { LoginErrorInput, mapLoginError } from '../../lib/auth-errors';

import {
  Lock,
  Mail,
  ArrowRight,
  ShieldCheck,
} from 'lucide-react';

const LOCK_STORAGE_KEY = 'durozen_login_lock_until';

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const user = useAuthStore((state) => state.user);
  const { login } = useAuthStore();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const [error, setError] = useState('');
  const [throttleError, setThrottleError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [lockRemaining, setLockRemaining] = useState(0);

  const errorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const successTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasSubmittedLoginRef = useRef(false);
  const lockTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  // Check existing authentication session
  useEffect(() => {
    let active = true;

    void useAuthStore.getState().checkAuth().then((authenticated) => {
      if (!active || !authenticated) return;

      const authenticatedUser = useAuthStore.getState().user;

      router.replace(
        authenticatedUser?.role === 'ACCOUNTANT' ? '/accountant' : '/',
      );
    });

    return () => {
      active = false;
    };
  }, [router]);

  // Redirect authenticated users based on role
  useEffect(() => {
    if (!user) return;

    router.replace(user.role === 'ACCOUNTANT' ? '/accountant' : '/');
  }, [router, user]);

  // Display session expiration message
  useEffect(() => {
    if (hasSubmittedLoginRef.current) return;
    if (searchParams.get('session') !== 'expired') return;

    let active = true;

    void Promise.resolve().then(() => {
      if (active && !hasSubmittedLoginRef.current) {
        setError('Your session has expired. Please log in again.');
      }
    });

    return () => {
      active = false;
    };
  }, [searchParams]);

  // Start or restore countdown using the saved expiry time
  const startLockCountdown = (seconds = 60) => {
    if (lockTimer.current) {
      clearInterval(lockTimer.current);
      lockTimer.current = null;
    }

    if (errorTimer.current) {
      clearTimeout(errorTimer.current);
      errorTimer.current = null;
    }

    const initialSeconds = Math.max(1, Math.ceil(seconds));
    const expiryTime = Date.now() + initialSeconds * 1000;

    sessionStorage.setItem(
      LOCK_STORAGE_KEY,
      String(expiryTime),
    );

    setError('');

    const updateCountdown = () => {
      const remaining = Math.max(
        0,
        Math.ceil((expiryTime - Date.now()) / 1000),
      );

      setLockRemaining(remaining);

      if (remaining <= 0) {
        if (lockTimer.current) {
          clearInterval(lockTimer.current);
          lockTimer.current = null;
        }

        sessionStorage.removeItem(LOCK_STORAGE_KEY);
        setThrottleError('');
      } else {
        setThrottleError(
          `Too many failed login attempts. Try again in ${remaining} seconds.`,
        );
      }
    };

    updateCountdown();

    lockTimer.current = setInterval(updateCountdown, 1000);
  };

  // Restore countdown after page refresh
  useEffect(() => {
    const savedExpiry = sessionStorage.getItem(LOCK_STORAGE_KEY);

    if (!savedExpiry) return;

    const expiryTime = Number(savedExpiry);

    if (!Number.isFinite(expiryTime)) {
      sessionStorage.removeItem(LOCK_STORAGE_KEY);
      return;
    }

    const remaining = Math.ceil(
      (expiryTime - Date.now()) / 1000,
    );

    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      if (remaining > 0) {
        startLockCountdown(remaining);
      } else {
        sessionStorage.removeItem(LOCK_STORAGE_KEY);
        setLockRemaining(0);
        setThrottleError('');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Cleanup timers
  useEffect(() => {
    return () => {
      if (errorTimer.current) clearTimeout(errorTimer.current);
      if (successTimer.current) clearTimeout(successTimer.current);
      if (lockTimer.current) clearInterval(lockTimer.current);
    };
  }, []);

  // Handle login errors
  const handleLoginError = (input: LoginErrorInput | string) => {
    const mapped = mapLoginError(
      typeof input === 'string' ? { message: input } : input,
    );

    if (mapped.kind === 'throttle') {
      startLockCountdown(60);
      return;
    }

    setError(mapped.message);
  };

  // Successful login
  const showSuccess = () => {
    setSuccessMessage('Login successful.');

    if (successTimer.current) {
      clearTimeout(successTimer.current);
    }

    successTimer.current = setTimeout(() => {
      const authenticatedUser = useAuthStore.getState().user;

      router.replace(
        authenticatedUser?.role === 'ACCOUNTANT' ? '/accountant' : '/',
      );
    }, 1000);
  };

  // Handle login submission
  const handleSubmit = async (
    e: React.FormEvent<HTMLFormElement>,
  ) => {
    e.preventDefault();

    if (loading || lockRemaining > 0) {
      return;
    }

    hasSubmittedLoginRef.current = true;

    if (
      typeof window !== 'undefined' &&
      searchParams.get('session') === 'expired'
    ) {
      window.history.replaceState(null, '', window.location.pathname);
    }

    setError('');
    setThrottleError('');
    setSuccessMessage('');

    if (errorTimer.current) {
      clearTimeout(errorTimer.current);
      errorTimer.current = null;
    }

    if (successTimer.current) {
      clearTimeout(successTimer.current);
      successTimer.current = null;
    }

    const trimmedEmail = email.trim();

    // Email validation
    if (
      !trimmedEmail ||
      !password ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
    ) {
      setError('Invalid email address or password.');
      return;
    }

    setLoading(true);

    try {
      const result = await login(trimmedEmail, password);

      if (result.success) {
        showSuccess();
      } else if (result.status === 429) {
        startLockCountdown(60);
      } else {
        handleLoginError({
          message: result.error || 'Invalid credentials',
          status: result.status,
          code: result.code,
          isNetworkError: result.isNetworkError,
        });
      }
    } catch (err: unknown) {
      const apiError = err as {
        code?: string;
        response?: {
          status?: number;
          data?: {
            message?: string | string[];
            error?: {
              message?: string | string[];
            };
            retryAfter?: number;
          };
          headers?: {
            'retry-after'?: string;
          };
        };
        message?: string;
      };

      const status = apiError?.response?.status;

      const backendMessage =
        apiError?.response?.data?.error?.message ||
        apiError?.response?.data?.message ||
        apiError?.message ||
        'Login failed';

      const message = Array.isArray(backendMessage)
        ? backendMessage.join(' ')
        : backendMessage;

      if (status === 429) {
        const retryAfter =
          Number(apiError.response?.headers?.['retry-after']) ||
          Number(apiError.response?.data?.retryAfter) ||
          60;

        startLockCountdown(
          Math.min(60, Math.max(1, Math.ceil(retryAfter))),
        );
      } else {
        handleLoginError({
          message,
          status,
          code: apiError?.code,
          isNetworkError: !apiError?.response && status === undefined,
        });
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4 relative"
      style={{
        backgroundColor: '#174955',
        backgroundImage:
          'repeating-linear-gradient(135deg, rgba(255,255,255,0.04) 0, rgba(255,255,255,0.04) 1px, transparent 1px, transparent 16px)',
      }}
    >
      <div className="max-w-sm w-full bg-white rounded-2xl border border-[#d5e0dd] p-5 sm:p-7 shadow-2xl relative z-10 text-[#203a3f]">

        {/* Brand Header */}
        <div className="text-center space-y-1.5 mb-3">
          <div className="h-10 w-10 rounded-xl bg-[#d5ad78] text-[#3d3022] mx-auto flex items-center justify-center font-black text-lg shadow-md">
            D
          </div>

          <div className="text-sm font-extrabold tracking-tight text-[#174955] flex items-center justify-center gap-1.5 pt-1">
            DUROZEN

            <span className="text-xs text-[#648084] font-bold border-l border-[#bdcbca] pl-2">
              ACCOUNTS
            </span>
          </div>

          <p className="text-[10px] text-[#8993a5] tracking-widest uppercase">
            FINANCIAL OPERATIONS & LEDGER
          </p>

          <p className="text-xs text-[#768689]">
            Sign in to your financial control workspace.
          </p>
        </div>

        {/* Reserved Message Space */}
        <div
          className="h-8 flex items-center justify-center mb-2"
          aria-live="polite"
        >
          {successMessage ? (
            <p className="text-xs text-[#16845b] font-semibold text-center">
              {successMessage}
            </p>
          ) : error ? (
            <p
              role="alert"
              className="text-xs text-[#d75a67] font-semibold text-center"
            >
              {error}
            </p>
          ) : null}
        </div>

        {/* Login Form */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-3"
        >
          {/* Email */}
          <div>
            <label
              htmlFor="email"
              className="block text-xs font-bold text-[#52676b] mb-1"
            >
              Email address
            </label>

            <div className="relative">
              <Mail className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#8993a5]" />

              <input
                id="email"
                type="email"
                required
                autoComplete="username"
                value={email}
                disabled={lockRemaining > 0}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                className="w-full h-8 pl-9 pr-3 bg-white border border-[#d5e0dd] rounded-lg text-xs text-[#203a3f] font-medium focus:outline-none focus:ring-2 focus:ring-[#287c78] disabled:opacity-60"
              />
            </div>
          </div>

          {/* Password */}
          <div>
            <label
              htmlFor="password"
              className="block text-xs font-bold text-[#52676b] mb-1"
            >
              Password
            </label>

            <div className="relative">
              <Lock className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[#8993a5]" />

              <input
                id="password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                disabled={lockRemaining > 0}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full h-8 pl-9 pr-3 bg-white border border-[#d5e0dd] rounded-lg text-xs text-[#203a3f] font-medium focus:outline-none focus:ring-2 focus:ring-[#287c78] disabled:opacity-60"
              />
            </div>
          </div>

          {/* Submit */}
          <button
            type="submit"
            disabled={loading || lockRemaining > 0}
            className="w-full h-8 px-4 bg-[#287c78] hover:bg-[#206562] disabled:opacity-60 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 mt-2"
          >
            {loading
              ? 'Authenticating...'
              : lockRemaining > 0
                ? `Try again in ${lockRemaining}s`
                : 'Sign In to Accounts'}

            {!loading && lockRemaining <= 0 && (
              <ArrowRight className="h-3.5 w-3.5" />
            )}
          </button>

          {/* Throttle Message */}
          <div
            className="min-h-8 flex items-center justify-center"
            aria-live="polite"
          >
            {throttleError && (
              <p
                role="alert"
                className="text-xs text-[#d75a67] font-semibold text-center"
              >
                {throttleError}
              </p>
            )}
          </div>
        </form>

        {/* Security Note */}
        <div className="mt-3 pt-3 border-t border-[#e8edf3]">
          <div className="flex items-center justify-center gap-2 text-[#768689]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#287c78]" />

            <span className="text-[10px]">
              Secure access to your accounting workspace
            </span>
          </div>
        </div>

      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#174955]" />}>
      <LoginForm />
    </Suspense>
  );
}
