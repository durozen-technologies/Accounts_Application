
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

  login: (
    email: string,
    password: string,
  ) => Promise<{ success: boolean; error?: string }>;

  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
  setUser: (user: User | null) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isLoading: true,

  setUser: (user) => set({ user }),

  // Login
  login: async (email, password) => {
    set({ isLoading: true });

    try {
      const res = await api.post('/auth/login', {
        email,
        password,
      });

      const user: User = res.data.data.user;

      set({
        user,
        isLoading: false,
      });

      return { success: true };
    } catch (error: unknown) {
      set({
        user: null,
        isLoading: false,
      });

      let message = 'Invalid email or password';

      if (axios.isAxiosError(error)) {
        message =
          error.response?.data?.error?.message ||
          error.response?.data?.message ||
          message;
      }

      return {
        success: false,
        error: message,
      };
    }
  },

  // Logout
  logout: async () => {
    try {
      await api.post('/auth/logout');
    } catch (error) {
      console.error('Logout API error:', error);
    } finally {
      set({
        user: null,
        isLoading: false,
      });
    }
  },

  // Verify existing session
  checkAuth: async () => {
    set({ isLoading: true });

    try {
      const res = await api.get('/auth/me');

      const user: User = res.data.data.user;

      set({
        user,
        isLoading: false,
      });
    } catch (error) {
      console.error('Authentication check failed:', error);

      set({
        user: null,
        isLoading: false,
      });
    }
  },
}));
