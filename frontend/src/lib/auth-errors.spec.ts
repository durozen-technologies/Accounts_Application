import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { AxiosHeaders } from 'axios';
import {
  isExcludedUnauthorizedRequest,
  isLoginRoutePath,
  mapLoginError,
  shouldRedirectToSessionExpired,
} from './auth-errors';

describe('auth-errors mapping and session-expiration guards', () => {
  describe('mapLoginError', () => {
    it('maps INVALID_PASSWORD and standard 401 messages to invalid credentials', () => {
      expect(
        mapLoginError({
          status: 401,
          message: 'Invalid email or password',
        }),
      ).toEqual({
        kind: 'credentials',
        message: 'Invalid email address or password.',
      });

      expect(
        mapLoginError({
          status: 401,
          message: 'INVALID_PASSWORD',
        }),
      ).toEqual({
        kind: 'credentials',
        message: 'Invalid email address or password.',
      });
    });

    it('never maps an ordinary login failure to a session-expired message', () => {
      const mapped = mapLoginError({
        status: 401,
        message: 'Unauthorized',
      });
      expect(mapped.message).toBe('Invalid email address or password.');
      expect(mapped.message.toLowerCase()).not.toContain('session has expired');
    });

    it('maps throttling (429) responses', () => {
      expect(
        mapLoginError({
          status: 429,
          message: 'ThrottlerException: Too Many Requests',
        }),
      ).toEqual({
        kind: 'throttle',
        message:
          'Too many login attempts. Please wait 60 seconds before trying again.',
      });
    });

    it('maps deactivated accounts cleanly', () => {
      expect(
        mapLoginError({
          status: 401,
          message: 'Your account is deactivated. Contact the CEO.',
        }),
      ).toEqual({
        kind: 'deactivated',
        message:
          'Your account is deactivated. Please contact the administrator.',
      });
    });

    it('maps network and timeout failures to a connection error', () => {
      expect(
        mapLoginError({
          isNetworkError: true,
          code: 'ERR_NETWORK',
          message: 'Network Error',
        }),
      ).toEqual({
        kind: 'network',
        message:
          'Unable to reach authentication server. Please ensure the backend service is running.',
      });
    });

    it('maps 5xx responses to a server error', () => {
      expect(
        mapLoginError({
          status: 503,
          message: 'Service Unavailable',
        }),
      ).toEqual({
        kind: 'server',
        message:
          'Authentication service error. Please try again or contact support.',
      });
    });

    it('maps CSRF failures separately from invalid credentials', () => {
      expect(
        mapLoginError({
          status: 403,
          message: 'Invalid CSRF token',
        }),
      ).toEqual({
        kind: 'csrf',
        message:
          'Unable to obtain a valid security token. Please refresh the page and try again.',
      });
    });
  });

  describe('shouldRedirectToSessionExpired', () => {
    it('recognizes login paths and excluded auth endpoints', () => {
      expect(isLoginRoutePath('/login')).toBe(true);
      expect(isLoginRoutePath('/login/')).toBe(true);
      expect(isLoginRoutePath('/accounting')).toBe(false);

      expect(isExcludedUnauthorizedRequest('/auth/login')).toBe(true);
      expect(
        isExcludedUnauthorizedRequest('http://localhost:4000/api/v1/auth/me'),
      ).toBe(true);
      expect(isExcludedUnauthorizedRequest('/auth/csrf?t=1')).toBe(true);
      expect(isExcludedUnauthorizedRequest('/auth/logout')).toBe(true);
      expect(isExcludedUnauthorizedRequest('/accounting/journals')).toBe(false);
    });

    it('does not redirect unauthenticated /auth/me probes or /auth/login 401s', () => {
      expect(
        shouldRedirectToSessionExpired({
          status: 401,
          requestUrl: '/auth/me',
          pathname: '/',
          hasActiveSession: false,
          isAlreadyHandlingUnauthorized: false,
        }),
      ).toBe(false);

      expect(
        shouldRedirectToSessionExpired({
          status: 401,
          requestUrl: '/auth/login',
          pathname: '/accounting',
          hasActiveSession: false,
          isAlreadyHandlingUnauthorized: false,
        }),
      ).toBe(false);
    });

    it('does not redirect non-auth 401s when there is no active session or already on /login', () => {
      expect(
        shouldRedirectToSessionExpired({
          status: 401,
          requestUrl: '/accounting/journals',
          pathname: '/accounting',
          hasActiveSession: false,
          isAlreadyHandlingUnauthorized: false,
        }),
      ).toBe(false);

      expect(
        shouldRedirectToSessionExpired({
          status: 401,
          requestUrl: '/accounting/journals',
          pathname: '/login',
          hasActiveSession: true,
          isAlreadyHandlingUnauthorized: false,
        }),
      ).toBe(false);
    });

    it('redirects to session expired only when an active authenticated session receives 401', () => {
      expect(
        shouldRedirectToSessionExpired({
          status: 401,
          requestUrl: '/accounting/journals',
          pathname: '/accounting',
          hasActiveSession: true,
          isAlreadyHandlingUnauthorized: false,
        }),
      ).toBe(true);
    });
  });

  describe('api interceptor + auth store integration', () => {
    const replaceMock = vi.fn<(url: string) => void>();
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;

    beforeEach(() => {
      vi.resetModules();
      replaceMock.mockReset();
      process.env.NEXT_PUBLIC_API_URL = 'http://localhost:4000/api/v1';

      vi.stubGlobal('document', {
        cookie: 'csrf_token=test-csrf-token',
      });
      vi.stubGlobal('window', {
        location: {
          pathname: '/',
          replace: replaceMock,
        },
      });
    });

    afterEach(() => {
      if (originalWindow === undefined) {
        vi.unstubAllGlobals();
      } else {
        vi.stubGlobal('window', originalWindow);
        vi.stubGlobal('document', originalDocument);
      }
      if (originalApiUrl === undefined) {
        delete process.env.NEXT_PUBLIC_API_URL;
      } else {
        process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
      }
    });

    it('does not redirect unauthenticated /auth/me 401 to ?session=expired', async () => {
      const { default: api } = await import('./api');
      const { useAuthStore } = await import('../store/auth.store');
      const axios = (await import('axios')).default;

      const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
        const response: AxiosResponse = {
          status: 401,
          statusText: 'Unauthorized',
          headers: new AxiosHeaders(),
          config,
          data: {
            success: false,
            error: { code: 'UNAUTHORIZED', message: 'Unauthorized' },
          },
        };
        throw new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, response);
      };
      api.defaults.adapter = adapter;

      const authenticated = await useAuthStore.getState().checkAuth();

      expect(authenticated).toBe(false);
      expect(replaceMock).not.toHaveBeenCalled();
    });

    it('keeps /auth/login 401 INVALID_PASSWORD on credential error without ?session=expired', async () => {
      const { default: api } = await import('./api');
      const { useAuthStore } = await import('../store/auth.store');
      const axios = (await import('axios')).default;

      (globalThis.window as { location: { pathname: string } }).location.pathname =
        '/login';

      const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
        const response: AxiosResponse = {
          status: 401,
          statusText: 'Unauthorized',
          headers: new AxiosHeaders(),
          config,
          data: {
            success: false,
            error: {
              code: 'UNAUTHORIZED',
              message: 'Invalid email or password',
            },
          },
        };
        throw new axios.AxiosError(
          'Request failed with status code 401',
          'ERR_BAD_REQUEST',
          config,
          null,
          response,
        );
      };
      api.defaults.adapter = adapter;

      const result = await useAuthStore
        .getState()
        .login('admin@durozen.com', 'wrong-password');

      expect(result.success).toBe(false);
      expect(result.status).toBe(401);
      expect(replaceMock).not.toHaveBeenCalled();
      expect(mapLoginError({ message: result.error, status: result.status })).toEqual({
        kind: 'credentials',
        message: 'Invalid email address or password.',
      });
    });

    it('redirects to /login?session=expired when an authenticated user hits 401 on a protected endpoint', async () => {
      const { default: api } = await import('./api');
      const { useAuthStore } = await import('../store/auth.store');
      const axios = (await import('axios')).default;

      (globalThis.window as { location: { pathname: string } }).location.pathname =
        '/accounting';

      useAuthStore.getState().setUser({
        id: 'user-1',
        name: 'CEO',
        email: 'admin@durozen.com',
        role: 'CEO',
      });

      const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
        const response: AxiosResponse = {
          status: 401,
          statusText: 'Unauthorized',
          headers: new AxiosHeaders(),
          config,
          data: {
            success: false,
            error: {
              code: 'UNAUTHORIZED',
              message: 'Your session has expired. Please log in again.',
            },
          },
        };
        throw new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, null, response);
      };
      api.defaults.adapter = adapter;

      await expect(api.get('/accounting/journals')).rejects.toThrow();
      expect(useAuthStore.getState().user).toBeNull();
      expect(replaceMock).toHaveBeenCalledWith('/login?session=expired');
    });

    it('maps network errors and 500 responses from auth store login cleanly', async () => {
      const { default: api } = await import('./api');
      const { useAuthStore } = await import('../store/auth.store');
      const axios = (await import('axios')).default;

      api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        throw new axios.AxiosError('Network Error', 'ERR_NETWORK', config);
      };

      const networkResult = await useAuthStore
        .getState()
        .login('admin@durozen.com', 'secret');
      expect(networkResult.success).toBe(false);
      expect(networkResult.isNetworkError).toBe(true);
      expect(mapLoginError(networkResult)).toEqual({
        kind: 'network',
        message:
          'Unable to reach authentication server. Please ensure the backend service is running.',
      });

      api.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
        const response: AxiosResponse = {
          status: 500,
          statusText: 'Internal Server Error',
          headers: new AxiosHeaders(),
          config,
          data: { message: 'Internal server error' },
        };
        throw new axios.AxiosError('Server Error', 'ERR_BAD_RESPONSE', config, null, response);
      };

      const serverResult = await useAuthStore
        .getState()
        .login('admin@durozen.com', 'secret');
      expect(serverResult.success).toBe(false);
      expect(serverResult.status).toBe(500);
      expect(mapLoginError(serverResult)).toEqual({
        kind: 'server',
        message:
          'Authentication service error. Please try again or contact support.',
      });
    });
  });
});
