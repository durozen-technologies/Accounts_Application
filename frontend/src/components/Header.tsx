'use client';

import {
  Calendar,
  Clock,
  Bell,
} from 'lucide-react';
import { useAuthStore } from '../store/auth.store';

export default function Header({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow?: string;
  title?: string;
  subtitle?: string;
}) {
  const { user, login } = useAuthStore();

  const switchRole = async (targetRole: 'CEO' | 'ACCOUNTANT') => {
    if (targetRole === 'CEO') {
      await login('admin@durozen.com', 'Admin@123');
    } else {
      await login('accountant@durozen.com', 'Accountant@123');
    }
  };

  return (
    <header className="sticky top-12 z-20 flex min-h-16 items-center justify-between gap-2 border-b border-[#e8edf3] bg-white/95 px-3 py-3 backdrop-blur-md sm:gap-4 sm:px-6 lg:top-0">
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5] mb-0.5 truncate">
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

      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2.5">
        {/* Financial Year Badge */}
        <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#edf6f4] border border-[#c8ddfb] text-[#173e48] text-xs font-semibold whitespace-nowrap shrink-0">
          <Calendar className="h-3.5 w-3.5 text-[#173e48] shrink-0" />
          <span>FY 2026-27</span>
          <span className="h-1.5 w-1.5 rounded-full bg-[#1b9e76] animate-pulse shrink-0"></span>
        </div>

        {/* Currency & Timezone */}
        <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] text-[11px] font-medium whitespace-nowrap shrink-0">
          <Clock className="h-3 w-3 text-[#8993a5] shrink-0" />
          <span>INR (₹) • Asia/Kolkata</span>
        </div>

        {/* Role Quick Switcher */}
        <div className="flex items-center bg-[#f6f8fb] p-1 rounded-lg border border-[#e8edf3] shrink-0 whitespace-nowrap">
          <button
            onClick={() => switchRole('CEO')}
            className={`rounded-md px-1.5 py-1 text-[10px] font-semibold transition-all sm:px-2.5 sm:text-[11px] ${
              user?.role === 'CEO'
                ? 'bg-[#173e48] text-white shadow-xs'
                : 'text-[#758195] hover:text-[#17223a]'
            }`}
          >
            <span className="sm:hidden">CEO</span>
            <span className="hidden sm:inline">CEO View</span>
          </button>
          <button
            onClick={() => switchRole('ACCOUNTANT')}
            className={`rounded-md px-1.5 py-1 text-[10px] font-semibold transition-all sm:px-2.5 sm:text-[11px] ${
              user?.role === 'ACCOUNTANT'
                ? 'bg-[#173e48] text-white shadow-xs'
                : 'text-[#758195] hover:text-[#17223a]'
            }`}
          >
            <span className="sm:hidden">Acct.</span>
            <span className="hidden sm:inline">Accountant View</span>
          </button>
        </div>

        {/* Notifications Icon */}
        <button
          className="relative p-2 text-[#758195] hover:text-[#17223a] rounded-lg hover:bg-[#f6f8fb] transition-colors shrink-0"
          title="Notifications"
        >
          <Bell className="h-4 w-4" />
          <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#2769d7] ring-2 ring-white"></span>
        </button>
      </div>
    </header>
  );
}
