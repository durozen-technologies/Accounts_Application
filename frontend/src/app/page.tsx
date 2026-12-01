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
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

type DashboardSummary = Record<string, number | string>;
type AgeingBucketKey =
  | 'current'
  | 'days1_30'
  | 'days31_60'
  | 'days61_90'
  | 'above90';
type AgeingBuckets = Record<AgeingBucketKey, number>;
type ReceivablesAgeingSummary = AgeingBuckets & { total_outstanding: number };
type PayablesAgeingSummary = AgeingBuckets & { total_payable: number };
type VendorPaymentCommitmentStatus = 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING';
type VendorPaymentCommitment = {
  id: string;
  vendor_name: string;
  bill_number: string | null;
  bill_date: string;
  due_date: string;
  outstanding_balance: number;
  status: VendorPaymentCommitmentStatus;
};
type IncomeExpenseTrendItem = {
  period: string;
  label: string;
  month: string;
  revenue: number;
  expenses: number;
  profit: number;
};
type DashboardSection =
  | 'summary'
  | 'transactions'
  | 'receivables'
  | 'payables'
  | 'commitments'
  | 'trend';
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
  commitments: 'Vendor payment commitments could not be loaded. Please try again.',
  trend: 'Income and expense trend could not be loaded. Please try again.',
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
  { key: 'current', label: 'Current' },
  { key: 'days1_30', label: '1-30 days' },
  { key: 'days31_60', label: '31-60 days' },
  { key: 'days61_90', label: '61-90 days' },
  { key: 'above90', label: 'Over 90 days' },
] as const;

function isFiniteAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isAgeingBuckets(value: unknown): value is AgeingBuckets {
  if (typeof value !== 'object' || value === null) return false;
  const amounts = value as Record<string, unknown>;
  return ageingBuckets.every(({ key }) => isFiniteAmount(amounts[key]));
}

function isReceivablesAgeingSummary(value: unknown): value is ReceivablesAgeingSummary {
  if (!isAgeingBuckets(value)) return false;
  return isFiniteAmount((value as Record<string, unknown>).total_outstanding);
}

function isPayablesAgeingSummary(value: unknown): value is PayablesAgeingSummary {
  if (!isAgeingBuckets(value)) return false;
  return isFiniteAmount((value as Record<string, unknown>).total_payable);
}

function isVendorPaymentCommitment(value: unknown): value is VendorPaymentCommitment {
  if (typeof value !== 'object' || value === null) return false;
  const commitment = value as Record<string, unknown>;
  return (
    typeof commitment.id === 'string' &&
    typeof commitment.vendor_name === 'string' &&
    (typeof commitment.bill_number === 'string' || commitment.bill_number === null) &&
    typeof commitment.bill_date === 'string' &&
    typeof commitment.due_date === 'string' &&
    isFiniteAmount(commitment.outstanding_balance) &&
    (commitment.status === 'OVERDUE' ||
      commitment.status === 'DUE_TODAY' ||
      commitment.status === 'UPCOMING')
  );
}

function formatCalendarDate(dateString: string): string {
  const [year, month, day] = dateString.split('-').map(Number);
  return formatDate(new Date(year, month - 1, day));
}

const commitmentStatusStyles: Record<VendorPaymentCommitmentStatus, string> = {
  OVERDUE: 'bg-[#feecef] text-[#a63b48]',
  DUE_TODAY: 'bg-[#fff4df] text-[#94600f]',
  UPCOMING: 'bg-[#edf6f4] text-[#176b58]',
};

const commitmentStatusLabels: Record<VendorPaymentCommitmentStatus, string> = {
  OVERDUE: 'Overdue',
  DUE_TODAY: 'Due today',
  UPCOMING: 'Upcoming',
};

function isTrendItem(item: unknown): item is IncomeExpenseTrendItem {
  if (typeof item !== 'object' || item === null) return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r.period === 'string' &&
    typeof r.label === 'string' &&
    typeof r.month === 'string' &&
    typeof r.revenue === 'number' &&
    typeof r.expenses === 'number' &&
    typeof r.profit === 'number'
  );
}

export default function DashboardPage() {
  const checkAuth = useAuthStore((state) => state.checkAuth);
  const [loading, setLoading] = useState<Record<DashboardSection, boolean>>({
    summary: true,
    transactions: true,
    receivables: true,
    payables: true,
    commitments: true,
    trend: true,
  });
  const [errors, setErrors] = useState<Record<DashboardSection, string | null>>({
    summary: null,
    transactions: null,
    receivables: null,
    payables: null,
    commitments: null,
    trend: null,
  });
  const sectionRequestIds = useRef<Record<DashboardSection, number>>({
    summary: 0,
    transactions: 0,
    receivables: 0,
    payables: 0,
    commitments: 0,
    trend: 0,
  });
  const [summary, setSummary] = useState<DashboardSummary>(initialSummary);
  const [recentTx, setRecentTx] = useState<any[]>([]);
  const [recAgeing, setRecAgeing] = useState<ReceivablesAgeingSummary | null>(null);
  const [payAgeing, setPayAgeing] = useState<PayablesAgeingSummary | null>(null);
  const [vendorCommitments, setVendorCommitments] = useState<VendorPaymentCommitment[]>([]);
  const [incomeExpenseTrend, setIncomeExpenseTrend] = useState<IncomeExpenseTrendItem[]>([]);
  const trendGenRef = useRef(0);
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
      const requestId = ++sectionRequestIds.current[section];
      setLoading((current) => ({ ...current, [section]: true }));
      setErrors((current) => ({ ...current, [section]: null }));

      try {
        const response = await request();
        if (requestId !== sectionRequestIds.current[section]) return;
        onSuccess(response.data.data);
      } catch {
        if (requestId !== sectionRequestIds.current[section]) return;
        setErrors((current) => ({
          ...current,
          [section]: sectionErrorMessages[section],
        }));
      } finally {
        if (requestId === sectionRequestIds.current[section]) {
          setLoading((current) => ({ ...current, [section]: false }));
        }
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

  const loadIncomeExpenseTrend = useCallback(
    async (range: DateRange = appliedSummaryRangeRef.current): Promise<void> => {
      // Bump the generation counter. Any older in-flight response that arrives
      // after this point will see a stale generation and discard itself, so the
      // latest selected range always wins.
      const gen = ++trendGenRef.current;
      setLoading((prev) => ({ ...prev, trend: true }));
      setErrors((prev) => ({ ...prev, trend: null }));
      try {
        const response = await api.get<{ data: unknown }>(
          '/dashboard/income-expenses',
          { params: { startDate: range.startDate, endDate: range.endDate } },
        );
        if (gen !== trendGenRef.current) return; // superseded — discard
        const raw: unknown = response.data.data;
        setIncomeExpenseTrend(Array.isArray(raw) ? raw.filter(isTrendItem) : []);
      } catch {
        if (gen !== trendGenRef.current) return; // superseded — discard
        setErrors((prev) => ({ ...prev, trend: sectionErrorMessages.trend }));
      } finally {
        // Only clear the loading flag if no newer request has started. If a
        // newer request is already in flight we leave loading=true for it.
        if (gen === trendGenRef.current) {
          setLoading((prev) => ({ ...prev, trend: false }));
        }
      }
    },
    [],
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
      fetchSection<unknown>(
        'receivables',
        () => api.get('/dashboard/receivables-ageing'),
        (data) => {
          if (!isReceivablesAgeingSummary(data)) {
            throw new Error('Invalid receivables ageing response');
          }
          setRecAgeing(data);
        },
      ),
    [fetchSection],
  );

  const loadPayablesAgeing = useCallback(
    () =>
      fetchSection<unknown>(
        'payables',
        () => api.get('/dashboard/payables-ageing'),
        (data) => {
          if (!isPayablesAgeingSummary(data)) {
            throw new Error('Invalid payables ageing response');
          }
          setPayAgeing(data);
        },
      ),
    [fetchSection],
  );

  const loadVendorPaymentCommitments = useCallback(
    () =>
      fetchSection<unknown>(
        'commitments',
        () => api.get('/dashboard/vendor-payment-commitments'),
        (data) => {
          if (!Array.isArray(data) || !data.every(isVendorPaymentCommitment)) {
            throw new Error('Invalid vendor payment commitments response');
          }
          setVendorCommitments(data);
        },
      ),
    [fetchSection],
  );

  const loadData = useCallback(() => {
    void loadSummary();
    void loadIncomeExpenseTrend();
    void loadRecentTransactions();
    void loadReceivablesAgeing();
    void loadPayablesAgeing();
    void loadVendorPaymentCommitments();
  }, [
    loadSummary,
    loadIncomeExpenseTrend,
    loadRecentTransactions,
    loadReceivablesAgeing,
    loadPayablesAgeing,
    loadVendorPaymentCommitments,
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
      void loadIncomeExpenseTrend(range);
    },
    [fetchSection, loadIncomeExpenseTrend],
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
    { label: 'Receivables Due (Current)', value: summary.receivables, icon: ArrowDownRight, color: 'text-[#c18a2a] bg-[#fff4df]' },
    { label: 'Vendor Payables (Current)', value: summary.payables, icon: ArrowUpRight, color: 'text-[#d75a67] bg-[#feecef]' },
    { label: 'Cash in Hand (Current)', value: summary.cash_balance, icon: Building, color: 'text-[#173e48] bg-[#edf6f4]' },
    { label: 'Bank Balance (Current)', value: summary.bank_balance, icon: CreditCard, color: 'text-[#2769d7] bg-[#e9f1ff]' },
    { label: 'Salary Payable (Current)', value: summary.salary_payable, icon: Wallet, color: 'text-[#94600f] bg-[#fff4df]' },
    { label: 'Net GST Position (Selected Period)', value: summary.net_gst_payable, icon: Receipt, color: 'text-[#28606a] bg-[#edf6f4]' },
  ];

  const ageingCards = [
    {
      title: 'Customer Receivables Ageing',
      href: '/receivables',
      values: recAgeing,
      total: recAgeing?.total_outstanding ?? null,
      totalLabel: 'Total outstanding',
      barColor: '#1b9e76',
      loading: loading.receivables,
      error: errors.receivables,
      retry: loadReceivablesAgeing,
    },
    {
      title: 'Vendor Payables Ageing',
      href: '/payables',
      values: payAgeing,
      total: payAgeing?.total_payable ?? null,
      totalLabel: 'Total payable',
      barColor: '#d75a67',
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
                <div className="mt-1 text-[11px] text-[#758195]">
                  Revenue, expenses, profit/loss and GST use this period. Receivables, payables and balance snapshots are current, not historical at the selected period end.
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
            {!loading.summary && !errors.summary && (
              <>
                <div className="p-4 sm:p-5 border-b sm:border-b-0 sm:border-r border-[#42636b]">
                  <span className="block text-[11px] text-[#bfd1d1] font-medium">Total Revenue</span>
                  <strong className="block text-2xl font-bold mt-1 text-white">{formatINR(summary.total_revenue)}</strong>
                  <small className="text-[11px] text-[#8faab0] mt-0.5 block">Selected period</small>
                </div>
                <div className="p-4 sm:p-5 border-b sm:border-b-0 lg:border-r border-[#42636b]">
                  <span className="block text-[11px] text-[#bfd1d1] font-medium">Total Expenses</span>
                  <strong className="block text-2xl font-bold mt-1 text-white">{formatINR(summary.total_expenses)}</strong>
                  <small className="text-[11px] text-[#8faab0] mt-0.5 block">Selected period</small>
                </div>
                <div className="p-4 sm:p-5 border-b sm:border-b-0 sm:border-r border-[#42636b]">
                  <span className="block text-[11px] text-[#bfd1d1] font-medium">Net Profit / Loss</span>
                  <strong className={`block text-2xl font-bold mt-1 ${Number(summary.net_profit) >= 0 ? 'text-[#85e3c8]' : 'text-[#fca5a5]'}`}>
                    {formatINR(summary.net_profit)}
                  </strong>
                  <small className="text-[11px] text-[#8faab0] mt-0.5 block">Selected period</small>
                </div>
                <div className="p-4 sm:p-5">
                  <span className="block text-[11px] text-[#bfd1d1] font-medium">Available Funds (Current)</span>
                  <strong className="block text-2xl font-bold mt-1 text-white">{formatINR(summary.available_funds)}</strong>
                  <small className="text-[11px] text-[#8faab0] mt-0.5 block">Cash + Bank liquidity</small>
                </div>
              </>
            )}
          </section>

          {/* Secondary KPI Cards */}
          {!loading.summary && !errors.summary && (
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
          )}

          {/* Income & Expense Trend */}
          <section className="rounded-xl border border-[#e8edf3] bg-white p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
            <div className="mb-4 flex items-center justify-between border-b border-[#e8edf3] pb-3">
              <div>
                <h2 className="text-sm font-bold text-[#17223a]">Income, Expenses &amp; Profit/Loss</h2>
                <p className="mt-1 text-xs text-[#758195]">
                  Posted financial activity for the selected range
                </p>
              </div>
            </div>
            {loading.trend && (
              <div className="flex h-64 items-center justify-center gap-2 text-xs text-[#758195]" role="status">
                <RefreshCw className="h-4 w-4 animate-spin" />
                Loading income and expense trend...
              </div>
            )}
            {!loading.trend && errors.trend && (
              <div className="flex h-64 flex-col items-center justify-center gap-3 text-center">
                <p className="text-xs text-[#a63b48]" role="alert">{errors.trend}</p>
                <button
                  type="button"
                  onClick={() => void loadIncomeExpenseTrend()}
                  className="rounded-md border border-[#d75a67]/30 px-3 py-1.5 text-xs font-semibold text-[#a63b48] hover:bg-[#feecef]"
                >
                  Retry trend
                </button>
              </div>
            )}
            {!loading.trend && !errors.trend && incomeExpenseTrend.length === 0 && (
              <div className="flex h-64 items-center justify-center text-sm text-[#758195]">
                No income or expense activity for this period.
              </div>
            )}
            {!loading.trend && !errors.trend && incomeExpenseTrend.length > 0 && (
              <div className="h-72 w-full" aria-label="Income versus expense trend chart">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={incomeExpenseTrend}
                    margin={{ top: 8, right: 12, left: 4, bottom: 8 }}
                  >
                    <CartesianGrid stroke="#e8edf3" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      interval="preserveStartEnd"
                      tick={{ fill: '#758195', fontSize: 10 }}
                    />
                    <YAxis
                      tickFormatter={(value) => formatINR(value)}
                      tick={{ fill: '#758195', fontSize: 11 }}
                      width={92}
                    />
                    <Tooltip
                      labelFormatter={(label) => String(label)}
                      formatter={(value) =>
                        typeof value === 'number' || typeof value === 'string'
                          ? formatINR(value)
                          : formatINR(0)
                      }
                    />
                    <Legend />
                    <Bar dataKey="revenue" name="Income" fill="#1b9e76" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="expenses" name="Expenses" fill="#d75a67" radius={[4, 4, 0, 0]} />
                    <Line
                      type="monotone"
                      dataKey="profit"
                      name="Profit"
                      stroke="#173e48"
                      strokeWidth={2}
                      dot={{ r: 3, fill: '#173e48' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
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

          {/* Current Vendor Payment Commitments */}
          <section
            aria-labelledby="vendor-commitments-heading"
            className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-[0_1px_2px_rgba(220,225,232,0.35)]"
          >
            <div className="flex flex-col gap-3 border-b border-[#e8edf3] p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 id="vendor-commitments-heading" className="text-sm font-bold text-[#17223a]">
                  Vendor Payment Commitments
                </h2>
                <p className="mt-1 text-xs text-[#758195]">
                  Current outstanding vendor bills; independent of the selected reporting period.
                </p>
              </div>
              <Link
                href="/vendor-bills"
                className="flex items-center gap-1 self-start text-xs font-semibold text-[#2769d7] hover:text-[#1d4ed8] sm:self-auto"
              >
                View vendor bills <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
            {loading.commitments && (
              <div className="flex items-center gap-2 p-5 text-xs text-[#758195]" role="status">
                <RefreshCw className="h-4 w-4 animate-spin" />
                Loading current vendor commitments...
              </div>
            )}
            {!loading.commitments && errors.commitments && (
              <div className="flex flex-col gap-3 p-5 text-xs text-[#a63b48] sm:flex-row sm:items-center sm:justify-between">
                <p role="alert">{errors.commitments}</p>
                <button
                  type="button"
                  onClick={() => void loadVendorPaymentCommitments()}
                  className="self-start rounded-md border border-[#d75a67]/30 px-3 py-1.5 font-semibold hover:bg-[#feecef] sm:self-auto"
                >
                  Retry commitments
                </button>
              </div>
            )}
            {!loading.commitments && !errors.commitments && vendorCommitments.length === 0 && (
              <div className="p-8 text-center text-sm text-[#758195]" role="status">
                No outstanding vendor payment commitments.
              </div>
            )}
            {!loading.commitments && !errors.commitments && vendorCommitments.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                    <tr>
                      <th className="px-5 py-3">Vendor</th>
                      <th className="px-5 py-3">Bill number</th>
                      <th className="px-5 py-3">Due date</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Outstanding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {vendorCommitments.map((commitment) => (
                      <tr key={commitment.id} className="text-[#17223a]">
                        <td className="px-5 py-3 font-semibold">{commitment.vendor_name}</td>
                        <td className="px-5 py-3 text-[#758195]">
                          {commitment.bill_number?.trim() || 'Bill number unavailable'}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3">
                          {formatCalendarDate(commitment.due_date)}
                        </td>
                        <td className="px-5 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${commitmentStatusStyles[commitment.status]}`}>
                            {commitmentStatusLabels[commitment.status]}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-semibold">
                          {formatINR(commitment.outstanding_balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Ageing Summary Cards */}
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {ageingCards.map(({
              title,
              href,
              values,
              total,
              totalLabel,
              barColor,
              loading: isSectionLoading,
              error,
              retry,
            }) => {
              const chartData = values
                ? ageingBuckets.map(({ key, label }) => ({
                    label,
                    amount: values[key],
                  }))
                : [];
              const isEmpty = values !== null
                && ageingBuckets.every(({ key }) => values[key] === 0);

              return (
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
                  {!isSectionLoading && !error && values && (
                    <>
                      <div className="mb-3 flex items-center justify-between rounded-lg bg-[#f6f8fb] px-3 py-2">
                        <span className="text-xs font-semibold text-[#758195]">{totalLabel}</span>
                        <strong className="text-sm text-[#17223a]">{formatINR(total)}</strong>
                      </div>
                      {isEmpty ? (
                        <div className="flex h-64 items-center justify-center text-sm text-[#758195]" role="status">
                          No ageing amounts for this report.
                        </div>
                      ) : (
                        <div
                          className="h-64 w-full"
                          role="img"
                          aria-label={`${title} by ageing bucket, amounts in INR`}
                        >
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={chartData}
                              layout="vertical"
                              margin={{ top: 8, right: 12, left: 8, bottom: 8 }}
                            >
                              <CartesianGrid stroke="#e8edf3" strokeDasharray="3 3" horizontal={false} />
                              <XAxis
                                type="number"
                                tickFormatter={(value) => formatINR(value)}
                                tick={{ fill: '#758195', fontSize: 10 }}
                              />
                              <YAxis
                                type="category"
                                dataKey="label"
                                width={88}
                                interval={0}
                                tick={{ fill: '#758195', fontSize: 11 }}
                              />
                              <Tooltip
                                formatter={(value) =>
                                  typeof value === 'number' || typeof value === 'string'
                                    ? formatINR(value)
                                    : ''
                                }
                              />
                              <Bar
                                dataKey="amount"
                                name="Amount"
                                fill={barColor}
                                radius={[0, 4, 4, 0]}
                              />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </>
                  )}
                  {!isSectionLoading && !error && !values && (
                    <div className="flex h-64 items-center justify-center text-sm text-[#758195]" role="status">
                      Ageing data is unavailable.
                    </div>
                  )}
                </div>
              );
            })}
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
