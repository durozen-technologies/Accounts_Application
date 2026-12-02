
'use client';

import {
  Calendar,
  Clock,
  ClipboardList,
} from 'lucide-react';

import Link from 'next/link';
import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

import { useAuthStore } from '../store/auth.store';
import { useFinancialYearStore } from '../store/financial-year.store';

import NotificationBell from './notifications/NotificationBell';

export default function Header({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow?: string;
  title?: string;
  subtitle?: string;
}) {
  const { user } = useAuthStore();

  const pathname = usePathname();
  const searchParams = useSearchParams();

  const {
    financialYears,
    isLoading,
    fetchFinancialYears,
  } = useFinancialYearStore();

  // Always fetch the latest Financial Year information.
  useEffect(() => {
    if (user && financialYears.length === 0) {
      void fetchFinancialYears();
    }
  }, [user, financialYears.length, fetchFinancialYears]);

  // Always display the actual active FY, not a historical dashboard selection.
  const activeFinancialYear = financialYears.find(
    (year) => year.status === 'ACTIVE',
  );

  const isAuditPage = pathname === '/audit';

  // Identify the current module from the page heading.
  const pageContext = `${eyebrow || ''} ${title || ''}`.toLowerCase();

  const getAuditModule = () => {
    if (
      pageContext.includes('financial report') ||
      pageContext.includes('executive report') ||
      pageContext.includes('reports')
    ) {
      return 'reports';
    }

    if (
      pageContext.includes('customer') ||
      pageContext.includes('receivable')
    ) {
      return 'customers';
    }

    if (
      pageContext.includes('vendor') ||
      pageContext.includes('payable')
    ) {
      return 'vendors';
    }

    if (pageContext.includes('expense')) {
      return 'expenses';
    }

    if (
      pageContext.includes('accounting') ||
      pageContext.includes('general ledger')
    ) {
      return 'accounting';
    }

    if (
      pageContext.includes('invoice') ||
      pageContext.includes('sales')
    ) {
      return 'invoices';
    }

    if (
      pageContext.includes('payroll') ||
      pageContext.includes('salary')
    ) {
      return 'payroll';
    }

    if (
      pageContext.includes('employee') ||
      pageContext.includes('staff')
    ) {
      return 'employees';
    }

    return 'all';
  };

  const auditModule = getAuditModule();

  // Remember the page from which Audit Logs was opened.
  const currentQuery = searchParams.toString();

  const currentPageUrl = currentQuery
    ? `${pathname}?${currentQuery}`
    : pathname;

  // Fallback destinations for directly opened audit URLs.
  const moduleReturnPaths: Record<string, string> = {
    customers: '/customers',
    vendors: '/vendors',
    expenses: '/expenses',
    invoices: '/invoices',
    employees: '/payroll',
    payroll: '/payroll',
    reports: '/reports',
    accounting: '/accounting',
  };

  const requestedReturnTo = searchParams.get('returnTo');

  const safeReturnTo =
    requestedReturnTo &&
    requestedReturnTo.startsWith('/') &&
    !requestedReturnTo.startsWith('//')
      ? requestedReturnTo
      : moduleReturnPaths[searchParams.get('module') || ''] || '/';

  const auditHref = isAuditPage
    ? safeReturnTo
    : `/audit?module=${auditModule}&returnTo=${encodeURIComponent(currentPageUrl)}`;

  return (
    <header className="sticky top-0 z-20 flex min-h-16 w-full min-w-0 items-center justify-between gap-2 border-b border-[#e8edf3] bg-white/95 py-3 pl-14 pr-3 backdrop-blur-md sm:gap-4 sm:pl-14 sm:pr-6 md:px-6">
      {/* Page Title */}
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <p className="mb-0.5 truncate text-[9px] font-bold uppercase tracking-wider text-[#8993a5] sm:text-[10px]">
            {eyebrow}
          </p>
        )}

        <h1 className="break-words text-sm font-bold tracking-tight text-[#17223a] sm:truncate sm:text-lg">
          {title || 'Financial Management Dashboard'}
        </h1>

        {subtitle && (
          <p className="mt-0.5 line-clamp-2 text-[11px] font-normal text-[#758195] sm:line-clamp-none sm:text-xs">
            {subtitle}
          </p>
        )}
      </div>

      {/* Header Actions */}
      <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2 md:gap-3">

        {/* Active Financial Year - Display Only */}
        <div
          className="hidden items-center gap-2 rounded-full border border-[#c8ddfb] bg-[#edf6f4] px-3 py-2 sm:flex"
          title="Currently active financial year"
        >
          <Calendar className="h-3.5 w-3.5 shrink-0 text-[#173e48]" />

          <span className="whitespace-nowrap text-[10px] font-bold text-[#173e48] sm:text-xs">
            {activeFinancialYear
              ? `${activeFinancialYear.name} (Active)`
              : isLoading
                ? 'Loading...'
                : 'No Active FY'}
          </span>
        </div>

        {/* Currency & Timezone */}
        <div className="hidden items-center gap-1.5 rounded-md border border-[#e8edf3] bg-[#f6f8fb] px-2.5 py-1 text-[11px] font-medium text-[#758195] lg:flex">
          <Clock className="h-3 w-3 shrink-0 text-[#8993a5]" />

          <span className="whitespace-nowrap">
            INR (₹) • Asia/Kolkata
          </span>
        </div>

        {/* Context-Based Audit Logs Toggle */}
        {(user?.role === 'CEO' || user?.role === 'ACCOUNTANT') && (
          <Link
            href={auditHref}
            aria-current={isAuditPage ? 'page' : undefined}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-semibold transition sm:px-3 sm:text-xs ${
              isAuditPage
                ? 'border-[#b7dfcf] bg-[#dff3e9] text-[#176b4b] shadow-sm'
                : 'border-[#e8edf3] bg-white text-[#526078] hover:border-[#b7dfcf] hover:bg-[#edf6f4] hover:text-[#173e48]'
            }`}
            title={isAuditPage ? 'Return to previous page' : 'View Audit Logs'}
          >
            <ClipboardList className="h-3.5 w-3.5" />

            <span className="hidden sm:inline">
              Audit Logs
            </span>
          </Link>
        )}

        {/* Logged-in User */}
        <div className="flex min-w-0 max-w-[100px] flex-col items-end sm:max-w-[140px] md:max-w-[180px]">
          <span className="w-full truncate text-right text-[10px] font-semibold text-[#17223a] sm:text-xs">
            {user?.name || 'User'}
          </span>

          <span className="w-full truncate text-right text-[9px] font-medium text-[#758195] sm:text-[10px]">
            {user?.role || ''}
          </span>
        </div>

        {/* Notifications */}
        <NotificationBell />
      </div>
    </header>
  );
}
