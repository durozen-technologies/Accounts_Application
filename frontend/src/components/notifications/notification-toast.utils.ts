export interface ToastNotification {
  id: string;
  title: string | null;
  message: string;
  type: string;
  module: string | null;
  related_record_id: string | null;
  created_at: string;
}

export const NOTIFICATION_TOAST_DURATION_MS = 2_000;
export const NOTIFICATION_TOAST_EXIT_DURATION_MS = 200;

export function getNewNotifications(
  notifications: ToastNotification[],
  seenIds: ReadonlySet<string>,
): ToastNotification[] {
  const foundIds = new Set<string>();

  return notifications
    .filter((notification) => {
      if (seenIds.has(notification.id) || foundIds.has(notification.id)) {
        return false;
      }

      foundIds.add(notification.id);
      return true;
    })
    .sort(
      (left, right) =>
        new Date(left.created_at).getTime() -
        new Date(right.created_at).getTime(),
    );
}

export function scheduleToastDismissal(
  onExit: () => void,
  onDismiss: () => void,
): () => void {
  const exitTimer = globalThis.setTimeout(
    onExit,
    NOTIFICATION_TOAST_DURATION_MS -
      NOTIFICATION_TOAST_EXIT_DURATION_MS,
  );
  const dismissTimer = globalThis.setTimeout(
    onDismiss,
    NOTIFICATION_TOAST_DURATION_MS,
  );

  return () => {
    globalThis.clearTimeout(exitTimer);
    globalThis.clearTimeout(dismissTimer);
  };
}
