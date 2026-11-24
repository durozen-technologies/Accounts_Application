
import axios, { AxiosHeaders } from 'axios';
import { useAuthStore } from '../store/auth.store';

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

// Read a cookie from the browser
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

  console.log('API request:', method, config.url);

  const csrfToken = await ensureCsrfToken();

  console.log('CSRF token obtained:', !!csrfToken);

  config.headers = AxiosHeaders.from(config.headers);
  config.headers.set('X-CSRF-Token', csrfToken);

  return config;
});

// Prevent multiple redirects when several requests return 401
let isHandlingUnauthorized = false;

// Handle expired or invalid authentication sessions
api.interceptors.response.use(
  (response) => response,

  (error) => {
    const status = error.response?.status;
    const requestUrl = error.config?.url || '';

    const excludedUrls = [
      '/auth/login',
      '/auth/csrf',
      '/auth/logout',
    ];

    const isExcludedRequest = excludedUrls.some((url) =>
      requestUrl.includes(url),
    );

    if (
      status === 401 &&
      !isExcludedRequest &&
      typeof window !== 'undefined' &&
      window.location.pathname !== '/login' &&
      !isHandlingUnauthorized
    ) {
      isHandlingUnauthorized = true;

      // Clear the authenticated user from Zustand
      useAuthStore.getState().setUser(null);

      // Redirect to login with an expiration indicator
      window.location.replace('/login?session=expired');
    }

    return Promise.reject(error);
  },
);

export default api;
