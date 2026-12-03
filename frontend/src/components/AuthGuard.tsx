
'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore } from '../store/auth.store';

const publicRoutes = ['/login', '/forgot-password'];

export default function AuthGuard({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const isChecked = useAuthStore((state) => state.isChecked);
  const checkAuth = useAuthStore((state) => state.checkAuth);

  const isPublicRoute = publicRoutes.some(
    (route) =>
      pathname === route || pathname.startsWith(`${route}/`),
  );
  const isGstRoute =
    pathname === '/gst' || pathname.startsWith('/gst/');

  useEffect(() => {
    if (isPublicRoute) return;

    void checkAuth();
  }, [checkAuth, isPublicRoute]);

  useEffect(() => {
    if (isPublicRoute) return;

    if (isChecked && !isLoading && !user) {
      router.replace('/login');
    }
  }, [isPublicRoute, isChecked, isLoading, user, router]);

  useEffect(() => {
    if (
      isGstRoute &&
      isChecked &&
      !isLoading &&
      user &&
      user.role !== 'CEO'
    ) {
      router.replace('/');
    }
  }, [isGstRoute, isChecked, isLoading, user, router]);

  // Public pages are accessible without authentication.
  if (isPublicRoute) {
    return <>{children}</>;
  }

  // Do not display protected pages before authentication is verified.
  if (
    !isChecked ||
    isLoading ||
    !user ||
    (isGstRoute && user.role !== 'CEO')
  ) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8fb]">
        <p className="text-sm text-gray-500">
          Verifying your session...
        </p>
      </div>
    );
  }

  return <>{children}</>;
}
