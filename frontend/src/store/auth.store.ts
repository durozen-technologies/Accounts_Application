
import { create } from 'zustand';
import axios from 'axios';
import api from '../lib/api';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'CEO' | 'ACCOUNTANT';
}

interface AuthState {
  user: User | null;
  isLoading: boolean;
  isChecked: boolean;

  login: (
    email: string,
    password: string,
  ) => Promise<{
    success: boolean;
    error?: string;
    status?: number;
    code?: string;
    isNetworkError?: boolean;
  }>;

  logout: () => Promise<void>;
  checkAuth: () => Promise<boolean>;
  setUser: (user: User | null) => void;
}

// Prevent duplicate /auth/me requests.
let authCheckPromise: Promise<boolean> | null = null;

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isLoading: true,
  isChecked: false,

  // Set authenticated user.
  setUser: (user) => {
    set({
      user,
      isLoading: false,
      isChecked: true,
    });
  },

  // Login.
  login: async (email, password) => {
    set({
      isLoading: true,
      isChecked: false,
    });

    try {
      const res = await api.post('/auth/login', {
        email,
        password,
      });

      const user: User | undefined = res.data?.data?.user;

      if (!user || !user.id || !user.role) {
        throw new Error('Invalid login response from server.');
      }

      authCheckPromise = null;

      set({
        user,
        isLoading: false,
        isChecked: true,
      });

      return { success: true };
    } catch (error: unknown) {
      set({
        user: null,
        isLoading: false,
        isChecked: true,
      });

      let message = 'Invalid email or password';
      let status: number | undefined;
      let code: string | undefined;
      let isNetworkError = false;

      if (axios.isAxiosError(error)) {
        status = error.response?.status;
        code = error.code;
        if (!error.response) {
          isNetworkError = true;
          message = 'Unable to reach authentication server. Please verify the backend service is running.';
        } else if (error.response.status >= 500) {
          message = 'Authentication service error. Please try again shortly.';
        } else {
          message =
            error.response?.data?.error?.message ||
            error.response?.data?.message ||
            message;
        }
      } else if (error instanceof Error) {
        message = error.message;
      }

      return {
        success: false,
        error: message,
        status,
        code,
        isNetworkError,
      };
    }
  },

  // Logout.
  logout: async () => {
    try {
      await api.post('/auth/logout');
    } catch (error: unknown) {
      if (
        !(
          axios.isAxiosError(error) &&
          error.response?.status === 401
        )
      ) {
        console.error('Logout API error:', error);
      }
    } finally {
      authCheckPromise = null;

      set({
        user: null,
        isLoading: false,
        isChecked: true,
      });
    }
  },

  // Check current authentication.
  checkAuth: async (): Promise<boolean> => {
    // Already checked.
    if (get().isChecked) {
      return Boolean(get().user);
    }

    // Reuse existing request.
    if (authCheckPromise) {
      return authCheckPromise;
    }

    authCheckPromise = (async () => {
      set({
        isLoading: true,
      });

      try {
        const res = await api.get('/auth/me', {
          headers: {
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
          },
        });

        const user: User | undefined = res.data?.data?.user;

        if (!user || !user.id || !user.role) {
          throw new Error(
            'Invalid authentication response from server.',
          );
        }

        set({
          user,
          isLoading: false,
          isChecked: true,
        });

        return true;
      } catch (error: unknown) {
        // 401 is expected when a user is not logged in.
        if (
          axios.isAxiosError(error) &&
          error.response?.status === 401
        ) {
          set({
            user: null,
            isLoading: false,
            isChecked: true,
          });
        } else {
          console.error('Authentication check failed:', error);

          set({
            user: null,
            isLoading: false,
            isChecked: true,
          });
        }

        return false;
      } finally {
        authCheckPromise = null;
      }
    })();

    return authCheckPromise;
  },
}));
