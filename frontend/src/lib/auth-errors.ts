export interface LoginErrorInput {
  message?: string | null;
  status?: number;
  code?: string | null;
  isNetworkError?: boolean;
}

export interface MappedLoginError {
  kind: 'throttle' | 'deactivated' | 'network' | 'server' | 'csrf' | 'credentials';
  message: string;
}

export interface UnauthorizedRedirectCheckInput {
  status?: number;
  requestUrl?: string;
  pathname?: string;
  hasActiveSession: boolean;
  isAlreadyHandlingUnauthorized: boolean;
}

const EXCLUDED_UNAUTHORIZED_PATHS = [
  '/auth/login',
  '/auth/csrf',
  '/auth/logout',
  '/auth/me',
] as const;

function normalizeRequestPath(requestUrl?: string): string {
  if (!requestUrl) {
    return '';
  }

  let path = requestUrl.trim();
  try {
    if (/^https?:\/\//i.test(path)) {
      path = new URL(path).pathname;
    }
  } catch {
    // Keep raw string fallback when a malformed relative URL is passed.
  }

  const queryIndex = path.indexOf('?');
  if (queryIndex !== -1) {
    path = path.slice(0, queryIndex);
  }

  const hashIndex = path.indexOf('#');
  if (hashIndex !== -1) {
    path = path.slice(0, hashIndex);
  }

  return path.replace(/\/+$/, '').toLowerCase();
}

export function isLoginRoutePath(pathname?: string): boolean {
  if (!pathname) {
    return false;
  }

  const normalized = pathname.trim().replace(/\/+$/, '').toLowerCase();
  return normalized === '/login' || normalized.startsWith('/login/');
}

export function isExcludedUnauthorizedRequest(requestUrl?: string): boolean {
  const normalizedPath = normalizeRequestPath(requestUrl);
  if (!normalizedPath) {
    return false;
  }

  return EXCLUDED_UNAUTHORIZED_PATHS.some(
    (excluded) =>
      normalizedPath === excluded || normalizedPath.endsWith(excluded),
  );
}

/**
 * Only redirect to `/login?session=expired` when an authenticated user's session
 * actually becomes unauthorized on a protected endpoint, never on unauthenticated
 * `/auth/me` probes or `/auth/login` credential failures.
 */
export function shouldRedirectToSessionExpired({
  status,
  requestUrl,
  pathname,
  hasActiveSession,
  isAlreadyHandlingUnauthorized,
}: UnauthorizedRedirectCheckInput): boolean {
  if (status !== 401) {
    return false;
  }

  if (isAlreadyHandlingUnauthorized) {
    return false;
  }

  if (!pathname || isLoginRoutePath(pathname)) {
    return false;
  }

  if (isExcludedUnauthorizedRequest(requestUrl)) {
    return false;
  }

  return hasActiveSession;
}

export function mapLoginError({
  message,
  status,
  code,
  isNetworkError,
}: LoginErrorInput): MappedLoginError {
  const normalizedMessage = (message || '').trim().toLowerCase();
  const normalizedCode = (code || '').trim().toLowerCase();

  if (
    status === 429 ||
    normalizedMessage.includes('429') ||
    normalizedMessage.includes('throttlerexception') ||
    normalizedMessage.includes('too many requests') ||
    normalizedMessage.includes('too many login attempts')
  ) {
    return {
      kind: 'throttle',
      message:
        'Too many login attempts. Please wait 60 seconds before trying again.',
    };
  }

  if (
    normalizedMessage.includes('deactivated') ||
    normalizedMessage.includes('account is inactive')
  ) {
    return {
      kind: 'deactivated',
      message:
        'Your account is deactivated. Please contact the administrator.',
    };
  }

  if (
    isNetworkError ||
    normalizedCode === 'err_network' ||
    normalizedCode === 'econnaborted' ||
    normalizedMessage.includes('unable to reach') ||
    normalizedMessage.includes('network error') ||
    normalizedMessage.includes('failed to fetch') ||
    normalizedMessage.includes('econnrefused') ||
    normalizedMessage.includes('timeout')
  ) {
    return {
      kind: 'network',
      message:
        'Unable to reach authentication server. Please ensure the backend service is running.',
    };
  }

  if (
    (typeof status === 'number' && status >= 500) ||
    normalizedMessage.includes('authentication service error') ||
    normalizedMessage.includes('internal server error')
  ) {
    return {
      kind: 'server',
      message:
        'Authentication service error. Please try again or contact support.',
    };
  }

  if (normalizedMessage.includes('csrf')) {
    return {
      kind: 'csrf',
      message:
        'Unable to obtain a valid security token. Please refresh the page and try again.',
    };
  }

  return {
    kind: 'credentials',
    message: 'Invalid email address or password.',
  };
}
