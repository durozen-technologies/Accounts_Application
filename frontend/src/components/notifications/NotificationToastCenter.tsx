'use client';

import { useEffect, useState } from 'react';
import axios from 'axios';
import { Bell } from 'lucide-react';

import api from '../../lib/api';
import { useAuthStore } from '../../store/auth.store';
import {
  getNewNotifications,
  scheduleToastDismissal,
  type ToastNotification,
} from './notification-toast.utils';

interface NotificationResponse {
  data?: ToastNotification[];
}

interface ApiResponse {
  data?: {
    data?: NotificationResponse | ToastNotification[];
  } | NotificationResponse | ToastNotification[];
}

const NOTIFICATION_POLL_INTERVAL_MS = 15_000;
const MAX_SEEN_NOTIFICATION_IDS = 500;
const NOTIFICATION_PAGE_SIZE = 100;

function getNotifications(response: ApiResponse): ToastNotification[] {
  let result = response.data;

  if (
    result &&
    typeof result === 'object' &&
    'data' in result &&
    result.data !== undefined
  ) {
    result = result.data;
  }

  if (Array.isArray(result)) {
    return result;
  }

  if (
    result &&
    typeof result === 'object' &&
    'data' in result &&
    Array.isArray(result.data)
  ) {
    return result.data;
  }

  throw new Error('Notifications response has an invalid structure.');
}

function getSeenStorageKey(userId: string): string {
  return `durozen:notification-toasts:${userId}`;
}

function readSeenNotificationIds(storageKey: string): string[] | null {
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored === null) {
      return null;
    }

    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : null;
  } catch (error) {
    console.error('Unable to read notification toast history:', error);
    return null;
  }
}

function getNotificationTitle(notification: ToastNotification): string {
  if (notification.title?.trim()) {
    return notification.title;
  }

  return (notification.type || 'INFO')
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function getAccentColor(type: string): string {
  const normalizedType = type.toUpperCase();
  if (normalizedType.includes('ERROR') || normalizedType.includes('REVERSED')) {
    return '#DC2626';
  }
  if (normalizedType.includes('WARNING')) {
    return '#D97706';
  }
  if (normalizedType.includes('SUCCESS') || normalizedType.includes('POSTED')) {
    return '#16A34A';
  }
  return '#2769D7';
}

export default function NotificationToastCenter() {
  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);

  if (isLoading || !user) {
    return null;
  }

  return <AuthenticatedNotificationToastCenter key={user.id} userId={user.id} />;
}

function AuthenticatedNotificationToastCenter({
  userId,
}: {
  userId: string;
}) {
  const [activeToast, setActiveToast] =
    useState<ToastNotification | null>(null);
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    let active = true;
    let requestInProgress = false;
    let initialPollComplete = false;
    let hasActiveToast = false;
    let queue: ToastNotification[] = [];
    let cancelToastTimers: (() => void) | undefined;

    const storageKey = getSeenStorageKey(userId);
    const persistedIds = readSeenNotificationIds(storageKey);
    const seenIds = new Set(persistedIds ?? []);

    const persistSeenIds = () => {
      const recentIds = Array.from(seenIds).slice(
        -MAX_SEEN_NOTIFICATION_IDS,
      );
      seenIds.clear();
      recentIds.forEach((id) => seenIds.add(id));

      try {
        window.localStorage.setItem(
          storageKey,
          JSON.stringify(recentIds),
        );
      } catch (error) {
        console.error('Unable to save notification toast history:', error);
      }
    };

    const showNextToast = () => {
      if (!active || hasActiveToast || queue.length === 0) {
        return;
      }

      const notification = queue.shift();
      if (!notification) {
        return;
      }

      hasActiveToast = true;
      setActiveToast(notification);
      setIsExiting(false);

      cancelToastTimers = scheduleToastDismissal(
        () => setIsExiting(true),
        () => {
          hasActiveToast = false;
          setActiveToast(null);
          setIsExiting(false);
          showNextToast();
        },
      );
    };

    const pollForNotifications = async () => {
      if (!active || requestInProgress) {
        return;
      }

      requestInProgress = true;
      try {
        const response = await api.get(
          `/notifications?page=1&limit=${NOTIFICATION_PAGE_SIZE}`,
        );
        if (!active) {
          return;
        }

        const notifications = getNotifications(response as ApiResponse);
        if (!initialPollComplete && persistedIds === null) {
          notifications.forEach(({ id }) => seenIds.add(id));
          persistSeenIds();
          initialPollComplete = true;
          return;
        }

        initialPollComplete = true;
        const freshNotifications = getNewNotifications(
          notifications,
          seenIds,
        );
        if (freshNotifications.length === 0) {
          return;
        }

        freshNotifications.forEach(({ id }) => seenIds.add(id));
        persistSeenIds();
        queue = [...queue, ...freshNotifications];
        showNextToast();
      } catch (error) {
        if (
          axios.isAxiosError(error) &&
          error.response?.status === 401
        ) {
          return;
        }

        console.error('Unable to check for new notifications:', error);
      } finally {
        requestInProgress = false;
      }
    };

    void pollForNotifications();
    const pollTimer = window.setInterval(
      () => void pollForNotifications(),
      NOTIFICATION_POLL_INTERVAL_MS,
    );

    return () => {
      active = false;
      window.clearInterval(pollTimer);
      cancelToastTimers?.();
      queue = [];
    };
  }, [userId]);

  if (!activeToast) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed right-3 top-[4.5rem] z-[60] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col items-end sm:right-5">
      <article
        aria-atomic="true"
        aria-live="polite"
        className={`w-full rounded-xl border border-[#e8edf3] border-l-4 bg-white p-3.5 shadow-lg shadow-[#17223a]/10 ${
          isExiting ? 'notification-toast-exit' : 'notification-toast-enter'
        }`}
        style={{ borderLeftColor: getAccentColor(activeToast.type) }}
        role="status"
      >
        <div className="flex items-start gap-2.5">
          <Bell
            aria-hidden="true"
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: getAccentColor(activeToast.type) }}
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[#17223a]">
              {getNotificationTitle(activeToast)}
            </p>
            <p className="mt-1 whitespace-pre-line break-words text-xs leading-5 text-[#526078] [overflow-wrap:anywhere]">
              {activeToast.message}
            </p>
          </div>
        </div>
      </article>
    </div>
  );
}
