
'use client';

import {
  Calendar,
  Clock,
  ClipboardList,
  ChevronDown,
} from 'lucide-react';

import Link from 'next/link';
import { useEffect } from 'react';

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

  const {
    financialYears,
    selectedFinancialYear,
    isLoading,
    fetchFinancialYears,
    selectFinancialYear,
  } = useFinancialYearStore();

  // Load financial years
  useEffect(() => {
    fetchFinancialYears();
  }, [fetchFinancialYears]);

  return (
    <header className="sticky top-0 z-20 flex min-h-16 w-full min-w-0 items-center justify-between gap-2 border-b border-[#e8edf3] bg-white/90 pl-14 pr-3 py-2 backdrop-blur-md sm:gap-3 sm:pl-14 sm:pr-4 md:px-6">

      {/* Page Title */}
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <p className="mb-0.5 truncate text-[9px] font-bold uppercase tracking-wider text-[#8993a5] sm:text-[10px]">
            {eyebrow}
          </p>
        )}

        <h1 className="truncate text-sm font-bold tracking-tight text-[#17223a] sm:text-base md:text-lg">
          {title || 'Financial Management Dashboard'}
        </h1>

        {subtitle && (
          <p className="mt-0.5 truncate text-[10px] font-normal text-[#758195] sm:text-xs">
            {subtitle}
          </p>
        )}
      </div>

      {/* Header Actions */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2 md:gap-3">

        {/* Financial Year Selector */}
        <div className="relative hidden sm:block">
          <div className="flex items-center gap-1.5 rounded-full border border-[#c8ddfb] bg-[#edf6f4] px-2.5 py-1.5 text-[10px] font-semibold text-[#173e48] sm:px-3 sm:text-xs">

            <Calendar className="h-3.5 w-3.5 shrink-0" />

            <select
              value={selectedFinancialYear?.id || ''}
              onChange={(e) =>
                selectFinancialYear(e.target.value)
              }
              disabled={isLoading || financialYears.length === 0}
              className="max-w-[105px] cursor-pointer appearance-none bg-transparent pr-4 outline-none disabled:cursor-not-allowed sm:max-w-[125px]"
              aria-label="Select financial year"
            >
              {isLoading && (
                <option value="">
                  Loading...
                </option>
              )}

              {!isLoading && financialYears.length === 0 && (
                <option value="">
                  No financial year
                </option>
              )}

              {financialYears.map((year) => (
                <option
                  key={year.id}
                  value={year.id}
                >
                  {year.name}
                  {year.status === 'ACTIVE' ? ' (Active)' : ''}
                </option>
              ))}
            </select>

            <ChevronDown className="pointer-events-none -ml-4 h-3 w-3 shrink-0" />
          </div>
        </div>

        {/* Currency & Timezone */}
        <div className="hidden items-center gap-1.5 rounded-md border border-[#e8edf3] bg-[#f6f8fb] px-2.5 py-1 text-[11px] font-medium text-[#758195] lg:flex">
          <Clock className="h-3 w-3 shrink-0 text-[#8993a5]" />

          <span className="whitespace-nowrap">
            INR (₹) • Asia/Kolkata
          </span>
        </div>

        {/* Audit Logs */}
        {user?.role === 'CEO' && (
          <Link
            href="/audit"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#e8edf3] bg-white px-2 py-2 text-[10px] font-semibold text-[#526078] transition hover:border-[#c8ddfb] hover:bg-[#edf6f4] hover:text-[#173e48] sm:px-3 sm:text-xs"
            title="View Audit Logs"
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
