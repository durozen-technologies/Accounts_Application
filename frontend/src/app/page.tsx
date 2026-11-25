'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownRight,
  ArrowUpRight,
  Building,
  CreditCard,
  DollarSign,
  ExternalLink,
  FileText,
  PlusCircle,
  Receipt,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import { formatDate, formatINR } from '../lib/format';
import api from '../lib/api';
import { useAuthStore } from '../store/auth.store';

type DashboardSummary = Record<string, number | string>;
type AgeingSummary = Record<string, number | string>;
type DashboardSection = 'summary' | 'transactions' | 'receivables' | 'payables';
type DateFilterPreset =
  | 'Today'
  | 'This Week'
  | 'This Month'
  | 'Previous Month'
  | 'This Financial Year'
  | 'Custom Date Range';

type DateRange = {
  startDate: string;
  endDate: string;
};

const sectionErrorMessages: Record<DashboardSection, string> = {
  summary: 'Financial summary could not be loaded. Please try again.',
  transactions: 'Recent transactions could not be loaded. Please try again.',
  receivables: 'Receivables ageing could not be loaded. Please try again.',
  payables: 'Payables ageing could not be loaded. Please try again.',
};

const dateFilterOptions: DateFilterPreset[] = [
  'Today',
  'This Week',
  'This Month',
  'Previous Month',
  'This Financial Year',
  'Custom Date Range',
];

const INITIAL_FY_RANGE: DateRange = {
  startDate: '2026-04-01',
  endDate: '2027-03-31',
};

function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function getFinancialYearRange(date: Date): DateRange {
  const local = startOfLocalDay(date);
  const fyStartYear = local.getMonth() >= 3 ? local.getFullYear() : local.getFullYear() - 1;
  return {
    startDate: toISODate(new Date(fyStartYear, 3, 1)),
    endDate: toISODate(new Date(fyStartYear + 1, 2, 31)),
  };
}

function getPresetDateRange(preset: Exclude<DateFilterPreset, 'Custom Date Range'>, date = new Date()): DateRange {
  const today = startOfLocalDay(date);

  if (preset === 'Today') {
    const iso = toISODate(today);
    return { startDate: iso, endDate: iso };
  }

  if (preset === 'This Week') {
    const day = today.getDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const start = new Date(today);
    start.setDate(today.getDate() + mondayOffset);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { startDate: toISODate(start), endDate: toISODate(end) };
  }

  if (preset === 'This Month') {
    return {
      startDate: toISODate(new Date(today.getFullYear(), today.getMonth(), 1)),
      endDate: toISODate(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
    };
  }

  if (preset === 'Previous Month') {
    return {
      startDate: toISODate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
      endDate: toISODate(new Date(today.getFullYear(), today.getMonth(), 0)),
    };
  }

  return getFinancialYearRange(today);
}

const initialSummary: DashboardSummary = {
  total_revenue: 0,
  total_expenses: 0,
  net_profit: 0,
  available_funds: 0,
  receivables: 0,
  payables: 0,
  cash_balance: 0,
  bank_balance: 0,
  salary_payable: 0,
  net_gst_payable: 0,
};

const ageingBuckets = [
  { key: 'current', label: 'Current', color: 'bg-[#edf6f4] text-[#173e48] border border-[#d5e0dd]' },
  { key: 'days1_30', label: '1-30 days', color: 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20' },
  { key: 'days31_60', label: '31-60 days', color: 'bg-[#fff4df] text-[#c18a2a] border border-[#d49422]/20' },
  { key: 'days61_90', label: '61-90 days', color: 'bg-[#fff1d9] text-[#94600f] border border-[#d49422]/30' },
  { key: 'above90', label: 'Over 90 days', color: 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/20' },
] as const;

export default function DashboardPage() {
  const checkAuth = useAuthStore((state) => state.checkAuth);
  const [loading, setLoading] = useState<Record<DashboardSection, boolean>>({
    summary: true,
    transactions: true,
    receivables: true,
    payables: true,
  });
  const [errors, setErrors] = useState<Record<DashboardSection, string | null>>({
    summary: null,
    transactions: null,
    receivables: null,
    payables: null,
  });
  const activeRequests = useRef(new Set<DashboardSection>());
  const [summary, setSummary] = useState<DashboardSummary>(initialSummary);
  const [recentTx, setRecentTx] = useState<any[]>([]);
  const [recAgeing, setRecAgeing] = useState<AgeingSummary>({});
  const [payAgeing, setPayAgeing] = useState<AgeingSummary>({});
  const [selectedFilter, setSelectedFilter] = useState<DateFilterPreset>('This Financial Year');
  const [customStartDate, setCustomStartDate] = useState(INITIAL_FY_RANGE.startDate);
  const [customEndDate, setCustomEndDate] = useState(INITIAL_FY_RANGE.endDate);
  const [customRangeError, setCustomRangeError] = useState<string | null>(null);
  const [appliedSummaryRange, setAppliedSummaryRange] = useState<DateRange>(INITIAL_FY_RANGE);
  const [appliedSummaryLabel, setAppliedSummaryLabel] = useState('This Financial Year');
  const appliedSummaryRangeRef = useRef<DateRange>(INITIAL_FY_RANGE);

  useEffect(() => {
    appliedSummaryRangeRef.current = appliedSummaryRange;
  }, [appliedSummaryRange]);

  const fetchSection = useCallback(
    async <T,>(
      section: DashboardSection,
      request: () => Promise<{ data: { data: T } }>,
      onSuccess: (data: T) => void,
    ) => {
      if (activeRequests.current.has(section)) return;
      activeRequests.current.add(section);
      setLoading((current) => ({ ...current, [section]: true }));
      setErrors((current) => ({ ...current, [section]: null }));

      try {
        const response = await request();
        onSuccess(response.data.data);
      } catch {
        setErrors((current) => ({
          ...current,
          [section]: sectionErrorMessages[section],
        }));
      } finally {
        activeRequests.current.delete(section);
        setLoading((current) => ({ ...current, [section]: false }));
      }
    },
    [],
  );

  const loadSummary = useCallback(
    () =>
      fetchSection<DashboardSummary>(
        'summary',
        () =>
          api.get('/dashboard/summary', {
            params: {
              startDate: appliedSummaryRangeRef.current.startDate,
              endDate: appliedSummaryRangeRef.current.endDate,
            },
          }),
        (data) => setSummary({ ...initialSummary, ...(data || {}) }),
      ),
    [fetchSection],
  );

  const loadRecentTransactions = useCallback(
    () =>
      fetchSection<any[]>(
        'transactions',
        () => api.get('/dashboard/recent-transactions'),
        (data) => setRecentTx(data || []),
      ),
    [fetchSection],
  );

  const loadReceivablesAgeing = useCallback(
    () =>
      fetchSection<AgeingSummary>(
        'receivables',
        () => api.get('/dashboard/receivables-ageing'),
        (data) => setRecAgeing(data || {}),
      ),
    [fetchSection],
  );

  const loadPayablesAgeing = useCallback(
    () =>
      fetchSection<AgeingSummary>(
        'payables',
        () => api.get('/dashboard/payables-ageing'),
        (data) => setPayAgeing(data || {}),
      ),
    [fetchSection],
  );

  const loadData = useCallback(() => {
    void loadSummary();
    void loadRecentTransactions();
    void loadReceivablesAgeing();
    void loadPayablesAgeing();
  }, [
    loadSummary,
    loadRecentTransactions,
    loadReceivablesAgeing,
    loadPayablesAgeing,
  ]);

  const applySummaryFilter = useCallback(
    (preset: DateFilterPreset, range: DateRange, label = preset) => {
      appliedSummaryRangeRef.current = range;
      setAppliedSummaryRange(range);
      setAppliedSummaryLabel(label);
      setSelectedFilter(preset);
      setCustomRangeError(null);
      if (preset !== 'Custom Date Range') {
        setCustomStartDate(range.startDate);
        setCustomEndDate(range.endDate);
      }
      void fetchSection<DashboardSummary>(
        'summary',
        () =>
          api.get('/dashboard/summary', {
            params: { startDate: range.startDate, endDate: range.endDate },
          }),
        (data) => setSummary({ ...initialSummary, ...(data || {}) }),
      );
    },
    [fetchSection],
  );

  const handlePresetFilterSelect = useCallback(
    (preset: Exclude<DateFilterPreset, 'Custom Date Range'>) => {
      applySummaryFilter(preset, getPresetDateRange(preset));
    },
    [applySummaryFilter],
  );

  const handleApplyCustomRange = useCallback(() => {
    if (!customStartDate || !customEndDate) {
      setCustomRangeError('Please select both start and end dates.');
      return;
    }
    if (customStartDate > customEndDate) {
      setCustomRangeError('Start date cannot be after end date.');
      return;
    }
    applySummaryFilter(
      'Custom Date Range',
      { startDate: customStartDate, endDate: customEndDate },
      'Custom Date Range',
    );
  }, [applySummaryFilter, customEndDate, customStartDate]);

  useEffect(() => {
    checkAuth();
    const currentFyRange = getFinancialYearRange(new Date());
    if (
      currentFyRange.startDate !== INITIAL_FY_RANGE.startDate ||
      currentFyRange.endDate !== INITIAL_FY_RANGE.endDate
    ) {
      appliedSummaryRangeRef.current = currentFyRange;
      setAppliedSummaryRange(currentFyRange);
      setCustomStartDate((prev) => (prev === INITIAL_FY_RANGE.startDate ? currentFyRange.startDate : prev));
      setCustomEndDate((prev) => (prev === INITIAL_FY_RANGE.endDate ? currentFyRange.endDate : prev));
    }
    void loadData();
  }, [checkAuth, loadData]);

  const secondaryMetrics = [
    { label: 'Receivables Due', value: summary.receivables, icon: ArrowDownRight, color: 'text-[#c18a2a] bg-[#fff4df]' },
    { label: 'Vendor Payables', value: summary.payables, icon: ArrowUpRight, color: 'text-[#d75a67] bg-[#feecef]' },
    { label: 'Cash in Hand', value: summary.cash_balance, icon: Building, color: 'text-[#173e48] bg-[#edf6f4]' },
    { label: 'Bank Balance', value: summary.bank_balance, icon: CreditCard, color: 'text-[#2769d7] bg-[#e9f1ff]' },
    { label: 'Salary Payable', value: summary.salary_payable, icon: Wallet, color: 'text-[#94600f] bg-[#fff4df]' },
    { label: 'Net GST Position', value: summary.net_gst_payable, icon: Receipt, color: 'text-[#28606a] bg-[#edf6f4]' },
  ];

  const ageingCards = [
    {
      title: 'Customer Receivables Ageing',
      href: '/receivables',
      values: recAgeing,
      loading: loading.receivables,
      error: errors.receivables,
      retry: loadReceivablesAgeing,
    },
    {
      title: 'Vendor Payables Ageing',
      href: '/payables',
      values: payAgeing,
      loading: loading.payables,
      error: errors.payables,
      retry: loadPayablesAgeing,
    },
  ];

  const isLoading = Object.values(loading).some(Boolean);

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <Header
          eyebrow="FINANCIAL CONTROL CENTER"
          title="CEO & Financial Overview"
          subtitle="Real-time double-entry bookkeeping ledgers and GST metrics"
        />

        <div className="mx-auto w-full max-w-7xl space-y-6 p-6">
          {/* Controls Bar */}
          <section className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                  Reporting Entity
                </div>
                <div className="text-sm font-bold text-[#17223a]">
                  Durozen Technologies Pvt. Ltd.
                </div>
                <div className="mt-2 text-xs text-[#758195]">
                  Financial summary date range:{' '}
                  <span className="font-semibold text-[#17223a]">
                    {appliedSummaryLabel} ({formatDate(appliedSummaryRange.startDate)} - {formatDate(appliedSummaryRange.endDate)})
                  </span>
                </div>
              </div>
              <div className="flex flex-col gap-3 lg:items-end">
                <div className="flex flex-wrap items-center gap-2">
                  {dateFilterOptions.map((period) => (
                    <button
                      key={period}
                      type="button"
                      onClick={() => {
                        if (period === 'Custom Date Range') {
                          setSelectedFilter('Custom Date Range');
                          setCustomRangeError(null);
                          return;
                        }
                        handlePresetFilterSelect(period);
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        selectedFilter === period
                          ? 'bg-[#173e48] text-white shadow-xs'
                          : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a] border border-[#e8edf3]'
                      }`}
                    >
                      {period}
                    </button>
                  ))}
                  <button
                    onClick={() => void loadData()}
                    title="Refresh metrics"
                    disabled={isLoading}
                    className="rounded-lg border border-[#e8edf3] p-1.5 text-[#758195] hover:bg-[#f6f8fb] hover:text-[#17223a] transition-colors"
                  >
                    <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
                {selectedFilter === 'Custom Date Range' && (
                  <div className="flex w-full flex-col gap-2 rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3 lg:min-w-[420px]">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="flex flex-col gap-1 text-xs font-semibold text-[#758195]">
                        Start date
                        <input
                          type="date"
                          value={customStartDate}
                          onChange={(e) => {
                            setCustomStartDate(e.target.value);
                            setCustomRangeError(null);
                          }}
                          className="rounded-md border border-[#e8edf3] bg-white px-3 py-2 text-sm font-normal text-[#17223a]"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-xs font-semibold text-[#758195]">
                        End date
                        <input
                          type="date"
                          value={customEndDate}
                          onChange={(e) => {
                            setCustomEndDate(e.target.value);
                            setCustomRangeError(null);
                          }}
                          className="rounded-md border border-[#e8edf3] bg-white px-3 py-2 text-sm font-normal text-[#17223a]"
                        />
                      </label>
                    </div>
                    {customRangeError && (
                      <p className="text-xs font-medium text-[#d75a67]" role="alert">
                        {customRangeError}
                      </p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={handleApplyCustomRange}
                        disabled={loading.summary}
                        className="rounded-md bg-[#173e48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#214e58] disabled:opacity-60"
                      >
                        Apply custom range
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Revenue & Financial Summary Strip */}
          <section aria-label="Financial summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-[#173e48] text-white rounded-xl border border-[#42636b] overflow-hidden shadow-sm">
            {loading.summary && (
              <div
                className="col-span-full flex items-center gap-2 px-4 py-3 text-xs text-[#bfd1d1]"
                role="status"
              >
                <RefreshCw className="h-4 w-4 animate-spin" />
                Loading financial summary...
              </div>
            )}
            {errors.summary && (
              <div className="col-span-full flex flex-col gap-2 border-b border-[#42636b] px-4 py-3 text-xs text-[#feecef] sm:flex-row sm:items-center sm:justify-between">
                <p role="alert">{errors.summary}</p>
                <button
                  type="button"
                  onClick={() => void loadSummary()}
                  disabled={loading.summary}
                  className="self-start rounded-md border border-[#bfd1d1]/40 px-3 py-1.5 font-semibold hover:bg-white/10 disabled:opacity-60 sm:self-auto"
                >
                  Retry summary
                </button>
              </div>
            )}
            <div className="p-4 sm:p-5 border-b sm:border-b-0 sm:border-r border-[#42636b]">
              <span className="block text-[11px] text-[#bfd1d1] font-medium">Total Revenue</span>
              <strong className="block text-2xl font-bold mt-1 text-white">{formatINR(summary.total_revenue)}</strong>
              <small className="text-[11px] text-[#8faab0] mt-0.5 block">Earned this fiscal</small>
            </div>
            <div className="p-4 sm:p-5 border-b sm:border-b-0 lg:border-r border-[#42636b]">
              <span className="block text-[11px] text-[#bfd1d1] font-medium">Total Expenses</span>
              <strong className="block text-2xl font-bold mt-1 text-white">{formatINR(summary.total_expenses)}</strong>
              <small className="text-[11px] text-[#8faab0] mt-0.5 block">Operating & Admin</small>
            </div>
            <div className="p-4 sm:p-5 border-b sm:border-b-0 sm:border-r border-[#42636b]">
              <span className="block text-[11px] text-[#bfd1d1] font-medium">Net Profit / Loss</span>
              <strong className={`block text-2xl font-bold mt-1 ${Number(summary.net_profit) >= 0 ? 'text-[#85e3c8]' : 'text-[#fca5a5]'}`}>
                {formatINR(summary.net_profit)}
              </strong>
              <small className="text-[11px] text-[#8faab0] mt-0.5 block">Bottom line profit</small>
            </div>
            <div className="p-4 sm:p-5">
              <span className="block text-[11px] text-[#bfd1d1] font-medium">Available Funds</span>
              <strong className="block text-2xl font-bold mt-1 text-white">{formatINR(summary.available_funds)}</strong>
              <small className="text-[11px] text-[#8faab0] mt-0.5 block">Cash + Bank liquidity</small>
            </div>
          </section>

          {/* Secondary KPI Cards */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {secondaryMetrics.map(({ label, value, icon: Icon, color }) => (
              <div
                key={label}
                className="flex items-center justify-between rounded-xl border border-[#e8edf3] bg-white p-4 shadow-[0_1px_2px_rgba(220,225,232,0.35)]"
              >
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#8993a5]">
                    {label}
                  </div>
                  <div className="mt-1 text-lg font-bold text-[#17223a]">{formatINR(value)}</div>
                </div>
                <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${color}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
            ))}
          </section>

          {/* Quick Action Navigation */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Link
              href="/invoices/new"
              className="flex items-center gap-2 rounded-lg bg-[#173e48] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#214e58]"
            >
              <PlusCircle className="h-4 w-4 text-[#d5ad78]" /> Create Invoice
            </Link>
            <Link
              href="/receivables"
              className="flex items-center gap-2 rounded-lg bg-[#28606a] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#2a606b]"
            >
              <ArrowDownRight className="h-4 w-4 text-[#85e3c8]" /> Record Receipt
            </Link>
            <Link
              href="/vendor-bills"
              className="flex items-center gap-2 rounded-lg bg-[#173e48] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#214e58]"
            >
              <FileText className="h-4 w-4 text-[#d5ad78]" /> Add Vendor Bill
            </Link>
            <Link
              href="/expenses"
              className="flex items-center gap-2 rounded-lg bg-[#28606a] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#2a606b]"
            >
              <Receipt className="h-4 w-4 text-[#fff4df]" /> Add Expense
            </Link>
            <Link
              href="/payroll"
              className="flex items-center gap-2 rounded-lg bg-[#214e58] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#173e48]"
            >
              <Users className="h-4 w-4 text-[#c8d8d8]" /> Run Payroll
            </Link>
          </section>

          {/* Ageing Summary Cards */}
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {ageingCards.map(({ title, href, values, loading: isSectionLoading, error, retry }) => (
              <div key={title} className="rounded-xl border border-[#e8edf3] bg-white p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                <div className="mb-4 flex items-center justify-between border-b border-[#e8edf3] pb-3">
                  <h2 className="text-sm font-bold text-[#17223a]">{title}</h2>
                  <Link
                    href={href}
                    className="flex items-center gap-1 text-xs font-semibold text-[#2769d7] hover:text-[#1d4ed8]"
                  >
                    View all <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
                {isSectionLoading && (
                  <div
                    className="mb-3 flex items-center gap-2 text-xs text-[#758195]"
                    role="status"
                  >
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Loading ageing summary...
                  </div>
                )}
                {error && (
                  <div className="mb-3 flex flex-col gap-2 rounded-lg border border-[#d75a67]/20 bg-[#feecef] p-3 text-xs text-[#a63b48] sm:flex-row sm:items-center sm:justify-between">
                    <p role="alert">{error}</p>
                    <button
                      type="button"
                      onClick={() => void retry()}
                      disabled={isSectionLoading}
                      className="self-start rounded-md border border-[#d75a67]/30 px-3 py-1.5 font-semibold hover:bg-white/60 disabled:opacity-60 sm:self-auto"
                    >
                      Retry
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {ageingBuckets.map(({ key, label, color }) => (
                    <div key={key} className={`rounded-lg p-2.5 text-center ${color}`}>
                      <div className="text-[10px] font-bold">{label}</div>
                      <div className="mt-1 text-xs font-bold">
                        {formatINR(values[key] || 0)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>

          {/* Recent Journal Transactions */}
          <section className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
            <div className="flex items-center justify-between border-b border-[#e8edf3] p-5">
              <div>
                <h2 className="text-sm font-bold text-[#17223a]">Recent Journal Transactions</h2>
                <p className="text-xs text-[#758195]">Latest posted double-entry records</p>
              </div>
              <Link
                href="/accounting"
                className="flex items-center gap-1 text-xs font-semibold text-[#2769d7] hover:text-[#1d4ed8]"
              >
                General ledger <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
            {recentTx.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#758195]">
                {loading.transactions ? (
                  <div className="flex items-center justify-center gap-2" role="status">
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Loading transactions...
                  </div>
                ) : errors.transactions ? (
                  <div className="flex flex-col items-center gap-3">
                    <p role="alert">{errors.transactions}</p>
                    <button
                      type="button"
                      onClick={() => void loadRecentTransactions()}
                      disabled={loading.transactions}
                      className="rounded-md border border-[#e8edf3] px-3 py-1.5 font-semibold text-[#2769d7] hover:bg-[#f6f8fb] disabled:opacity-60"
                    >
                      Retry transactions
                    </button>
                  </div>
                ) : (
                  'No transactions recorded yet.'
                )}
              </div>
            ) : (
              <>
                {errors.transactions && (
                  <div className="flex flex-col gap-2 border-b border-[#e8edf3] bg-[#feecef] p-4 text-xs text-[#a63b48] sm:flex-row sm:items-center sm:justify-between">
                    <p role="alert">{errors.transactions}</p>
                    <button
                      type="button"
                      onClick={() => void loadRecentTransactions()}
                      disabled={loading.transactions}
                      className="self-start rounded-md border border-[#d75a67]/30 px-3 py-1.5 font-semibold hover:bg-white/60 disabled:opacity-60 sm:self-auto"
                    >
                      Retry transactions
                    </button>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#e8edf3] bg-[#f6f8fb] text-[11px] uppercase tracking-wider font-semibold text-[#8993a5]">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Entry #</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Narration</th>
                      <th className="px-4 py-3 text-right">Debits</th>
                      <th className="px-4 py-3 text-right">Credits</th>
                      <th className="px-4 py-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {recentTx.map((tx) => {
                      const totalDebit = (tx.lines || []).reduce(
                        (sum: number, line: any) => sum + Number(line.debit || 0),
                        0,
                      );
                      const totalCredit = (tx.lines || []).reduce(
                        (sum: number, line: any) => sum + Number(line.credit || 0),
                        0,
                      );
                      return (
                        <tr key={tx.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          <td className="whitespace-nowrap px-4 py-3 text-[#758195]">
                            {formatDate(tx.posting_date)}
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-[#173e48]">
                            {tx.entry_number}
                          </td>
                          <td className="px-4 py-3 text-[#17223a] font-medium">{tx.source_type}</td>
                          <td className="max-w-xs truncate px-4 py-3 text-[#17223a]">
                            {tx.narration || '-'}
                          </td>
                          <td className="px-4 py-3 text-right font-medium text-[#17223a]">
                            {formatINR(totalDebit)}
                          </td>
                          <td className="px-4 py-3 text-right font-medium text-[#17223a]">
                            {formatINR(totalCredit)}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span
                              className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                                tx.status === 'POSTED'
                                  ? 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20'
                                  : 'bg-[#f6f8fb] text-[#758195] border border-[#e8edf3]'
                              }`}
                            >
                              {tx.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
