import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  getNewNotifications,
  NOTIFICATION_TOAST_DURATION_MS,
  scheduleToastDismissal,
  type ToastNotification,
} from './notification-toast.utils';

const newerNotification: ToastNotification = {
  id: 'newer',
  title: 'Invoice due',
  message: 'Customer: Acme\nOutstanding Amount: ₹750.00',
  type: 'WARNING',
  module: 'invoices',
  related_record_id: 'invoice-id',
  created_at: '2026-12-10T08:02:00.000Z',
};

const olderNotification: ToastNotification = {
  ...newerNotification,
  id: 'older',
  created_at: '2026-12-10T08:01:00.000Z',
};

describe('getNewNotifications', () => {
  it('queues simultaneously received notifications oldest first and without duplicates', () => {
    expect(
      getNewNotifications(
        [newerNotification, olderNotification, newerNotification],
        new Set(),
      ).map(({ id }) => id),
    ).toEqual(['older', 'newer']);
  });

  it('does not return notifications already shown before a refresh or poll', () => {
    expect(
      getNewNotifications(
        [newerNotification, olderNotification],
        new Set(['newer', 'older']),
      ),
    ).toEqual([]);
  });
});

describe('scheduleToastDismissal', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts fading at 1.8 seconds and dismisses at exactly two seconds', () => {
    vi.useFakeTimers();
    const onExit = vi.fn();
    const onDismiss = vi.fn();
    scheduleToastDismissal(onExit, onDismiss);

    vi.advanceTimersByTime(NOTIFICATION_TOAST_DURATION_MS - 201);
    expect(onExit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onExit).toHaveBeenCalledOnce();
    expect(onDismiss).not.toHaveBeenCalled();

    vi.advanceTimersByTime(NOTIFICATION_TOAST_DURATION_MS - 1_800);
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
