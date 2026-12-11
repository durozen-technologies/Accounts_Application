
import type { Metadata } from 'next';

import SessionActivityMonitor from '../components/SessionActivityMonitor';
import AuthGuard from '../components/AuthGuard';
import NotificationToastCenter from '../components/notifications/NotificationToastCenter';

import './globals.css';

export const metadata: Metadata = {
  title: 'DUROZEN ACCOUNTS — Financial & Accounting Management',
  description:
    'Enterprise Double-Entry Bookkeeping & Indian GST Financial Control System for Durozen Technologies Pvt. Ltd.',
};

// AuthGuard intentionally withholds protected route children while checking
// authentication, so Next.js cannot instant-validate segments under this layout.
export const instant = false;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full font-sans antialiased bg-[#f6f8fb] text-[#17223a] selection:bg-[#2769d7] selection:text-white">
        <SessionActivityMonitor />

        <AuthGuard>
          <NotificationToastCenter />
          {children}
        </AuthGuard>
      </body>
    </html>
  );
}
