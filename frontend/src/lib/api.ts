
import axios, { AxiosHeaders } from 'axios';
import { useAuthStore } from '../store/auth.store';
import {
  isLoginRoutePath,
  shouldRedirectToSessionExpired,
} from './auth-errors';

const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL;

if (!apiBaseUrl) {
  throw new Error('NEXT_PUBLIC_API_URL must be configured.');
}

const api = axios.create({
  baseURL: apiBaseUrl,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Read a browser cookie
function getCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const prefix = `${name}=`;

  const cookie = document.cookie
    .split('; ')
    .find((item) => item.startsWith(prefix));

  if (!cookie) {
    return null;
  }

  return decodeURIComponent(
    cookie.substring(prefix.length),
  );
}

// Prevent simultaneous CSRF requests
let csrfRequest: Promise<void> | null = null;

// Obtain CSRF token
async function ensureCsrfToken(): Promise<string> {
  let csrfToken = getCookie('csrf_token');

  if (csrfToken) {
    return csrfToken;
  }

  if (!csrfRequest) {
    csrfRequest = axios
      .get(`${apiBaseUrl}/auth/csrf`, {
        withCredentials: true,
      })
      .then(() => undefined)
      .finally(() => {
        csrfRequest = null;
      });
  }

  await csrfRequest;

  csrfToken = getCookie('csrf_token');

  if (!csrfToken) {
    throw new Error(
      'Unable to obtain CSRF token. Please refresh the page.',
    );
  }

  return csrfToken;
}

// Add CSRF token to unsafe requests
api.interceptors.request.use(async (config) => {
  if (
    typeof window !== 'undefined' &&
    isLoginRoutePath(window.location.pathname)
  ) {
    isHandlingUnauthorized = false;
  }

  const method = (config.method || 'get').toLowerCase();

  const unsafeMethods = [
    'post',
    'put',
    'patch',
    'delete',
  ];

  if (!unsafeMethods.includes(method)) {
    return config;
  }

  const csrfToken = await ensureCsrfToken();

  config.headers = AxiosHeaders.from(config.headers);
  config.headers.set('X-CSRF-Token', csrfToken);

  return config;
});

// Handle expired authentication sessions
let isHandlingUnauthorized = false;

api.interceptors.response.use(
  (response) => response,

  (error: unknown) => {
    if (!axios.isAxiosError(error)) {
      return Promise.reject(error);
    }

    const status = error.response?.status;
    const requestUrl = error.config?.url || '';
    const pathname =
      typeof window !== 'undefined' ? window.location.pathname : undefined;

    if (
      shouldRedirectToSessionExpired({
        status,
        requestUrl,
        pathname,
        hasActiveSession: Boolean(useAuthStore.getState().user),
        isAlreadyHandlingUnauthorized: isHandlingUnauthorized,
      })
    ) {
      isHandlingUnauthorized = true;

      useAuthStore.getState().setUser(null);

      window.location.replace('/login?session=expired');
    }

    return Promise.reject(error);
  },
);

export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { message?: unknown; error?: { message?: unknown } }
      | undefined;
    const nestedMessage = data?.error?.message;
    if (typeof nestedMessage === 'string' && nestedMessage.trim()) {
      return nestedMessage;
    }
    const topMessage = data?.message;
    if (typeof topMessage === 'string' && topMessage.trim()) {
      return topMessage;
    }
    if (Array.isArray(topMessage) && typeof topMessage[0] === 'string') {
      return topMessage[0];
    }
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export default api;
