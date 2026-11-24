
'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  BookOpen,
  FileText,
  Scale,
  ListTree,
  ArrowRight,
} from 'lucide-react';

import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { useAuthStore } from '../../store/auth.store';

export default function AccountantDashboardPage() {
  const router = useRouter();

  const user = useAuthStore((state) => state.user);
  const isLoading = useAuthStore((state) => state.isLoading);
  const checkAuth = useAuthStore((state) => state.checkAuth);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (isLoading) return;

    if (!user) {
      router.replace('/login');
      return;
    }

    if (user.role === 'CEO') {
      router.replace('/');
    }
  }, [user, isLoading, router]);

  const modules = [
    {
      title: 'Trial Balance',
      description: 'Review debit and credit balances and reconciliation.',
      href: '/accounting',
      icon: Scale,
    },
    {
      title: 'General Ledger',
      description: 'Review account-wise transactions and balances.',
      href: '/accounting',
      icon: BookOpen,
    },
    {
      title: 'Journal Register',
      description: 'View recorded journal entries and their status.',
      href: '/accounting',
      icon: FileText,
    },
    {
      title: 'Chart of Accounts',
      description: 'Review the company account structure.',
      href: '/accounting',
      icon: ListTree,
    },
  ];

  if (isLoading || !user || user.role !== 'ACCOUNTANT') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8fb]">
        <p className="text-sm text-[#758195]">
          Loading your dashboard...
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex min-w-0 flex-1 flex-col">
        <Header
          eyebrow="ACCOUNTANT WORKSPACE"
          title="Accountant Dashboard"
          subtitle="Manage accounting records and review financial information."
        />

        <div className="mx-auto w-full max-w-7xl space-y-6 p-6">

          {/* Welcome */}
          <section className="rounded-xl border border-[#d5e0dd] bg-white p-6 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wider text-[#8993a5]">
              Welcome back
            </p>

            <h2 className="mt-2 text-xl font-bold text-[#173e48]">
              {user.name}
            </h2>

            <p className="mt-1 text-sm text-[#758195]">
              You are logged in as an Accountant.
            </p>
          </section>

          {/* Accounting Modules */}
          <section>
            <div className="mb-4">
              <h2 className="text-sm font-bold text-[#17223a]">
                Accounting Workspace
              </h2>

              <p className="mt-1 text-xs text-[#758195]">
                Access your accounting tools and financial records.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {modules.map((module) => {
                const Icon = module.icon;

                return (
                  <Link
                    key={module.title}
                    href={module.href}
                    className="group rounded-xl border border-[#e8edf3] bg-white p-5 shadow-sm transition-all hover:-translate-y-1 hover:border-[#173e48]/30 hover:shadow-md"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#edf6f4] text-[#173e48]">
                      <Icon className="h-5 w-5" />
                    </div>

                    <h3 className="mt-4 text-sm font-bold text-[#17223a]">
                      {module.title}
                    </h3>

                    <p className="mt-2 min-h-10 text-xs leading-5 text-[#758195]">
                      {module.description}
                    </p>

                    <div className="mt-4 flex items-center gap-1 text-xs font-semibold text-[#173e48]">
                      Open module
                      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>

          {/* Information */}
          <section className="rounded-xl border border-[#e8edf3] bg-white p-5">
            <h2 className="text-sm font-bold text-[#17223a]">
              Your Workspace
            </h2>

            <p className="mt-2 text-xs leading-6 text-[#758195]">
              Use the accounting modules to review trial balances,
              general ledger records, journal entries and the chart
              of accounts. Access to other financial operations
              depends on your assigned permissions.
            </p>
          </section>

        </div>
      </main>
    </div>
  );
}
