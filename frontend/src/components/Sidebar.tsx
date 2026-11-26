'use client';
import type { LucideIcon } from 'lucide-react';
import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
  { name: 'Payables', href: '/payables', icon: ArrowUpFromLine },
  { name: 'Expenses', href: '/expenses', icon: Receipt },
  { name: 'Employees & Payroll', href: '/payroll', icon: Users },
  { name: 'Cash & Bank', href: '/cash-bank', icon: Landmark },
  { name: 'Accounting Ledger', href: '/accounting', icon: BookOpen },
  { name: 'GST Management', href: '/gst', icon: Calculator },
  { name: 'Reports', href: '/reports', icon: BarChart3 },
  { name: 'Settings', href: '/settings', icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();
  const { user, logout } = useAuthStore();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  return (
    <>
      <div className="sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-[#42636b]/50 bg-[#173e48] px-4 text-white lg:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          aria-expanded={mobileMenuOpen}
          className="rounded-md p-1.5 text-[#c8d8d8] hover:bg-[#28606a] hover:text-white"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#d5ad78] text-sm font-black text-[#3d3022]">
            D
          </span>
          <span className="truncate text-xs font-extrabold tracking-wider">DUROZEN ACCOUNTS</span>
        </div>
      </div>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-slate-950/50"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative flex h-full w-[min(18rem,85vw)] flex-col border-r border-[#42636b]/40 bg-[#173e48] text-[#c8d8d8] shadow-xl">
            <div className="flex items-center justify-between border-b border-[#42636b]/50 p-4">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#d5ad78] text-lg font-black text-[#3d3022] shadow-sm">
                  D
                </div>
                <div className="min-w-0 leading-tight">
                  <div className="truncate text-sm font-extrabold tracking-wider text-white">DUROZEN ACCOUNTS</div>
                  <div className="mt-0.5 truncate text-[11px] font-medium text-[#a9bec0]">Durozen Technologies</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-md p-2 text-[#c8d8d8] hover:bg-[#28606a] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
              <div className="px-3 pb-2 text-[10px] font-bold uppercase tracking-wider text-[#8faab0]">
                Financial Management
              </div>
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === '/'
                    ? pathname === '/'
                    : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`group flex items-center gap-3 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                      isActive
                        ? 'bg-[#2a606b] font-semibold text-white shadow-xs'
                        : 'text-[#c8d8d8] hover:bg-[#28606a] hover:text-white'
                    }`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-[#a9bec0] group-hover:text-white'}`} />
                    <span className="flex-1 truncate">{item.name}</span>
                    {isActive && <ChevronRight className="h-3.5 w-3.5 text-[#d5ad78]" />}
                  </Link>
                );
              })}
            </nav>
            <div className="border-t border-[#42636b]/50 bg-[#173e48] p-3">
              <div className="flex items-center justify-between rounded-lg border border-[#52747a] bg-[#214e58] p-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#d5ad78] text-xs font-black text-[#3d3022]">
                    {user?.name ? user.name.slice(0, 2).toUpperCase() : 'AU'}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">{user?.name || 'Authorized User'}</div>
                    <div className="flex items-center gap-1 text-[10px] font-medium text-[#b8ced0]">
                      <ShieldCheck className="h-3 w-3 text-[#d5ad78]" />
                      {user?.role || 'CEO'}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => logout()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="rounded-md p-1.5 text-[#c8d8d8] transition-colors hover:bg-[#28606a] hover:text-white"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      <aside className="hidden h-screen w-64 shrink-0 select-none flex-col border-r border-[#42636b]/40 bg-[#173e48] text-[#c8d8d8] lg:sticky lg:top-0 lg:flex">
        <div className="flex items-center gap-3 border-b border-[#42636b]/50 p-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#d5ad78] text-lg font-black text-[#3d3022] shadow-sm">
            D
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5 text-sm font-extrabold tracking-wider text-white">
              DUROZEN
              <span className="border-l border-[#668087] pl-1.5 text-[10px] font-bold text-[#c7d7d9]">ACCOUNTS</span>
            </div>
            <div className="mt-0.5 max-w-[140px] truncate text-[11px] font-medium text-[#a9bec0]">
              Durozen Technologies
            </div>
          </div>
        </div>

        <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        <div className="px-3 pb-2 text-[10px] font-bold text-[#8faab0] uppercase tracking-wider">
          Financial Management
        </div>
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive =
            item.href === '/'
              ? pathname === '/'
              : pathname.startsWith(item.href);

          return (
            <Link
              key={item.name}
              href={item.href}
              className={`flex items-center gap-3 px-3 py-2 rounded-md text-xs font-medium transition-colors group ${
                isActive
                  ? 'bg-[#2a606b] text-white font-semibold shadow-xs'
                  : 'text-[#c8d8d8] hover:text-white hover:bg-[#28606a]'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 transition-colors ${
                  isActive ? 'text-white' : 'text-[#a9bec0] group-hover:text-white'
                }`}
              />
              <span className="flex-1 truncate">{item.name}</span>
              {isActive && (
                <ChevronRight className="h-3.5 w-3.5 text-[#d5ad78]" />
              )}
            </Link>
          );
        })}
      </nav>

        <div className="border-t border-[#42636b]/50 bg-[#173e48] p-3">
          <div className="flex items-center justify-between rounded-lg border border-[#52747a] bg-[#214e58] p-2.5">
            <div className="flex items-center gap-2.5 truncate">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#d5ad78] text-xs font-black text-[#3d3022]">
              {user?.name ? user.name.slice(0, 2).toUpperCase() : 'AU'}
              </div>
              <div className="truncate">
                <div className="truncate text-xs font-semibold text-white">{user?.name || 'Authorized User'}</div>
                <div className="flex items-center gap-1 text-[10px] font-medium text-[#b8ced0]">
                  <ShieldCheck className="h-3 w-3 text-[#d5ad78]" />
                  {user?.role || 'CEO'}
                </div>
              </div>
            </div>
            <button
              onClick={() => logout()}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-md p-1.5 text-[#c8d8d8] transition-colors hover:bg-[#28606a] hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
