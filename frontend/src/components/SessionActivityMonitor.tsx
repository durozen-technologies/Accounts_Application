
'use client';

import { useEffect, useRef } from 'react';

import api from '../lib/api';
import { useAuthStore } from '../store/auth.store';

const idleTimeoutSeconds = Number(
  process.env.NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS,
);

if (!Number.isFinite(idleTimeoutSeconds) || idleTimeoutSeconds <= 0) {
  throw new Error(
    'NEXT_PUBLIC_SESSION_IDLE_TIMEOUT_SECONDS must be a positive number.',
  );
}

const IDLE_TIMEOUT_MS = idleTimeoutSeconds * 1000;

const HEARTBEAT_INTERVAL_MS = 15000;
const CHECK_INTERVAL_MS = 5000;

export default function SessionActivityMonitor() {
  const user = useAuthStore((state) => state.user);

  // Do not call Date.now() during rendering.
  const lastActivityRef = useRef(0);
  const lastHeartbeatRef = useRef(0);
  const loggingOutRef = useRef(false);

  useEffect(() => {
    if (window.location.pathname === '/login') return;

    let cancelled = false;
    // Initialize timestamps after the component mounts.
    const now = Date.now();

    lastActivityRef.current = now;
    lastHeartbeatRef.current = now;
    // Restore authentication state after a browser refresh.
    void useAuthStore.getState().checkAuth().then((authenticated) => {
      if (!cancelled && !authenticated && window.location.pathname !== '/login') {
        window.location.replace('/login');
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      return;
    }

    // Reset timestamps when an authenticated user becomes available.
    const now = Date.now();

    lastActivityRef.current = now;
    lastHeartbeatRef.current = now;
    loggingOutRef.current = false;

    const recordActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const logoutForInactivity = async () => {
      if (loggingOutRef.current) {
        return;
      }

      loggingOutRef.current = true;

      try {
        await api.post('/auth/logout');
      } catch {
        // The server may already have expired the session.
      } finally {
        useAuthStore.getState().setUser(null);

        window.location.replace('/login?session=expired');
      }
    };

    const heartbeat = async () => {
      try {
        await api.post('/auth/activity');
        lastHeartbeatRef.current = Date.now();
      } catch (error: unknown) {
        const status =
          typeof error === 'object' &&
          error !== null &&
          'response' in error &&
          typeof (error as { response?: { status?: unknown } }).response?.status === 'number'
            ? (error as { response: { status: number } }).response.status
            : undefined;
        if (status === 401) {
          useAuthStore.getState().setUser(null);

          window.location.replace('/login?session=expired');
        }
      }
    };

    const checkActivity = () => {
      const currentTime = Date.now();

      const inactiveDuration =
        currentTime - lastActivityRef.current;

      // End the session after the configured idle period.
      if (inactiveDuration >= IDLE_TIMEOUT_MS) {
        void logoutForInactivity();
        return;
      }

      // Send heartbeat only when the user has been active.
      const activitySinceHeartbeat =
        lastActivityRef.current >
        lastHeartbeatRef.current;

      if (
        activitySinceHeartbeat &&
        currentTime - lastHeartbeatRef.current >=
          HEARTBEAT_INTERVAL_MS
      ) {
        void heartbeat();
      }
    };

    const activityEvents = [
      'mousemove',
      'mousedown',
      'click',
      'keydown',
      'scroll',
      'touchstart',
      'pointerdown',
    ] as const;

    activityEvents.forEach((eventName) => {
      window.addEventListener(eventName, recordActivity, {
        passive: true,
      });
    });

    const intervalId = window.setInterval(
      checkActivity,
      CHECK_INTERVAL_MS,
    );

    return () => {
      activityEvents.forEach((eventName) => {
        window.removeEventListener(eventName, recordActivity);
      });

      window.clearInterval(intervalId);
    };
  }, [user]);

  return null;
}
