
'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Check,
  CheckCheck,
  Trash2,
  X,
  Info,
  AlertTriangle,
  CheckCircle,
  XCircle,
  FileCheck,
  ShieldCheck,
  ShieldX,
  Undo2,
  CircleHelp,
  Bell,
  Loader2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';

import api from '../../lib/api';

interface Notification {
  id: string;
  user_id: string;
  title: string | null;
  message: string;
  type: string;
  module: string | null;
  related_record_id: string | null;
  read_at: string | null;
  created_at: string;
}

interface NotificationResponse {
  data?: Notification[];
  unread_count?: number;
  pagination?: {
    totalPages?: number;
  };
}

interface NotificationDropdownProps {
  onClose: () => void;
  onUpdated: () => void;
}

const PAGE_SIZE = 10;

interface NotificationStyle {
  icon: LucideIcon;
  iconColor: string;
  backgroundColor: string;
  textColor: string;
}

function getNotificationData<T = NotificationResponse>(
  response: { data?: { data?: T } | T },
): T | undefined {
  const outer = response.data;

  if (
    outer &&
    typeof outer === 'object' &&
    'data' in outer &&
    outer.data !== undefined
  ) {
    return outer.data;
  }

  return outer as T | undefined;
}

function getNotificationStyle(type: string): NotificationStyle {
  const notificationType = (type || '').toUpperCase();

  if (
    notificationType === 'POSTED' ||
    notificationType.endsWith('_POSTED')
  ) {
    return {
      icon: FileCheck,
      iconColor: '#9333EA',
      backgroundColor: '#F3E8FF',
      textColor: '#6B21A8',
    };
  }

  if (
    notificationType === 'REVERSED' ||
    notificationType.endsWith('_REVERSED')
  ) {
    return {
      icon: Undo2,
      iconColor: '#BE123C',
      backgroundColor: '#FFE4E6',
      textColor: '#9F1239',
    };
  }

  switch (notificationType) {
    case 'CUSTOMER_CREATED':
      return {
        icon: CheckCircle,
        iconColor: '#2563EB',
        backgroundColor: '#DBEAFE',
        textColor: '#1E40AF',
      };

    case 'VENDOR_CREATED':
      return {
        icon: CheckCircle,
        iconColor: '#EA580C',
        backgroundColor: '#FFEDD5',
        textColor: '#9A3412',
      };

    case 'INFO':
      return {
        icon: Info,
        iconColor: '#1D4ED8',
        backgroundColor: '#DBEAFE',
        textColor: '#1E3A8A',
      };

    case 'SUCCESS':
      return {
        icon: CheckCircle,
        iconColor: '#16A34A',
        backgroundColor: '#DCFCE7',
        textColor: '#166534',
      };

    case 'WARNING':
      return {
        icon: AlertTriangle,
        iconColor: '#D97706',
        backgroundColor: '#FEF3C7',
        textColor: '#92400E',
      };

    case 'ERROR':
      return {
        icon: XCircle,
        iconColor: '#DC2626',
        backgroundColor: '#FEE2E2',
        textColor: '#991B1B',
      };

    case 'REVERSAL_PERMISSION_ENABLED':
      return {
        icon: ShieldCheck,
        iconColor: '#7C3AED',
        backgroundColor: '#EDE9FE',
        textColor: '#5B21B6',
      };

    case 'REVERSAL_PERMISSION_DISABLED':
      return {
        icon: ShieldX,
        iconColor: '#EA580C',
        backgroundColor: '#FFEDD5',
        textColor: '#9A3412',
      };

    default:
      return {
        icon: CircleHelp,
        iconColor: '#6B7280',
        backgroundColor: '#F3F4F6',
        textColor: '#374151',
      };
  }
}

function getNotificationTitle(type: string) {
  const notificationType = (type || 'INFO').toUpperCase();

  const titles: Record<string, string> = {
    REVERSAL_PERMISSION_ENABLED: 'Reversal Permission Enabled',
    REVERSAL_PERMISSION_DISABLED: 'Reversal Permission Disabled',
  };

  if (
    notificationType === 'POSTED' ||
    notificationType.endsWith('_POSTED')
  ) {
    return 'POSTED';
  }

  if (
    notificationType === 'REVERSED' ||
    notificationType.endsWith('_REVERSED')
  ) {
    return 'REVERSED';
  }

  return (
    titles[notificationType] ??
    notificationType
      .split('_')
      .map(
        (word) =>
          word.charAt(0) + word.slice(1).toLowerCase(),
      )
      .join(' ')
  );
}

function getNotificationModule(module: string | null) {
  switch (module) {
    case 'employees':
      return 'Employees';
    case 'payroll':
      return 'Monthly Payroll';
    case 'customers':
      return 'Customers';
    case 'vendors':
      return 'Vendors';
    case 'vendor-bills':
      return 'Vendor Bills';
    case 'vendor-debit-notes':
      return 'Vendor Debit Notes';
    case 'payables':
      return 'Payables';
    case 'receivables':
      return 'Receivables';
    case 'invoices':
      return 'Invoices';
    case 'expenses':
      return 'Expenses';
    case 'accounting':
      return 'Accounting';
    default:
      return null;
  }
}

function formatNotificationDate(date: string) {
  const notificationDate = new Date(date);

  if (Number.isNaN(notificationDate.getTime())) {
    return '';
  }

  return notificationDate.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function NotificationDropdown({
  onClose,
  onUpdated,
}: NotificationDropdownProps) {
  const router = useRouter();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const latestNotificationRef = useRef<Notification | null>(null);
  const hasLoadedFirstPageRef = useRef(false);
  const notificationRequestRef = useRef(0);

  const loadNotifications = useCallback(
    async (requestedPage: number) => {
      const requestId = ++notificationRequestRef.current;

      try {
        setLoading(true);
        setError('');

        const response = await api.get(
          `/notifications?page=${requestedPage}&limit=${PAGE_SIZE}`,
        );

        const result = getNotificationData<NotificationResponse>(response);

        const pageNotifications = Array.isArray(result?.data)
          ? result.data
          : [];

        const pageCount = Math.max(
          1,
          Number(result?.pagination?.totalPages) || 1,
        );

        if (requestId !== notificationRequestRef.current) {
          return;
        }

        setTotalPages(pageCount);

        if (requestedPage > pageCount) {
          setPage(pageCount);
          return;
        }

        setPage(requestedPage);
        setNotifications(pageNotifications);

        if (requestedPage === 1) {
          latestNotificationRef.current = pageNotifications[0] ?? null;
          hasLoadedFirstPageRef.current = true;
        }
      } catch (err) {
        if (requestId === notificationRequestRef.current) {
          console.error('Failed to load notifications:', err);
          setError('Unable to load notifications.');
        }
      } finally {
        if (requestId === notificationRequestRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;

    void Promise.resolve().then(() => {
      if (active) {
        void loadNotifications(page);
      }
    });

    return () => {
      active = false;
    };
  }, [loadNotifications, page]);

  const loadUnreadCount = useCallback(async () => {
    try {
      const response = await api.get('/notifications/unread-count');
      const result = getNotificationData<NotificationResponse>(response);

      setUnreadCount(
        Math.max(0, Number(result?.unread_count) || 0),
      );
    } catch (err) {
      console.error('Failed to load unread notification count:', err);
    }
  }, []);

  useEffect(() => {
    let active = true;

    void Promise.resolve().then(() => {
      if (active) {
        void loadUnreadCount();
      }
    });

    const interval = window.setInterval(async () => {
      try {
        const response = await api.get(
          `/notifications?page=1&limit=${PAGE_SIZE}`,
        );

        const result = getNotificationData<NotificationResponse>(response);

        const latest = Array.isArray(result?.data)
          ? result.data[0] ?? null
          : null;

        const previousLatest = latestNotificationRef.current;

        if (
          hasLoadedFirstPageRef.current &&
          latest &&
          latest.id !== previousLatest?.id &&
          (!previousLatest ||
            new Date(latest.created_at).getTime() >=
              new Date(previousLatest.created_at).getTime())
        ) {
          setPage(1);

          if (page === 1) {
            void loadNotifications(1);
          }
        }
      } catch (err) {
        console.error('Failed to check for new notifications:', err);
      }

      void loadUnreadCount();
    }, 30000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [loadNotifications, loadUnreadCount, page]);

  async function markAsRead(id: string) {
    try {
      setProcessingId(id);

      await api.patch(`/notifications/${id}/read`);

      setNotifications((previous) =>
        previous.map((notification) =>
          notification.id === id
            ? {
                ...notification,
                read_at: new Date().toISOString(),
              }
            : notification,
        ),
      );

      void loadUnreadCount();
      onUpdated();
    } catch (err) {
      console.error('Failed to mark notification as read:', err);
      setError('Unable to update notification.');
    } finally {
      setProcessingId(null);
    }
  }

  async function openNotification(notification: Notification) {
    if (
      !['invoices', 'vendor-bills'].includes(notification.module ?? '') ||
      !notification.related_record_id
    ) {
      return;
    }

    if (!notification.read_at) {
      await markAsRead(notification.id);
    }
    const recordId = encodeURIComponent(notification.related_record_id);
    if (
      notification.module === 'vendor-bills' &&
      window.location.pathname.replace(/\/$/, '') === '/vendor-bills'
    ) {
      window.dispatchEvent(
        new CustomEvent('durozen:open-vendor-bill', {
          detail: notification.related_record_id,
        }),
      );
    } else {
      router.push(
        notification.module === 'invoices'
          ? `/invoices?invoiceId=${recordId}`
          : `/vendor-bills?billId=${recordId}`,
      );
    }
    onClose();
  }

  async function markAllAsRead() {
    try {
      setMarkingAll(true);

      await api.patch('/notifications/read-all');

      setNotifications((previous) =>
        previous.map((notification) => ({
          ...notification,
          read_at:
            notification.read_at || new Date().toISOString(),
        })),
      );

      void loadUnreadCount();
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

      void loadUnreadCount();
      void loadNotifications(page);
      onUpdated();
    } catch (err) {
      console.error('Failed to delete notification:', err);
      setError('Unable to delete notification.');
    } finally {
      setProcessingId(null);
    }
  }

  return (
    <div
      className="absolute right-0 top-full z-50 mt-3 flex max-h-[calc(100dvh-6rem)] w-[min(360px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-xl"
      role="dialog"
      aria-label="Notifications"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#edf0f5] px-3 py-3 sm:px-4">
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
              className="flex min-h-9 items-center gap-1 rounded-md px-2 text-[10px] font-semibold text-[#2769d7] hover:bg-[#edf4ff] disabled:opacity-50"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              {markingAll ? 'Updating...' : 'Mark all read'}
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close notifications"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-[#8993a5] hover:bg-[#f6f8fb]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Notification List */}
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-2">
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
              onClick={() => void loadNotifications(page)}
              className="mt-3 text-xs font-semibold text-[#2769d7]"
            >
              Try again
            </button>
          </div>
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-8 text-center sm:py-10">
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
          notifications.map((notification) => {
            const style = getNotificationStyle(notification.type);
            const Icon = style.icon;

            return (
              <div
                key={notification.id}
                className={`group flex gap-2.5 border-b border-[#f0f2f6] px-3 py-3 transition hover:bg-[#f9fbfd] sm:gap-3 sm:px-4 ${
                  !notification.read_at ? 'bg-[#f5f9ff]' : ''
                }`}
              >
                <div className="mt-0.5 shrink-0">
                  <Icon
                    aria-hidden="true"
                    className="h-4 w-4"
                    style={{ color: style.iconColor }}
                  />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {['invoices', 'vendor-bills'].includes(
                        notification.module ?? '',
                      ) &&
                      notification.related_record_id ? (
                        <button
                          type="button"
                          onClick={() => void openNotification(notification)}
                          className="block w-full cursor-pointer text-left"
                          aria-label={`Open ${notification.module === 'invoices' ? 'invoice' : 'vendor bill'}: ${notification.message}`}
                        >
                          <span className="mb-1 block">
                            <span
                              className="inline-flex max-w-full rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ring-black/5"
                              style={{
                                backgroundColor: style.backgroundColor,
                                color: style.textColor,
                              }}
                            >
                              {notification.title ||
                                getNotificationTitle(notification.type)}
                            </span>
                          </span>

                          <span className="block whitespace-pre-line break-words text-xs font-medium leading-5 text-[#29364d] [overflow-wrap:anywhere]">
                            {notification.message}
                          </span>
                        </button>
                      ) : (
                        <>
                          <p className="mb-1">
                            <span
                              className="inline-flex max-w-full rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset ring-black/5"
                              style={{
                                backgroundColor: style.backgroundColor,
                                color: style.textColor,
                              }}
                            >
                              {notification.title ||
                                getNotificationTitle(notification.type)}
                            </span>
                          </p>

                          <p className="break-words text-xs font-medium leading-5 text-[#29364d] [overflow-wrap:anywhere]">
                            {notification.message}
                          </p>
                        </>
                      )}

                      {getNotificationModule(notification.module) && (
                        <p className="mt-1 text-[10px] text-[#758195]">
                          {getNotificationModule(notification.module)}
                        </p>
                      )}
                    </div>

                    {!notification.read_at && (
                      <span
                        className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#2769d7]"
                        title="Unread"
                      />
                    )}
                  </div>

                  <div className="mt-2 flex flex-col gap-1.5 min-[375px]:flex-row min-[375px]:items-center min-[375px]:justify-between">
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
                          className="flex h-9 w-9 items-center justify-center rounded-md text-[#2769d7] hover:bg-[#edf4ff] disabled:opacity-50"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        title="Delete notification"
                        aria-label="Delete notification"
                        disabled={processingId === notification.id}
                        onClick={() =>
                          deleteNotification(notification.id)
                        }
                        className="flex h-9 w-9 items-center justify-center rounded-md text-[#8993a5] hover:bg-red-50 hover:text-red-500 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer */}
      {!loading && notifications.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-1 border-t border-[#edf0f5] px-3 py-2 sm:px-4">
          <button
            type="button"
            onClick={() =>
              setPage((current) => Math.max(1, current - 1))
            }
            disabled={loading || page <= 1}
            className="min-h-10 min-w-20 rounded-md px-2 text-[10px] font-semibold text-[#526078] hover:bg-[#f6f8fb] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>

          <p
            className="min-w-[72px] text-center text-[10px] text-[#8993a5]"
            aria-live="polite"
          >
            Page {page} of {totalPages}
          </p>

          <button
            type="button"
            onClick={() =>
              setPage((current) =>
                Math.min(totalPages, current + 1),
              )
            }
            disabled={loading || page >= totalPages}
            className="min-h-10 min-w-20 rounded-md px-2 text-[10px] font-semibold text-[#526078] hover:bg-[#f6f8fb] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
