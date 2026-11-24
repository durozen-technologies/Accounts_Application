
'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  CheckCheck,
  Trash2,
  X,
  Info,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Bell,
  Loader2,
} from 'lucide-react';

import api from '../../lib/api';

interface Notification {
  id: string;
  user_id: string;
  message: string;
  type: string;
  read_at: string | null;
  created_at: string;
}

interface NotificationDropdownProps {
  onClose: () => void;
  onUpdated: () => void;
}

function getNotificationData(response: any) {
  return response.data?.data ?? response.data;
}

function getNotificationIcon(type: string) {
  switch (type?.toUpperCase()) {
    case 'SUCCESS':
      return <CheckCircle className="h-4 w-4 text-green-600" />;

    case 'WARNING':
      return <AlertTriangle className="h-4 w-4 text-amber-500" />;

    case 'ERROR':
      return <XCircle className="h-4 w-4 text-red-500" />;

    default:
      return <Info className="h-4 w-4 text-blue-500" />;
  }
}

function formatNotificationDate(date: string) {
  const notificationDate = new Date(date);

  if (Number.isNaN(notificationDate.getTime())) {
    return '';
  }

  return notificationDate.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function NotificationDropdown({
  onClose,
  onUpdated,
}: NotificationDropdownProps) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  async function loadNotifications() {
    try {
      setLoading(true);
      setError('');

      const response = await api.get('/notifications');

      const result = getNotificationData(response);

      setNotifications(
        Array.isArray(result?.data) ? result.data : [],
      );
    } catch (err) {
      console.error('Failed to load notifications:', err);
      setError('Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadNotifications();
  }, []);

  async function markAsRead(id: string) {
    try {
      setProcessingId(id);

      await api.patch(`/notifications/${id}/read`);

      setNotifications((previous) =>
        previous.map((notification) =>
          notification.id === id
            ? { ...notification, read_at: new Date().toISOString() }
            : notification,
        ),
      );

      onUpdated();
    } catch (err) {
      console.error('Failed to mark notification as read:', err);
      setError('Unable to update notification.');
    } finally {
      setProcessingId(null);
    }
  }

  async function markAllAsRead() {
    try {
      setMarkingAll(true);

      await api.patch('/notifications/read-all');

      setNotifications((previous) =>
        previous.map((notification) => ({
          ...notification,
          read_at: notification.read_at || new Date().toISOString(),
        })),
      );

      onUpdated();
    } catch (err) {
      console.error('Failed to mark all notifications as read:', err);
      setError('Unable to update notifications.');
    } finally {
      setMarkingAll(false);
    }
  }

  async function deleteNotification(id: string) {
    try {
      setProcessingId(id);

      await api.delete(`/notifications/${id}`);

      setNotifications((previous) =>
        previous.filter((notification) => notification.id !== id),
      );

      onUpdated();
    } catch (err) {
      console.error('Failed to delete notification:', err);
      setError('Unable to delete notification.');
    } finally {
      setProcessingId(null);
    }
  }

  const unreadCount = notifications.filter(
    (notification) => !notification.read_at,
  ).length;

  return (
    <div
      className="absolute right-0 top-full z-50 mt-3 w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-xl"
      role="dialog"
      aria-label="Notifications"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#edf0f5] px-4 py-3">
        <div>
          <h2 className="text-sm font-bold text-[#17223a]">
            Notifications
          </h2>

          <p className="mt-0.5 text-[10px] text-[#8993a5]">
            {unreadCount} unread notifications
          </p>
        </div>

        <div className="flex items-center gap-1">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={markAllAsRead}
              disabled={markingAll}
              className="flex items-center gap-1 rounded-md px-2 py-1.5 text-[10px] font-semibold text-[#2769d7] hover:bg-[#edf4ff] disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {markingAll ? 'Updating...' : 'Mark all read'}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="rounded-md p-1.5 text-[#8993a5] hover:bg-[#f6f8fb]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Notification List */}
      <div className="max-h-[380px] overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#8993a5]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading notifications...
          </div>
        ) : error ? (
          <div className="px-4 py-8 text-center">
            <p className="text-xs text-red-500">{error}</p>

            <button
              type="button"
              onClick={loadNotifications}
              className="mt-3 text-xs font-semibold text-[#2769d7]"
            >
              Try again
            </button>
          </div>
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
            <div className="mb-3 rounded-full bg-[#f3f6fa] p-3">
              <Bell className="h-5 w-5 text-[#8993a5]" />
            </div>

            <p className="text-xs font-semibold text-[#526078]">
              No notifications yet
            </p>

            <p className="mt-1 text-[10px] text-[#8993a5]">
              You are all caught up!
            </p>
          </div>
        ) : (
          notifications.map((notification) => (
            <div
              key={notification.id}
              className={`group flex gap-3 border-b border-[#f0f2f6] px-4 py-3 transition hover:bg-[#f9fbfd] ${
                !notification.read_at ? 'bg-[#f5f9ff]' : ''
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {getNotificationIcon(notification.type)}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="break-words text-xs font-medium leading-5 text-[#29364d]">
                    {notification.message}
                  </p>

                  {!notification.read_at && (
                    <span
                      className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#2769d7]"
                      title="Unread"
                    />
                  )}
                </div>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-[10px] text-[#8993a5]">
                    {formatNotificationDate(notification.created_at)}
                  </span>

                  <div className="flex items-center gap-1">
                    {!notification.read_at && (
                      <button
                        type="button"
                        title="Mark as read"
                        aria-label="Mark as read"
                        disabled={processingId === notification.id}
                        onClick={() => markAsRead(notification.id)}
                        className="rounded p-1 text-[#2769d7] hover:bg-[#edf4ff] disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      title="Delete notification"
                      aria-label="Delete notification"
                      disabled={processingId === notification.id}
                      onClick={() => deleteNotification(notification.id)}
                      className="rounded p-1 text-[#8993a5] hover:bg-red-50 hover:text-red-500 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer */}
      {!loading && notifications.length > 0 && (
        <div className="border-t border-[#edf0f5] px-4 py-2.5">
          <p className="text-center text-[10px] text-[#8993a5]">
            Showing your recent notifications
          </p>
        </div>
      )}
    </div>
  );
}
