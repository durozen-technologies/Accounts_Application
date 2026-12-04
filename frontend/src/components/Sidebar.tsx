
'use client';

import type { LucideIcon } from 'lucide-react';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import {
  LayoutDashboard,
  FileText,
  UserCheck,
  ArrowDownToLine,
  ShoppingCart,
  Building2,
  ArrowUpFromLine,
  Receipt,
  Users,
  Landmark,
  BookOpen,
  Calculator,
  BarChart3,
  Settings,
  LogOut,
  ShieldCheck,
  ChevronRight,
  Menu,
  X,
  FileX,
} from 'lucide-react';

import { useAuthStore } from '../store/auth.store';

interface NavItem {
  name: string;
  href: string;
  icon: LucideIcon;
}

const navItems: NavItem[] = [
  { name: 'Dashboard', href: '/', icon: LayoutDashboard },
  { name: 'Customers', href: '/customers', icon: UserCheck },
  { name: 'Sales & Invoices', href: '/invoices', icon: FileText },
  { name: 'Receivables', href: '/receivables', icon: ArrowDownToLine },
  { name: 'Purchases (Bills)', href: '/vendor-bills', icon: ShoppingCart },
  { name: 'Vendors', href: '/vendors', icon: Building2 },
  { name: 'Vendor Debit Notes', href: '/vendor-debit-notes', icon: FileX },
  { name: 'Payables', href: '/payables', icon: ArrowUpFromLine },
  { name: 'Expenses', href: '/expenses', icon: Receipt },
  { name: 'Employees & Payroll', href: '/payroll', icon: Users },
  { name: 'Cash & Bank', href: '/cash-bank', icon: Landmark },
  { name: 'Accounting Ledger', href: '/accounting', icon: BookOpen },
  { name: 'GST Management', href: '/gst', icon: Calculator },
  { name: 'Reports', href: '/reports', icon: BarChart3 },
  { name: 'Settings', href: '/settings', icon: Settings },
];

// Maps Audit Logs modules to their original sidebar pages.
const auditModulePaths: Record<string, string> = {
  customers: '/customers',
  vendors: '/vendors',
  expenses: '/expenses',
  invoices: '/invoices',
  employees: '/payroll',
  payroll: '/payroll',
  reports: '/reports',
  accounting: '/accounting',
};

export default function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  const { user, logout, isLoading } = useAuthStore();

  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const isAuditPage = pathname === '/audit';
  const auditModule = searchParams.get('module') || 'all';

  // On Audit Logs, keep the originating module selected.
  const activePath = isAuditPage
    ? auditModulePaths[auditModule] || ''
    : pathname;

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) setIsMobileOpen(false);
    });
    return () => {
      active = false;
    };
  }, [pathname]);

  useEffect(() => {
    if (!isMobileOpen) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMobileOpen(false);
      }
    };

    document.addEventListener('keydown', handleEscape);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.body.style.overflow = '';
    };
  }, [isMobileOpen]);

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  const getRoleLabel = () => {
    if (user?.role === 'CEO') {
      return 'CEO Administrator';
    }

    if (user?.role === 'ACCOUNTANT') {
      return 'Accountant';
    }

    return isLoading ? 'Loading...' : 'User';
  };

  const renderNavigation = (mobile = false) => (
    <nav
      aria-label="Main navigation"
      className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-4"
    >
      <div className="px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-[#8faab0]">
        Financial Management
      </div>

      {navItems
        .filter((item) => item.href !== '/gst' || user?.role === 'CEO')
        .map((item) => {
          const Icon = item.icon;

          const isActive =
            item.href === '/'
              ? activePath === '/'
              : activePath === item.href ||
                activePath.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.name}
              href={item.href}
              onClick={() => {
                if (mobile) setIsMobileOpen(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`group flex items-center gap-3 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-[#2a606b] font-semibold text-white shadow-sm'
                  : 'text-[#c8d8d8] hover:bg-[#28606a] hover:text-white'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 transition-colors ${
                  isActive
                    ? 'text-white'
                    : 'text-[#a9bec0] group-hover:text-white'
                }`}
              />

              <span className="min-w-0 flex-1 truncate">
                {item.name}
              </span>

              {isActive && (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#d5ad78]" />
              )}
            </Link>
          );
        })}
    </nav>
  );

  const renderUserCard = () => (
    <div className="shrink-0 border-t border-[#42636b]/50 bg-[#173e48] p-3">
      <div className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-[#52747a] bg-[#214e58] p-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#d5ad78] text-xs font-black text-[#3d3022]">
            {user?.name
              ? user.name.slice(0, 2).toUpperCase()
              : isLoading
                ? '...'
                : '--'}
          </div>

          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-white">
              {user?.name || (isLoading ? 'Loading...' : 'User unavailable')}
            </div>

            <div className="flex items-center gap-1 text-[10px] font-medium text-[#b8ced0]">
              <ShieldCheck className="h-3 w-3 shrink-0 text-[#d5ad78]" />

              <span className="truncate">
                {getRoleLabel()}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          title="Sign out"
          aria-label="Sign out"
          className="shrink-0 rounded-md p-1.5 text-[#c8d8d8] transition-colors hover:bg-[#28606a] hover:text-white"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile Menu Button */}
      <button
        type="button"
        onClick={() => setIsMobileOpen(true)}
        aria-label="Open navigation menu"
        aria-expanded={isMobileOpen}
        className="fixed left-3 top-3 z-40 flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 bg-white text-[#173e48] shadow-sm transition-colors hover:bg-gray-100 md:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Mobile Overlay */}
      {isMobileOpen && (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`
          fixed left-0 top-0 z-50 flex h-screen w-[min(280px,85vw)] shrink-0
          flex-col border-r border-[#42636b]/40 bg-[#173e48]
          text-[#c8d8d8] shadow-xl transition-transform duration-300
          md:sticky md:z-30 md:h-screen md:w-64 md:translate-x-0
          md:shadow-none
          ${isMobileOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
      >
        {/* Brand Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#42636b]/50 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#d5ad78] text-lg font-black text-[#3d3022] shadow-sm">
              D
            </div>

            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5 text-sm font-extrabold tracking-wider text-white">
                DUROZEN
                <span className="border-l border-[#668087] pl-1.5 text-[10px] font-bold text-[#c7d7d9]">
                  ACCOUNTS
                </span>
              </div>

              <div className="mt-0.5 max-w-[140px] truncate text-[11px] font-medium text-[#a9bec0]">
                Durozen Technologies
              </div>
            </div>
          </div>

          {/* Mobile Close Button */}
          <button
            type="button"
            onClick={() => setIsMobileOpen(false)}
            aria-label="Close navigation menu"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#c8d8d8] transition-colors hover:bg-[#28606a] hover:text-white md:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Main Navigation */}
        {renderNavigation(true)}

        {/* User Card */}
        {renderUserCard()}
      </aside>
    </>
  );
}
