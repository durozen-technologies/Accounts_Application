
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowDownRight,
  ArrowUpRight,
  Building,
  CreditCard,
  ExternalLink,
  FileText,
  PlusCircle,
  Receipt,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react';

import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import { formatDate, formatINR } from '../lib/format';
import api from '../lib/api';
import { useAuthStore } from '../store/auth.store';
import { useFinancialYearStore } from '../store/financial-year.store';

type DashboardSummary = Record<string, number | string>;
type AgeingSummary = Record<string, number | string>;

type DashboardSection =
  | 'summary'
  | 'transactions'
  | 'receivables'
  | 'payables';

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

interface SelectedFinancialYear {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: 'ACTIVE' | 'CLOSED';
}

const allowedDashboardRoles = ['CEO', 'ACCOUNTANT'];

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
  {
    key: 'current',
    label: 'Current',
    color: 'bg-[#edf6f4] text-[#173e48] border border-[#d5e0dd]',
  },
  {
    key: 'days_1_30',
    label: '1-30 days',
    color: 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20',
  },
  {
    key: 'days_31_60',
    label: '31-60 days',
    color: 'bg-[#fff4df] text-[#c18a2a] border border-[#d49422]/20',
  },
  {
    key: 'days_61_90',
    label: '61-90 days',
    color: 'bg-[#fff1d9] text-[#94600f] border border-[#d49422]/30',
  },
  {
    key: 'above_90',
    label: 'Over 90 days',
    color: 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/20',
  },
] as const;

function toISODate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function getFinancialYearRange(
  financialYear: SelectedFinancialYear,
): DateRange {
  return {
    startDate: financialYear.start_date.slice(0, 10),
    endDate: financialYear.end_date.slice(0, 10),
  };
}

function getPresetDateRange(
  preset: Exclude<DateFilterPreset, 'Custom Date Range'>,
  financialYear: SelectedFinancialYear,
  date = new Date(),
): DateRange {
  const today = startOfLocalDay(date);
  const fyRange = getFinancialYearRange(financialYear);

  if (preset === 'This Financial Year') {
    return fyRange;
  }

  let start: Date;
  let end: Date;

  if (preset === 'Today') {
    start = today;
    end = today;
  } else if (preset === 'This Week') {
    const day = today.getDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;

    start = new Date(today);
    start.setDate(today.getDate() + mondayOffset);

    end = new Date(start);
    end.setDate(start.getDate() + 6);
  } else if (preset === 'This Month') {
    start = new Date(today.getFullYear(), today.getMonth(), 1);
    end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  } else {
    start = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    end = new Date(today.getFullYear(), today.getMonth(), 0);
  }

  const startDate = toISODate(start);
  const endDate = toISODate(end);

  // Keep date filters within the selected financial year.
  return {
    startDate: startDate < fyRange.startDate ? fyRange.startDate : startDate,
    endDate: endDate > fyRange.endDate ? fyRange.endDate : endDate,
  };
}

export default function DashboardPage() {
  const router = useRouter();

  // Authentication state
  const user = useAuthStore((state) => state.user);
  const isAuthLoading = useAuthStore((state) => state.isLoading);
  const isAuthChecked = useAuthStore((state) => state.isChecked);
  const checkAuth = useAuthStore((state) => state.checkAuth);

  // Financial Year state
  const selectedFinancialYear = useFinancialYearStore(
    (state) => state.selectedFinancialYear,
  ) as SelectedFinancialYear | null;

  const financialYears = useFinancialYearStore(
    (state) => state.financialYears,
  );

  const isFinancialYearLoading = useFinancialYearStore(
    (state) => state.isLoading,
  );

  const fetchFinancialYears = useFinancialYearStore(
    (state) => state.fetchFinancialYears,
  );

  const selectFinancialYear = useFinancialYearStore(
    (state) => state.selectFinancialYear,
  );

  const [loading, setLoading] = useState<Record<DashboardSection, boolean>>({
    summary: true,
    transactions: true,
    receivables: true,
    payables: true,
  });

  const [errors, setErrors] = useState<
    Record<DashboardSection, string | null>
  >({
    summary: null,
    transactions: null,
    receivables: null,
    payables: null,
  });

  const [summary, setSummary] =
    useState<DashboardSummary>(initialSummary);

interface RecentJournalLine {
  debit?: number | string;
  credit?: number | string;
}

interface RecentJournalTx {
  id: string;
  posting_date: string;
  entry_number: string;
  source_type: string;
  narration?: string | null;
  status: string;
  lines?: RecentJournalLine[];
}

  const [recentTx, setRecentTx] = useState<RecentJournalTx[]>([]);
  const [recAgeing, setRecAgeing] = useState<AgeingSummary>({});
  const [payAgeing, setPayAgeing] = useState<AgeingSummary>({});

  const [selectedFilter, setSelectedFilter] =
    useState<DateFilterPreset>('This Financial Year');

  const [customStartDate, setCustomStartDate] =
    useState(INITIAL_FY_RANGE.startDate);

  const [customEndDate, setCustomEndDate] =
    useState(INITIAL_FY_RANGE.endDate);

  const [customRangeError, setCustomRangeError] =
    useState<string | null>(null);

  const [appliedSummaryRange, setAppliedSummaryRange] =
    useState<DateRange>(INITIAL_FY_RANGE);

  const [appliedSummaryLabel, setAppliedSummaryLabel] =
    useState('This Financial Year');

  const appliedSummaryRangeRef = useRef<DateRange>(INITIAL_FY_RANGE);

  useEffect(() => {
    appliedSummaryRangeRef.current = appliedSummaryRange;
  }, [appliedSummaryRange]);

  // Verify authentication whenever the dashboard loads.
  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  // Allow CEO and Accountant to access the same dashboard.
  useEffect(() => {
    if (!isAuthChecked || isAuthLoading) {
      return;
    }

    if (!user || !allowedDashboardRoles.includes(user.role)) {
      router.replace('/login');
    }
  }, [user, isAuthChecked, isAuthLoading, router]);

  // Load Financial Years and automatically select the active FY.
  useEffect(() => {
    if (
      !isAuthChecked ||
      isAuthLoading ||
      !user ||
      !allowedDashboardRoles.includes(user.role)
    ) {
      return;
    }

    void fetchFinancialYears();
  }, [
    isAuthChecked,
    isAuthLoading,
    user,
    fetchFinancialYears,
  ]);

  // Common API request handler for individual dashboard sections.
  const fetchSection = useCallback(
    async <T,>(
      section: DashboardSection,
      request: () => Promise<{ data: { data: T } }>,
      onSuccess: (data: T) => void,
    ) => {
      setLoading((current) => ({
        ...current,
        [section]: true,
      }));

      setErrors((current) => ({
        ...current,
        [section]: null,
      }));

      try {
        const response = await request();
        onSuccess(response.data.data);
      } catch (error) {
        console.error(`${section} loading failed:`, error);

        setErrors((current) => ({
          ...current,
          [section]: sectionErrorMessages[section],
        }));
      } finally {
        setLoading((current) => ({
          ...current,
          [section]: false,
        }));
      }
    },
    [],
  );

  // Load financial summary for the selected date range and FY.
  const loadSummary = useCallback(
    (range = appliedSummaryRangeRef.current) => {
      if (!selectedFinancialYear) return;

      return fetchSection<DashboardSummary>(
        'summary',
        () =>
          api.get('/dashboard/summary', {
            params: {
              financialYearId: selectedFinancialYear.id,
              startDate: range.startDate,
              endDate: range.endDate,
            },
          }),
        (data) => {
          setSummary({
            ...initialSummary,
            ...(data || {}),
          });
        },
      );
    },
    [fetchSection, selectedFinancialYear],
  );

  // Load recent transactions for the selected FY.
  const loadRecentTransactions = useCallback(() => {
    if (!selectedFinancialYear) return;

    return fetchSection<RecentJournalTx[]>(
      'transactions',
      () =>
        api.get('/dashboard/recent-transactions', {
          params: {
            financialYearId: selectedFinancialYear.id,
          },
        }),
      (data) => setRecentTx(data || []),
    );
  }, [fetchSection, selectedFinancialYear]);

  // Load customer receivables ageing for the selected FY.
  const loadReceivablesAgeing = useCallback(() => {
    if (!selectedFinancialYear) return;

    return fetchSection<AgeingSummary>(
      'receivables',
      () =>
        api.get('/dashboard/receivables-ageing', {
          params: {
            financialYearId: selectedFinancialYear.id,
          },
        }),
      (data) => setRecAgeing(data || {}),
    );
  }, [fetchSection, selectedFinancialYear]);

  // Load vendor payables ageing for the selected FY.
  const loadPayablesAgeing = useCallback(() => {
    if (!selectedFinancialYear) return;

    return fetchSection<AgeingSummary>(
      'payables',
      () =>
        api.get('/dashboard/payables-ageing', {
          params: {
            financialYearId: selectedFinancialYear.id,
          },
        }),
      (data) => setPayAgeing(data || {}),
    );
  }, [fetchSection, selectedFinancialYear]);

  // Refresh all dashboard sections.
  const loadData = useCallback(() => {
    if (!selectedFinancialYear) return;

    void loadSummary();
    void loadRecentTransactions();
    void loadReceivablesAgeing();
    void loadPayablesAgeing();
  }, [
    selectedFinancialYear,
    loadSummary,
    loadRecentTransactions,
    loadReceivablesAgeing,
    loadPayablesAgeing,
  ]);

  // Update summary date filter.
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

      void loadSummary(range);
    },
    [loadSummary],
  );

  const handlePresetFilterSelect = useCallback(
    (preset: Exclude<DateFilterPreset, 'Custom Date Range'>) => {
      if (!selectedFinancialYear) return;

      const range = getPresetDateRange(
        preset,
        selectedFinancialYear,
      );

      applySummaryFilter(preset, range);
    },
    [applySummaryFilter, selectedFinancialYear],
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

    if (selectedFinancialYear) {
      const fyRange = getFinancialYearRange(selectedFinancialYear);

      if (
        customStartDate < fyRange.startDate ||
        customEndDate > fyRange.endDate
      ) {
        setCustomRangeError(
          'Please select dates within the selected financial year.',
        );
        return;
      }
    }

    applySummaryFilter(
      'Custom Date Range',
      {
        startDate: customStartDate,
        endDate: customEndDate,
      },
      'Custom Date Range',
    );
  }, [
    applySummaryFilter,
    customEndDate,
    customStartDate,
    selectedFinancialYear,
  ]);

  // Load dashboard data when authentication and FY are ready.
  // Changing the selected FY automatically reloads all sections.
  useEffect(() => {
    if (
      !isAuthChecked ||
      isAuthLoading ||
      !user ||
      !allowedDashboardRoles.includes(user.role) ||
      !selectedFinancialYear
    ) {
      return;
    }

    const fyRange = getFinancialYearRange(selectedFinancialYear);

    appliedSummaryRangeRef.current = fyRange;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setAppliedSummaryRange(fyRange);
      setAppliedSummaryLabel('This Financial Year');
      setSelectedFilter('This Financial Year');
      setCustomStartDate(fyRange.startDate);
      setCustomEndDate(fyRange.endDate);
      setCustomRangeError(null);

      void fetchSection<DashboardSummary>(
        'summary',
        () =>
          api.get('/dashboard/summary', {
            params: {
              financialYearId: selectedFinancialYear.id,
              startDate: fyRange.startDate,
              endDate: fyRange.endDate,
            },
          }),
        (data) => {
          setSummary({
            ...initialSummary,
            ...(data || {}),
          });
        },
      );

      void loadRecentTransactions();
      void loadReceivablesAgeing();
      void loadPayablesAgeing();
    });
    return () => {
      active = false;
    };
  }, [
    isAuthChecked,
    isAuthLoading,
    user,
    selectedFinancialYear,
    fetchSection,
    loadRecentTransactions,
    loadReceivablesAgeing,
    loadPayablesAgeing,
  ]);

  const secondaryMetrics = [
    {
      label: 'Receivables Due',
      value: summary.receivables,
      icon: ArrowDownRight,
      color: 'text-[#c18a2a] bg-[#fff4df]',
    },
    {
      label: 'Vendor Payables',
      value: summary.payables,
      icon: ArrowUpRight,
      color: 'text-[#d75a67] bg-[#feecef]',
    },
    {
      label: 'Cash in Hand',
      value: summary.cash_balance,
      icon: Building,
      color: 'text-[#173e48] bg-[#edf6f4]',
    },
    {
      label: 'Bank Balance',
      value: summary.bank_balance,
      icon: CreditCard,
      color: 'text-[#2769d7] bg-[#e9f1ff]',
    },
    {
      label: 'Salary Payable',
      value: summary.salary_payable,
      icon: Wallet,
      color: 'text-[#94600f] bg-[#fff4df]',
    },
    ...(user?.role === 'CEO'
      ? [
          {
            label: 'Net GST Position',
            value: summary.net_gst_payable,
            icon: Receipt,
            color: 'text-[#28606a] bg-[#edf6f4]',
          },
        ]
      : []),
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

  // Do not render the dashboard before authentication succeeds.
  if (
    !isAuthChecked ||
    isAuthLoading ||
    !user ||
    !allowedDashboardRoles.includes(user.role)
  ) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8fb]">
        <p className="text-sm text-[#758195]">
          Verifying your session...
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex min-w-0 flex-1 flex-col">
        <Header
          eyebrow="FINANCIAL CONTROL CENTER"
          title="Financial Overview"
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
                    {appliedSummaryLabel} (
                    {formatDate(appliedSummaryRange.startDate)} -{' '}
                    {formatDate(appliedSummaryRange.endDate)})
                  </span>
                </div>

                {/* Financial Year Dropdown */}
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <label
                    htmlFor="dashboard-financial-year"
                    className="text-xs font-semibold text-[#758195]"
                  >
                    Financial Year:
                  </label>

                  <select
                    id="dashboard-financial-year"
                    value={selectedFinancialYear?.id || ''}
                    onChange={(event) => {
                      selectFinancialYear(event.target.value);
                    }}
                    disabled={
                      isFinancialYearLoading ||
                      financialYears.length === 0
                    }
                    className="min-w-[150px] rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs font-bold text-[#173e48] outline-none transition-colors focus:border-[#173e48] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {financialYears.length === 0 && (
                      <option value="">
                        {isFinancialYearLoading
                          ? 'Loading...'
                          : 'No Financial Years'}
                      </option>
                    )}

                    {financialYears.map((fy) => (
                      <option key={fy.id} value={fy.id}>
                        {fy.name}{' '}
                        {fy.status === 'ACTIVE'
                          ? '(Active)'
                          : '(Closed)'}
                      </option>
                    ))}
                  </select>

                  {selectedFinancialYear && (
                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                        selectedFinancialYear.status === 'ACTIVE'
                          ? 'border border-[#1b9e76]/20 bg-[#edf6f4] text-[#1b9e76]'
                          : 'border border-[#e8edf3] bg-[#f6f8fb] text-[#758195]'
                      }`}
                    >
                      {selectedFinancialYear.status}
                    </span>
                  )}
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
                      disabled={!selectedFinancialYear}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        selectedFilter === period
                          ? 'bg-[#173e48] text-white shadow-xs'
                          : 'border border-[#e8edf3] bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                      }`}
                    >
                      {period}
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={loadData}
                    title="Refresh metrics"
                    disabled={isLoading || !selectedFinancialYear}
                    className="rounded-lg border border-[#e8edf3] p-1.5 text-[#758195] transition-colors hover:bg-[#f6f8fb] hover:text-[#17223a] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${
                        isLoading ? 'animate-spin' : ''
                      }`}
                    />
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
                          onChange={(event) => {
                            setCustomStartDate(event.target.value);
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
                          onChange={(event) => {
                            setCustomEndDate(event.target.value);
                            setCustomRangeError(null);
                          }}
                          className="rounded-md border border-[#e8edf3] bg-white px-3 py-2 text-sm font-normal text-[#17223a]"
                        />
                      </label>
                    </div>

                    {customRangeError && (
                      <p
                        className="text-xs font-medium text-[#d75a67]"
                        role="alert"
                      >
                        {customRangeError}
                      </p>
                    )}

                    <div className="flex items-center justify-end">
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

          {/* Revenue & Financial Summary */}
          <section
            aria-label="Financial summary"
            className="grid grid-cols-1 overflow-hidden rounded-xl border border-[#42636b] bg-[#173e48] text-white shadow-sm sm:grid-cols-2 lg:grid-cols-4"
          >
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

            <div className="border-b border-[#42636b] p-4 sm:border-r sm:border-b-0 sm:p-5">
              <span className="block text-[11px] font-medium text-[#bfd1d1]">
                Total Revenue
              </span>

              <strong className="mt-1 block text-2xl font-bold text-white">
                {formatINR(summary.total_revenue)}
              </strong>

              <small className="mt-0.5 block text-[11px] text-[#8faab0]">
                Revenue for selected period
              </small>
            </div>

            <div className="border-b border-[#42636b] p-4 sm:border-r sm:border-b-0 sm:p-5">
              <span className="block text-[11px] font-medium text-[#bfd1d1]">
                Total Expenses
              </span>

              <strong className="mt-1 block text-2xl font-bold text-white">
                {formatINR(summary.total_expenses)}
              </strong>

              <small className="mt-0.5 block text-[11px] text-[#8faab0]">
                Operating & Admin
              </small>
            </div>

            <div className="border-b border-[#42636b] p-4 sm:border-r sm:border-b-0 sm:p-5">
              <span className="block text-[11px] font-medium text-[#bfd1d1]">
                Net Profit / Loss
              </span>

              <strong
                className={`mt-1 block text-2xl font-bold ${
                  Number(summary.net_profit) >= 0
                    ? 'text-[#85e3c8]'
                    : 'text-[#fca5a5]'
                }`}
              >
                {formatINR(summary.net_profit)}
              </strong>

              <small className="mt-0.5 block text-[11px] text-[#8faab0]">
                Bottom line profit
              </small>
            </div>

            <div className="p-4 sm:p-5">
              <span className="block text-[11px] font-medium text-[#bfd1d1]">
                Available Funds
              </span>

              <strong className="mt-1 block text-2xl font-bold text-white">
                {formatINR(summary.available_funds)}
              </strong>

              <small className="mt-0.5 block text-[11px] text-[#8faab0]">
                Current Cash + Bank balances
              </small>
            </div>
          </section>

          {/* Secondary KPI Cards */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {secondaryMetrics.map(
              ({ label, value, icon: Icon, color }) => (
                <div
                  key={label}
                  className="flex items-center justify-between rounded-xl border border-[#e8edf3] bg-white p-4 shadow-[0_1px_2px_rgba(220,225,232,0.35)]"
                >
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#8993a5]">
                      {label}
                    </div>

                    <div className="mt-1 text-lg font-bold text-[#17223a]">
                      {formatINR(value)}
                    </div>
                  </div>

                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-lg ${color}`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
              ),
            )}
          </section>

          {/* Quick Action Navigation */}
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Link
              href="/invoices/new"
              className="flex items-center gap-2 rounded-lg bg-[#173e48] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#214e58]"
            >
              <PlusCircle className="h-4 w-4 text-[#d5ad78]" />
              Create Invoice
            </Link>

            <Link
              href="/receivables"
              className="flex items-center gap-2 rounded-lg bg-[#28606a] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#2a606b]"
            >
              <ArrowDownRight className="h-4 w-4 text-[#85e3c8]" />
              Record Receipt
            </Link>

            <Link
              href="/vendor-bills"
              className="flex items-center gap-2 rounded-lg bg-[#173e48] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#214e58]"
            >
              <FileText className="h-4 w-4 text-[#d5ad78]" />
              Add Vendor Bill
            </Link>

            <Link
              href="/expenses"
              className="flex items-center gap-2 rounded-lg bg-[#28606a] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#2a606b]"
            >
              <Receipt className="h-4 w-4 text-[#fff4df]" />
              Add Expense
            </Link>

            <Link
              href="/payroll"
              className="flex items-center gap-2 rounded-lg bg-[#214e58] p-3 text-xs font-semibold text-white transition-colors hover:bg-[#173e48]"
            >
              <Users className="h-4 w-4 text-[#c8d8d8]" />
              Run Payroll
            </Link>
          </section>

          {/* Ageing Summary Cards */}
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {ageingCards.map(
              ({
                title,
                href,
                values,
                loading: isSectionLoading,
                error,
                retry,
              }) => (
                <div
                  key={title}
                  className="rounded-xl border border-[#e8edf3] bg-white p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)]"
                >
                  <div className="mb-4 flex items-center justify-between border-b border-[#e8edf3] pb-3">
                    <h2 className="text-sm font-bold text-[#17223a]">
                      {title}
                    </h2>

                    <Link
                      href={href}
                      className="flex items-center gap-1 text-xs font-semibold text-[#2769d7] hover:text-[#1d4ed8]"
                    >
                      View all
                      <ExternalLink className="h-3 w-3" />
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
                      <div
                        key={key}
                        className={`rounded-lg p-2.5 text-center ${color}`}
                      >
                        <div className="text-[10px] font-bold">
                          {label}
                        </div>

                        <div className="mt-1 text-xs font-bold">
                          {formatINR(values[key] || 0)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ),
            )}
          </section>

          {/* Recent Journal Transactions */}
          <section className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
            <div className="flex items-center justify-between border-b border-[#e8edf3] p-5">
              <div>
                <h2 className="text-sm font-bold text-[#17223a]">
                  Recent Journal Transactions
                </h2>

                <p className="text-xs text-[#758195]">
                  Latest posted double-entry records for selected FY
                </p>
              </div>

              <Link
                href="/accounting"
                className="flex items-center gap-1 text-xs font-semibold text-[#2769d7] hover:text-[#1d4ed8]"
              >
                General ledger
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>

            {recentTx.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#758195]">
                {loading.transactions ? (
                  <div
                    className="flex items-center justify-center gap-2"
                    role="status"
                  >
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
                  'No transactions recorded for this financial year.'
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
                    <thead className="border-b border-[#e8edf3] bg-[#f6f8fb] text-[11px] font-semibold uppercase tracking-wider text-[#8993a5]">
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
                          (sum: number, line: RecentJournalLine) =>
                            sum + Number(line.debit || 0),
                          0,
                        );

                        const totalCredit = (tx.lines || []).reduce(
                          (sum: number, line: RecentJournalLine) =>
                            sum + Number(line.credit || 0),
                          0,
                        );

                        return (
                          <tr
                            key={tx.id}
                            className="transition-colors hover:bg-[#edf6f4]/40"
                          >
                            <td className="whitespace-nowrap px-4 py-3 text-[#758195]">
                              {formatDate(tx.posting_date)}
                            </td>

                            <td className="px-4 py-3 font-mono font-bold text-[#173e48]">
                              {tx.entry_number}
                            </td>

                            <td className="px-4 py-3 font-medium text-[#17223a]">
                              {tx.source_type}
                            </td>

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
                                    ? 'border border-[#1b9e76]/20 bg-[#edf6f4] text-[#1b9e76]'
                                    : 'border border-[#e8edf3] bg-[#f6f8fb] text-[#758195]'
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
