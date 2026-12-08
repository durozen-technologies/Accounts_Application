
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
  | 'days_1_30'
  | 'days_31_60'
  | 'days_61_90'
  | 'above_90';
type AgeingBuckets = Record<AgeingBucketKey, number>;
type AgeingSummary = Record<string, number | string>;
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
type ExpenseCategoryItem = {
  category_id: string | null;
  category_name: string;
  amount: number;
};
type CashFlowTrendItem = {
  period: string;
  label: string;
  month: string;
  cash_inflow: number;
  cash_outflow: number;
  bank_inflow: number;
  bank_outflow: number;
  cash_equivalent_inflow: number;
  cash_equivalent_outflow: number;
};
type DashboardSection =
  | 'summary'
  | 'transactions'
  | 'receivables'
  | 'payables'
  | 'commitments'
  | 'trend'
  | 'expenseCategories'
  | 'cashFlow';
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
  commitments: 'Vendor payment commitments could not be loaded. Please try again.',
  trend: 'Income and expense trend could not be loaded. Please try again.',
  expenseCategories: 'Expense categories could not be loaded. Please try again.',
  cashFlow: 'Cash and bank movement could not be loaded. Please try again.',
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
  startDate: '',
  endDate: '',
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

  // Clip preset periods to the selected financial year.
  return {
    startDate: startDate < fyRange.startDate ? fyRange.startDate : startDate,
    endDate: endDate > fyRange.endDate ? fyRange.endDate : endDate,
  };
}

function isFiniteAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isAgeingBuckets(value: unknown): value is AgeingBuckets {
  if (typeof value !== 'object' || value === null) return false;
  const amounts = value as Record<string, unknown>;
  return ageingBuckets.every(({ key }) =>
    isFiniteAmount(amounts[key] ?? amounts[key.replaceAll('_', '')]),
  );
}

function isReceivablesAgeingSummary(value: unknown): value is ReceivablesAgeingSummary {
  if (!isAgeingBuckets(value)) return false;
  const summary = value as Record<string, unknown>;
  return isFiniteAmount(summary.total_outstanding ?? summary.total);
}

function isPayablesAgeingSummary(value: unknown): value is PayablesAgeingSummary {
  if (!isAgeingBuckets(value)) return false;
  const summary = value as Record<string, unknown>;
  return isFiniteAmount(summary.total_payable ?? summary.total);
}

function isDashboardSummary(value: unknown): value is DashboardSummary {
  if (typeof value !== 'object' || value === null) return false;
  const summary = value as Record<string, unknown>;
  return [
    'total_revenue',
    'total_expenses',
    'net_profit',
    'available_funds',
    'receivables',
    'payables',
    'cash_balance',
    'bank_balance',
    'salary_payable',
    'net_gst_payable',
  ].every((key) => isFiniteAmount(summary[key]));
}

function normalizeAgeingBuckets(value: unknown): AgeingBuckets | null {
  if (!isAgeingBuckets(value) || typeof value !== 'object' || value === null) {
    return null;
  }
  const amounts = value as Record<string, unknown>;
  return Object.fromEntries(
    ageingBuckets.map(({ key }) => [
      key,
      amounts[key] ?? amounts[key.replaceAll('_', '')],
    ]),
  ) as AgeingBuckets;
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

function isExpenseCategoryItem(item: unknown): item is ExpenseCategoryItem {
  if (typeof item !== 'object' || item === null) return false;
  const category = item as Record<string, unknown>;
  return (
    (typeof category.category_id === 'string' || category.category_id === null) &&
    typeof category.category_name === 'string' &&
    isFiniteAmount(category.amount)
  );
}

function isCashFlowTrendItem(item: unknown): item is CashFlowTrendItem {
  if (typeof item !== 'object' || item === null) return false;
  const row = item as Record<string, unknown>;
  return (
    typeof row.period === 'string' &&
    typeof row.label === 'string' &&
    typeof row.month === 'string' &&
    [
      'cash_inflow',
      'cash_outflow',
      'bank_inflow',
      'bank_outflow',
      'cash_equivalent_inflow',
      'cash_equivalent_outflow',
    ].every((key) => isFiniteAmount(row[key]))
  );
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
    commitments: true,
    trend: true,
    expenseCategories: true,
    cashFlow: true,
  });

  const [errors, setErrors] = useState<
    Record<DashboardSection, string | null>
  >({
    summary: null,
    transactions: null,
    receivables: null,
    payables: null,
    commitments: null,
    trend: null,
    expenseCategories: null,
    cashFlow: null,
  });
  const sectionRequestIds = useRef<Record<DashboardSection, number>>({
    summary: 0,
    transactions: 0,
    receivables: 0,
    payables: 0,
    commitments: 0,
    trend: 0,
    expenseCategories: 0,
    cashFlow: 0,
  });
  const [summary, setSummary] = useState<DashboardSummary>(initialSummary);
  const [recentTx, setRecentTx] = useState<RecentJournalTx[]>([]);
  const [recAgeing, setRecAgeing] =
    useState<ReceivablesAgeingSummary | null>(null);
  const [payAgeing, setPayAgeing] =
    useState<PayablesAgeingSummary | null>(null);
  const [vendorCommitments, setVendorCommitments] = useState<VendorPaymentCommitment[]>([]);
  const [incomeExpenseTrend, setIncomeExpenseTrend] = useState<IncomeExpenseTrendItem[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategoryItem[]>([]);
  const [cashFlowTrend, setCashFlowTrend] = useState<CashFlowTrendItem[]>([]);
  const trendGenRef = useRef(0);
  const [selectedFilter, setSelectedFilter] = useState<DateFilterPreset>('This Financial Year');
  const [customStartDate, setCustomStartDate] = useState(INITIAL_FY_RANGE.startDate);
  const [customEndDate, setCustomEndDate] = useState(INITIAL_FY_RANGE.endDate);
  const [customRangeError, setCustomRangeError] = useState<string | null>(null);
  const [appliedSummaryRange, setAppliedSummaryRange] = useState<DateRange>(INITIAL_FY_RANGE);
  const [appliedSummaryLabel, setAppliedSummaryLabel] = useState('This Financial Year');
  const appliedSummaryRangeRef = useRef<DateRange>(INITIAL_FY_RANGE);
  const summaryRequestIdRef = useRef(0);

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
      const requestId = ++sectionRequestIds.current[section];
      setLoading((current) => ({ ...current, [section]: true }));
      setErrors((current) => ({ ...current, [section]: null }));

      try {
        const response = await request();
        if (requestId !== sectionRequestIds.current[section]) return;
        onSuccess(response.data.data);
      } catch (error) {
        if (requestId !== sectionRequestIds.current[section]) return;
        console.error(`${section} loading failed:`, error);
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

  // Load financial summary for the selected date range and FY.
  const loadSummary = useCallback(
    (range = appliedSummaryRangeRef.current) => {
      if (!selectedFinancialYear) return;

      const requestId = ++summaryRequestIdRef.current;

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
          if (requestId !== summaryRequestIdRef.current) return;

          if (!isDashboardSummary(data)) {
            throw new Error('Invalid financial summary response');
          }
          setSummary(data);
        },
      );
    },
    [fetchSection, selectedFinancialYear],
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
          {
            params: {
              startDate: range.startDate,
              endDate: range.endDate,
              financialYearId: selectedFinancialYear?.id,
            },
          },
        );
        if (gen !== trendGenRef.current) return; // superseded — discard
        const raw: unknown = response.data.data;
        if (!Array.isArray(raw) || !raw.every(isTrendItem)) {
          throw new Error('Invalid income and expense trend response');
        }
        setIncomeExpenseTrend(raw);
      } catch (error) {
        if (gen !== trendGenRef.current) return; // superseded — discard
        console.error('trend loading failed:', error);
        setErrors((prev) => ({ ...prev, trend: sectionErrorMessages.trend }));
      } finally {
        // Only clear the loading flag if no newer request has started. If a
        // newer request is already in flight we leave loading=true for it.
        if (gen === trendGenRef.current) {
          setLoading((prev) => ({ ...prev, trend: false }));
        }
      }
    },
    [selectedFinancialYear],
  );

  const loadExpenseCategories = useCallback(
    (range: DateRange = appliedSummaryRangeRef.current) => {
      if (!selectedFinancialYear) return;

      return fetchSection<unknown>(
        'expenseCategories',
        () =>
          api.get('/dashboard/expense-categories', {
            params: {
              startDate: range.startDate,
              endDate: range.endDate,
              financialYearId: selectedFinancialYear.id,
            },
          }),
        (data) => {
          if (!Array.isArray(data) || !data.every(isExpenseCategoryItem)) {
            throw new Error('Invalid expense category response');
          }
          setExpenseCategories(data);
        },
      );
    },
    [fetchSection, selectedFinancialYear],
  );

  const loadCashFlowTrend = useCallback(
    (range: DateRange = appliedSummaryRangeRef.current) => {
      if (!selectedFinancialYear) return;

      return fetchSection<unknown>(
        'cashFlow',
        () =>
          api.get('/dashboard/cash-flow', {
            params: {
              startDate: range.startDate,
              endDate: range.endDate,
              financialYearId: selectedFinancialYear.id,
            },
          }),
        (data) => {
          if (!Array.isArray(data) || !data.every(isCashFlowTrendItem)) {
            throw new Error('Invalid cash flow response');
          }
          setCashFlowTrend(data);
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
          params: { financialYearId: selectedFinancialYear.id },
        }),
      (data) => {
        if (!Array.isArray(data)) {
          throw new Error('Invalid recent transactions response');
        }
        setRecentTx(data);
      },
    );
  }, [fetchSection, selectedFinancialYear]);

  // Load customer receivables ageing for the selected FY.
  const loadReceivablesAgeing = useCallback((range: DateRange = appliedSummaryRangeRef.current) => {
    if (!selectedFinancialYear) return;

    return fetchSection<unknown>(
      'receivables',
      () =>
        api.get('/dashboard/receivables-ageing', {
          params: {
            financialYearId: selectedFinancialYear.id,
            endDate: range.endDate,
          },
        }),
      (data) => {
        if (!isReceivablesAgeingSummary(data)) {
          throw new Error('Invalid receivables ageing response');
        }
        const amounts = normalizeAgeingBuckets(data);
        const report = data as Record<string, unknown>;
        if (!amounts) {
          throw new Error('Invalid receivables ageing buckets');
        }
        setRecAgeing({
          ...amounts,
          total_outstanding: Number(
            report.total_outstanding ?? report.total,
          ),
        });
      },
    );
  }, [fetchSection, selectedFinancialYear]);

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

  // Load vendor payables ageing for the selected FY.
  const loadPayablesAgeing = useCallback((range: DateRange = appliedSummaryRangeRef.current) => {
    if (!selectedFinancialYear) return;

    return fetchSection<AgeingSummary>(
      'payables',
      () =>
        api.get('/dashboard/payables-ageing', {
          params: {
            financialYearId: selectedFinancialYear.id,
            endDate: range.endDate,
          },
        }),
      (data) => {
        if (!isPayablesAgeingSummary(data)) {
          throw new Error('Invalid payables ageing response');
        }
        const amounts = normalizeAgeingBuckets(data);
        const report = data as Record<string, unknown>;
        if (!amounts) {
          throw new Error('Invalid payables ageing buckets');
        }
        setPayAgeing({
          ...amounts,
          total_payable: Number(report.total_payable ?? report.total),
        });
      },
    );
  }, [fetchSection, selectedFinancialYear]);

  // Refresh all dashboard sections.
  const loadData = useCallback(() => {
    if (!selectedFinancialYear) return;

    const range = appliedSummaryRangeRef.current;
    void loadSummary();
    void loadIncomeExpenseTrend(range);
    void loadExpenseCategories(range);
    void loadCashFlowTrend(range);
    void loadRecentTransactions();
    void loadReceivablesAgeing(range);
    void loadPayablesAgeing(range);
    void loadVendorPaymentCommitments();
  }, [
    selectedFinancialYear,
    loadSummary,
    loadIncomeExpenseTrend,
    loadExpenseCategories,
    loadCashFlowTrend,
    loadRecentTransactions,
    loadReceivablesAgeing,
    loadPayablesAgeing,
    loadVendorPaymentCommitments,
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
      void loadIncomeExpenseTrend(range);
      void loadExpenseCategories(range);
      void loadCashFlowTrend(range);
      void loadReceivablesAgeing(range);
      void loadPayablesAgeing(range);
    },
    [
      loadCashFlowTrend,
      loadExpenseCategories,
      loadIncomeExpenseTrend,
      loadPayablesAgeing,
      loadReceivablesAgeing,
      loadSummary,
    ],
  );

  const handlePresetFilterSelect = useCallback(
    (preset: Exclude<DateFilterPreset, 'Custom Date Range'>) => {
      if (!selectedFinancialYear) return;

      const range = getPresetDateRange(
        preset,
        selectedFinancialYear,
      );

      setCustomRangeError(null);
      if (range.startDate > range.endDate) {
        setSelectedFilter(preset);
        setCustomRangeError(
          `${preset} has no dates within the selected financial year.`,
        );
        return;
      }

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
      !allowedDashboardRoles.includes(user.role)
    ) {
      return;
    }

    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadVendorPaymentCommitments();
      if (!selectedFinancialYear) return;

      const fyRange = getFinancialYearRange(selectedFinancialYear);
      appliedSummaryRangeRef.current = fyRange;
      setAppliedSummaryRange(fyRange);
      setAppliedSummaryLabel('This Financial Year');
      setSelectedFilter('This Financial Year');
      setCustomStartDate(fyRange.startDate);
      setCustomEndDate(fyRange.endDate);
      setCustomRangeError(null);

      void loadSummary(fyRange);
      void loadIncomeExpenseTrend(fyRange);
      void loadExpenseCategories(fyRange);
      void loadCashFlowTrend(fyRange);
      void loadRecentTransactions();
      void loadReceivablesAgeing(fyRange);
      void loadPayablesAgeing(fyRange);
    });
    return () => {
      active = false;
    };
  }, [
    isAuthChecked,
    isAuthLoading,
    user,
    selectedFinancialYear,
    loadSummary,
    loadIncomeExpenseTrend,
    loadExpenseCategories,
    loadCashFlowTrend,
    loadRecentTransactions,
    loadReceivablesAgeing,
    loadPayablesAgeing,
    loadVendorPaymentCommitments,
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
    {
      label: 'Net GST Position',
      value: summary.net_gst_payable,
      icon: Receipt,
      color: 'text-[#28606a] bg-[#edf6f4]',
    },
  ];

  const isSectionLoading = (section: DashboardSection) =>
    loading[section] &&
    (section === 'commitments' || Boolean(selectedFinancialYear));

  const ageingCards = [
    {
      title: 'Customer Receivables Ageing',
      href: '/receivables',
      values: recAgeing,
      total: recAgeing?.total_outstanding ?? null,
      totalLabel: 'Total outstanding',
      barColor: '#1b9e76',
      loading: isSectionLoading('receivables'),
      error: errors.receivables,
      sectionKey: 'receivables' as const,
    },
    {
      title: 'Vendor Payables Ageing',
      href: '/payables',
      values: payAgeing,
      total: payAgeing?.total_payable ?? null,
      totalLabel: 'Total payable',
      barColor: '#d75a67',
      loading: isSectionLoading('payables'),
      error: errors.payables,
      sectionKey: 'payables' as const,
    },
  ];

  const hasIncomeExpenseActivity = incomeExpenseTrend.some(
    (item) => item.revenue !== 0 || item.expenses !== 0,
  );
  const cashFlowActivityKeys = [
    'cash_inflow',
    'cash_outflow',
    'bank_inflow',
    'bank_outflow',
    'cash_equivalent_inflow',
    'cash_equivalent_outflow',
  ] as const;
  const hasCashFlowActivity = cashFlowTrend.some((item) =>
    cashFlowActivityKeys.some((key) => item[key] !== 0),
  );

  const isLoading =
    Boolean(selectedFinancialYear) && Object.values(loading).some(Boolean);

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
                      summaryRequestIdRef.current += 1;
                      setSummary(initialSummary);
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

                  {!selectedFinancialYear &&
                    !isFinancialYearLoading && (
                      <p className="text-xs text-[#a63b48]" role="status">
                        No financial year is configured; Dashboard reports are unavailable.
                      </p>
                    )}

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
                <div className="mt-1 text-[11px] text-[#758195]">
                  Revenue, expenses, profit/loss and GST use this period.
                  Receivables, payables and salary payable are as of period end;
                  cash and bank balances are current snapshots.
                  </div>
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
                        disabled={isSectionLoading('summary')}
                        className="rounded-md bg-[#173e48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#214e58] disabled:opacity-60"
                      >
                        Apply custom range
                      </button>
                    </div>
                  </div>
                )}
                {customRangeError && selectedFilter !== 'Custom Date Range' && (
                  <p className="text-xs font-medium text-[#d75a67]" role="alert">
                    {customRangeError}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Revenue & Financial Summary */}
          <section
            aria-label="Financial summary"
            className="grid grid-cols-1 overflow-hidden rounded-xl border border-[#42636b] bg-[#173e48] text-white shadow-sm sm:grid-cols-2 lg:grid-cols-4"
          >
            {isSectionLoading('summary') && (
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
                  disabled={isSectionLoading('summary')}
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
                {isSectionLoading('summary') || errors.summary
                  ? '—'
                  : formatINR(summary.total_revenue)}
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
                {isSectionLoading('summary') || errors.summary
                  ? '—'
                  : formatINR(summary.total_expenses)}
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
                {isSectionLoading('summary') || errors.summary
                  ? '—'
                  : formatINR(summary.net_profit)}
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
                {isSectionLoading('summary') || errors.summary
                  ? '—'
                  : formatINR(summary.available_funds)}
              </strong>

              <small className="mt-0.5 block text-[11px] text-[#8faab0]">
                Current Cash + Bank + Cash Equivalent balances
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
                      {isSectionLoading('summary') || errors.summary
                        ? '—'
                        : formatINR(value)}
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
            {isSectionLoading('trend') && (
              <div className="flex h-64 items-center justify-center gap-2 text-xs text-[#758195]" role="status">
                <RefreshCw className="h-4 w-4 animate-spin" />
                Loading income and expense trend...
              </div>
            )}
            {!isSectionLoading('trend') && errors.trend && (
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
            {!isSectionLoading('trend') && !errors.trend && !hasIncomeExpenseActivity && (
              <div className="flex h-64 items-center justify-center text-sm text-[#758195]">
                No income or expense activity for this period.
              </div>
            )}
            {!isSectionLoading('trend') && !errors.trend && hasIncomeExpenseActivity && (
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

          {/* Expense Category and Cash/Bank Movement Charts */}
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="rounded-xl border border-[#e8edf3] bg-white p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
              <div className="mb-4 border-b border-[#e8edf3] pb-3">
                <h2 className="text-sm font-bold text-[#17223a]">
                  Expense Category Distribution
                </h2>
                <p className="mt-1 text-xs text-[#758195]">
                  Posted expenses for the selected range
                </p>
              </div>
              {isSectionLoading('expenseCategories') && (
                <div className="flex h-64 items-center justify-center gap-2 text-xs text-[#758195]" role="status">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  Loading expense categories...
                </div>
              )}
              {!isSectionLoading('expenseCategories') && errors.expenseCategories && (
                <div className="flex h-64 flex-col items-center justify-center gap-3 text-center">
                  <p className="text-xs text-[#a63b48]" role="alert">
                    {errors.expenseCategories}
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadExpenseCategories()}
                    disabled={isSectionLoading('expenseCategories')}
                    className="rounded-md border border-[#d75a67]/30 px-3 py-1.5 text-xs font-semibold text-[#a63b48] hover:bg-[#feecef] disabled:opacity-60"
                  >
                    Retry categories
                  </button>
                </div>
              )}
              {!isSectionLoading('expenseCategories') &&
                !errors.expenseCategories &&
                expenseCategories.length === 0 && (
                  <div className="flex h-64 items-center justify-center text-sm text-[#758195]" role="status">
                    No posted expense activity for this period.
                  </div>
                )}
              {!isSectionLoading('expenseCategories') &&
                !errors.expenseCategories &&
                expenseCategories.length > 0 && (
                  <div
                    className="h-72 w-full"
                    role="img"
                    aria-label="Posted expenses by category, amounts in INR"
                  >
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={expenseCategories}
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
                          dataKey="category_name"
                          width={112}
                          interval={0}
                          tick={{ fill: '#758195', fontSize: 10 }}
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
                          name="Expense"
                          fill="#d75a67"
                          radius={[0, 4, 4, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
            </div>

            <div className="rounded-xl border border-[#e8edf3] bg-white p-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
              <div className="mb-4 border-b border-[#e8edf3] pb-3">
                <h2 className="text-sm font-bold text-[#17223a]">
                  Cash and Bank Movement
                </h2>
                <p className="mt-1 text-xs text-[#758195]">
                  Posted ledger inflows and outflows for the selected range
                </p>
              </div>
              {isSectionLoading('cashFlow') && (
                <div className="flex h-64 items-center justify-center gap-2 text-xs text-[#758195]" role="status">
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  Loading cash and bank movement...
                </div>
              )}
              {!isSectionLoading('cashFlow') && errors.cashFlow && (
                <div className="flex h-64 flex-col items-center justify-center gap-3 text-center">
                  <p className="text-xs text-[#a63b48]" role="alert">{errors.cashFlow}</p>
                  <button
                    type="button"
                    onClick={() => void loadCashFlowTrend()}
                    disabled={isSectionLoading('cashFlow')}
                    className="rounded-md border border-[#d75a67]/30 px-3 py-1.5 text-xs font-semibold text-[#a63b48] hover:bg-[#feecef] disabled:opacity-60"
                  >
                    Retry cash flow
                  </button>
                </div>
              )}
              {!isSectionLoading('cashFlow') && !errors.cashFlow && !hasCashFlowActivity && (
                <div className="flex h-64 items-center justify-center text-sm text-[#758195]" role="status">
                  No cash or bank movement for this period.
                </div>
              )}
              {!isSectionLoading('cashFlow') && !errors.cashFlow && hasCashFlowActivity && (
                <div
                  className="h-72 w-full"
                  role="img"
                  aria-label="Cash, bank and cash-equivalent inflows and outflows, amounts in INR"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={cashFlowTrend}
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
                        tick={{ fill: '#758195', fontSize: 10 }}
                        width={82}
                      />
                      <Tooltip
                        labelFormatter={(label) => String(label)}
                        formatter={(value) =>
                          typeof value === 'number' || typeof value === 'string'
                            ? formatINR(value)
                            : ''
                        }
                      />
                      <Legend />
                      <Bar dataKey="cash_inflow" name="Cash inflow" fill="#1b9e76" />
                      <Bar dataKey="cash_outflow" name="Cash outflow" fill="#d75a67" />
                      <Bar dataKey="bank_inflow" name="Bank inflow" fill="#2769d7" />
                      <Bar dataKey="bank_outflow" name="Bank outflow" fill="#94600f" />
                      <Bar dataKey="cash_equivalent_inflow" name="Cash equivalent inflow" fill="#28606a" />
                      <Bar dataKey="cash_equivalent_outflow" name="Cash equivalent outflow" fill="#c18a2a" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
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
            {isSectionLoading('commitments') && (
              <div className="flex items-center gap-2 p-5 text-xs text-[#758195]" role="status">
                <RefreshCw className="h-4 w-4 animate-spin" />
                Loading current vendor commitments...
              </div>
            )}
            {!isSectionLoading('commitments') && errors.commitments && (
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
            {!isSectionLoading('commitments') && !errors.commitments && vendorCommitments.length === 0 && (
              <div className="p-8 text-center text-sm text-[#758195]" role="status">
                No outstanding vendor payment commitments.
              </div>
            )}
            {!isSectionLoading('commitments') && !errors.commitments && vendorCommitments.length > 0 && (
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
              sectionKey,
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
                    <div>
                      <h2 className="text-sm font-bold text-[#17223a]">{title}</h2>
                      <p className="mt-1 text-xs text-[#758195]">
                        As of {formatDate(appliedSummaryRange.endDate)}
                      </p>
                    </div>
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
                        onClick={() =>
                          void (sectionKey === 'receivables'
                            ? loadReceivablesAgeing()
                            : loadPayablesAgeing())
                        }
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
                      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                        {ageingBuckets.map(({ key, label, color }) => (
                          <div
                            key={key}
                            className={`rounded-lg p-2.5 text-center ${color}`}
                          >
                            <div className="text-[10px] font-bold">{label}</div>
                            <div className="mt-1 text-xs font-bold">
                              {formatINR(values[key])}
                            </div>
                          </div>
                        ))}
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
                {isSectionLoading('transactions') ? (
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
                      disabled={isSectionLoading('transactions')}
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
                      disabled={isSectionLoading('transactions')}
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
