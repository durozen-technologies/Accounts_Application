'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR } from '../../lib/format';
import type { jsPDF as JsPdfType } from 'jspdf';
import type { RowInput, UserOptions as AutoTableUserOptions } from 'jspdf-autotable';
import api from '../../lib/api';
import { Download, FileSpreadsheet, Printer, CheckCircle2, RefreshCw } from 'lucide-react';
import { exportReportExcel } from '../../lib/exportExcel';
import { addCompanyPdfHeaders } from '../../lib/company-pdf-header';
import { printElementWithCompanyPdfFooter } from '../../lib/company-pdf-footer';
import { useAuthStore } from '../../store/auth.store';
import { filterCustomerLedger } from './report-utils';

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
  VENDOR_LEDGER: 'Vendor Ledger could not be loaded. Please try again.',
  RECEIVABLES_AGEING: 'Receivables Ageing report could not be loaded. Please try again.',
  PAYABLES_AGEING: 'Payables Ageing report could not be loaded. Please try again.',
  PAYROLL_REPORT: 'Payroll Report could not be loaded. Please try again.',
  EXPENSE_REPORT: 'Expense Report could not be loaded. Please try again.',
  GST_REPORT: 'GST Report could not be loaded. Please try again.',
  CASH_BOOK: 'Cash Book could not be loaded. Please try again.',
  BANK_BOOK: 'Bank Book could not be loaded. Please try again.',
  SALES_REGISTER: 'Sales Register could not be loaded. Please try again.',
  PURCHASE_REGISTER: 'Purchase Register could not be loaded. Please try again.',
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
  'VENDOR_LEDGER',
  'CASH_BOOK',
  'BANK_BOOK',
]);

const getSelectionRequirement = (report: ReportTab): 'customer' | 'vendor' | 'account' | null => {
  if (report === 'CUSTOMER_LEDGER') return 'customer';
  if (report === 'VENDOR_LEDGER') return 'vendor';
  if (report === 'CASH_BOOK' || report === 'BANK_BOOK') return 'account';
  return null;
};

const hasValidSelectionForReport = (report: ReportTab, filters: ReportFilters) => {
  if (report === 'CUSTOMER_LEDGER') return Boolean(filters.customerId);
  if (report === 'VENDOR_LEDGER') return Boolean(filters.vendorId);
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
  'OTHER_CASH_EQUIVALENT',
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
  is_active?: boolean;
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const requireArrayPayload = <T,>(value: unknown, label: string): T[] => {
  if (!Array.isArray(value)) {
    throw new Error(`${label} response has an invalid structure.`);
  }
  return value as T[];
};

const isNumericValue = (value: unknown) =>
  (typeof value === 'number' || typeof value === 'string') &&
  String(value).trim() !== '' &&
  Number.isFinite(Number(value));

const isValidReportPayload = (report: ReportTab, value: unknown) => {
  if (!isRecord(value)) return false;

  switch (report) {
    case 'PNL':
      return (
        isRecord(value.income) &&
        Array.isArray(value.income.accounts) &&
        isRecord(value.expenses) &&
        Array.isArray(value.expenses.accounts) &&
        isNumericValue(value.net_profit)
      );
    case 'BALANCE_SHEET':
      return (
        isRecord(value.assets) &&
        Array.isArray(value.assets.accounts) &&
        isRecord(value.liabilities) &&
        Array.isArray(value.liabilities.accounts) &&
        isRecord(value.equity) &&
        Array.isArray(value.equity.accounts) &&
        typeof value.is_balanced === 'boolean'
      );
    case 'CASH_FLOW':
      return (
        isRecord(value.operating_activities) &&
        isRecord(value.investing_activities) &&
        isRecord(value.financing_activities) &&
        isRecord(value.unclassified_activities) &&
        Array.isArray(value.unclassified_activities.movements) &&
        isNumericValue(value.opening_cash_balance) &&
        isNumericValue(value.closing_cash_balance) &&
        isNumericValue(value.net_change_in_cash) &&
        typeof value.is_reconciled === 'boolean'
      );
    case 'TRIAL_BALANCE':
      return (
        Array.isArray(value.accounts) &&
        typeof value.is_balanced === 'boolean' &&
        isNumericValue(value.total_debit) &&
        isNumericValue(value.total_credit)
      );
    case 'CUSTOMER_LEDGER':
      return isRecord(value.summary) && Array.isArray(value.ledger);
    case 'VENDOR_LEDGER':
      return isRecord(value.summary) && Array.isArray(value.ledger);
    case 'RECEIVABLES_AGEING':
      return isNumericValue(value.total_outstanding);
    case 'PAYABLES_AGEING':
      return isNumericValue(value.total_payable);
    case 'PAYROLL_REPORT':
      return isRecord(value.summary) && Array.isArray(value.rows);
    case 'EXPENSE_REPORT':
    case 'SALES_REGISTER':
    case 'PURCHASE_REGISTER':
      return Array.isArray(value.rows);
    case 'GST_REPORT':
      return (
        isRecord(value.gstr1) &&
        isRecord(value.gstr1.summary) &&
        Array.isArray(value.gstr1.b2b_invoices) &&
        Array.isArray(value.gstr1.b2c_invoices) &&
        Array.isArray(value.gstr1.credit_notes) &&
        isRecord(value.gstr3b) &&
        isRecord(value.gstr3b.output_tax) &&
        isRecord(value.gstr3b.eligible_itc) &&
        isRecord(value.gstr3b.net_tax_position) &&
        Array.isArray(value.rates)
      );
    case 'CASH_BOOK':
    case 'BANK_BOOK':
      return Array.isArray(value.transactions);
  }
};

const getPeriodLabel = (filters: ReportFilters) => {
  if (filters.startDate || filters.endDate) {
    return `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}`;
  }
  return 'For all available dates (default)';
};

type PdfDocument = JsPdfType & {
  lastAutoTable?: { finalY: number };
};
type JsPdfConstructor = new (options?: {
  orientation?: 'portrait' | 'landscape' | 'p' | 'l';
  unit?: 'pt' | 'px' | 'in' | 'mm' | 'cm' | 'ex' | 'em' | 'pc';
  format?: string | number[];
}) => PdfDocument;
type AutoTableFn = (doc: PdfDocument, options: AutoTableUserOptions) => void;

interface ReportAccountRow {
  code?: string;
  name?: string;
  amount?: number | string;
  debit?: number | string;
  credit?: number | string;
}

interface PnlReportData {
  period?: { startDate?: string; endDate?: string };
  income?: { accounts?: ReportAccountRow[]; total_income?: number | string };
  expenses?: { accounts?: ReportAccountRow[]; total_expense?: number | string };
  net_profit?: number | string;
}

interface BalanceSheetReportData {
  as_of_date?: string;
  is_balanced?: boolean;
  assets?: { accounts?: ReportAccountRow[]; total_assets?: number | string };
  liabilities?: { accounts?: ReportAccountRow[]; total_liabilities?: number | string };
  equity?: { accounts?: ReportAccountRow[]; current_year_earnings?: number | string };
  total_liabilities_and_equity?: number | string;
}

interface CashFlowReportData {
  operating_activities?: { net_cash_from_operations?: number | string };
  investing_activities?: { net_cash_from_investing?: number | string };
  financing_activities?: { net_cash_from_financing?: number | string };
  unclassified_activities?: {
    net_cash_from_unclassified?: number | string;
    movements?: Array<{
      journal_entry_id: string;
      date: string;
      source_type?: string;
      description?: string | null;
      amount: number;
    }>;
  };
  opening_cash_balance?: number | string;
  closing_cash_balance?: number | string;
  net_change_in_cash?: number | string;
  reconciliation_difference?: number | string;
  is_reconciled?: boolean;
}

interface TrialBalanceReportData {
  as_of_date?: string;
  is_balanced?: boolean;
  total_debit?: number | string;
  total_credit?: number | string;
  accounts?: ReportAccountRow[];
}

interface CustomerLedgerRow {
  date?: string | Date;
  type?: string;
  ref_number?: string;
  description?: string;
  debit?: number | string;
  credit?: number | string;
  running_balance?: number | string;
  status?: string;
}

interface CustomerLedgerReportData {
  customer?: { name?: string; customer_code?: string };
  summary?: {
    opening_balance?: number | string;
    total_invoiced?: number | string;
    total_paid?: number | string;
    unallocated_advances?: number | string;
    outstanding_balance?: number | string;
  };
  ledger?: CustomerLedgerRow[];
  __filtered?: boolean;
}

interface AgeingReportData {
  as_of_date?: string;
  current?: number | string;
  days1_30?: number | string;
  days31_60?: number | string;
  days61_90?: number | string;
  above90?: number | string;
  total_outstanding?: number | string;
  total_payable?: number | string;
}

interface ExpenseReportRow {
  id: string;
  expense_number?: string;
  expense_date?: string | Date;
  category_id?: string;
  vendor_id?: string;
  category?: { name?: string } | null;
  vendor?: { name?: string } | null;
  description?: string;
  taxable_amount?: number | string;
  cgst_amount?: number | string;
  sgst_amount?: number | string;
  igst_amount?: number | string;
  total_amount?: number | string;
  payment_mode?: string;
  status?: string;
}

interface GstInvoiceRow {
  invoice_number?: string;
  invoice_date?: string | Date;
  customer_name?: string;
  customer_gstin?: string;
  taxable_value?: number | string;
  cgst?: number | string;
  sgst?: number | string;
  igst?: number | string;
  total_value?: number | string;
}

interface GstCreditNoteRow {
  credit_note_number?: string;
  credit_note_date?: string | Date;
  taxable_value?: number | string;
  cgst?: number | string;
  sgst?: number | string;
  igst?: number | string;
  cess?: number | string;
  total_value?: number | string;
}

interface GstTaxRateRow {
  name?: string;
  tax_name?: string;
  rate?: number | string;
  cgst_rate?: number | string;
  sgst_rate?: number | string;
  igst_rate?: number | string;
}

interface GstReportData {
  gstr1?: {
    summary?: {
      total_invoices?: number;
      total_taxable?: number | string;
      total_cgst?: number | string;
      total_sgst?: number | string;
      total_igst?: number | string;
      total_tax?: number | string;
    };
    b2b_invoices?: GstInvoiceRow[];
    b2c_invoices?: GstInvoiceRow[];
    credit_notes?: GstCreditNoteRow[];
  } | null;
  gstr3b?: {
    output_tax?: {
      taxable_value?: number | string;
      cgst?: number | string;
      sgst?: number | string;
      igst?: number | string;
      total_output_tax?: number | string;
    };
    eligible_itc?: {
      taxable_value?: number | string;
      cgst?: number | string;
      sgst?: number | string;
      igst?: number | string;
      total_itc?: number | string;
    };
    net_tax_position?: {
      cgst_payable?: number | string;
      sgst_payable?: number | string;
      igst_payable?: number | string;
      total_net_payable?: number | string;
    };
  } | null;
  rates?: GstTaxRateRow[];
  period?: { startDate: string; endDate: string };
}

interface CashBookTransactionRow {
  id: string;
  transaction_date?: string | Date;
  transaction_type?: string;
  reference_type?: string;
  reference_id?: string;
  description?: string;
  amount?: number | string;
  running_balance?: number | string;
  status?: string;
  is_reversal?: boolean;
}

interface CashBookReportData {
  account?: { account_name?: string; account_type?: string } | null;
  opening_balance?: number | string;
  closing_balance?: number | string;
  transactions?: CashBookTransactionRow[];
}

interface SalesRegisterRow {
  id: string;
  invoice_number?: string;
  invoice_date?: string | Date;
  customer_id?: string;
  customer?: { name?: string; gstin?: string } | null;
  status?: string;
  taxable_amount?: number | string;
  cgst_amount?: number | string;
  sgst_amount?: number | string;
  igst_amount?: number | string;
  total_amount?: number | string;
  balance_due?: number | string;
}

interface PurchaseRegisterRow {
  id: string;
  bill_number?: string;
  vendor_bill_number?: string;
  bill_date?: string | Date;
  vendor_id?: string;
  vendor?: { name?: string; gstin?: string } | null;
  status?: string;
  taxable_amount?: number | string;
  cgst_amount?: number | string;
  sgst_amount?: number | string;
  igst_amount?: number | string;
  total_amount?: number | string;
  balance_due?: number | string;
}

interface RequiresSelectionPlaceholder {
  requiresSelection: 'customer' | 'vendor' | 'account';
}

interface VendorLedgerReportData {
  vendor?: { name?: string; vendor_code?: string };
  summary?: {
    opening_balance?: number | string;
    total_invoiced?: number | string;
    total_paid?: number | string;
    outstanding_balance?: number | string;
  };
  ledger?: CustomerLedgerRow[];
}

interface VendorLedgerApiEntry {
  id: string;
  date: string | Date;
  type: string;
  reference?: string;
  description?: string;
  debit?: number | string;
  credit?: number | string;
  balance?: number | string;
  status?: string;
}

interface VendorLedgerApiData {
  vendor?: { name?: string; vendor_code?: string };
  summary?: {
    total_billed?: number | string;
    total_paid?: number | string;
    outstanding_balance?: number | string;
  };
  entries?: VendorLedgerApiEntry[];
}

interface PayrollReportRow {
  payroll_run_id: string;
  payroll_month: number;
  payroll_year: number;
  run_status: string;
  employee?: {
    employee_code?: string;
    name?: string;
    department?: string;
    designation?: string;
  } | null;
  gross_earnings?: number | string;
  total_deductions?: number | string;
  net_pay?: number | string;
  payment_status?: string;
  paid_amount?: number | string;
  remaining_amount?: number | string;
}

interface PayrollReportData {
  summary?: {
    posted_gross?: number | string;
    posted_deductions?: number | string;
    posted_net_pay?: number | string;
    posted_paid?: number | string;
    posted_remaining?: number | string;
    unposted_gross?: number | string;
    reversed_gross?: number | string;
  };
  accounting_reconciliation?: {
    payroll_journal_debits?: number | string;
    payroll_gross?: number | string;
    difference?: number | string;
    is_reconciled?: boolean;
  };
  rows?: PayrollReportRow[];
}

interface ReportsByTab {
  PNL: PnlReportData | null;
  BALANCE_SHEET: BalanceSheetReportData | null;
  CASH_FLOW: CashFlowReportData | null;
  TRIAL_BALANCE: TrialBalanceReportData | null;
  CUSTOMER_LEDGER: CustomerLedgerReportData | RequiresSelectionPlaceholder | null;
  VENDOR_LEDGER: VendorLedgerReportData | RequiresSelectionPlaceholder | null;
  RECEIVABLES_AGEING: AgeingReportData | null;
  PAYABLES_AGEING: AgeingReportData | null;
  PAYROLL_REPORT: PayrollReportData | null;
  EXPENSE_REPORT: { rows?: ExpenseReportRow[] } | null;
  GST_REPORT: GstReportData | null;
  CASH_BOOK: CashBookReportData | RequiresSelectionPlaceholder | null;
  BANK_BOOK: CashBookReportData | RequiresSelectionPlaceholder | null;
  SALES_REGISTER: { rows?: SalesRegisterRow[] } | null;
  PURCHASE_REGISTER: { rows?: PurchaseRegisterRow[] } | null;
}

const hasRequiresSelection = (
  value: unknown,
): value is RequiresSelectionPlaceholder =>
  Boolean(value && typeof value === 'object' && 'requiresSelection' in value);

export default function ReportsPage() {
  const user = useAuthStore((state) => state.user);
  const [activeReport, setActiveReport] = useState<ReportTab>('PNL');
  const [reports, setReports] = useState<ReportsByTab>(() => ({
    PNL: null,
    BALANCE_SHEET: null,
    CASH_FLOW: null,
    TRIAL_BALANCE: null,
    CUSTOMER_LEDGER: { requiresSelection: 'customer' },
    VENDOR_LEDGER: { requiresSelection: 'vendor' },
    RECEIVABLES_AGEING: null,
    PAYABLES_AGEING: null,
    PAYROLL_REPORT: null,
    EXPENSE_REPORT: null,
    GST_REPORT: null,
    CASH_BOOK: { requiresSelection: 'account' },
    BANK_BOOK: { requiresSelection: 'account' },
    SALES_REGISTER: null,
    PURCHASE_REGISTER: null,
  }));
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
      const requestId = report === 'PNL' ? ++pnlRequestSequence.current : null;
      if (report !== 'PNL') {
        if (activeRequests.current.has(report)) return;
        activeRequests.current.add(report);
      }
      setLoading((current) => ({ ...current, [report]: true }));
      setErrors((current) => ({ ...current, [report]: null }));

      try {
        let data: ReportsByTab[ReportTab] = null;

        if (report === 'PNL') {
          const params: Record<string, string> = {};
          if (filters.startDate) params.startDate = filters.startDate;
          if (filters.endDate) params.endDate = filters.endDate;
          const response = await api.get('/reports/profit-loss', { params });
          data = (response.data?.data as PnlReportData | undefined) ?? null;
        } else if (report === 'BALANCE_SHEET') {
          const params: Record<string, string> = {};
          if (filters.asOfDate) params.asOfDate = filters.asOfDate;
          const response = await api.get('/reports/balance-sheet', { params });
          data = (response.data?.data as BalanceSheetReportData | undefined) ?? null;
        } else if (report === 'CASH_FLOW') {
          const params: Record<string, string> = {};
          if (filters.startDate) params.startDate = filters.startDate;
          if (filters.endDate) params.endDate = filters.endDate;
          const response = await api.get('/reports/cash-flow', { params });
          data = (response.data?.data as CashFlowReportData | undefined) ?? null;
        } else if (report === 'TRIAL_BALANCE') {
          const params: Record<string, string> = {};
          if (filters.asOfDate) params.asOfDate = filters.asOfDate;
          const response = await api.get('/reports/trial-balance', { params });
          data = (response.data?.data as TrialBalanceReportData | undefined) ?? null;
        } else if (report === 'CUSTOMER_LEDGER') {
          if (!filters.customerId) {
            data = { requiresSelection: 'customer' };
          } else {
            const response = await api.get(`/customers/${filters.customerId}/ledger`);
            const ledgerData = (response.data?.data as CustomerLedgerReportData | undefined) ?? null;
            if (
              !ledgerData ||
              !isRecord(ledgerData.summary) ||
              !Array.isArray(ledgerData.ledger)
            ) {
              throw new Error('Customer ledger response has an invalid structure.');
            }
            data = ledgerData
              ? filterCustomerLedger(
                  ledgerData,
                  filters.startDate || undefined,
                  filters.endDate || undefined,
                )
              : null;
          }
        } else if (report === 'VENDOR_LEDGER') {
          if (!filters.vendorId) {
            data = { requiresSelection: 'vendor' };
          } else {
            const response = await api.get(`/vendors/${filters.vendorId}/ledger`, {
              params: {
                ...(filters.startDate ? { startDate: filters.startDate } : {}),
                ...(filters.endDate ? { endDate: filters.endDate } : {}),
              },
            });
            const ledgerData = (response.data?.data as VendorLedgerApiData | undefined) ?? null;
            if (
              !ledgerData ||
              !isRecord(ledgerData.summary) ||
              !Array.isArray(ledgerData.entries)
            ) {
              throw new Error('Vendor ledger response has an invalid structure.');
            }
            const entries = ledgerData.entries;
            const firstEntry = entries[0];
            const openingBalance = firstEntry
              ? n(firstEntry.balance) - n(firstEntry.credit) + n(firstEntry.debit)
              : n(ledgerData?.summary?.outstanding_balance);
            data = ledgerData
              ? {
                  vendor: ledgerData.vendor,
                  summary: {
                    opening_balance: openingBalance,
                    total_invoiced: n(ledgerData.summary?.total_billed),
                    total_paid: n(ledgerData.summary?.total_paid),
                    outstanding_balance: n(ledgerData.summary?.outstanding_balance),
                  },
                  ledger: entries.map((entry) => ({
                    date: entry.date,
                    type: entry.type,
                    ref_number: entry.reference,
                    description: entry.description,
                    debit: entry.debit,
                    credit: entry.credit,
                    running_balance: entry.balance,
                    status: entry.status,
                  })),
                }
              : null;
          }
        } else if (report === 'RECEIVABLES_AGEING') {
          const response = await api.get('/reports/receivables-ageing', {
            params: filters.asOfDate ? { asOfDate: filters.asOfDate } : {},
          });
          data = (response.data?.data as AgeingReportData | undefined) ?? null;
        } else if (report === 'PAYABLES_AGEING') {
          const response = await api.get('/reports/payables-ageing', {
            params: filters.asOfDate ? { asOfDate: filters.asOfDate } : {},
          });
          data = (response.data?.data as AgeingReportData | undefined) ?? null;
        } else if (report === 'PAYROLL_REPORT') {
          const params: Record<string, string> = {};
          if (filters.startDate) params.startDate = filters.startDate;
          if (filters.endDate) params.endDate = filters.endDate;
          if (filters.financialYearId) params.financialYearId = filters.financialYearId;
          if (filters.status) params.status = filters.status;
          const response = await api.get('/reports/payroll', { params });
          data = (response.data?.data as PayrollReportData | undefined) ?? null;
        } else if (report === 'EXPENSE_REPORT') {
          const response = await api.get('/expenses');
          const items = requireArrayPayload<ExpenseReportRow>(response.data?.data, 'Expenses');
          const rows = items.filter((item) => {
            if (item.status !== 'POSTED') return false;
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
          if (filters.financialYearId) params.financialYearId = filters.financialYearId;
          const [gstr1Res, gstr3bRes, ratesRes] = await Promise.all([
            api.get('/reports/gstr1', { params }),
            api.get('/reports/gstr3b', { params }),
            api.get('/gst/rates'),
          ]);
          const gstr1 = gstr1Res.data?.data;
          const gstr3b = gstr3bRes.data?.data;
          if (!isRecord(gstr1) || !isRecord(gstr3b)) {
            throw new Error('GST report response has an invalid structure.');
          }
          data = {
            gstr1: gstr1 as GstReportData['gstr1'],
            gstr3b: gstr3b as GstReportData['gstr3b'],
            rates: requireArrayPayload<GstTaxRateRow>(ratesRes.data?.data, 'GST rates'),
            period: { startDate: filters.startDate || '', endDate: filters.endDate || '' },
          };
        } else if (report === 'CASH_BOOK' || report === 'BANK_BOOK') {
          if (!filters.accountId) {
            data = { requiresSelection: 'account' };
          } else {
            const response = await api.get(`/cash-bank/accounts/${filters.accountId}/transactions`, {
              params: {
                ...(filters.startDate ? { startDate: filters.startDate } : {}),
                ...(filters.endDate ? { endDate: filters.endDate } : {}),
              },
            });
            const txData = (response.data?.data as CashBookReportData | undefined) ?? null;
            data = txData;
          }
        } else if (report === 'SALES_REGISTER') {
          const response = await api.get('/invoices');
          const items = requireArrayPayload<SalesRegisterRow>(response.data?.data, 'Sales register');
          const rows = items.filter((inv) => {
            if (!POSTED_SALES_STATUSES.has(String(inv.status))) return false;
            if (!inDateRange(inv.invoice_date, filters.startDate, filters.endDate)) return false;
            if (filters.customerId && inv.customer_id !== filters.customerId) return false;
            if (filters.status && String(inv.status) !== filters.status) return false;
            return true;
          });
          data = { rows };
        } else if (report === 'PURCHASE_REGISTER') {
          const response = await api.get('/vendor-bills');
          const items = requireArrayPayload<PurchaseRegisterRow>(response.data?.data, 'Purchase register');
          const rows = items.filter((bill) => {
            if (!['POSTED', 'PARTIALLY_PAID', 'PAID'].includes(String(bill.status))) return false;
            if (!inDateRange(bill.bill_date, filters.startDate, filters.endDate)) return false;
            if (filters.vendorId && bill.vendor_id !== filters.vendorId) return false;
            if (filters.status && String(bill.status) !== filters.status) return false;
            return true;
          });
          data = { rows };
        }

        if (
          !hasRequiresSelection(data) &&
          !isValidReportPayload(report, data)
        ) {
          throw new Error(`${report} response has an invalid structure.`);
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
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadReport('PNL', createEmptyReportFilters());
      void loadReport('BALANCE_SHEET', createEmptyReportFilters());
      void loadReport('CASH_FLOW', createEmptyReportFilters());
      void loadReport('VENDOR_LEDGER', createEmptyReportFilters());
      void loadReport('PAYROLL_REPORT', createEmptyReportFilters());
    });
    return () => {
      active = false;
    };
  }, [loadReport]);

  useEffect(() => {
    if (financialYearsLoading || initialPnlLoadStarted.current) return;

    const activeFinancialYear = financialYears.find(
      (financialYear) => financialYear.status === 'ACTIVE',
    );
    if (!activeFinancialYear) {
      let active = true;
      void Promise.resolve().then(() => {
        if (!active) return;
        setLoading((current) => ({ ...current, PNL: false }));
        setFilterErrors((current) => ({
          ...current,
          PNL: 'No active financial year is available. Select a financial year or enter custom dates.',
        }));
      });
      return () => {
        active = false;
      };
    }

    const startDate = toDateInputValue(activeFinancialYear.start_date);
    const endDate = toDateInputValue(activeFinancialYear.end_date);
    if (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) {
      let active = true;
      void Promise.resolve().then(() => {
        if (!active) return;
        setLoading((current) => ({ ...current, PNL: false }));
        setFilterErrors((current) => ({
          ...current,
          PNL: 'The active financial year has invalid dates. Select another year or enter custom dates.',
        }));
      });
      return () => {
        active = false;
      };
    }

    const filters = {
      ...createEmptyReportFilters(),
      financialYearId: activeFinancialYear.id,
      startDate,
      endDate,
    };
    initialPnlLoadStarted.current = true;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setDraftFilters((current) => ({ ...current, PNL: filters }));
      setAppliedFilters((current) => ({ ...current, PNL: filters }));
      void loadReport('PNL', filters);
    });
    return () => {
      active = false;
    };
  }, [financialYears, financialYearsLoading, loadReport]);

  useEffect(() => {
    const report = activeReport;

    if (SELECTION_REQUIRED_REPORTS.has(report)) {
      const applied = appliedFilters[report];
      if (!hasValidSelectionForReport(report, applied)) {
        const requirement = getSelectionRequirement(report);
        let active = true;
        void Promise.resolve().then(() => {
          if (!active) return;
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
        });
        return () => {
          active = false;
        };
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
        interface RawNamedEntity {
          id: string;
          name: string;
          customer_code?: string;
          vendor_code?: string;
        }
        setCustomers(
          requireArrayPayload<RawNamedEntity>(customersRes.data?.data, 'Customers').map((c) => ({
            id: c.id,
            label: `${c.name}${c.customer_code ? ` (${c.customer_code})` : ''}`,
          })),
        );
        setVendors(
          requireArrayPayload<RawNamedEntity>(vendorsRes.data?.data, 'Vendors').map((v) => ({
            id: v.id,
            label: `${v.name}${v.vendor_code ? ` (${v.vendor_code})` : ''}`,
          })),
        );
        setExpenseCategories(
          requireArrayPayload<RawNamedEntity>(categoriesRes.data?.data, 'Expense categories').map((c) => ({
            id: c.id,
            label: c.name,
          })),
        );
        setCashBankAccounts(
          requireArrayPayload<CashBankOption>(accountsRes.data?.data, 'Cash and bank accounts'),
        );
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
  const canPrintSelectedReport =
    !loading[activeReport] &&
    !errors[activeReport] &&
    (hasReportData(selectedReportData) ||
      isRenderableEmptyReportPayload(activeReport, selectedReportData)) &&
    !hasRequiresSelection(selectedReportData);

  const handlePrintReport = async () => {
    if (!canPrintSelectedReport) return;
    try {
      await printElementWithCompanyPdfFooter(
        document.getElementById('m5-report-print-root'),
      );
    } catch (error: unknown) {
      alert(
        error instanceof Error ? error.message : 'Unable to print the report.',
      );
    }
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
    if (
      activeReport === 'BALANCE_SHEET' ||
      activeReport === 'TRIAL_BALANCE' ||
      activeReport === 'RECEIVABLES_AGEING' ||
      activeReport === 'PAYABLES_AGEING'
    ) {
      updateActiveDraftFilters({
        financialYearId,
        startDate: '',
        endDate: '',
        asOfDate: endDate,
      });
    } else {
      updateActiveDraftFilters({ financialYearId, startDate, endDate, asOfDate: '' });
    }
  };

  const applyReportFilters = () => {
    const filters = { ...activeDraftFilters };
    let error: string | null = null;

    if (
      activeReport === 'BALANCE_SHEET' ||
      activeReport === 'TRIAL_BALANCE' ||
      activeReport === 'RECEIVABLES_AGEING' ||
      activeReport === 'PAYABLES_AGEING'
    ) {
      if (filters.asOfDate && !isValidDate(filters.asOfDate)) error = 'Enter a valid As of Date.';
    } else if (
      ['CUSTOMER_LEDGER', 'VENDOR_LEDGER'].includes(activeReport) &&
      filters.startDate &&
      filters.endDate &&
      filters.startDate > filters.endDate
    ) {
      error = 'Start Date must be on or before End Date.';
    } else if ((filters.startDate && !isValidDate(filters.startDate)) || (filters.endDate && !isValidDate(filters.endDate))) {
      error = 'Enter valid Start and End dates.';
    } else if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
      error = 'Start Date must be on or before End Date.';
    }

    if (!error && activeReport === 'CUSTOMER_LEDGER' && !filters.customerId) {
      error = 'Select a customer to view the Customer Ledger.';
    }
    if (!error && activeReport === 'VENDOR_LEDGER' && !filters.vendorId) {
      error = 'Select a vendor to view the Vendor Ledger.';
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
    if (SELECTION_REQUIRED_REPORTS.has(activeReport)) {
      setReports((current) => ({
        ...current,
        [activeReport]: {
          requiresSelection: getSelectionRequirement(activeReport) || 'account',
        },
      }));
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
        activeReport,
        selectedReportData,
        {
          ...appliedFilters[activeReport],
          reportLabel: reportLabels[activeReport],
          generatedAt: new Date().toISOString(),
        },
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
    report === 'VENDOR_LEDGER' ||
    report === 'PAYROLL_REPORT' ||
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
      const jsPdfModule = (await import('jspdf')) as {
        jsPDF?: JsPdfConstructor;
        default?: JsPdfConstructor;
      };
      const JsPdfCtor = jsPdfModule.jsPDF ?? jsPdfModule.default;
      const autoTableModule = (await import('jspdf-autotable')) as {
        default?: AutoTableFn;
        autoTable?: AutoTableFn;
      };
      const autoTableFn = autoTableModule.default ?? autoTableModule.autoTable;
      if (!JsPdfCtor || !autoTableFn) throw new Error('PDF libraries unavailable');

      const report = activeReport;
      const filters = appliedFilters[report];
      const doc = new JsPdfCtor({ orientation: isLandscapeReport(report) ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
      const pageWidth = doc.internal.pageSize.getWidth();
      const marginX = 10;
      let y = 38;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const meta: string[] = [];
      if (filters.financialYearId) meta.push(`Financial Year ID: ${filters.financialYearId}`);
      if (filters.asOfDate) meta.push(`As of: ${filters.asOfDate}`);
      if (filters.startDate || filters.endDate) meta.push(`Period: ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}`);
      if (report === 'CUSTOMER_LEDGER') {
        const ledgerReport = reports.CUSTOMER_LEDGER;
        const c = ledgerReport && !hasRequiresSelection(ledgerReport) ? ledgerReport.customer || {} : {};
        meta.push(`Customer: ${c.name || '-'}${c.customer_code ? ` (${c.customer_code})` : ''}`);
      }
      if (report === 'VENDOR_LEDGER') {
        const ledgerReport = reports.VENDOR_LEDGER;
        const vendor = ledgerReport && !hasRequiresSelection(ledgerReport) ? ledgerReport.vendor || {} : {};
        meta.push(`Vendor: ${vendor.name || '-'}`);
      }
      if (report === 'CASH_BOOK' || report === 'BANK_BOOK') {
        const bookReport = reports[report];
        const a = bookReport && !hasRequiresSelection(bookReport) ? bookReport.account || {} : {};
        meta.push(`Account: ${a.account_name || '-'}${a.account_type ? ` (${a.account_type})` : ''}`);
      }
      if (report === 'RECEIVABLES_AGEING' || report === 'PAYABLES_AGEING') meta.push(`As of: ${filters.asOfDate || 'Today'}`);
      meta.push(`Generated: ${new Date().toLocaleString()}`);
      meta.forEach((line) => {
        const wrapped = doc.splitTextToSize(line, pageWidth - marginX * 2);
        doc.text(wrapped, marginX, y);
        y += wrapped.length * 4.2;
      });
      y += 2;

      const commonTable = (
        head: RowInput[],
        body: RowInput[],
        options: Partial<AutoTableUserOptions> = {},
      ) => {
        autoTableFn(doc, {
          startY: y,
          head,
          body: body.length ? body : [['No records available']],
          theme: 'grid',
          styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak', valign: 'middle', lineColor: [232, 237, 243], lineWidth: 0.2 },
          headStyles: { fillColor: [246, 248, 251], textColor: [23, 34, 58], fontStyle: 'bold' },
          margin: { left: marginX, right: marginX, top: 36, bottom: 10 },
          rowPageBreak: 'avoid',
          showHead: 'everyPage',
          ...options,
        });
        y = doc.lastAutoTable?.finalY ? doc.lastAutoTable.finalY + 6 : y + 6;
      };

      if (report === 'PNL') {
        const data = reports.PNL;
        commonTable([['Revenue / Operating Income', 'Amount']], [...(data?.income?.accounts || []).map((a) => [String(a.name ?? ''), formatPdfMoney(a.amount)]), [{ content: 'Total Income (A)', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.income?.total_income), styles: { fontStyle: 'bold', halign: 'right' } }]], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        commonTable([['Operating Expenses', 'Amount']], [...(data?.expenses?.accounts || []).map((a) => [String(a.name ?? ''), formatPdfMoney(a.amount)]), [{ content: 'Total Expenses (B)', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.expenses?.total_expense), styles: { fontStyle: 'bold', halign: 'right' } }]], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        commonTable([['Result', 'Amount']], [[{ content: 'Net Profit / (Loss) (A - B)', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.net_profit), styles: { fontStyle: 'bold', halign: 'right' } }]], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
      } else if (report === 'BALANCE_SHEET') {
        const data = reports.BALANCE_SHEET;
        const rows: RowInput[] = [];
        (data?.assets?.accounts || []).forEach((a) => rows.push(['Assets', String(a.name ?? ''), formatPdfMoney(a.amount)]));
        rows.push(['Assets', 'Total Assets', formatPdfMoney(data?.assets?.total_assets)]);
        (data?.liabilities?.accounts || []).forEach((a) => rows.push(['Liabilities', String(a.name ?? ''), formatPdfMoney(a.amount)]));
        rows.push(['Liabilities', 'Total Liabilities', formatPdfMoney(data?.liabilities?.total_liabilities)]);
        (data?.equity?.accounts || []).forEach((a) => rows.push(['Equity', String(a.name ?? ''), formatPdfMoney(a.amount)]));
        if (data?.equity?.current_year_earnings != null) rows.push(['Equity', 'Current Year Earnings (P&L)', formatPdfMoney(data.equity.current_year_earnings)]);
        rows.push([{ content: 'Total', styles: { fontStyle: 'bold' } }, { content: 'Total Liabilities & Equity', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.total_liabilities_and_equity), styles: { fontStyle: 'bold', halign: 'right' } }]);
        commonTable([['Section', 'Account / Line Item', 'Amount']], rows, { columnStyles: { 2: { halign: 'right', cellWidth: 45 } } });
      } else if (report === 'CASH_FLOW') {
        const data = reports.CASH_FLOW;
        commonTable([['Activity', 'Amount']], [
          ['Opening Cash & Cash Equivalents', formatPdfMoney(data?.opening_cash_balance)],
          ['Cash Flow from Operating Activities', formatPdfMoney(data?.operating_activities?.net_cash_from_operations)],
          ['Cash Flow from Investing Activities', formatPdfMoney(data?.investing_activities?.net_cash_from_investing)],
          ['Cash Flow from Financing Activities', formatPdfMoney(data?.financing_activities?.net_cash_from_financing)],
          ['Unclassified Cash Movements', formatPdfMoney(data?.unclassified_activities?.net_cash_from_unclassified)],
          [{ content: 'Net Change in Cash & Cash Equivalents', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.net_change_in_cash), styles: { fontStyle: 'bold', halign: 'right' } }],
          ['Closing Cash & Cash Equivalents', formatPdfMoney(data?.closing_cash_balance)],
          ['Reconciliation Difference', formatPdfMoney(data?.reconciliation_difference)],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        if (data?.unclassified_activities?.movements?.length) {
          commonTable([['Date', 'Source Type', 'Description', 'Cash Movement']], data.unclassified_activities.movements.map((movement) => [
            toDateString(movement.date),
            String(movement.source_type || 'UNKNOWN'),
            String(movement.description || movement.journal_entry_id),
            formatPdfMoney(movement.amount),
          ]), { styles: { fontSize: 7.5, cellPadding: 1.8 } });
        }
      } else if (report === 'TRIAL_BALANCE') {
        const data = reports.TRIAL_BALANCE;
        const accounts = Array.isArray(data?.accounts) ? data.accounts : [];
        const body: RowInput[] = accounts.map((a) => [String(a.code ?? ''), String(a.name ?? ''), formatPdfMoney(a.debit), formatPdfMoney(a.credit)]);
        if (accounts.length === 0) body.push(['-', 'No account entries available', formatPdfMoney(0), formatPdfMoney(0)]);
        body.push([{ content: 'TOTAL', colSpan: 2, styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.total_debit ?? 0), styles: { fontStyle: 'bold', halign: 'right' } }, { content: formatPdfMoney(data?.total_credit ?? 0), styles: { fontStyle: 'bold', halign: 'right' } }]);
        commonTable([['Account Code', 'Account Name', 'Debit', 'Credit']], body, { columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' } } });
      } else if (report === 'CUSTOMER_LEDGER') {
        const ledgerReport = reports.CUSTOMER_LEDGER;
        const data = ledgerReport && !hasRequiresSelection(ledgerReport) ? ledgerReport : null;
        const summary = data?.summary || {};
        commonTable([['Summary', 'Amount']], [
          ['Opening Balance', formatPdfMoney(summary.opening_balance)],
          ['Total Invoiced', formatPdfMoney(summary.total_invoiced)],
          ['Total Paid', formatPdfMoney(summary.total_paid)],
          ['Unallocated Advances', formatPdfMoney(summary.unallocated_advances)],
          [{ content: 'Outstanding Balance', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(summary.outstanding_balance), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        const rows = Array.isArray(data?.ledger) ? data.ledger : [];
        commonTable([['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance']], rows.map((row) => [toDateString(row.date), String(row.type ?? ''), String(row.ref_number ?? ''), String(row.description ?? ''), formatPdfMoney(row.debit), formatPdfMoney(row.credit), formatPdfMoney(row.running_balance)]), { styles: { fontSize: 7.5, cellPadding: 1.8, overflow: 'linebreak' }, columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } });
      } else if (report === 'VENDOR_LEDGER') {
        const ledgerReport = reports.VENDOR_LEDGER;
        const data = ledgerReport && !hasRequiresSelection(ledgerReport) ? ledgerReport : null;
        const summary = data?.summary || {};
        commonTable([['Summary', 'Amount']], [
          ['Opening Balance', formatPdfMoney(summary.opening_balance)],
          ['Total Billed', formatPdfMoney(summary.total_invoiced)],
          ['Total Paid', formatPdfMoney(summary.total_paid)],
          [{ content: 'Closing Balance', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(summary.outstanding_balance), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        const rows = Array.isArray(data?.ledger) ? data.ledger : [];
        commonTable([['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance']], rows.map((row) => [toDateString(row.date), String(row.type ?? ''), String(row.ref_number ?? ''), String(row.description ?? ''), formatPdfMoney(row.debit), formatPdfMoney(row.credit), formatPdfMoney(row.running_balance)]), { styles: { fontSize: 7.5, cellPadding: 1.8, overflow: 'linebreak' }, columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } } });
      } else if (report === 'PAYROLL_REPORT') {
        const data = reports.PAYROLL_REPORT;
        commonTable([['Payroll Summary', 'Amount']], [
          ['Posted Gross', formatPdfMoney(data?.summary?.posted_gross)],
          ['Posted Deductions', formatPdfMoney(data?.summary?.posted_deductions)],
          ['Posted Net Pay', formatPdfMoney(data?.summary?.posted_net_pay)],
          ['Paid', formatPdfMoney(data?.summary?.posted_paid)],
          ['Remaining Payable', formatPdfMoney(data?.summary?.posted_remaining)],
          ['Unposted Gross', formatPdfMoney(data?.summary?.unposted_gross)],
          ['Reversed Gross (excluded)', formatPdfMoney(data?.summary?.reversed_gross)],
          ['Payroll Journal Debits', formatPdfMoney(data?.accounting_reconciliation?.payroll_journal_debits)],
          ['Reconciliation Difference', formatPdfMoney(data?.accounting_reconciliation?.difference)],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        const rows = data?.rows || [];
        commonTable([['Period', 'Employee', 'Run Status', 'Payment Status', 'Gross', 'Deductions', 'Net', 'Paid', 'Remaining']], rows.map((row) => [
          `${row.payroll_year}-${String(row.payroll_month).padStart(2, '0')}`,
          row.employee ? `${row.employee.name || ''} (${row.employee.employee_code || ''})` : '-',
          String(row.run_status || ''),
          String(row.payment_status || ''),
          formatPdfMoney(row.gross_earnings),
          formatPdfMoney(row.total_deductions),
          formatPdfMoney(row.net_pay),
          formatPdfMoney(row.paid_amount),
          formatPdfMoney(row.remaining_amount),
        ]), { styles: { fontSize: 7, cellPadding: 1.6, overflow: 'linebreak' } });
      } else if (report === 'RECEIVABLES_AGEING' || report === 'PAYABLES_AGEING') {
        const data = reports[report];
        const total = report === 'RECEIVABLES_AGEING' ? data?.total_outstanding : data?.total_payable;
        commonTable([['Bucket', 'Amount']], [
          ['Current', formatPdfMoney(data?.current)],
          ['1-30 Days', formatPdfMoney(data?.days1_30)],
          ['31-60 Days', formatPdfMoney(data?.days31_60)],
          ['61-90 Days', formatPdfMoney(data?.days61_90)],
          ['Above 90 Days', formatPdfMoney(data?.above90)],
          [{ content: 'Total', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(total), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
      } else if (report === 'EXPENSE_REPORT') {
        const data = reports.EXPENSE_REPORT;
        const rows = Array.isArray(data?.rows) ? data.rows : [];
        const body: RowInput[] = rows.length ? rows.map((r) => [toDateString(r.expense_date), String(r.category?.name ?? '-'), String(r.description ?? '-'), formatPdfMoney(r.total_amount)]) : [['-', '-', 'No expense records available', formatPdfMoney(0)]];
        body.push([{ content: 'Total Expenses', colSpan: 3, styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(rows.length ? sumBy(rows, (r) => r.total_amount) : 0), styles: { fontStyle: 'bold', halign: 'right' } }]);
        commonTable([['Date', 'Category', 'Description', 'Amount']], body, { columnStyles: { 3: { halign: 'right', cellWidth: 40 } } });
      } else if (report === 'GST_REPORT') {
        const data = reports.GST_REPORT;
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
        commonTable([['Type', 'Invoice No', 'Date', 'Customer', 'GSTIN', 'Taxable', 'GST', 'Total']], invoices.map((i, idx) => [idx < b2b.length ? 'B2B' : 'B2C', String(i.invoice_number ?? ''), toDateString(i.invoice_date), String(i.customer_name ?? ''), String(i.customer_gstin ?? ''), formatPdfMoney(i.taxable_value), formatPdfMoney(n(i.cgst) + n(i.sgst) + n(i.igst)), formatPdfMoney(i.total_value)]), { styles: { fontSize: 7, cellPadding: 1.6, overflow: 'linebreak' }, columnStyles: { 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } } });
        commonTable([['Credit Note No', 'Date', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total']], (g1.credit_notes || []).map((note) => [
          String(note.credit_note_number || ''),
          toDateString(note.credit_note_date),
          formatPdfMoney(note.taxable_value),
          formatPdfMoney(note.cgst),
          formatPdfMoney(note.sgst),
          formatPdfMoney(note.igst),
          formatPdfMoney(note.total_value),
        ]), { styles: { fontSize: 7.5, cellPadding: 1.8 } });
        commonTable([['GSTR-3B Summary', 'Value']], [
          ['Output Taxable', formatPdfMoney(g3.output_tax?.taxable_value)],
          ['Output Tax', formatPdfMoney(g3.output_tax?.total_output_tax)],
          ['Eligible ITC', formatPdfMoney(g3.eligible_itc?.total_itc)],
          [{ content: 'Total Net Payable', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(g3.net_tax_position?.total_net_payable), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        if (rates.length) commonTable([['Rate Name', 'Rate %', 'CGST %', 'SGST %', 'IGST %']], rates.map((r) => [String(r.name ?? r.tax_name ?? ''), String(r.rate ?? ''), String(r.cgst_rate ?? ''), String(r.sgst_rate ?? ''), String(r.igst_rate ?? '')]));
      } else if (report === 'CASH_BOOK' || report === 'BANK_BOOK') {
        const bookReport = reports[report];
        const data = bookReport && !hasRequiresSelection(bookReport) ? bookReport : null;
        const txs = Array.isArray(data?.transactions) ? data.transactions : [];
        commonTable([['Balance', 'Amount']], [
          ['Opening Balance', formatPdfMoney(data?.opening_balance)],
          [{ content: 'Closing Balance', styles: { fontStyle: 'bold' } }, { content: formatPdfMoney(data?.closing_balance), styles: { fontStyle: 'bold', halign: 'right' } }],
        ], { columnStyles: { 1: { halign: 'right', cellWidth: 45 } } });
        commonTable([['Date', 'Type', 'Reference', 'Description', 'Amount', 'Running Balance']], txs.map((t) => [toDateString(t.transaction_date), String(t.transaction_type ?? ''), `${t.reference_type || '-'}${t.reference_id ? `: ${String(t.reference_id).slice(0, 8)}` : ''}`, String(t.description ?? ''), formatPdfMoney(t.amount), formatPdfMoney(t.running_balance)]), { styles: { fontSize: 7.5, cellPadding: 1.8, overflow: 'linebreak' }, columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' } } });
      } else if (report === 'SALES_REGISTER') {
        const rows = Array.isArray(reports.SALES_REGISTER?.rows) ? reports.SALES_REGISTER.rows : [];
        const body: RowInput[] = rows.length ? rows.map((r) => [String(r.invoice_number ?? ''), toDateString(r.invoice_date), String(r.customer?.name ?? '-'), formatPdfMoney(r.taxable_amount), formatPdfMoney(r.cgst_amount), formatPdfMoney(r.sgst_amount), formatPdfMoney(r.igst_amount), formatPdfMoney(r.total_amount)]) : [['-', '-', 'No sales records available', formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0)]];
        body.push(        [{ content: 'Total Sales', colSpan: 3, styles: { fontStyle: 'bold' as const } }, ...[
          sumBy(rows, (r) => r.taxable_amount),
          sumBy(rows, (r) => r.cgst_amount),
          sumBy(rows, (r) => r.sgst_amount),
          sumBy(rows, (r) => r.igst_amount),
          sumBy(rows, (r) => r.total_amount),
        ].map((value) => ({ content: formatPdfMoney(value), styles: { fontStyle: 'bold' as const, halign: 'right' as const } }))]);
        commonTable([['Invoice No', 'Date', 'Customer', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total']], body, { columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } } });
      } else if (report === 'PURCHASE_REGISTER') {
        const rows = Array.isArray(reports.PURCHASE_REGISTER?.rows) ? reports.PURCHASE_REGISTER.rows : [];
        const body: RowInput[] = rows.length ? rows.map((r) => [String(r.bill_number ?? ''), toDateString(r.bill_date), String(r.vendor?.name ?? '-'), formatPdfMoney(r.taxable_amount), formatPdfMoney(r.cgst_amount), formatPdfMoney(r.sgst_amount), formatPdfMoney(r.igst_amount), formatPdfMoney(r.total_amount)]) : [['-', '-', 'No purchase records available', formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0), formatPdfMoney(0)]];
        body.push(        [{ content: 'Total Purchases', colSpan: 3, styles: { fontStyle: 'bold' as const } }, ...[
          sumBy(rows, (r) => r.taxable_amount),
          sumBy(rows, (r) => r.cgst_amount),
          sumBy(rows, (r) => r.sgst_amount),
          sumBy(rows, (r) => r.igst_amount),
          sumBy(rows, (r) => r.total_amount),
        ].map((value) => ({ content: formatPdfMoney(value), styles: { fontStyle: 'bold' as const, halign: 'right' as const } }))]);
        commonTable([['Bill No', 'Date', 'Vendor', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total']], body, { columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } } });
      } else {
        commonTable([['Info']], [[`${reportLabels[report]} data is not available for PDF export.`]]);
      }

      await addCompanyPdfHeaders(doc, reportLabels[report], y);
      doc.save(`report-${String(report).toLowerCase()}-${new Date().toISOString().slice(0, 10)}.pdf`);
    } catch (error) {
      console.error(error);
      alert('PDF export failed. Please try again.');
    } finally {
      setPdfExporting(false);
    }
  };


  const cashAccounts = useMemo(
    () => cashBankAccounts.filter((a) => a.is_active !== false && CASH_ACCOUNT_TYPES.has(a.account_type)),
    [cashBankAccounts],
  );
  const bankAccounts = useMemo(
    () => cashBankAccounts.filter((a) => a.is_active !== false && BANK_ACCOUNT_TYPES.has(a.account_type)),
    [cashBankAccounts],
  );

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
    if (hasRequiresSelection(selectedReportData)) {
      return (
        <div className="m5-no-print rounded-xl border border-[#e8edf3] bg-white p-8 text-center text-sm text-[#758195]">
          {selectedReportData.requiresSelection === 'customer'
            ? 'Select a customer and click Apply to view the Customer Ledger.'
            : selectedReportData.requiresSelection === 'vendor'
              ? 'Select a vendor and click Apply to view the Vendor Ledger.'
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
    if (activeReport === 'PNL' && pnl) {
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
              {pnl.income?.accounts?.map((acc) => (
                <div key={acc.code} className="py-2.5 flex justify-between"><span className="text-[#17223a] font-medium">{acc.name}</span><span className="font-bold text-[#17223a]">{formatINR(acc.amount)}</span></div>
              ))}
              <div className="py-2.5 flex justify-between font-bold text-[#17223a] bg-[#edf6f4] px-3 rounded-lg border border-[#1b9e76]/20"><span>Total Income (A):</span><span className="text-[#1b9e76]">{formatINR(pnl.income?.total_income)}</span></div>
            </div>
          </div>
          <div className="space-y-3">
            <h3 className="font-bold text-xs uppercase text-[#17223a] tracking-wider">Operating Expenses</h3>
            <div className="divide-y divide-[#e8edf3] text-xs">
              {pnl.expenses?.accounts?.map((acc) => (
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
    if (activeReport === 'BALANCE_SHEET' && balanceSheet) {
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
              <div className="divide-y divide-[#e8edf3]">{balanceSheet.assets?.accounts?.map((acc) => (<div key={acc.code} className="py-2 flex justify-between"><span className="text-[#17223a]">{acc.name}</span><span className="font-semibold text-[#17223a]">{formatINR(acc.amount)}</span></div>))}</div>
              <div className="p-3 bg-[#edf6f4] border border-[#d5e0dd] rounded-lg flex justify-between font-bold text-[#173e48]"><span>Total Assets:</span><span>{formatINR(balanceSheet.assets?.total_assets)}</span></div>
            </div>
            <div className="space-y-4">
              <h3 className="font-bold text-xs uppercase text-[#17223a] tracking-wider pb-1 border-b border-[#e8edf3]">II. Liabilities & Equity</h3>
              <div className="space-y-2"><div className="text-[11px] font-bold text-[#8993a5] uppercase">Liabilities</div><div className="divide-y divide-[#e8edf3]">{balanceSheet.liabilities?.accounts?.map((acc) => (<div key={acc.code} className="py-2 flex justify-between"><span className="text-[#17223a]">{acc.name}</span><span className="font-semibold text-[#17223a]">{formatINR(acc.amount)}</span></div>))}</div></div>
              <div className="space-y-2 pt-2 border-t border-[#e8edf3]"><div className="text-[11px] font-bold text-[#8993a5] uppercase">Equity</div><div className="divide-y divide-[#e8edf3]">{balanceSheet.equity?.accounts?.map((acc) => (<div key={acc.code} className="py-2 flex justify-between"><span className="text-[#17223a]">{acc.name}</span><span className="font-semibold text-[#17223a]">{formatINR(acc.amount)}</span></div>))}<div className="py-2 flex justify-between text-[#173e48] font-semibold"><span>Current Year Earnings (P&L):</span><span>{formatINR(balanceSheet.equity?.current_year_earnings)}</span></div></div></div>
              <div className="p-3 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Total Liabilities & Equity:</span><span>{formatINR(balanceSheet.total_liabilities_and_equity)}</span></div>
            </div>
          </div>
          <div className={`p-4 rounded-xl flex items-center justify-between border ${balanceSheet.is_balanced ? 'bg-[#edf6f4] border-[#1b9e76]/30 text-[#1b9e76]' : 'bg-[#feecef] border-[#d75a67]/30 text-[#d75a67]'}`}><div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-[#1b9e76]" /><span className="font-bold text-xs">Accounting Equation Verified: Assets = Liabilities + Equity</span></div><span className="text-xs font-bold font-mono">{formatINR(balanceSheet.assets?.total_assets)} = {formatINR(balanceSheet.total_liabilities_and_equity)}</span></div>
        </div>
      );
    }
    if (activeReport === 'CASH_FLOW' && cashFlow) {
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-8 shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-6">
          <div className="text-center pb-4 border-b border-[#e8edf3]">
            <h2 className="text-lg font-bold text-[#17223a]">Durozen Technologies Pvt. Ltd.</h2>
            <div className="text-xs font-bold text-[#173e48] uppercase tracking-wider mt-0.5">Cash Flow Statement</div>
            <div className="text-xs text-[#758195] mt-1">{formatCashFlowPeriod(appliedFilters.CASH_FLOW)}</div>
          </div>
          <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3"><div className="text-[#758195]">Opening Cash & Cash Equivalents</div><div className="font-bold">{formatINR(cashFlow.opening_cash_balance)}</div></div>
            <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3"><div className="text-[#758195]">Closing Cash & Cash Equivalents</div><div className="font-bold">{formatINR(cashFlow.closing_cash_balance)}</div></div>
          </div>
          <div className="space-y-4 text-xs">
            <div className="p-4 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Cash Flow from Operating Activities:</span><span className="text-[#173e48]">{formatINR(cashFlow.operating_activities?.net_cash_from_operations)}</span></div>
            <div className="p-4 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Cash Flow from Investing Activities:</span><span className="text-[#17223a]">{formatINR(cashFlow.investing_activities?.net_cash_from_investing)}</span></div>
            <div className="p-4 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg flex justify-between font-bold text-[#17223a]"><span>Cash Flow from Financing Activities:</span><span className="text-[#17223a]">{formatINR(cashFlow.financing_activities?.net_cash_from_financing)}</span></div>
            <div className="p-4 bg-[#fff9ed] border border-[#d5ad78]/40 rounded-lg flex justify-between font-bold text-[#17223a]"><span>Unclassified Cash Movements:</span><span>{formatINR(cashFlow.unclassified_activities?.net_cash_from_unclassified)}</span></div>
            <div className="p-4 bg-[#173e48] text-white border border-[#42636b] rounded-lg flex justify-between font-bold text-sm shadow-sm"><span>Net Change in Cash & Cash Equivalents:</span><span className="text-[#d5ad78]">{formatINR(cashFlow.net_change_in_cash)}</span></div>
            <div className={`rounded-lg border p-3 font-semibold ${cashFlow.is_reconciled ? 'border-[#1b9e76]/30 bg-[#edf6f4] text-[#1b7a4a]' : 'border-[#d75a67]/30 bg-[#feecef] text-[#a63b48]'}`} role={cashFlow.is_reconciled ? 'status' : 'alert'}>
              {cashFlow.is_reconciled
                ? 'Reconciled: opening balance + net movement = closing balance.'
                : `Cash flow does not reconcile. Difference: ${formatINR(cashFlow.reconciliation_difference)}.`}
            </div>
            {(cashFlow.unclassified_activities?.movements?.length || 0) > 0 && (
              <p className="text-[11px] text-[#758195]">Some movements lack an SRS-defined activity classification and are shown separately rather than assigned to operating, investing, or financing.</p>
            )}
          </div>
        </div>
      );
    }

    const period = appliedFilters[activeReport].asOfDate
      ? `As of ${appliedFilters[activeReport].asOfDate}`
      : getPeriodLabel(appliedFilters[activeReport]);

    if (activeReport === 'TRIAL_BALANCE' && reports.TRIAL_BALANCE) {
      const tb = reports.TRIAL_BALANCE;
      const accounts = Array.isArray(tb.accounts) ? tb.accounts : [];
      const hasEntries = accounts.length > 0;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Trial Balance</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹)</p></div>
          {renderTable(
            ['Account Code', 'Account Name', 'Debit', 'Credit'],
            hasEntries ? (
              accounts.map((a) => (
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
    if (activeReport === 'CUSTOMER_LEDGER' && reports.CUSTOMER_LEDGER && !hasRequiresSelection(reports.CUSTOMER_LEDGER)) {
      const c = reports.CUSTOMER_LEDGER;
      const ledgerRows = c.ledger || [];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Customer Ledger</h2><p className="text-xs text-[#758195]">{c.customer?.name} {c.customer?.customer_code ? `(${c.customer.customer_code})` : ''} · {period} (Amounts in INR ₹)</p></div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Opening Balance</div><div className="font-bold">{formatINR(c.summary?.opening_balance)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Total Invoiced</div><div className="font-bold">{formatINR(c.summary?.total_invoiced)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Total Receipts</div><div className="font-bold">{formatINR(c.summary?.total_paid)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Unallocated Advances</div><div className="font-bold">{formatINR(c.summary?.unallocated_advances)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Outstanding</div><div className="font-bold">{formatINR(c.summary?.outstanding_balance)}</div></div>
          </div>
          {renderTable(['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance', 'Status'], ledgerRows.map((r, i) => (
            <tr key={`${r.ref_number}-${i}`}><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.date)}</td><td className="px-3 py-2">{r.type}</td><td className="px-3 py-2">{r.ref_number}</td><td className="px-3 py-2">{r.description}</td><td className="px-3 py-2">{formatINR(r.debit)}</td><td className="px-3 py-2">{formatINR(r.credit)}</td><td className="px-3 py-2 font-semibold">{formatINR(r.running_balance)}</td><td className="px-3 py-2">{r.status}</td></tr>
          )))}
          <p className="text-[11px] text-[#758195]">Opening balance, period totals, and running balances are recalculated from the full customer ledger for the selected date range. Unallocated advances remain separately identified.</p>
        </div>
      );
    }
    if (activeReport === 'VENDOR_LEDGER' && reports.VENDOR_LEDGER && !hasRequiresSelection(reports.VENDOR_LEDGER)) {
      const vendorLedger = reports.VENDOR_LEDGER;
      const ledgerRows = vendorLedger.ledger || [];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Vendor Ledger</h2><p className="text-xs text-[#758195]">{vendorLedger.vendor?.name} · {period} (Amounts in INR ₹)</p></div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Opening Balance</div><div className="font-bold">{formatINR(vendorLedger.summary?.opening_balance)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Total Billed</div><div className="font-bold">{formatINR(vendorLedger.summary?.total_invoiced)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Total Paid</div><div className="font-bold">{formatINR(vendorLedger.summary?.total_paid)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Closing Balance</div><div className="font-bold">{formatINR(vendorLedger.summary?.outstanding_balance)}</div></div>
          </div>
          {renderTable(['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance', 'Status'], ledgerRows.map((row, index) => (
            <tr key={`${row.ref_number}-${index}`}><td className="px-3 py-2 whitespace-nowrap">{toDateString(row.date)}</td><td className="px-3 py-2">{row.type}</td><td className="px-3 py-2">{row.ref_number}</td><td className="px-3 py-2">{row.description}</td><td className="px-3 py-2">{formatINR(row.debit)}</td><td className="px-3 py-2">{formatINR(row.credit)}</td><td className="px-3 py-2 font-semibold">{formatINR(row.running_balance)}</td><td className="px-3 py-2">{row.status || '-'}</td></tr>
          )))}
          <p className="text-[11px] text-[#758195]">Date filters and running balances are supplied by the existing Vendor Ledger API.</p>
        </div>
      );
    }
    if ((activeReport === 'RECEIVABLES_AGEING' || activeReport === 'PAYABLES_AGEING') && reports[activeReport]) {
      const d = reports[activeReport]!;
      const total = activeReport === 'RECEIVABLES_AGEING' ? d.total_outstanding : d.total_payable;
      const ageingBuckets: Array<{ label: string; key: 'current' | 'days1_30' | 'days31_60' | 'days61_90' | 'above90' }> = [
        { label: 'Current', key: 'current' },
        { label: '1-30 Days', key: 'days1_30' },
        { label: '31-60 Days', key: 'days31_60' },
        { label: '61-90 Days', key: 'days61_90' },
        { label: 'Above 90 Days', key: 'above90' },
      ];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">{reportLabels[activeReport]}</h2><p className="text-xs text-[#758195]">As of {d.as_of_date || appliedFilters[activeReport].asOfDate || 'today'} · includes prior financial years (Amounts in INR ₹)</p></div>
          {renderTable(['Bucket', 'Amount (INR)'], (
            <>
              {ageingBuckets.map(({ label, key }) => (
                <tr key={key}><td className="px-3 py-2">{label}</td><td className="px-3 py-2 font-semibold">{formatINR(d[key])}</td></tr>
              ))}
            </>
          ), <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2">Total</td><td className="px-3 py-2">{formatINR(total)}</td></tr></tfoot>)}
        </div>
      );
    }
    if (activeReport === 'PAYROLL_REPORT' && reports.PAYROLL_REPORT) {
      const payroll = reports.PAYROLL_REPORT;
      const rows = payroll.rows || [];
      const summary = payroll.summary || {};
      const reconciliation = payroll.accounting_reconciliation;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Payroll Report</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹)</p></div>
          <div className="grid grid-cols-2 gap-3 text-xs md:grid-cols-3">
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Posted Gross</div><div className="font-bold">{formatINR(summary.posted_gross)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Posted Deductions</div><div className="font-bold">{formatINR(summary.posted_deductions)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Posted Net Pay</div><div className="font-bold">{formatINR(summary.posted_net_pay)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Paid</div><div className="font-bold">{formatINR(summary.posted_paid)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Remaining Payable</div><div className="font-bold">{formatINR(summary.posted_remaining)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Unposted Gross</div><div className="font-bold">{formatINR(summary.unposted_gross)}</div></div>
          </div>
          {reconciliation && (
            <div className={`rounded-lg border p-3 text-xs font-semibold ${reconciliation.is_reconciled ? 'border-[#1b9e76]/30 bg-[#edf6f4] text-[#1b7a4a]' : 'border-[#d75a67]/30 bg-[#feecef] text-[#a63b48]'}`} role={reconciliation.is_reconciled ? 'status' : 'alert'}>
              Payroll journals {reconciliation.is_reconciled ? 'reconcile' : 'do not reconcile'} to posted payroll gross. Difference: {formatINR(reconciliation.difference)}.
            </div>
          )}
          {renderTable(['Payroll Period', 'Employee', 'Run Status', 'Payment Status', 'Gross', 'Deductions', 'Net Pay', 'Paid', 'Remaining'], rows.length ? rows.map((row, index) => (
            <tr key={`${row.payroll_run_id}-${row.employee?.employee_code || index}`}>
              <td className="px-3 py-2 whitespace-nowrap">{String(row.payroll_year)}-{String(row.payroll_month).padStart(2, '0')}</td>
              <td className="px-3 py-2">{row.employee ? `${row.employee.name} (${row.employee.employee_code})` : '-'}</td>
              <td className="px-3 py-2">{row.run_status}</td><td className="px-3 py-2">{row.payment_status || '-'}</td>
              <td className="px-3 py-2">{formatINR(row.gross_earnings)}</td><td className="px-3 py-2">{formatINR(row.total_deductions)}</td>
              <td className="px-3 py-2">{formatINR(row.net_pay)}</td><td className="px-3 py-2">{formatINR(row.paid_amount)}</td>
              <td className="px-3 py-2 font-semibold">{formatINR(row.remaining_amount)}</td>
            </tr>
          )) : <tr><td className="px-3 py-6 text-center text-sm text-[#758195]" colSpan={9}>No payroll records available</td></tr>)}
          <p className="text-[11px] text-[#758195]">Unposted and reversed runs are excluded from posted payroll totals. Employee bank and government identifier fields are not exposed.</p>
        </div>
      );
    }
    if (activeReport === 'EXPENSE_REPORT' && reports.EXPENSE_REPORT) {
      const rows = Array.isArray(reports.EXPENSE_REPORT.rows) ? reports.EXPENSE_REPORT.rows : [];
      const hasEntries = rows.length > 0;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">Expense Report</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹). Client-side date/category/vendor filters applied to existing expenses API data.</p></div>
          {renderTable(
            ['Date', 'Category', 'Description', 'Amount'],
            hasEntries ? (
              rows.map((r) => (
                <tr key={r.id}><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.expense_date)}</td><td className="px-3 py-2">{r.category?.name || '-'}</td><td className="px-3 py-2">{r.description}</td><td className="px-3 py-2 font-semibold">{formatINR(r.total_amount)}</td></tr>
              ))
            ) : (
              <tr><td className="px-3 py-6 text-center text-sm text-[#758195]" colSpan={4}>No expense records available</td></tr>
            ),
            <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2" colSpan={3}>Total Expenses</td><td className="px-3 py-2">{formatINR(hasEntries ? sumBy(rows, (r) => r.total_amount) : 0)}</td></tr></tfoot>,
          )}
        </div>
      );
    }
    if (activeReport === 'GST_REPORT' && reports.GST_REPORT) {
      const g1 = reports.GST_REPORT.gstr1 || {};
      const g3 = reports.GST_REPORT.gstr3b || {};
      const g1Rows = [...(g1.b2b_invoices || []).map((i) => ({ ...i, __type: 'B2B' })), ...(g1.b2c_invoices || []).map((i) => ({ ...i, __type: 'B2C' }))];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-6">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">GST Report</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹). Based on existing GSTR-1/GSTR-3B/GST rates APIs.</p></div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Output Tax</div><div className="font-bold">{formatINR(g3.output_tax?.total_output_tax)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Eligible ITC</div><div className="font-bold">{formatINR(g3.eligible_itc?.total_itc)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">Net Payable</div><div className="font-bold">{formatINR(g3.net_tax_position?.total_net_payable)}</div></div>
            <div className="rounded-lg border p-3"><div className="text-[#758195]">GSTR-1 Invoices</div><div className="font-bold">{g1.summary?.total_invoices ?? 0}</div></div>
          </div>
          <div><h3 className="font-bold text-sm mb-2">GSTR-1 (Sales)</h3>{renderTable(['Type','Invoice No','Date','Customer','GSTIN','Taxable','CGST','SGST','IGST','Total'], g1Rows.map((i, idx) => (<tr key={`${i.invoice_number}-${idx}`}><td className="px-3 py-2">{i.__type}</td><td className="px-3 py-2">{i.invoice_number}</td><td className="px-3 py-2 whitespace-nowrap">{toDateString(i.invoice_date)}</td><td className="px-3 py-2">{i.customer_name}</td><td className="px-3 py-2">{i.customer_gstin}</td><td className="px-3 py-2">{formatINR(i.taxable_value)}</td><td className="px-3 py-2">{formatINR(i.cgst)}</td><td className="px-3 py-2">{formatINR(i.sgst)}</td><td className="px-3 py-2">{formatINR(i.igst)}</td><td className="px-3 py-2 font-semibold">{formatINR(i.total_value)}</td></tr>)))}</div>
          <div><h3 className="font-bold text-sm mb-2">GSTR-1 Credit Notes</h3>{renderTable(['Credit Note No','Date','Taxable','CGST','SGST','IGST','Total'], (g1.credit_notes || []).map((note) => (<tr key={note.credit_note_number}><td className="px-3 py-2">{note.credit_note_number}</td><td className="px-3 py-2 whitespace-nowrap">{toDateString(note.credit_note_date)}</td><td className="px-3 py-2">{formatINR(note.taxable_value)}</td><td className="px-3 py-2">{formatINR(note.cgst)}</td><td className="px-3 py-2">{formatINR(note.sgst)}</td><td className="px-3 py-2">{formatINR(note.igst)}</td><td className="px-3 py-2 font-semibold">{formatINR(note.total_value)}</td></tr>)))}</div>
          <div><h3 className="font-bold text-sm mb-2">GSTR-3B Summary</h3>{renderTable(['Section','Taxable','CGST','SGST','IGST','Total'], (<>
            <tr><td className="px-3 py-2">Output Tax</td><td className="px-3 py-2">{formatINR(g3.output_tax?.taxable_value)}</td><td className="px-3 py-2">{formatINR(g3.output_tax?.cgst)}</td><td className="px-3 py-2">{formatINR(g3.output_tax?.sgst)}</td><td className="px-3 py-2">{formatINR(g3.output_tax?.igst)}</td><td className="px-3 py-2 font-semibold">{formatINR(g3.output_tax?.total_output_tax)}</td></tr>
            <tr><td className="px-3 py-2">Eligible ITC</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.taxable_value)}</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.cgst)}</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.sgst)}</td><td className="px-3 py-2">{formatINR(g3.eligible_itc?.igst)}</td><td className="px-3 py-2 font-semibold">{formatINR(g3.eligible_itc?.total_itc)}</td></tr>
            <tr className="font-bold bg-[#f6f8fb]"><td className="px-3 py-2">Net Payable</td><td className="px-3 py-2"></td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.cgst_payable)}</td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.sgst_payable)}</td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.igst_payable)}</td><td className="px-3 py-2">{formatINR(g3.net_tax_position?.total_net_payable)}</td></tr>
          </>))}</div>
        </div>
      );
    }
    if ((activeReport === 'CASH_BOOK' || activeReport === 'BANK_BOOK') && reports[activeReport] && !hasRequiresSelection(reports[activeReport])) {
      const bookData = reports[activeReport] as CashBookReportData;
      const account = bookData.account || {};
      const txs = bookData.transactions || [];
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">{reportLabels[activeReport]}</h2><p className="text-xs text-[#758195]">{account.account_name} ({account.account_type}) · {period} (Amounts in INR ₹)</p></div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3"><div className="text-[#758195]">Opening Balance</div><div className="font-bold text-[#173e48]">{formatINR(bookData.opening_balance)}</div></div>
            <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3"><div className="text-[#758195]">Closing Balance</div><div className="font-bold text-[#173e48]">{formatINR(bookData.closing_balance)}</div></div>
          </div>
          {renderTable(['Date', 'Type', 'Reference', 'Description', 'Amount', 'Running Balance'], txs.map((t) => (
            <tr key={t.id}><td className="px-3 py-2 whitespace-nowrap">{toDateString(t.transaction_date)}</td><td className="px-3 py-2">{t.transaction_type}</td><td className="px-3 py-2">{t.reference_type || '-'}{t.reference_id ? `: ${String(t.reference_id).slice(0,8)}` : ''}</td><td className="px-3 py-2">{t.description || '-'}</td><td className="px-3 py-2 font-semibold">{formatINR(t.amount)}</td><td className="px-3 py-2 font-semibold">{formatINR(t.running_balance)}</td></tr>
          )))}
          <p className="text-[11px] text-[#758195]">Transactions and period balances are supplied by the cash/bank API for the selected account and date range.</p>
        </div>
      );
    }
    if (activeReport === 'SALES_REGISTER' && reports.SALES_REGISTER) {
      const rows = Array.isArray(reports.SALES_REGISTER.rows) ? reports.SALES_REGISTER.rows : [];
      const hasEntries = rows.length > 0;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">{reportLabels[activeReport]}</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹). Posted/non-draft sales invoices from existing invoices API. Client-side filters applied where selected.</p></div>
          {renderTable(
            ['Invoice No', 'Date', 'Customer', 'Taxable Amount', 'CGST', 'SGST', 'IGST', 'Total'],
            hasEntries ? (
              rows.map((r) => (
                <tr key={r.id}><td className="px-3 py-2">{r.invoice_number}</td><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.invoice_date)}</td><td className="px-3 py-2">{r.customer?.name || '-'}</td><td className="px-3 py-2">{formatINR(r.taxable_amount)}</td><td className="px-3 py-2">{formatINR(r.cgst_amount)}</td><td className="px-3 py-2">{formatINR(r.sgst_amount)}</td><td className="px-3 py-2">{formatINR(r.igst_amount)}</td><td className="px-3 py-2 font-semibold">{formatINR(r.total_amount)}</td></tr>
              ))
            ) : (
              <tr><td className="px-3 py-6 text-center text-sm text-[#758195]" colSpan={8}>No sales records available</td></tr>
            ),
            <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2" colSpan={3}>Total Sales</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.taxable_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.cgst_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.sgst_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.igst_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.total_amount))}</td></tr></tfoot>,
          )}
        </div>
      );
    }
    if (activeReport === 'PURCHASE_REGISTER' && reports.PURCHASE_REGISTER) {
      const rows = Array.isArray(reports.PURCHASE_REGISTER.rows) ? reports.PURCHASE_REGISTER.rows : [];
      const hasEntries = rows.length > 0;
      return (
        <div id="m5-report-print-root" className="bg-white rounded-xl border border-[#e8edf3] p-6 space-y-4">
          <div className="border-b border-[#e8edf3] pb-3"><h2 className="text-lg font-bold text-[#17223a]">{reportLabels[activeReport]}</h2><p className="text-xs text-[#758195]">{period} (Amounts in INR ₹). Vendor bills from existing vendor-bills API. Client-side filters applied where selected.</p></div>
          {renderTable(
            ['Bill No', 'Date', 'Vendor', 'Taxable Amount', 'CGST', 'SGST', 'IGST', 'Total'],
            hasEntries ? (
              rows.map((r) => (
                <tr key={r.id}><td className="px-3 py-2">{r.bill_number}</td><td className="px-3 py-2 whitespace-nowrap">{toDateString(r.bill_date)}</td><td className="px-3 py-2">{r.vendor?.name || '-'}</td><td className="px-3 py-2">{formatINR(r.taxable_amount)}</td><td className="px-3 py-2">{formatINR(r.cgst_amount)}</td><td className="px-3 py-2">{formatINR(r.sgst_amount)}</td><td className="px-3 py-2">{formatINR(r.igst_amount)}</td><td className="px-3 py-2 font-semibold">{formatINR(r.total_amount)}</td></tr>
              ))
            ) : (
              <tr><td className="px-3 py-6 text-center text-sm text-[#758195]" colSpan={8}>No purchase records available</td></tr>
            ),
            <tfoot className="bg-[#f6f8fb] font-bold"><tr><td className="px-3 py-2" colSpan={3}>Total Purchases</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.taxable_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.cgst_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.sgst_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.igst_amount))}</td><td className="px-3 py-2">{formatINR(sumBy(rows, (r) => r.total_amount))}</td></tr></tfoot>,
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

          <div className="m5-no-print space-y-3 rounded-xl border border-[#e8edf3] bg-white p-4">
              <div className="flex flex-wrap items-end gap-3">
                {(activeReport === 'PNL' || activeReport === 'BALANCE_SHEET' || activeReport === 'CASH_FLOW' || activeReport === 'TRIAL_BALANCE' || activeReport === 'CUSTOMER_LEDGER' || activeReport === 'VENDOR_LEDGER' || activeReport === 'RECEIVABLES_AGEING' || activeReport === 'PAYABLES_AGEING' || activeReport === 'PAYROLL_REPORT' || activeReport === 'EXPENSE_REPORT' || activeReport === 'GST_REPORT' || activeReport === 'CASH_BOOK' || activeReport === 'BANK_BOOK' || activeReport === 'SALES_REGISTER' || activeReport === 'PURCHASE_REGISTER') && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Financial Year
                    <select value={activeDraftFilters.financialYearId} onChange={(event) => handleFinancialYearChange(event.target.value)} disabled={financialYearsLoading || financialYears.length === 0} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80] disabled:bg-[#f6f8fb]">
                      <option value="">Custom dates / no financial year</option>
                      {financialYears.map((year) => <option key={year.id} value={year.id}>FY {year.name} ({toDateInputValue(year.start_date)} to {toDateInputValue(year.end_date)})</option>)}
                    </select>
                  </label>
                )}
                {(activeReport === 'BALANCE_SHEET' || activeReport === 'TRIAL_BALANCE' || activeReport === 'RECEIVABLES_AGEING' || activeReport === 'PAYABLES_AGEING') ? (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">As of Date<input type="date" value={activeDraftFilters.asOfDate} onChange={(event) => updateActiveDraftFilters({ asOfDate: event.target.value, financialYearId: '' })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]" /></label>
                ) : (
                  <>
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Start Date<input type="date" value={activeDraftFilters.startDate} onChange={(event) => updateActiveDraftFilters({ startDate: event.target.value, financialYearId: '' })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]" /></label>
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">End Date<input type="date" value={activeDraftFilters.endDate} onChange={(event) => updateActiveDraftFilters({ endDate: event.target.value, financialYearId: '' })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]" /></label>
                  </>
                )}
                {activeReport === 'CUSTOMER_LEDGER' && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Customer<select value={activeDraftFilters.customerId} onChange={(e) => updateActiveDraftFilters({ customerId: e.target.value })} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">Select customer</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
                )}
                {activeReport === 'VENDOR_LEDGER' && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Vendor<select value={activeDraftFilters.vendorId} onChange={(e) => updateActiveDraftFilters({ vendorId: e.target.value })} className="min-w-[220px] rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">Select vendor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select></label>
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
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Status<select value={activeDraftFilters.status} onChange={(e) => updateActiveDraftFilters({ status: e.target.value })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">All posted</option>{['POSTED','PARTIALLY_PAID','PAID'].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
                )}
                {activeReport === 'PAYROLL_REPORT' && (
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#17223a]">Payroll Status<select value={activeDraftFilters.status} onChange={(e) => updateActiveDraftFilters({ status: e.target.value })} className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-medium"><option value="">All statuses</option>{['DRAFT','CALCULATED','APPROVED','POSTED','PARTIALLY_PAID','PAID','REVERSED'].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
                )}
                <div className="flex items-center gap-2">
                  <button type="button" onClick={applyReportFilters} disabled={loading[activeReport] && activeReport !== 'PNL'} className="rounded-lg bg-[#173e48] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#214e58] disabled:cursor-not-allowed disabled:opacity-50">Apply</button>
                  <button type="button" onClick={clearReportFilters} disabled={loading[activeReport] && activeReport !== 'PNL'} className="rounded-lg border border-[#e8edf3] px-3.5 py-2 text-xs font-semibold text-[#758195] hover:bg-[#f6f8fb] disabled:cursor-not-allowed disabled:opacity-50">Clear</button>
                </div>
              </div>
              {financialYearsLoading && <p className="text-xs text-[#758195]" role="status">Loading financial years...</p>}
              {financialYearsError && <p className="text-xs text-[#a63b48]" role="alert">{financialYearsError}</p>}
              {referenceError && <p className="text-xs text-[#a63b48]" role="alert">{referenceError}</p>}
              {filterErrors[activeReport] && <p className="text-xs text-[#a63b48]" role="alert">{filterErrors[activeReport]}</p>}
              {(activeReport === 'BALANCE_SHEET' || activeReport === 'TRIAL_BALANCE') && <p className="text-xs text-[#758195]">Selecting a financial year sets the {activeReport === 'TRIAL_BALANCE' ? 'Trial Balance as-of date' : 'Balance Sheet date'} to that year&apos;s end date.</p>}
              {(activeReport === 'RECEIVABLES_AGEING' || activeReport === 'PAYABLES_AGEING') && <p className="text-xs text-[#758195]">Ageing includes eligible open documents from all financial years as of the selected date.</p>}
            </div>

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
