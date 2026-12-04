
'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import axios from 'axios';

import { Bell } from 'lucide-react';

import api from '../../lib/api';
import { useAuthStore } from '../../store/auth.store';

import NotificationDropdown from './NotificationDropdown';

function getNotificationData<T = { unread_count?: number }>(response: { data?: { data?: T } | T }): T | undefined {
  const outer = response.data;
  if (outer && typeof outer === 'object' && 'data' in outer && outer.data !== undefined) {
    return outer.data;
  }
  return outer as T | undefined;
}

export default function NotificationBell() {
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);

  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);

  // Load unread count only for authenticated users
  const loadUnreadCount = useCallback(async () => {
    if (!user || isLoading) {
      setUnreadCount(0);
      return;
    }

    try {
      const response = await api.get('/notifications/unread-count');

      const result = getNotificationData(response);

      setUnreadCount(
        Math.max(0, Number(result?.unread_count) || 0),
      );
    } catch (error) {
      // The API interceptor handles expired sessions and redirects to login.
      // Do not report that expected 401 as a notification network failure.
      if (
        axios.isAxiosError(error) &&
        error.response?.status === 401
      ) {
        setUnreadCount(0);
        return;
      }

      console.error(
        'Unable to load unread notification count:',
        error,
      );
    }
  }, [user, isLoading]);

  // Load count after authentication and refresh every 30 seconds
  useEffect(() => {
    if (isLoading) return;

    let active = true;
    if (!user) {
      void Promise.resolve().then(() => {
        if (!active) return;
        setUnreadCount(0);
        setIsOpen(false);
      });
      return () => {
        active = false;
      };
    }

    void Promise.resolve().then(() => {
      if (active) void loadUnreadCount();
    });

    const interval = window.setInterval(() => {
      void loadUnreadCount();
    }, 30000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [user, isLoading, loadUnreadCount]);

  // Close dropdown when clicking outside or pressing Escape
  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  // Do not display notification controls before authentication is ready
  if (isLoading || !user) {
    return null;
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={isOpen}
        title="Notifications"
        onClick={() => setIsOpen((previous) => !previous)}
        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg p-2 text-[#758195] transition-colors hover:bg-[#f6f8fb] hover:text-[#17223a] sm:h-9 sm:w-9"
      >
        <Bell className="h-4 w-4" />

        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#2769d7] px-1 text-[9px] font-bold text-white ring-2 ring-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <NotificationDropdown
          onClose={() => setIsOpen(false)}
          onUpdated={loadUnreadCount}
        />
      )}
    </div>
  );
}
