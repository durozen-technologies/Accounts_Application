'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR } from '../../lib/format';
import api from '../../lib/api';
import { Download, FileSpreadsheet, Printer, CheckCircle2, RefreshCw } from 'lucide-react';
import { exportReportExcel } from '../../lib/exportExcel';
import { useAuthStore } from '../../store/auth.store';

type ReportTab =
  | 'PNL'
  | 'BALANCE_SHEET'
  | 'CASH_FLOW'
  | 'TRIAL_BALANCE'
  | 'CUSTOMER_LEDGER'
  | 'VENDOR_LEDGER'
  | 'RECEIVABLES_AGEING'
  | 'PAYABLES_AGEING'
  | 'PAYROLL_REPORT'
  | 'EXPENSE_REPORT'
  | 'GST_REPORT'
  | 'CASH_BOOK'
  | 'BANK_BOOK'
  | 'SALES_REGISTER'
  | 'PURCHASE_REGISTER';

const reportLabels: Record<ReportTab, string> = {
  PNL: 'Profit & Loss',
  BALANCE_SHEET: 'Balance Sheet',
  CASH_FLOW: 'Cash Flow',
  TRIAL_BALANCE: 'Trial Balance',
  CUSTOMER_LEDGER: 'Customer Ledger',
  VENDOR_LEDGER: 'Vendor Ledger',
  RECEIVABLES_AGEING: 'Receivables Ageing',
  PAYABLES_AGEING: 'Payables Ageing',
  PAYROLL_REPORT: 'Payroll Report',
  EXPENSE_REPORT: 'Expense Report',
  GST_REPORT: 'GST Report',
  CASH_BOOK: 'Cash Book',
  BANK_BOOK: 'Bank Book',
  SALES_REGISTER: 'Sales Register',
  PURCHASE_REGISTER: 'Purchase Register',
};

const reportErrorMessages: Record<ReportTab, string> = {
  PNL: 'Profit & Loss report could not be loaded. Please try again.',
  BALANCE_SHEET: 'Balance Sheet report could not be loaded. Please try again.',
  CASH_FLOW: 'Cash Flow report could not be loaded. Please try again.',
  TRIAL_BALANCE: 'Trial Balance could not be loaded. Please try again.',
  CUSTOMER_LEDGER: 'Customer Ledger could not be loaded. Please try again.',
  VENDOR_LEDGER: 'Vendor Ledger is not available.',
  RECEIVABLES_AGEING: 'Receivables Ageing report could not be loaded. Please try again.',
  PAYABLES_AGEING: 'Payables Ageing report could not be loaded. Please try again.',
  PAYROLL_REPORT: 'Payroll Report is not available.',
  EXPENSE_REPORT: 'Expense Report could not be loaded. Please try again.',
  GST_REPORT: 'GST Report could not be loaded. Please try again.',
  CASH_BOOK: 'Cash Book could not be loaded. Please try again.',
  BANK_BOOK: 'Bank Book could not be loaded. Please try again.',
  SALES_REGISTER: 'Sales Register could not be loaded. Please try again.',
  PURCHASE_REGISTER: 'Purchase Register could not be loaded. Please try again.',
};

const blockedReportMessages: Partial<
  Record<ReportTab, { title: string; reason: string; owner: string; contract: string }>
> = {
  VENDOR_LEDGER: {
    title: 'Vendor Ledger',
    reason:
      'Existing vendor ledger API is incomplete and does not return bills, payments, or ledger entries from actual API responses.',
    owner: 'Member 4 / Vendors module owner (coordinate with Reports consumer)',
    contract:
      'Required: GET /vendors/:id/ledger (or /reports/vendor-ledger) returning { vendor, summary { opening_balance, total_billed, total_paid, closing_balance }, ledger[] { date, type, reference, description, debit, credit, running_balance } } with optional startDate/endDate filters.',
  },
  PAYROLL_REPORT: {
    title: 'Payroll Report',
    reason:
      'Payroll engine/data/reporting APIs are Member 4-owned. No payroll report endpoint exists and payroll policy fields are pending approval/coordination.',
    owner: 'Member 4 (Payroll)',
    contract:
      'Required: GET /reports/payroll (or /payroll/report) with optional month/year, financialYearId/startDate/endDate, and status filters returning posted/calculated payroll runs and items with employee, earnings, deductions, net pay, payment status, and totals reconciled to posted ledger/payroll journals.',
  },
};

const MOUNT_PRELOADED_REPORTS = new Set<ReportTab>([
  'PNL',
  'BALANCE_SHEET',
  'CASH_FLOW',
  'VENDOR_LEDGER',
  'PAYROLL_REPORT',
]);

const AUTO_LOAD_ON_SELECT_REPORTS = new Set<ReportTab>([
  'TRIAL_BALANCE',
  'RECEIVABLES_AGEING',
  'PAYABLES_AGEING',
  'EXPENSE_REPORT',
  'GST_REPORT',
  'SALES_REGISTER',
  'PURCHASE_REGISTER',
]);

const SELECTION_REQUIRED_REPORTS = new Set<ReportTab>([
  'CUSTOMER_LEDGER',
  'CASH_BOOK',
  'BANK_BOOK',
]);

const getSelectionRequirement = (report: ReportTab): 'customer' | 'account' | null => {
  if (report === 'CUSTOMER_LEDGER') return 'customer';
  if (report === 'CASH_BOOK' || report === 'BANK_BOOK') return 'account';
  return null;
};

const hasValidSelectionForReport = (report: ReportTab, filters: ReportFilters) => {
  if (report === 'CUSTOMER_LEDGER') return Boolean(filters.customerId);
  if (report === 'CASH_BOOK' || report === 'BANK_BOOK') return Boolean(filters.accountId);
  return true;
};

type ReportFilters = {
  financialYearId: string;
  startDate: string;
  endDate: string;
  asOfDate: string;
  customerId: string;
  vendorId: string;
  categoryId: string;
  accountId: string;
  status: string;
};

type FinancialYearOption = {
  id: string;
  name: string;
  start_date: string | Date;
  end_date: string | Date;
  status?: string;
};

const ALL_REPORT_TABS: ReportTab[] = [
  'PNL',
  'BALANCE_SHEET',
  'CASH_FLOW',
  'TRIAL_BALANCE',
  'CUSTOMER_LEDGER',
  'VENDOR_LEDGER',
  'RECEIVABLES_AGEING',
  'PAYABLES_AGEING',
  'PAYROLL_REPORT',
  'EXPENSE_REPORT',
  'GST_REPORT',
  'CASH_BOOK',
  'BANK_BOOK',
  'SALES_REGISTER',
  'PURCHASE_REGISTER',
];

const createEmptyReportFilters = (): ReportFilters => ({
  financialYearId: '',
  startDate: '',
  endDate: '',
  asOfDate: '',
  customerId: '',
  vendorId: '',
  categoryId: '',
  accountId: '',
  status: '',
});

const createEmptyFiltersByReport = (): Record<ReportTab, ReportFilters> =>
  ALL_REPORT_TABS.reduce((acc, tab) => {
    acc[tab] = createEmptyReportFilters();
    return acc;
  }, {} as Record<ReportTab, ReportFilters>);

const isValidDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsedDate = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === value
  );
};

const toDateInputValue = (value: string | Date) => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? ''
      : value.toISOString().slice(0, 10);
  }
  const date = value.slice(0, 10);
  return isValidDate(date) ? date : '';
};

const formatCashFlowPeriod = ({ startDate, endDate }: ReportFilters) => {
  if (!startDate && !endDate) {
    return 'For all available dates (default) (Amounts in INR ₹)';
  }

  return `For ${startDate || 'Not specified'} to ${endDate || 'Not specified'} (Amounts in INR ₹)`;
};

const isFinancialYearOption = (
  value: unknown,
): value is FinancialYearOption => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.name === 'string' &&
    (typeof record.start_date === 'string' ||
      record.start_date instanceof Date) &&
    (typeof record.end_date === 'string' || record.end_date instanceof Date)
  );
};

const toDateString = (value: unknown) => {
  if (value == null) return '';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toISOString().slice(0, 10);
};

const inDateRange = (
  value: unknown,
  startDate?: string,
  endDate?: string,
) => {
  const date = toDateString(value);
  if (!date) return !(startDate || endDate);
  if (startDate && date < startDate) return false;
  if (endDate && date > endDate) return false;
  return true;
};

const n = (value: unknown) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const sumBy = <T,>(items: T[], pick: (item: T) => unknown) =>
  items.reduce((total, item) => total + n(pick(item)), 0);

const CASH_ACCOUNT_TYPES = new Set(['CASH', 'PETTY_CASH']);
const BANK_ACCOUNT_TYPES = new Set([
  'CURRENT_ACCOUNT',
  'SAVINGS_ACCOUNT',
  'UPI_CLEARING',
]);
const POSTED_SALES_STATUSES = new Set([
  'POSTED',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
]);

type Option = { id: string; label: string; meta?: string };
type CustomerOption = Option & { id: string; label: string };
type VendorOption = Option & { id: string; label: string };
type CategoryOption = Option & { id: string; label: string };
type CashBankOption = {
  id: string;
  account_name: string;
  account_type: string;
  ledger_account?: { name?: string };
};

const reportHasData = (data: unknown) => {
  if (data == null) return false;
  if (Array.isArray(data)) return data.length > 0;
  if (typeof data !== 'object') return true;
  const record = data as Record<string, unknown>;
  if ('blocked' in record) return true;
  if (Array.isArray(record.rows)) return record.rows.length > 0;
  if (Array.isArray(record.items)) return record.items.length > 0;
  if (Array.isArray(record.accounts)) return record.accounts.length > 0;
  if (Array.isArray(record.sections)) return record.sections.length > 0;
  return Object.keys(record).length > 0;
};

const getPeriodLabel = (filters: ReportFilters) => {
  if (filters.startDate || filters.endDate) {
    return `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}`;
  }
  return 'For all available dates (default)';
};

export default function ReportsPage() {
  const user = useAuthStore((state) => state.user);
  const [activeReport, setActiveReport] = useState<ReportTab>('PNL');
  const [reports, setReports] = useState<Record<ReportTab, any>>(() =>
    ALL_REPORT_TABS.reduce((acc, tab) => {
      if (blockedReportMessages[tab]) {
        acc[tab] = { blocked: blockedReportMessages[tab] };
      } else {
        const selection = getSelectionRequirement(tab);
        acc[tab] = selection ? { requiresSelection: selection } : null;
      }
      return acc;
    }, {} as Record<ReportTab, any>),
  );
  const [loading, setLoading] = useState<Record<ReportTab, boolean>>(() =>
    ALL_REPORT_TABS.reduce((acc, tab) => {
      acc[tab] =
        MOUNT_PRELOADED_REPORTS.has(tab) || AUTO_LOAD_ON_SELECT_REPORTS.has(tab);
      return acc;
    }, {} as Record<ReportTab, boolean>),
  );
  const [errors, setErrors] = useState<Record<ReportTab, string | null>>(() =>
    ALL_REPORT_TABS.reduce((acc, tab) => {
      acc[tab] = null;
      return acc;
    }, {} as Record<ReportTab, string | null>),
  );
  const [draftFilters, setDraftFilters] =
    useState<Record<ReportTab, ReportFilters>>(createEmptyFiltersByReport);
  const [appliedFilters, setAppliedFilters] =
    useState<Record<ReportTab, ReportFilters>>(createEmptyFiltersByReport);
  const [filterErrors, setFilterErrors] = useState<Record<ReportTab, string | null>>(
    () =>
      ALL_REPORT_TABS.reduce((acc, tab) => {
        acc[tab] = null;
        return acc;
      }, {} as Record<ReportTab, string | null>),
  );
  const [financialYears, setFinancialYears] = useState<FinancialYearOption[]>([]);
  const [financialYearsLoading, setFinancialYearsLoading] = useState(true);
  const [financialYearsError, setFinancialYearsError] = useState<string | null>(null);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<CategoryOption[]>([]);
  const [cashBankAccounts, setCashBankAccounts] = useState<CashBankOption[]>([]);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const activeRequests = useRef(new Set<ReportTab>());
  const pnlRequestSequence = useRef(0);
  const initialPnlLoadStarted = useRef(false);
  const [excelExporting, setExcelExporting] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);

  const loadReport = useCallback(
    async (report: ReportTab, filters = createEmptyReportFilters()) => {
      if (blockedReportMessages[report]) {
        setReports((current) => ({
          ...current,
          [report]: { blocked: blockedReportMessages[report] },
        }));
        setLoading((current) => ({ ...current, [report]: false }));
        setErrors((current) => ({ ...current, [report]: null }));
        return;
      }
      const requestId = report === 'PNL' ? ++pnlRequestSequence.current : null;
      if (report !== 'PNL') {
        if (activeRequests.current.has(report)) return;
        activeRequests.current.add(report);
      }
      setLoading((current) => ({ ...current, [report]: true }));
      setErrors((current) => ({ ...current, [report]: null }));

      try {
        let data: any = null;

        if (report === 'PNL') {
          const params: Record<string, string> = {};
          if (filters.startDate) params.startDate = filters.startDate;
          if (filters.endDate) params.endDate = filters.endDate;
          const response = await api.get('/reports/profit-loss', { params });
          data = response.data?.data ?? null;
        } else if (report === 'BALANCE_SHEET') {
          const params: Record<string, string> = {};
          if (filters.asOfDate) params.asOfDate = filters.asOfDate;
          const response = await api.get('/reports/balance-sheet', { params });
          data = response.data?.data ?? null;
        } else if (report === 'CASH_FLOW') {
          const params: Record<string, string> = {};
          if (filters.startDate) params.startDate = filters.startDate;
          if (filters.endDate) params.endDate = filters.endDate;
          const response = await api.get('/reports/cash-flow', { params });
          data = response.data?.data ?? null;
        } else if (report === 'TRIAL_BALANCE') {
          const params: Record<string, string> = {};
          if (filters.asOfDate) params.asOfDate = filters.asOfDate;
          const response = await api.get('/reports/trial-balance', { params });
          data = response.data?.data ?? null;
        } else if (report === 'CUSTOMER_LEDGER') {
          if (!filters.customerId) {
            data = { requiresSelection: 'customer' };
          } else {
            const response = await api.get(`/customers/${filters.customerId}/ledger`);
            const ledgerData = response.data?.data ?? null;
            const rows = Array.isArray(ledgerData?.ledger)
              ? ledgerData.ledger.filter((row: any) =>
                  inDateRange(row.date, filters.startDate, filters.endDate),
                )
              : [];
            data = { ...ledgerData, ledger: rows, __filtered: Boolean(filters.startDate || filters.endDate) };
          }
        } else if (report === 'RECEIVABLES_AGEING') {
          const response = await api.get('/receipts/ageing');
          data = response.data?.data ?? null;
        } else if (report === 'PAYABLES_AGEING') {
          const response = await api.get('/vendor-payments/ageing');
          data = response.data?.data ?? null;
        } else if (report === 'EXPENSE_REPORT') {
          const response = await api.get('/expenses');
          const items = Array.isArray(response.data?.data) ? response.data.data : [];
          const rows = items.filter((item: any) => {
            if (!inDateRange(item.expense_date, filters.startDate, filters.endDate)) return false;
            if (filters.categoryId && item.category_id !== filters.categoryId) return false;
            if (filters.vendorId && item.vendor_id !== filters.vendorId) return false;
            return true;
          });
          data = { rows };
        } else if (report === 'GST_REPORT') {
          const params: Record<string, string> = {};
          if (filters.startDate) params.startDate = filters.startDate;
          if (filters.endDate) params.endDate = filters.endDate;
          const [gstr1Res, gstr3bRes, ratesRes] = await Promise.all([
            api.get('/reports/gstr1', { params }),
            api.get('/reports/gstr3b', { params }),
            api.get('/gst/rates'),
          ]);
          data = {
            gstr1: gstr1Res.data?.data ?? null,
            gstr3b: gstr3bRes.data?.data ?? null,
            rates: Array.isArray(ratesRes.data?.data) ? ratesRes.data.data : [],
            period: { startDate: filters.startDate || '', endDate: filters.endDate || '' },
          };
        } else if (report === 'CASH_BOOK' || report === 'BANK_BOOK') {
          if (!filters.accountId) {
            data = { requiresSelection: 'account' };
          } else {
            const response = await api.get(`/cash-bank/accounts/${filters.accountId}/transactions`);
            const txData = response.data?.data ?? null;
            const transactions = Array.isArray(txData?.transactions)
              ? txData.transactions.filter((tx: any) =>
                  inDateRange(tx.transaction_date, filters.startDate, filters.endDate),
                )
              : [];
            data = { ...txData, transactions };
          }
        } else if (report === 'SALES_REGISTER') {
          const response = await api.get('/invoices');
          const items = Array.isArray(response.data?.data) ? response.data.data : [];
          const rows = items.filter((inv: any) => {
            if (!POSTED_SALES_STATUSES.has(String(inv.status))) return false;
            if (!inDateRange(inv.invoice_date, filters.startDate, filters.endDate)) return false;
            if (filters.customerId && inv.customer_id !== filters.customerId) return false;
            if (filters.status && String(inv.status) !== filters.status) return false;
            return true;
          });
          data = { rows };
        } else if (report === 'PURCHASE_REGISTER') {
          const response = await api.get('/vendor-bills');
          const items = Array.isArray(response.data?.data) ? response.data.data : [];
          const rows = items.filter((bill: any) => {
            if (String(bill.status) === 'CANCELLED') return false;
            if (!inDateRange(bill.bill_date, filters.startDate, filters.endDate)) return false;
            if (filters.vendorId && bill.vendor_id !== filters.vendorId) return false;
            if (filters.status && String(bill.status) !== filters.status) return false;
            return true;
          });
          data = { rows };
        }

        if (report !== 'PNL' || requestId === pnlRequestSequence.current) {
          setReports((current) => ({ ...current, [report]: data }));
        }
      } catch (error) {
        console.error(error);
        if (report !== 'PNL' || requestId === pnlRequestSequence.current) {
          setErrors((current) => ({
            ...current,
            [report]: reportErrorMessages[report],
          }));
        }
      } finally {
        if (report !== 'PNL') {
          activeRequests.current.delete(report);
          setLoading((current) => ({ ...current, [report]: false }));
        } else if (requestId === pnlRequestSequence.current) {
          setLoading((current) => ({ ...current, [report]: false }));
        }
      }
    },
    [],
  );

  useEffect(() => {
    void loadReport('BALANCE_SHEET', createEmptyReportFilters());
    void loadReport('CASH_FLOW', createEmptyReportFilters());
    void loadReport('VENDOR_LEDGER', createEmptyReportFilters());
    void loadReport('PAYROLL_REPORT', createEmptyReportFilters());
  }, [loadReport]);

  useEffect(() => {
    if (financialYearsLoading || initialPnlLoadStarted.current) return;

    const activeFinancialYear = financialYears.find(
      (financialYear) => financialYear.status === 'ACTIVE',
    );
    if (!activeFinancialYear) {
      setLoading((current) => ({ ...current, PNL: false }));
      setFilterErrors((current) => ({
        ...current,
        PNL: 'No active financial year is available. Select a financial year or enter custom dates.',
      }));
      return;
    }

    const startDate = toDateInputValue(activeFinancialYear.start_date);
    const endDate = toDateInputValue(activeFinancialYear.end_date);
    if (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) {
      setLoading((current) => ({ ...current, PNL: false }));
      setFilterErrors((current) => ({
        ...current,
        PNL: 'The active financial year has invalid dates. Select another year or enter custom dates.',
      }));
      return;
    }

    const filters = {
      ...createEmptyReportFilters(),
      financialYearId: activeFinancialYear.id,
      startDate,
      endDate,
    };
    setDraftFilters((current) => ({ ...current, PNL: filters }));
    setAppliedFilters((current) => ({ ...current, PNL: filters }));
    initialPnlLoadStarted.current = true;
    void loadReport('PNL', filters);
  }, [financialYears, financialYearsLoading, loadReport]);

  useEffect(() => {
    const report = activeReport;
    if (blockedReportMessages[report]) return;

    if (SELECTION_REQUIRED_REPORTS.has(report)) {
      const applied = appliedFilters[report];
      if (!hasValidSelectionForReport(report, applied)) {
        const requirement = getSelectionRequirement(report);
        setErrors((current) =>
          current[report] == null ? current : { ...current, [report]: null },
        );
        setLoading((current) =>
          current[report] === false ? current : { ...current, [report]: false },
        );
        setReports((current) => {
          const existing = current[report] as { requiresSelection?: 'customer' | 'account' } | null;
          if (existing?.requiresSelection === requirement) return current;
          return { ...current, [report]: { requiresSelection: requirement } };
        });
      }
      return;
    }

    if (AUTO_LOAD_ON_SELECT_REPORTS.has(report)) {
      if (
        reports[report] == null &&
        !errors[report] &&
        !activeRequests.current.has(report)
      ) {
        void loadReport(report, appliedFilters[report]);
      }
    }
  }, [activeReport, appliedFilters, errors, loadReport, reports]);

  useEffect(() => {
    let active = true;
    const loadFinancialYears = async () => {
      try {
        const response = await api.get('/company/financial-years');
        const data: unknown = response.data?.data;
        if (!Array.isArray(data) || !data.every(isFinancialYearOption)) {
          throw new Error('Financial years response has an invalid structure.');
        }
        if (active) setFinancialYears(data);
      } catch (error) {
        console.error(error);
        if (active) {
          setFinancialYearsError(
            'Financial years could not be loaded. You can still enter dates manually.',
          );
        }
      } finally {
        if (active) setFinancialYearsLoading(false);
      }
    };
    void loadFinancialYears();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadReferenceData = async () => {
      try {
        const [customersRes, vendorsRes, categoriesRes, accountsRes] = await Promise.all([
          api.get('/customers'),
          api.get('/vendors'),
          api.get('/expenses/categories'),
          api.get('/cash-bank/accounts'),
        ]);
        if (!active) return;
        setCustomers(
          (Array.isArray(customersRes.data?.data) ? customersRes.data.data : []).map((c: any) => ({
            id: c.id,
            label: `${c.name}${c.customer_code ? ` (${c.customer_code})` : ''}`,
          })),
        );
        setVendors(
          (Array.isArray(vendorsRes.data?.data) ? vendorsRes.data.data : []).map((v: any) => ({
            id: v.id,
            label: `${v.name}${v.vendor_code ? ` (${v.vendor_code})` : ''}`,
          })),
        );
        setExpenseCategories(
          (Array.isArray(categoriesRes.data?.data) ? categoriesRes.data.data : []).map((c: any) => ({
            id: c.id,
            label: c.name,
          })),
        );
        setCashBankAccounts(Array.isArray(accountsRes.data?.data) ? accountsRes.data.data : []);
      } catch (error) {
        console.error(error);
        if (active) setReferenceError('Some report filters could not be loaded. You can still view reports that do not require them.');
      }
    };
    void loadReferenceData();
    return () => {
      active = false;
    };
  }, []);

  const hasReportData = reportHasData;
  const isRenderableEmptyReportPayload = (report: ReportTab, data: unknown) => {
    if (data == null || typeof data !== 'object') return false;
    if (report === 'TRIAL_BALANCE') {
      return Array.isArray((data as { accounts?: unknown }).accounts);
    }
    if (
      report === 'EXPENSE_REPORT' ||
      report === 'SALES_REGISTER' ||
      report === 'PURCHASE_REGISTER'
    ) {
      return Array.isArray((data as { rows?: unknown }).rows);
    }
    return false;
  };
  const pnl = reports.PNL;
  const balanceSheet = reports.BALANCE_SHEET;
  const cashFlow = reports.CASH_FLOW;
  const selectedReportData = reports[activeReport];
  const activeDraftFilters = draftFilters[activeReport];
  const isBlockedReport = Boolean(blockedReportMessages[activeReport]);
  const canPrintSelectedReport =
    !isBlockedReport &&
    !loading[activeReport] &&
    !errors[activeReport] &&
    (hasReportData(selectedReportData) ||
      isRenderableEmptyReportPayload(activeReport, selectedReportData)) &&
    !(selectedReportData as any)?.requiresSelection;

  const handlePrintReport = () => {
    if (!canPrintSelectedReport) return;
    window.print();
  };

  const updateActiveDraftFilters = (updates: Partial<ReportFilters>) => {
    setDraftFilters((current) => ({
      ...current,
      [activeReport]: { ...current[activeReport], ...updates },
    }));
    setFilterErrors((current) => ({ ...current, [activeReport]: null }));
  };

  const handleFinancialYearChange = (financialYearId: string) => {
    if (!financialYearId) {
      updateActiveDraftFilters({ financialYearId: '' });
      return;
    }
    const financialYear = financialYears.find((year) => year.id === financialYearId);
    if (!financialYear) return;
    const startDate = toDateInputValue(financialYear.start_date);
    const endDate = toDateInputValue(financialYear.end_date);
    if (!isValidDate(startDate) || !isValidDate(endDate)) {
      setFilterErrors((current) => ({
        ...current,
        [activeReport]: 'The selected financial year has invalid dates.',
      }));
      return;
    }
    updateActiveDraftFilters(
      activeReport === 'BALANCE_SHEET' || activeReport === 'TRIAL_BALANCE'
        ? { financialYearId, startDate: '', endDate: '', asOfDate: endDate }
        : { financialYearId, startDate, endDate, asOfDate: '' },
    );
  };

  const applyReportFilters = () => {
    const filters = { ...activeDraftFilters };
    let error: string | null = null;

    if (activeReport === 'BALANCE_SHEET' || activeReport === 'TRIAL_BALANCE') {
      if (filters.asOfDate && !isValidDate(filters.asOfDate)) error = 'Enter a valid As of Date.';
    } else if (['CUSTOMER_LEDGER'].includes(activeReport) && filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
      error = 'Start Date must be on or before End Date.';
    } else if ((filters.startDate && !isValidDate(filters.startDate)) || (filters.endDate && !isValidDate(filters.endDate))) {
      error = 'Enter valid Start and End dates.';
    } else if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
      error = 'Start Date must be on or before End Date.';
    }

    if (!error && activeReport === 'CUSTOMER_LEDGER' && !filters.customerId) {
      error = 'Select a customer to view the Customer Ledger.';
    }
    if (!error && (activeReport === 'CASH_BOOK' || activeReport === 'BANK_BOOK') && !filters.accountId) {
      error = `Select a ${activeReport === 'CASH_BOOK' ? 'cash' : 'bank'} account to view this report.`;
    }

    if (error) {
      setFilterErrors((current) =>
        current[activeReport] === error ? current : { ...current, [activeReport]: error },
      );
      return;
    }

    setFilterErrors((current) =>
      current[activeReport] == null ? current : { ...current, [activeReport]: null },
    );
    setAppliedFilters((current) => {
      const previous = current[activeReport];
      const unchanged =
        previous.financialYearId === filters.financialYearId &&
        previous.startDate === filters.startDate &&
        previous.endDate === filters.endDate &&
        previous.asOfDate === filters.asOfDate &&
        previous.customerId === filters.customerId &&
        previous.vendorId === filters.vendorId &&
        previous.categoryId === filters.categoryId &&
        previous.accountId === filters.accountId &&
        previous.status === filters.status;
      return unchanged ? current : { ...current, [activeReport]: filters };
    });
    void loadReport(activeReport, filters);
  };

  const clearReportFilters = () => {
    const filters = createEmptyReportFilters();
    setDraftFilters((current) => ({ ...current, [activeReport]: filters }));
    setAppliedFilters((current) => ({ ...current, [activeReport]: filters }));
    setFilterErrors((current) => ({ ...current, [activeReport]: null }));
    if (activeReport === 'CUSTOMER_LEDGER' || activeReport === 'CASH_BOOK' || activeReport === 'BANK_BOOK') {
      setReports((current) => ({ ...current, [activeReport]: { requiresSelection: activeReport === 'CUSTOMER_LEDGER' ? 'customer' : 'account' } }));
      setLoading((current) => ({ ...current, [activeReport]: false }));
      setErrors((current) => ({ ...current, [activeReport]: null }));
    } else {
      void loadReport(activeReport, filters);
    }
  };

  const exportSelectedReportExcel = async () => {
    if (!canPrintSelectedReport || excelExporting) return;
    setExcelExporting(true);
    try {
      await exportReportExcel(
        activeReport as any,
        selectedReportData,
        {
          ...appliedFilters[activeReport],
          reportLabel: reportLabels[activeReport],
          generatedAt: new Date().toISOString(),
        } as any,
      );
    } catch (err) {
      console.error('Excel export failed:', err);
      alert('Excel export failed. Please try again.');
    } finally {
      setExcelExporting(false);
    }
  };

  const formatPdfMoney = (value: unknown) => {
    const amount = n(value);
    return `Rs. ${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const isLandscapeReport = (report: ReportTab) =>
    report === 'CUSTOMER_LEDGER' ||
    report === 'EXPENSE_REPORT' ||
    report === 'GST_REPORT' ||
    report === 'CASH_BOOK' ||
    report === 'BANK_BOOK' ||
    report === 'SALES_REGISTER' ||
    report === 'PURCHASE_REGISTER';

  const exportSelectedReportPdf = async () => {
    if (!canPrintSelectedReport || pdfExporting) return;
    setPdfExporting(true);
    try {
      const jsPdfModule = await import('jspdf');
      const JsPdfCtor = (jsPdfModule as any).jsPDF ?? (jsPdfModule as any).default;
      const autoTableModule = await import('jspdf-autotable');
      const autoTableFn = (autoTableModule as any).default ?? (autoTableModule as any).autoTable;
      if (!JsPdfCtor || !autoTableFn) throw new Error('PDF libraries unavailable');

      const report = activeReport;
      const data = selectedReportData as any;
      const filters = appliedFilters[report];
      const doc = new JsPdfCtor({ orientation: isLandscapeReport(report) ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const marginX = 10;
      let y = 12;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text(reportLabels[report], marginX, y);
      y += 6;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const meta: string[] = [];
      if (filters.financialYearId) meta.push(`Financial Year ID: ${filters.financialYearId}`);
      if (filters.asOfDate) meta.push(`As of: ${filters.asOfDate}`);
      if (filters.startDate || filters.endDate) meta.push(`Period: ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}`);
      if (report === 'CUSTOMER_LEDGER') {
        const c = data?.customer || {};
        meta.push(`Customer: ${c.name || '-'}${c.customer_code ? ` (${c.customer_code})` : ''}`);
      }
      if (report === 'CASH_BOOK' || report === 'BANK_BOOK') {
        const a = data?.account || {};
        meta.push(`Account: ${a.account_name || '-'}${a.account_type ? ` (${a.account_type})` : ''}`);
      }
      if (report === 'RECEIVABLES_AGEING' || report === 'PAYABLES_AGEING') meta.push('As of: Current API snapshot');
      meta.push(`Generated: ${new Date().toLocaleString()}`);
      meta.forEach((line) => {
        const wrapped = doc.splitTextToSize(line, pageWidth - marginX * 2);
        doc.text(wrapped, marginX, y);
        y += wrapped.length * 4.2;
      });
      y += 2;

      const commonTable = (head: any[][], body: any[][], options: any = {}) => {
        autoTableFn(doc, {
          startY: y,
          head,
          body: body.length ? body : [['No records available']],
          theme: 'grid',
          styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak', valign: 'middle', lineColor: [232, 237, 243], lineWidth: 0.2 },
          headStyles: { fillColor: [246, 248, 251], textColor: [23, 34, 58], fontStyle: 'bold' },
          margin: { left: marginX, right: marginX, top: 10, bottom: 10 },
          rowPageBreak: 'avoid',
          showHead: 'everyPage',
          ...options,
        });
        y = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 6 : y + 6;
      };

      if (report === 'PNL') {
        commonTable([['Revenue / Operating Income', 'Amount']], [...(data?.income?.accounts || []).map((a: any) => [String(a.name ?? ''), formatPdfMoney(a.amount)]), [{ content: 'Total Income (A)', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.income?.total_income), styles: { fontStyle: 'bold', halign: 'right' } }]], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        commonTable([['Operating Expenses', 'Amount']], [...(data?.expenses?.accounts || []).map((a: any) => [String(a.name ?? ''), formatPdfMoney(a.amount)]), [{ content: 'Total Expenses (B)', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.expenses?.total_expense), styles: { fontStyle: 'bold', halign: 'right' } }]], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        commonTable([['Result', 'Amount']], [[{ content: 'Net Profit / (Loss) (A - B)', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.net_profit), styles: { fontStyle: 'bold', halign: 'right' } }]], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
      } else if (report === 'BALANCE_SHEET') {
        const rows: any[][] = [];
        (data?.assets?.accounts || []).forEach((a: any) => rows.push(['Assets', String(a.name ?? ''), formatPdfMoney(a.amount)]));
        rows.push(['Assets', 'Total Assets', formatPdfMoney(data?.assets?.total_assets)]);
        (data?.liabilities?.accounts || []).forEach((a: any) => rows.push(['Liabilities', String(a.name ?? ''), formatPdfMoney(a.amount)]));
        rows.push(['Liabilities', 'Total Liabilities', formatPdfMoney(data?.liabilities?.total_liabilities)]);
        (data?.equity?.accounts || []).forEach((a: any) => rows.push(['Equity', String(a.name ?? ''), formatPdfMoney(a.amount)]));
        if (data?.equity?.current_year_earnings != null) rows.push(['Equity', 'Current Year Earnings (P&L)', formatPdfMoney(data.equity.current_year_earnings)]);
        rows.push([{ content: 'Total', styles: { fontStyle: 'bold' } }, { content: 'Total Liabilities & Equity', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.total_liabilities_and_equity), styles: { fontStyle: 'bold', halign: 'right' } }]);
        commonTable([['Section', 'Account / Line Item', 'Amount']], rows, { columnStyles: { 2: { halign: 'right', cellWidth: 45 } } });
      } else if (report === 'CASH_FLOW') {
        commonTable([['Activity', 'Amount']], [
          ['Cash Flow from Operating Activities', formatPdfMoney(data?.operating_activities?.net_cash_from_operations)],
          ['Cash Flow from Investing Activities', formatPdfMoney(data?.investing_activities?.net_cash_from_investing)],
          ['Cash Flow from Financing Activities', formatPdfMoney(data?.financing_activities?.net_cash_from_financing)],
          [{ content: 'Net Change in Cash & Cash Equivalents', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.net_change_in_cash), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
      } else if (report === 'TRIAL_BALANCE') {
        const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
        const body = accounts.map((a: any) => [String(a.code ?? ''), String(a.name ?? ''), formatPdfMoney(a.debit), formatPdfMoney(a.credit)]);
        if (accounts.length === 0) body.push(['-', 'No account entries available', formatPdfMoney(0), formatPdfMoney(0)]);
        body.push([{ content: 'TOTAL', colSpan: 2, styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.total_debit ?? 0), styles: { fontStyle: 'bold', halign: 'right' } }, { content: formatPdfMoney(data?.total_credit ?? 0), styles: { fontStyle: 'bold', halign: 'right' } }]);
        commonTable([['Account Code', 'Account Name', 'Debit', 'Credit']], body, { columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' } } });
      } else if (report === 'CUSTOMER_LEDGER') {
        const summary = data?.summary || {};
        commonTable([['Summary', 'Amount']], [
          ['Opening Balance', formatPdfMoney(summary.opening_balance)],
          ['Total Invoiced', formatPdfMoney(summary.total_invoiced)],
          ['Total Paid', formatPdfMoney(summary.total_paid)],
          [{ content: 'Outstanding Balance', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(summary.outstanding_balance), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        const rows = Array.isArray(data?.ledger) ? data.ledger : [];
        commonTable([['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance']], rows.map((row: any) => [toDateString(row.date), String(row.type ?? ''), String(row.ref_number ?? ''), String(row.description ?? ''), formatPdfMoney(row.debit), formatPdfMoney(row.credit), formatPdfMoney(row.running_balance)]), { styles: { fontSize: 7.5, cellPadding: 1.8, overflow: 'linebreak' }, columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } });
      } else if (report === 'RECEIVABLES_AGEING' || report === 'PAYABLES_AGEING') {
        const totalKey = report === 'RECEIVABLES_AGEING' ? 'total_outstanding' : 'total_payable';
        commonTable([['Bucket', 'Amount']], [
          ['Current', formatPdfMoney(data?.current)],
          ['1-30 Days', formatPdfMoney(data?.days1_30)],
          ['31-60 Days', formatPdfMoney(data?.days31_60)],
          ['61-90 Days', formatPdfMoney(data?.days61_90)],
          ['Above 90 Days', formatPdfMoney(data?.above90)],
          [{ content: 'Total', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.[totalKey]), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
      } else if (report === 'EXPENSE_REPORT') {
        const rows = Array.isArray(data?.rows) ? data.rows : [];
        const body = rows.length ? rows.map((r: any) => [toDateString(r.expense_date), String(r.category?.name ?? '-'), String(r.description ?? '-'), formatPdfMoney(r.total_amount)]) : [['-', '-', 'No expense records available', formatPdfMoney(0)]];
        body.push([{ content: 'Total Expenses', colSpan: 3, styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(rows.length ? sumBy(rows, (r: any) => r.total_amount) : 0), styles: { fontStyle: 'bold', halign: 'right' } }]);
        commonTable([['Date', 'Category', 'Description', 'Amount']], body, { columnStyles: { 3: { halign: 'right', cellWidth: 40 } } });
      } else if (report === 'GST_REPORT') {
        const g1 = data?.gstr1 || {};
        const g3 = data?.gstr3b || {};
        const rates = Array.isArray(data?.rates) ? data.rates : [];
        commonTable([['GSTR-1 Summary', 'Value']], [
          ['Total Invoices', String(g1.summary?.total_invoices ?? 0)],
          ['Total Taxable', formatPdfMoney(g1.summary?.total_taxable)],
          ['Total CGST', formatPdfMoney(g1.summary?.total_cgst)],
          ['Total SGST', formatPdfMoney(g1.summary?.total_sgst)],
          ['Total IGST', formatPdfMoney(g1.summary?.total_igst)],
          ['Total Tax', formatPdfMoney(g1.summary?.total_tax)],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        const b2b = g1.b2b_invoices || [];
        const b2c = g1.b2c_invoices || [];
        const invoices = [...b2b, ...b2c];
        commonTable([['Type', 'Invoice No', 'Date', 'Customer', 'GSTIN', 'Taxable', 'GST', 'Total']], invoices.map((i: any, idx: number) => [idx < b2b.length ? 'B2B' : 'B2C', String(i.invoice_number ?? ''), toDateString(i.invoice_date), String(i.customer_name ?? ''), String(i.customer_gstin ?? ''), formatPdfMoney(i.taxable_value), formatPdfMoney(n(i.cgst) + n(i.sgst) + n(i.igst)), formatPdfMoney(i.total_value)]), { styles: { fontSize: 7, cellPadding: 1.6, overflow: 'linebreak' }, columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } } });
        commonTable([['GSTR-3B Summary', 'Value']], [
          ['Output Taxable', formatPdfMoney(g3.output_tax?.taxable_value)],
          ['Output Tax', formatPdfMoney(g3.output_tax?.total_output_tax)],
          ['Eligible ITC', formatPdfMoney(g3.eligible_itc?.total_itc)],
          [{ content: 'Total Net Payable', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(g3.net_tax_position?.total_net_payable), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        if (rates.length) commonTable([['Rate Name', 'Rate %', 'CGST %', 'SGST %', 'IGST %']], rates.map((r: any) => [String(r.name ?? ''), String(r.rate ?? ''), String(r.cgst_rate ?? ''), String(r.sgst_rate ?? ''), String(r.igst_rate ?? '')]));
      } else if (report === 'CASH_BOOK' || report === 'BANK_BOOK') {
        const txs = Array.isArray(data?.transactions) ? data.transactions : [];
        commonTable([['Date', 'Type', 'Reference', 'Description', 'Amount', 'Running Balance']], txs.map((t: any) => [toDateString(t.transaction_date), String(t.transaction_type ?? ''), `${t.reference_type || '-'}${t.reference_id ? `: ${String(t.reference_id).slice(0, 8)}` : ''}`, String(t.description ?? ''), formatPdfMoney(t.amount), formatPdfMoney(t.running_balance)]), { styles: { fontSize: 7.5, cellPadding: 1.8, overflow: 'linebreak' }, columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' } } });
      } else if (report === 'SALES_REGISTER' || report === 'PURCHASE_REGISTER') {
        const rows = Array.isArray(data?.rows) ? data.rows : [];
        const isSales = report === 'SALES_REGISTER';
        const body = rows.length ? rows.map((r: any) => isSales
          ? [String(r.invoice_number ?? ''), toDateString(r.invoice_date), String(r.customer?.name ?? '-'), formatPdfMoney(r.taxable_amount), formatPdfMoney(n(r.cgst_amount) + n(r.sgst_amount) + n(r.igst_amount)), formatPdfMoney(r.total_amount)]
          : [String(r.bill_number ?? ''), toDateString(r.bill_date), String(r.vendor?.name ?? '-'), formatPdfMoney(r.taxable_amount), formatPdfMoney(n(r.cgst_amount) + n(r.sgst_amount) + n(r.igst_amount)), formatPdfMoney(r.total_amount)]
        ) : [['-', '-', isSales ? 'No sales records available' : 'No purchase records available', formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0)]];
        body.push([{ content: isSales ? 'Total Sales' : 'Total Purchases', colSpan: 5, styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(rows.length ? sumBy(rows, (r: any) => r.total_amount) : 0), styles: { fontStyle: 'bold', halign: 'right' } }]);
        commonTable([isSales ? ['Invoice No', 'Date', 'Customer', 'Taxable', 'GST', 'Total'] : ['Bill No', 'Date', 'Vendor', 'Taxable', 'GST', 'Total']], body, { columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } } });
      } else if (report === 'VENDOR_LEDGER' || report === 'PAYROLL_REPORT') {
        commonTable([['Status', 'Message']], [['Blocked', String((data as any)?.blocked?.reason || 'Report is unavailable due to dependency.')]]);
      } else {
        commonTable([['Info']], [[`${reportLabels[report]} data is not available for PDF export.`]]);
      }

      doc.save(`report-${String(report).toLowerCase()}-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (error) {
      console.error(error);
      alert('PDF export failed. Please try again.');
    } finally {
      setPdfExporting(false);
    }
  };


  const cashAccounts = useMemo(
    () => cashBankAccounts.filter((a) => CASH_ACCOUNT_TYPES.has(a.account_type)),
    [cashBankAccounts],
  );
  const bankAccounts = useMemo(
    () => cashBankAccounts.filter((a) => BANK_ACCOUNT_TYPES.has(a.account_type)),
    [cashBankAccounts],
  );

  const renderBlocked = (report: ReportTab) => {
    const blocked = blockedReportMessages[report] || (selectedReportData as any)?.blocked;
    if (!blocked) return null;
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900 space-y-2">
        <h3 className="text-base font-bold">{blocked.title} — Blocked</h3>
        <p><strong>Reason:</strong> {blocked.reason}</p>
        <p><strong>Responsible owner:</strong> {blocked.owner}</p>
        <p><strong>Required API contract:</strong> {blocked.contract}</p>
      </div>
    );
  };

  const renderTable = (headers: string[], rows: React.ReactNode, footer?: React.ReactNode) => (
    <div className="overflow-x-auto rounded-lg border border-[#e8edf3]">
      <table className="min-w-full text-xs">
        <thead className="bg-[#f6f8fb] text-[#758195] uppercase">
          <tr>{headers.map((h) => <th key={h} className="px-3 py-2 text-left font-bold whitespace-nowrap">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-[#e8edf3]">{rows}</tbody>
        {footer}
      </table>
    </div>
  );

  const reportBody = () => {
    if (isBlockedReport) return renderBlocked(activeReport);
    if (loading[activeReport]) {
      return (
        <div className="m5-no-print flex items-center gap-2 rounded-xl border border-[#e8edf3] bg-white p-4 text-sm text-[#758195]" role="status">
          <RefreshCw className="h-4 w-4 animate-spin text-[#173e48]" />
          Loading {reportLabels[activeReport]} report...
        </div>
      );
    }
    if (errors[activeReport]) {
      return (
        <div className="m5-no-print flex flex-col gap-3 rounded-xl border border-[#d75a67]/25 bg-[#feecef] p-4 text-sm text-[#a63b48] sm:flex-row sm:items-center sm:justify-between">
          <p role="alert">{errors[activeReport]}</p>
          <button type="button" onClick={() => void loadReport(activeReport, appliedFilters[activeReport])} disabled={loading[activeReport]} className="self-start rounded-md border border-[#d75a67]/30 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-[#fff8f8] disabled:opacity-60 sm:self-auto">Retry {reportLabels[activeReport]}</button>
        </div>
      );
    }
    if ((selectedReportData as any)?.requiresSelection) {
      return (
        <div className="m5-no-print rounded-xl border border-[#e8edf3] bg-white p-8 text-center text-sm text-[#758195]">
          {(selectedReportData as any).requiresSelection === 'customer'
            ? 'Select a customer and click Apply to view the Customer Ledger.'
            : `Select a ${activeReport === 'CASH_BOOK' ? 'cash' : 'bank'} account and click Apply to view this report.`}
        </div>
      );
    }
    if (
      !hasReportData(selectedReportData) &&
      !isRenderableEmptyReportPayload(activeReport, selectedReportData)
    ) {
      return (
        <div className="m5-no-print rounded-xl border border-[#e8edf3] bg-white p-8 text-center text-sm text-[#758195]">
          No {reportLabels[activeReport]} report data is available.
        </div>
      );
    }

    // existing PNL/BS/CF + new reports
    if (activeReport === 'PNL') {
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-8 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-6">
          <div className="text-center pb-4 border-b border-[#e8edf3]">
            <h2 className="text-lg font-bold text-[#17223a]">Durozen Technologies Pvt. Ltd.</h2>
            <div className="text-xs font-bold text-[#173e48] uppercase tracking-wider mt-0.5">Statement of Profit and Loss</div>
            <div className="text-xs text-[#758195] mt-1">For {pnl.period?.startDate} to {pnl.period?.endDate} (Amounts in INR ₹)</div>
          </div>
          <div className="space-y-3">
            <h3 className="font-bold text-xs uppercase text-[#17223a] tracking-wider">Revenue / Operating Income</h3>
            <div className="divide-y divide-[#e8edf3] text-xs">
              {pnl.income?.accounts?.map((acc: any) => (
                <div key={acc.code} className="py-2.5 flex justify-between"><span className="text-[#17223a] font-medium">{acc.name}</span><span className="font-bold text-[#17223a]">{formatINR(acc.amount)}</span></div>
              ))}
              <div className="py-2.5 flex justify-between font-bold text-[#17223a] bg-[#edf6f4] px-3 rounded-lg border border-[#1b9e76]/20"><span>Total Income (A):</span><span className="text-[#1b9e76]">{formatINR(pnl.income?.total_income)}</span></div>
            </div>
          </div>
          <div className="space-y-3">
            <h3 className="font-bold text-xs uppercase text-[#17223a] tracking-wider">Operating Expenses</h3>
            <div className="divide-y divide-[#e8edf3] text-xs">
              {pnl.expenses?.accounts?.map((acc: any) => (
                <div key={acc.code} className="py-2.5 flex justify-between"><span className="text-[#17223a] font-medium">{acc.name}</span><span className="font-bold text-[#17223a]">{formatINR(acc.amount)}</span></div>
              ))}
              <div className="py-2.5 flex justify-between font-bold text-[#17223a] bg-[#feecef] px-3 rounded-lg border border-[#d75a67]/20"><span>Total Expenses (B):</span><span className="text-[#d75a67]">{formatINR(pnl.expenses?.total_expense)}</span></div>
            </div>
          </div>
          <div className="p-4 rounded-xl bg-[#173e48] text-white border border-[#42636b] flex items-center justify-between shadow-sm">
            <div><div className="font-bold text-sm text-white">Net Profit / (Loss) for the Period (A - B)</div><div className="text-[11px] text-[#bfd1d1]">Reconciled to Retained Earnings</div></div>
            <div className="text-2xl font-bold text-[#85e3c8]">{formatINR(pnl.net_profit)}</div>
          </div>
        </div>
      );
    }
    if (activeReport === 'BALANCE_SHEET') {
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-8 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-6">
          <div className="text-center pb-4 border-b border-[#e8edf3]">
            <h2 className="text-lg font-bold text-[#17223a]">Durozen Technologies Pvt. Ltd.</h2>
            <div className="text-xs font-bold text-[#173e48] uppercase tracking-wider mt-0.5">Balance Sheet</div>
            <div className="text-xs text-[#758195] mt-1">As of {balanceSheet.as_of_date} (Double-entry reconciled)</div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 text-xs">
            <div className="space-y-4">
              <h3 className="font-bold text-xs uppercase text-[#173e48] tracking-wider pb-1 border-b border-[#e8edf3]">I. Assets</h3>
              <div className="divide-y divide-[#e8edf3]">{balanceSheet.assets?.accounts?.map((acc: any) => (<div key={acc.code} className="py-2 flex justify-between"><span className="text-[#17223a]">{acc.name}</span><span className="font-semibold text-[#17223a]">{formatINR(acc.amount)}</span></div>))}</div>
              <div className="p-3 bg-[#edf6f4] border border-[#d5e0dd] rounded-lg flex justify-between font-bold text-[#173e48]"><span>Total Assets:</span><span>{formatINR(balanceSheet.assets?.total_assets)}</span></div>
            </div>
            <div className="space-y-4">
              <h3 className="font-bold text-xs uppercase text-[#17223a] tracking-wider pb-1 border-b border-[#e8edf3]">II. Liabilities & Equity</h3>
              <div className="space-y-2"><div className="text-[11px] font-bold text-[#8993a5] uppercase">Liabilities</div><div className="divide-y divide-[#e8edf3]">{balanceSheet.liabilities?.accounts?.map((acc: any) => (<div key={acc.code} className="py-2 flex justify-between"><span className="text-[#17223a]">{acc.name}</span><span className="font-semibold text-[#17223a]">{formatINR(acc.amount)}</span></div>))}</div></div>
              <div className="space-y-2 pt-2 border-t border-[#e8edf3]"><div className="text-[11px] font-bold text-[#8993a5] uppercase">Equity</div><div className="divide-y divide-[#e8edf3]">{balanceSheet.equity?.accounts?.map((acc: any) => (<div key={acc.code} className="py-2 flex justify-between"><span className="text-[#17223a]">{acc.name}</span><span className="font-semibold text-[#17223a]">{formatINR(acc.amount)}</span></div>))}<div className="py-2 flex justify-between text-[#173e48] font-semibold"><span>Current Year Earnings (P&L):</span><span>{formatINR(balanceSheet.equity?.current_year_earnings)}</span></div></div></div>
              <div className="p-3 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Total Liabilities & Equity:</span><span>{formatINR(balanceSheet.total_liabilities_and_equity)}</span></div>
            </div>
          </div>
          <div className={`p-4 rounded-xl flex items-center justify-between border ${balanceSheet.is_balanced ? 'bg-[#edf6f4] border-[#1b9e76]/30 text-[#1b9e76]' : 'bg-[#feecef] border-[#d75a67]/30 text-[#d75a67]'}`}><div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-[#1b9e76]" /><span className="font-bold text-xs">Accounting Equation Verified: Assets = Liabilities + Equity</span></div><span className="text-xs font-bold font-mono">{formatINR(balanceSheet.assets?.total_assets)} = {formatINR(balanceSheet.total_liabilities_and_equity)}</span></div>
        </div>
      );
    }
    if (activeReport === 'CASH_FLOW') {
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-8 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-6">
          <div className="text-center pb-4 border-b border-[#e8edf3]">
            <h2 className="text-lg font-bold text-[#17223a]">Durozen Technologies Pvt. Ltd.</h2>
            <div className="text-xs font-bold text-[#173e48] uppercase tracking-wider mt-0.5">Cash Flow Statement</div>
            <div className="text-xs text-[#758195] mt-1">{formatCashFlowPeriod(appliedFilters.CASH_FLOW)}</div>
          </div>
          <div className="space-y-4 text-xs">
            <div className="p-4 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Cash Flow from Operating Activities:</span><span className="text-[#173e48]">{formatINR(cashFlow.operating_activities?.net_cash_from_operations)}</span></div>
            <div className="p-4 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Cash Flow from Investing Activities:</span><span className="text-[#17223a]">{formatINR(cashFlow.investing_activities?.net_cash_from_investing)}</span></div>
            <div className="p-4 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Cash Flow from Financing Activities:</span><span className="text-[#17223a]">{formatINR(cashFlow.financing_activities?.net_cash_from_financing)}</span></div>
            <div className="p-4 bg-[#173e48] text-white border border-[#42636b] rounded-lg flex justify-between font-bold text-sm shadow-sm"><span>Net Change in Cash & Cash Equivalents:</span><span className="text-[#d5ad78]">{formatINR(cashFlow.net_change_in_cash)}</span></div>
          </div>
        </div>
      );
    }

    const period = appliedFilters[activeReport].asOfDate
      ? `As of ${appliedFilters[activeReport].asOfDate}`
      : getPeriodLabel(appliedFilters[activeReport]);

    if (activeReport === 'TRIAL_BALANCE') {
      const tb = selectedReportData;
      const accounts = Array.isArray(tb.accounts) ? tb.accounts : [];
      const hasEntries = accounts.length > 0;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Trial Balance</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹)</p></div>
          {renderTable(
            ['Account Code', 'Account Name', 'Debit', 'Credit'],
            hasEntries ? (
              accounts.map((a: any) => (
                <tr key={`${a.code}-${a.name}`}><td className="px-3 py-2">{a.code}</td><td className="px-3 py-2">{a.name}</td><td className="px-3 py-2">{formatINR(a.debit)}</td><td className="px-3 py-2">{formatINR(a.credit)}</td></tr>
              ))
            ) : (
              <tr><td className="px-3 py-6 text-center text-sm text-[#758195]" colSpan={4}>No account entries available</td></tr>
            ),
            <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2" colSpan={2}>Total</td><td className="px-3 py-2">{formatINR(hasEntries ? tb.total_debit : 0)}</td><td className="px-3 py-2">{formatINR(hasEntries ? tb.total_credit : 0)}</td></tr></tfoot>,
          )}
          {hasEntries && (
            <div className={`text-xs font-semibold ${tb.is_balanced ? 'text-[#1b9e76]' : 'text-[#d75a67]'}`}>{tb.is_balanced ? 'Balanced: total debits equal total credits.' : 'Not balanced.'}</div>
          )}
        </div>
      );
    }
    if (activeReport === 'CUSTOMER_LEDGER') {
      const c = selectedReportData;
      const ledgerRows = c.ledger || [];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Customer Ledger</h2><p className="text-xs text-[#758195]">{c.customer?.name} {c.customer?.customer_code ? `(${c.customer.customer_code})` : ''} · {period} (Amounts in INR ₹)</p></div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Opening Balance</div><div className="font-bold">{formatINR(c.summary?.opening_balance)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Total Invoiced</div><div className="font-bold">{formatINR(c.summary?.total_invoiced)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Total Paid</div><div className="font-bold">{formatINR(c.summary?.total_paid)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Outstanding</div><div className="font-bold">{formatINR(c.summary?.outstanding_balance)}</div></div>
          </div>
          {renderTable(['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance', 'Status'], ledgerRows.map((r: any, i: number) => (
            <tr key={`${r.ref_number}-${i}`}><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.date)}</td><td className="px-3 py-2">{r.type}</td><td className="px-3 py-2">{r.ref_number}</td><td className="px-3 py-2">{r.description}</td><td className="px-3 py-2">{formatINR(r.debit)}</td><td className="px-3 py-2">{formatINR(r.credit)}</td><td className="px-3 py-2 font-semibold">{formatINR(r.running_balance)}</td><td className="px-3 py-2">{r.status}</td></tr>
          )))}
          <p className="text-[11px] text-[#758195]">Ledger entries are derived from the existing customer ledger API (posted invoices and receipts). Client-side date filtering is applied to displayed/exported rows when a date range is selected.</p>
        </div>
      );
    }
    if (activeReport === 'RECEIVABLES_AGEING' || activeReport === 'PAYABLES_AGEING') {
      const d = selectedReportData;
      const total = activeReport === 'RECEIVABLES_AGEING' ? d.total_outstanding : d.total_payable;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">{reportLabels[activeReport]}</h2><p className="text-xs text-[#758195]">As of current API snapshot (Amounts in INR ₹). No date/customer/vendor filters are provided by the existing ageing API.</p></div>
          {renderTable(['Bucket', 'Amount (INR)'], (
            <>
              {['Current','1-30 Days','31-60 Days','61-90 Days','Above 90 Days'].map((label, idx) => {
                const key = ['current','days1_30','days31_60','days61_90','above90'][idx];
                return <tr key={key}><td className="px-3 py-2">{label}</td><td className="px-3 py-2 font-semibold">{formatINR(d[key])}</td></tr>;
              })}
            </>
          ), <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2">Total</td><td className="px-3 py-2">{formatINR(total)}</td></tr></tfoot>)}
        </div>
      );
    }
    if (activeReport === 'EXPENSE_REPORT') {
      const rows = Array.isArray(selectedReportData.rows) ? selectedReportData.rows : [];
      const hasEntries = rows.length > 0;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Expense Report</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹). Client-side date/category/vendor filters applied to existing expenses API data.</p></div>
          {renderTable(
            ['Date', 'Category', 'Description', 'Amount'],
            hasEntries ? (
              rows.map((r: any) => (
                <tr key={r.id}><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.expense_date)}</td><td className="px-3 py-2">{r.category?.name || '-'}</td><td className="px-3 py-2">{r.description}</td><td className="px-3 py-2 font-semibold">{formatINR(r.total_amount)}</td></tr>
              ))
            ) : (
              <tr><td className="px-3 py-6 text-center text-sm text-[#758195]" colSpan={4}>No expense records available</td></tr>
            ),
            <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2" colSpan={3}>Total Expenses</td><td className="px-3 py-2">{formatINR(hasEntries ? sumBy(rows, (r: any) => r.total_amount) : 0)}</td></tr></tfoot>,
          )}
        </div>
      );
    }
    if (activeReport === 'GST_REPORT') {
      const g1 = selectedReportData.gstr1 || {};
      const g3 = selectedReportData.gstr3b || {};
      const g1Rows = [...(g1.b2b_invoices || []).map((i: any) => ({ ...i, __type: 'B2B' })), ...(g1.b2c_invoices || []).map((i: any) => ({ ...i, __type: 'B2C' }))];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-6">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">GST Report</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹). Based on existing GSTR-1/GSTR-3B/GST rates APIs.</p></div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Output Tax</div><div className="font-bold">{formatINR(g3.output_tax?.total_output_tax)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Eligible ITC</div><div className="font-bold">{formatINR(g3.eligible_itc?.total_itc)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Net Payable</div><div className="font-bold">{formatINR(g3.net_tax_position?.total_net_payable)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">GSTR-1 Invoices</div><div className="font-bold">{g1.summary?.total_invoices ?? 0}</div></div>
          </div>
          <div><h3 className="font-bold text-sm mb-2">GSTR-1 (Sales)</h3>{renderTable(['Type','Invoice No','Date','Customer','GSTIN','Taxable','CGST','SGST','IGST','Total'], g1Rows.map((i: any, idx: number) => (<tr key={`${i.invoice_number}-${idx}`}><td className="px-3 py-2">{i.__type}</td><td className="px-3 py-2">{i.invoice_number}</td><td className="px-3 py-2 whitespace-nowrap">{toDateString(i.invoice_date)}</td><td className="px-3 py-2">{i.customer_name}</td><td className="px-3 py-2">{i.customer_gstin}</td><td className="px-3 py-2">{formatINR(i.taxable_value)}</td><td className="px-3 py-2">{formatINR(i.cgst)}</td><td className="px-3 py-2">{formatINR(i.sgst)}</td><td className="px-3 py-2">{formatINR(i.igst)}</td><td className="px-3 py-2 font-semibold">{formatINR(i.total_value)}</td></tr>)))}</div>
          <div><h3 className="font-bold text-sm mb-2">GSTR-3B Summary</h3>{renderTable(['Section','Taxable','CGST','SGST','IGST','Total'], (<>
            <tr><td className="px-3 py-2">Output Tax</td><td className="px-3 py-2">{formatINR(g3.output_tax?.taxable_value)}</td><td className="px-3 py-2">{formatINR(g3.output_tax?.cgst)}</td><td className="px-3 py-2">{formatINR(g3.output_tax?.sgst)}</td><td className="px-3 py-2">{formatINR(g3.output_tax?.igst)}</td><td className="px-3 py-2 font-semibold">{formatINR(g3.output_tax?.total_output_tax)}</td></tr>
            <tr><td className="px-3 py-2">Eligible ITC</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.taxable_value)}</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.cgst)}</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.sgst)}</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.igst)}</td><td className="px-3 py-2 font-semibold">{formatINR(g3.eligible_itc?.total_itc)}</td></tr>
            <tr className="font-bold bg-[#f6f8fb]"><td className="px-3 py-2">Net Payable</td><td className="px-3 py-2"></td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.cgst_payable)}</td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.sgst_payable)}</td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.igst_payable)}</td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.total_net_payable)}</td></tr>
          </>))}</div>
        </div>
      );
    }
    if (activeReport === 'CASH_BOOK' || activeReport === 'BANK_BOOK') {
      const account = selectedReportData.account || {};
      const txs = selectedReportData.transactions || [];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">{reportLabels[activeReport]}</h2><p className="text-xs text-[#758195]">{account.account_name} ({account.account_type}) · {period} (Amounts in INR ₹)</p></div>
          {renderTable(['Date', 'Type', 'Reference', 'Description', 'Amount', 'Running Balance'], txs.map((t: any) => (
            <tr key={t.id}><td className="px-3 py-2 whitespace-nowrap">{toDateString(t.transaction_date)}</td><td className="px-3 py-2">{t.transaction_type}</td><td className="px-3 py-2">{t.reference_type || '-'}{t.reference_id ? `: ${String(t.reference_id).slice(0,8)}` : ''}</td><td className="px-3 py-2">{t.description || '-'}</td><td className="px-3 py-2 font-semibold">{formatINR(t.amount)}</td><td className="px-3 py-2 font-semibold">{formatINR(t.running_balance)}</td></tr>
          )))}
          <p className="text-[11px] text-[#758195]">Transactions are from the existing cash/bank transactions API; date filtering is applied client-side to displayed/exported rows.</p>
        </div>
      );
    }
    if (activeReport === 'SALES_REGISTER' || activeReport === 'PURCHASE_REGISTER') {
      const rows = Array.isArray(selectedReportData.rows) ? selectedReportData.rows : [];
      const hasEntries = rows.length > 0;
      const isSales = activeReport === 'SALES_REGISTER';
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">{reportLabels[activeReport]}</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹). {isSales ? 'Posted/non-draft sales invoices from existing invoices API.' : 'Vendor bills from existing vendor-bills API.'} Client-side filters applied where selected.</p></div>
          {renderTable(
            isSales
              ? ['Invoice No', 'Date', 'Customer', 'Taxable Amount', 'GST', 'Total']
              : ['Bill No', 'Date', 'Vendor', 'Taxable Amount', 'GST', 'Total'],
            hasEntries ? (
              rows.map((r: any) =>
                isSales ? (
                  <tr key={r.id}><td className="px-3 py-2">{r.invoice_number}</td><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.invoice_date)}</td><td className="px-3 py-2">{r.customer?.name || '-'}</td><td className="px-3 py-2">{formatINR(r.taxable_amount)}</td><td className="px-3 py-2">{formatINR(n(r.cgst_amount) + n(r.sgst_amount) + n(r.igst_amount))}</td><td className="px-3 py-2 font-semibold">{formatINR(r.total_amount)}</td></tr>
                ) : (
                  <tr key={r.id}><td className="px-3 py-2">{r.bill_number}</td><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.bill_date)}</td><td className="px-3 py-2">{r.vendor?.name || '-'}</td><td className="px-3 py-2">{formatINR(r.taxable_amount)}</td><td className="px-3 py-2">{formatINR(n(r.cgst_amount) + n(r.sgst_amount) + n(r.igst_amount))}</td><td className="px-3 py-2 font-semibold">{formatINR(r.total_amount)}</td></tr>
                ),
              )
            ) : (
              <tr><td className="px-3 py-6 text-center text-sm text-[#758195]" colSpan={6}>{isSales ? 'No sales records available' : 'No purchase records available'}</td></tr>
            ),
            <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2" colSpan={5}>{isSales ? 'Total Sales' : 'Total Purchases'}</td><td className="px-3 py-2">{formatINR(hasEntries ? sumBy(rows, (r: any) => r.total_amount) : 0)}</td></tr></tfoot>,
          )}
        </div>
      );
    }
    return null;
  };

  const accountOptions = activeReport === 'CASH_BOOK' ? cashAccounts : bankAccounts;
  const visibleReportTabs =
    user?.role === 'CEO'
      ? ALL_REPORT_TABS
      : ALL_REPORT_TABS.filter((report) => report !== 'GST_REPORT');

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />
      <main className="flex-1 flex flex-col min-w-0">
        <Header eyebrow="FINANCIAL STATEMENTS" title="Executive Financial Reports" subtitle="Generate and export financial, ledger, statutory, and register reports from available APIs" />
        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">
          <div className="m5-no-print flex flex-col gap-3 border-b border-[#e8edf3] pb-3">
            <div className="flex flex-wrap items-center gap-2">
              {visibleReportTabs.map((id) => (
                <button key={id} onClick={() => setActiveReport(id)} className={`px-3 py-2 rounded-lg text-xs font-semibold transition-all ${activeReport === id ? 'bg-[#173e48] text-white shadow-xs' : 'text-[#758195] hover:text-[#17223a] hover:bg-[#edf6f4]'}`}>{reportLabels[id]}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => { void exportSelectedReportPdf(); }} disabled={!canPrintSelectedReport || pdfExporting} className="flex items-center gap-1.5 rounded-lg border border-[#173e48] bg-[#173e48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#214e58] disabled:cursor-not-allowed disabled:opacity-50"><Download className="h-4 w-4" />{pdfExporting ? 'Exporting PDF…' : 'PDF'}</button>
              <button type="button" onClick={() => { void exportSelectedReportExcel(); }} disabled={!canPrintSelectedReport || excelExporting} className="flex items-center gap-1.5 rounded-lg border border-[#1b7a4a] bg-[#edf6f4] px-3 py-1.5 text-xs font-semibold text-[#1b7a4a] hover:bg-[#d4ede5] disabled:cursor-not-allowed disabled:opacity-50"><FileSpreadsheet className="h-4 w-4" />{excelExporting ? 'Exporting…' : 'Excel'}</button>
              <button type="button" onClick={handlePrintReport} disabled={!canPrintSelectedReport} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#e8edf3] text-[#17223a] text-xs font-semibold hover:bg-[#f6f8fb] shadow-xs disabled:cursor-not-allowed disabled:opacity-50"><Printer className="h-4 w-4 text-[#758195]" /> Print</button>
            </div>
          </div>

          {!isBlockedReport && (
            <div className="m5-no-print space-y-3 rounded-xl border border-[#e8edf3] bg-white p-4">
              <div className="flex flex-wrap items-end gap-3">
                {(activeReport === 'PNL' || activeReport === 'BALANCE_SHEET' || activeReport === 'CASH_FLOW' || activeReport === 'TRIAL_BALANCE' || activeReport === 'CUSTOMER_LEDGER' || activeReport === 'EXPENSE_REPORT' || activeReport === 'GST_REPORT' || activeReport === 'CASH_BOOK' || activeReport === 'BANK_BOOK' || activeReport === 'SALES_REGISTER' || activeReport === 'PURCHASE_REGISTER') && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Financial Year
                    <select value={activeDraftFilters.financialYearId} onChange={(event) => handleFinancialYearChange(event.target.value)} disabled={financialYearsLoading || financialYears.length === 0} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80] disabled:bg-[#f6f8fb]">
                      <option value="">Custom dates / no financial year</option>
                      {financialYears.map((year) => <option key={year.id} value={year.id}>FY {year.name} ({toDateInputValue(year.start_date)} to {toDateInputValue(year.end_date)})</option>)}
                    </select>
                  </label>
                )}
                {(activeReport === 'BALANCE_SHEET' || activeReport === 'TRIAL_BALANCE') ? (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">As of Date<input type="date" value={activeDraftFilters.asOfDate} onChange={(event) => updateActiveDraftFilters({ asOfDate: event.target.value, financialYearId: '' })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]" /></label>
                ) : (activeReport !== 'RECEIVABLES_AGEING' && activeReport !== 'PAYABLES_AGEING') ? (
                  <>
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Start Date<input type="date" value={activeDraftFilters.startDate} onChange={(event) => updateActiveDraftFilters({ startDate: event.target.value, financialYearId: '' })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]" /></label>
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">End Date<input type="date" value={activeDraftFilters.endDate} onChange={(event) => updateActiveDraftFilters({ endDate: event.target.value, financialYearId: '' })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]" /></label>
                  </>
                ) : null}
                {activeReport === 'CUSTOMER_LEDGER' && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Customer<select value={activeDraftFilters.customerId} onChange={(e) => updateActiveDraftFilters({ customerId: e.target.value })} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">Select customer</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
                )}
                {(activeReport === 'SALES_REGISTER') && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Customer<select value={activeDraftFilters.customerId} onChange={(e) => updateActiveDraftFilters({ customerId: e.target.value })} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">All customers</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
                )}
                {(activeReport === 'PURCHASE_REGISTER' || activeReport === 'EXPENSE_REPORT') && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Vendor<select value={activeDraftFilters.vendorId} onChange={(e) => updateActiveDraftFilters({ vendorId: e.target.value })} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">All vendors</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>
                )}
                {activeReport === 'EXPENSE_REPORT' && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Category<select value={activeDraftFilters.categoryId} onChange={(e) => updateActiveDraftFilters({ categoryId: e.target.value })} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">All categories</option>{expenseCategories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
                )}
                {(activeReport === 'CASH_BOOK' || activeReport === 'BANK_BOOK') && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Account<select value={activeDraftFilters.accountId} onChange={(e) => updateActiveDraftFilters({ accountId: e.target.value })} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">Select account</option>{accountOptions.map((a) => <option key={a.id} value={a.id}>{a.account_name} ({a.account_type})</option>)}</select></label>
                )}
                {(activeReport === 'SALES_REGISTER') && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Status<select value={activeDraftFilters.status} onChange={(e) => updateActiveDraftFilters({ status: e.target.value })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">Posted statuses</option>{['POSTED','PARTIALLY_PAID','PAID','OVERDUE'].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
                )}
                {(activeReport === 'PURCHASE_REGISTER') && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Status<select value={activeDraftFilters.status} onChange={(e) => updateActiveDraftFilters({ status: e.target.value })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">All non-cancelled</option>{['POSTED','PARTIALLY_PAID','PAID'].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
                )}
                {(activeReport !== 'RECEIVABLES_AGEING' && activeReport !== 'PAYABLES_AGEING') && (
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={applyReportFilters} disabled={loading[activeReport] && activeReport !== 'PNL'} className="rounded-lg bg-[#173e48] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#214e58] disabled:cursor-not-allowed disabled:opacity-50">Apply</button>
                    <button type="button" onClick={clearReportFilters} disabled={loading[activeReport] && activeReport !== 'PNL'} className="rounded-lg border border-[#e8edf3] px-3.5 py-2 text-xs font-semibold text-[#758195] hover:bg-[#f6f8fb] disabled:cursor-not-allowed disabled:opacity-50">Clear</button>
                  </div>
                )}
              </div>
              {financialYearsLoading && <p className="text-xs text-[#758195]" role="status">Loading financial years...</p>}
              {financialYearsError && <p className="text-xs text-[#a63b48]" role="alert">{financialYearsError}</p>}
              {referenceError && <p className="text-xs text-[#a63b48]" role="alert">{referenceError}</p>}
              {filterErrors[activeReport] && <p className="text-xs text-[#a63b48]" role="alert">{filterErrors[activeReport]}</p>}
              {(activeReport === 'BALANCE_SHEET' || activeReport === 'TRIAL_BALANCE') && <p className="text-xs text-[#758195]">Selecting a financial year sets the {activeReport === 'TRIAL_BALANCE' ? 'Trial Balance as-of date' : 'Balance Sheet date'} to that year&apos;s end date.</p>}
              {(activeReport === 'RECEIVABLES_AGEING' || activeReport === 'PAYABLES_AGEING') && <p className="text-xs text-[#758195]">This report uses the existing ageing API snapshot and does not accept date/FY/party filters.</p>}
            </div>
          )}

          {reportBody()}
          <style jsx global>{`
            @media print {
              @page { size: ${isLandscapeReport(activeReport) ? 'A4 landscape' : 'A4 portrait'}; margin: 10mm; }
              body * { visibility: hidden !important; }
              #m5-report-print-root, #m5-report-print-root * { visibility: visible !important; }
              #m5-report-print-root { position: absolute !important; left: 0 !important; top: 0 !important; width: 100% !important; max-width: none !important; margin: 0 !important; padding: 8mm !important; background: #fff !important; box-shadow: none !important; border: none !important; font-size: 11px !important; }
              #m5-report-print-root table { width: 100% !important; border-collapse: collapse !important; }
              #m5-report-print-root thead { display: table-header-group; }
              #m5-report-print-root tr { break-inside: avoid; page-break-inside: avoid; }
              #m5-report-print-root th, #m5-report-print-root td { word-break: break-word; }
              .m5-no-print { display: none !important; }
            }
          `}</style>
        </div>
      </main>
    </div>
  );
}
