'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import PaginationControls from '../../components/PaginationControls';
import RowsPerPageSelect from '../../components/RowsPerPageSelect';
import {
  formatINR,
  formatDate,
  getBusinessDateInputValue,
  numberToIndianWords,
} from '../../lib/format';
import api, { getApiErrorMessage } from '../../lib/api';
import {
  printElementWithCompanyPdfFooter,
} from '../../lib/company-pdf-footer';
import {
  filterCustomerLedgerRows,
  formatCustomerLedgerBalance,
} from '../customers/customer-ledger-utils';
import {
  PlusCircle,
  ArrowDownRight,
  X,
  Search,
  Eye,
  Printer,
  RotateCcw,
  FileText,
  AlertTriangle,
  Clock,
  Users,
  Check,
  CreditCard,
  Layers,
  DollarSign,
  Download,
  History,
  BookOpen,
  Calendar,
  FileX,
  Phone,
  XCircle,
} from 'lucide-react';

const MAX_RECEIPT_AMOUNT = 5_000_000;
const RUPEE_AMOUNT_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const NEW_INVOICE_NUMBER_PATTERN = /^DZT\/INV\/[0-9]{4}-[0-9]{2}\/[0-9]{4,}$/;

type ReceivablesClassificationFilter = 'ALL' | 'NEW' | 'EXISTING';

const isNewInvoiceNumber = (invoiceNumber?: string | null) =>
  NEW_INVOICE_NUMBER_PATTERN.test(invoiceNumber || '');

const receiptMatchesReceivablesFilter = (
  receipt: ReceiptRecord,
  filter: ReceivablesClassificationFilter,
) => {
  if (filter === 'ALL') return true;
  const invoiceNumbers =
    receipt.allocations?.flatMap((allocation) =>
      allocation.invoice ? [allocation.invoice.invoice_number] : [],
    ) || [];
  return filter === 'NEW'
    ? invoiceNumbers.some(isNewInvoiceNumber)
    : invoiceNumbers.some((invoiceNumber) => !isNewInvoiceNumber(invoiceNumber));
};

interface ActiveFinancialYear {
  name: string;
  start_date: string;
  end_date: string;
}

type Amount = number | string | null | undefined;

interface CustomerSummary {
  id: string;
  name?: string;
  customer_code?: string;
  billing_address?: string;
  business_name?: string;
  email?: string;
  gstin?: string;
  mobile?: string;
  state?: string;
  state_code?: string | number;
  status?: string;
}

interface CustomerRecord extends CustomerSummary {
  name: string;
}

interface InvoiceRecord {
  id: string;
  customer_id: string;
  invoice_number?: string | null;
  customer_name?: string;
  invoice_date: string;
  due_date: string;
  total_amount?: Amount;
  amount_paid?: Amount;
  balance_due?: Amount;
  ageing_bucket?: string;
  days_overdue?: number;
}

interface BankAccount {
  id: string;
  account_name?: string;
  name?: string;
  current_balance?: Amount;
}

interface ReceiptAllocation {
  invoice_id: string;
  allocated_amount: Amount;
  invoice?: InvoiceRecord;
}

interface ReceiptRecord {
  id: string;
  customer_id?: string;
  customer?: CustomerSummary;
  receipt_number: string;
  status?: string;
  payment_date?: string;
  payment_mode?: string;
  receiving_account?: BankAccount;
  reference_number?: string;
  amount?: Amount;
  unallocated_amount?: Amount;
  remarks?: string;
  created_at?: string;
  reversal_reason?: string;
  allocations?: ReceiptAllocation[];
}

interface CustomerAgeingRow {
  customer_id: string;
  customer_name?: string;
  gstin?: string;
  current?: Amount;
  days1_30?: Amount;
  days31_60?: Amount;
  days61_90?: Amount;
  above90?: Amount;
  total_receivable?: Amount;
}

interface AgeingSummary {
  current?: Amount;
  days1_30?: Amount;
  days31_60?: Amount;
  days61_90?: Amount;
  above90?: Amount;
  total_outstanding?: Amount;
  total_advances?: Amount;
  new_receivables?: Amount;
  existing_receivables?: Amount;
}

interface AgeingData {
  summary: AgeingSummary;
  customers: CustomerAgeingRow[];
  invoices: InvoiceRecord[];
}

interface LedgerEntry {
  date: string;
  type?: string;
  ref_number?: string;
  description?: string;
  debit: number;
  credit: number;
  running_balance?: Amount;
}

interface CustomerLedgerData {
  customer?: CustomerSummary;
  summary?: {
    opening_balance?: Amount;
    total_invoiced?: Amount;
    total_paid?: Amount;
    unallocated_advances?: Amount;
    outstanding_balance?: Amount;
  };
  ledger?: LedgerEntry[];
}

interface AuditLog {
  action?: string;
  created_at?: string;
  user?: { name?: string; email?: string };
  notes?: string;
  new_values?: { reason?: string };
}

interface ReceiptHistory extends ReceiptRecord {
  audit_logs?: AuditLog[];
}

interface InvoicePaymentAllocation {
  allocated_amount?: Amount;
  created_at?: string;
  payment?: ReceiptRecord;
}

interface RequestError {
  response?: {
    data?: {
      error?: { message?: string };
    };
  };
}

interface ReceivablesData {
  receipts: ReceiptRecord[];
  ageing: AgeingData;
  customers: CustomerRecord[];
  bankAccounts: BankAccount[];
}

const dateOnly = (value: string) => value.slice(0, 10);
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const formatFinancialYearDate = (value: string) => {
  const [year, month, day] = dateOnly(value).split('-');
  return `${day}-${MONTH_NAMES[Number(month) - 1]}-${year}`;
};

const receiptDateFinancialYearError = (value: string, financialYear: ActiveFinancialYear) => {
  const date = dateOnly(value);
  const startDate = dateOnly(financialYear.start_date);
  const endDate = dateOnly(financialYear.end_date);
  if (date < startDate || date > endDate) {
    return `Receipt Date must be within the active Financial Year (${formatFinancialYearDate(financialYear.start_date)} to ${formatFinancialYearDate(financialYear.end_date)}).`;
  }
  return '';
};

export default function ReceivablesPage() {
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [ageingData, setAgeingData] = useState<AgeingData>({
    summary: {
      current: 0,
      days1_30: 0,
      days31_60: 0,
      days61_90: 0,
      above90: 0,
      total_outstanding: 0,
      total_advances: 0,
      new_receivables: 0,
      existing_receivables: 0,
    },
    customers: [],
    invoices: [],
  });
  const [loading, setLoading] = useState(true);
  const [hasLoadedData, setHasLoadedData] = useState(false);
  const [dataLoadError, setDataLoadError] = useState<string | null>(null);

  // Tab & Filters
  const [activeTab, setActiveTab] = useState<'INVOICES' | 'RECEIPTS' | 'CUSTOMER_AGEING' | 'CUSTOMER_LEDGER'>('INVOICES');
  const [searchTerm, setSearchTerm] = useState('');
  const [customerFilter, setCustomerFilter] = useState('ALL');
  const [bucketFilter, setBucketFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [invoiceReceivablesFilter, setInvoiceReceivablesFilter] =
    useState<ReceivablesClassificationFilter>('ALL');
  const [receiptReceivablesFilter, setReceiptReceivablesFilter] =
    useState<ReceivablesClassificationFilter>('ALL');
  const [invoiceTablePage, setInvoiceTablePage] = useState(1);
  const [invoiceTablePageSize, setInvoiceTablePageSize] = useState(10);
  const [receiptTablePage, setReceiptTablePage] = useState(1);
  const [receiptTablePageSize, setReceiptTablePageSize] = useState(10);
  const [ageingTablePage, setAgeingTablePage] = useState(1);
  const [ageingTablePageSize, setAgeingTablePageSize] = useState(10);

  // Modals
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showAllocateModal, setShowAllocateModal] = useState(false);
  const [showReverseModal, setShowReverseModal] = useState(false);
  const [selectedVoucher, setSelectedVoucher] = useState<ReceiptRecord | null>(null);
  const [activeReceiptTab, setActiveReceiptTab] = useState<'VOUCHER' | 'ALLOCATIONS' | 'HISTORY' | 'REVERSE'>('VOUCHER');

  // Invoice Payment History Modal State (Multiple Payments on Invoice)
  const [selectedInvoiceForPayments, setSelectedInvoiceForPayments] = useState<InvoiceRecord | null>(null);
  const [invoicePaymentsList, setInvoicePaymentsList] = useState<InvoicePaymentAllocation[]>([]);
  const [loadingInvoicePayments, setLoadingInvoicePayments] = useState(false);

  // Receipt Complete History & Audit Modal State
  const [selectedReceiptForHistory, setSelectedReceiptForHistory] = useState<ReceiptRecord | null>(null);
  const [receiptHistoryData, setReceiptHistoryData] = useState<ReceiptHistory | null>(null);
  const [loadingReceiptHistory, setLoadingReceiptHistory] = useState(false);

  // Customer Ledger Tab State
  const [selectedLedgerCustomerId, setSelectedLedgerCustomerId] = useState('');
  const [selectedLedgerCustomer, setSelectedLedgerCustomer] =
    useState<CustomerRecord | null>(null);
  const [ledgerCustomerSearchValue, setLedgerCustomerSearchValue] = useState('');
  const [ledgerCustomerSuggestions, setLedgerCustomerSuggestions] = useState<CustomerRecord[]>([]);
  const [ledgerCustomerSearchLoading, setLedgerCustomerSearchLoading] = useState(false);
  const [ledgerCustomerSearchError, setLedgerCustomerSearchError] = useState('');
  const [showLedgerCustomerSuggestions, setShowLedgerCustomerSuggestions] = useState(false);
  const [activeLedgerCustomerSuggestionIndex, setActiveLedgerCustomerSuggestionIndex] = useState(-1);
  const ledgerCustomerSearchContainerRef = useRef<HTMLDivElement | null>(null);
  const ledgerRequestRef = useRef(0);
  const [tabLedgerData, setTabLedgerData] = useState<CustomerLedgerData | null>(null);
  const [tabLedgerLoading, setTabLedgerLoading] = useState(false);
  const [tabLedgerError, setTabLedgerError] = useState('');
  const [ledgerStartDate, setLedgerStartDate] = useState('');
  const [ledgerEndDate, setLedgerEndDate] = useState('');

  // Record Receipt Form State
  const [receiptCustomerId, setReceiptCustomerId] = useState('');
  const [selectedReceiptCustomer, setSelectedReceiptCustomer] =
    useState<CustomerRecord | null>(null);
  const [customerSearchValue, setCustomerSearchValue] = useState('');
  const [customerSuggestions, setCustomerSuggestions] = useState<CustomerRecord[]>([]);
  const [customerSearchLoading, setCustomerSearchLoading] = useState(false);
  const [customerSearchError, setCustomerSearchError] = useState('');
  const [showCustomerSuggestions, setShowCustomerSuggestions] = useState(false);
  const [activeCustomerSuggestionIndex, setActiveCustomerSuggestionIndex] = useState(-1);
  const customerSearchContainerRef = useRef<HTMLDivElement | null>(null);
  const [receiptDate, setReceiptDate] = useState('');
  const [receiptNumber, setReceiptNumber] = useState('');
  const [activeFinancialYear, setActiveFinancialYear] = useState<ActiveFinancialYear | null>(null);
  const [activeFinancialYearError, setActiveFinancialYearError] = useState('');
  const [receiptAmount, setReceiptAmount] = useState('');
  const [receiptAccountId, setReceiptAccountId] = useState('');
  const [receiptPaymentMode, setReceiptPaymentMode] = useState('BANK_TRANSFER');
  const [receiptRefNumber, setReceiptRefNumber] = useState('');
  const [receiptRemarks, setReceiptRemarks] = useState('');
  const [receiptOutstandingInvoices, setReceiptOutstandingInvoices] = useState<InvoiceRecord[]>([]);
  const [loadingReceiptInvoices, setLoadingReceiptInvoices] = useState(false);
  const [receiptInvoicesError, setReceiptInvoicesError] = useState('');
  const receiptInvoiceRequestRef = useRef(0);
  const [invoiceAllocations, setInvoiceAllocations] = useState<{ [id: string]: string }>({});
  const [receiptErrors, setReceiptErrors] = useState<Record<string, string>>({});
  const [submittingReceipt, setSubmittingReceipt] = useState(false);
  const receiptIdempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const receiptDuplicateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const receiptDuplicateRequestRef = useRef(0);

  // Allocate Advance Modal State
  const [selectedAdvanceReceipt, setSelectedAdvanceReceipt] = useState<ReceiptRecord | null>(null);
  const [advanceAllocations, setAdvanceAllocations] = useState<{ [id: string]: string }>({});
  const [advanceAllocationErrors, setAdvanceAllocationErrors] = useState<Record<string, string>>({});
  const [submittingAdvance, setSubmittingAdvance] = useState(false);

  // Reverse Receipt Modal State
  const [selectedReverseReceipt, setSelectedReverseReceipt] = useState<ReceiptRecord | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseReasonError, setReverseReasonError] = useState('');
  const [submittingReverse, setSubmittingReverse] = useState(false);

  const requestData = useCallback(async (): Promise<ReceivablesData> => {
    const [recRes, ageingRes, custRes, bankRes] = await Promise.all([
      api.get('/receipts'),
      api.get('/receipts/ageing'),
      api.get('/customers'),
      api.get('/cash-bank/accounts'),
    ]);
    const receipts = recRes.data?.data;
    const ageing = ageingRes.data?.data;
    const customers = custRes.data?.data;
    const bankAccounts = bankRes.data?.data;
    if (
      !Array.isArray(receipts) ||
      !ageing ||
      typeof ageing !== 'object' ||
      !ageing.summary ||
      typeof ageing.summary !== 'object' ||
      !Array.isArray(ageing.customers) ||
      !Array.isArray(ageing.invoices) ||
      !Array.isArray(customers) ||
      !Array.isArray(bankAccounts)
    ) {
      throw new Error('Receivables response has an invalid structure.');
    }
    return {
      receipts,
      ageing: ageing as AgeingData,
      customers,
      bankAccounts,
    };
  }, []);

  const applyData = useCallback((data: ReceivablesData) => {
    setReceipts(data.receipts);
    setAgeingData(data.ageing);
    setInvoices(data.ageing.invoices || []);
    setCustomers(data.customers);
    setBankAccounts(data.bankAccounts);
    setInvoiceTablePage(1);
    setReceiptTablePage(1);
    setAgeingTablePage(1);
    if (data.bankAccounts.length > 0) {
      setReceiptAccountId((current) => current || data.bankAccounts[0].id);
    }
  }, []);

  const loadData = async () => {
    setLoading(true);
    setDataLoadError(null);
    try {
      applyData(await requestData());
      setHasLoadedData(true);
    } catch (err) {
      console.error('Failed to load receivables data:', err);
      setDataLoadError(getApiErrorMessage(err, 'Receivables data could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void requestData()
      .then((data) => {
        if (active) {
          applyData(data);
          setHasLoadedData(true);
          setDataLoadError(null);
        }
      })
      .catch((err: unknown) => {
        console.error('Failed to load receivables data:', err);
        if (active) {
          setDataLoadError(getApiErrorMessage(err, 'Receivables data could not be loaded.'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestData, applyData]);

  const loadReceiptOutstandingInvoices = async (customerId: string) => {
    const requestId = ++receiptInvoiceRequestRef.current;
    setReceiptOutstandingInvoices([]);
    setReceiptInvoicesError('');
    setLoadingReceiptInvoices(true);
    try {
      const response = await api.get('/receipts/outstanding-invoices', {
        params: { customer_id: customerId },
      });
      if (!Array.isArray(response.data?.data)) {
        throw new Error('Outstanding invoice response has an invalid structure.');
      }
      if (requestId === receiptInvoiceRequestRef.current) {
        setReceiptOutstandingInvoices(response.data.data);
      }
    } catch (error) {
      if (requestId === receiptInvoiceRequestRef.current) {
        console.error('Failed to load customer outstanding invoices:', error);
        setReceiptInvoicesError(
          getApiErrorMessage(error, 'Outstanding invoices could not be loaded.'),
        );
      }
    } finally {
      if (requestId === receiptInvoiceRequestRef.current) {
        setLoadingReceiptInvoices(false);
      }
    }
  };

  const selectReceiptCustomer = (customer: CustomerRecord) => {
    setReceiptCustomerId(customer.id);
    setSelectedReceiptCustomer(customer);
    setCustomerSearchValue('');
    setCustomerSuggestions([]);
    setCustomerSearchLoading(false);
    setCustomerSearchError('');
    setShowCustomerSuggestions(false);
    setActiveCustomerSuggestionIndex(-1);
    setInvoiceAllocations({});
    setReceiptErrors((previous) => {
      const next = { ...previous };
      delete next.customer;
      delete next.allocations;
      return next;
    });
    void loadReceiptOutstandingInvoices(customer.id);
  };

  useEffect(() => {
    const searchTerm = customerSearchValue.trim();
    if (searchTerm.length < 2) return;

    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const response = await api.get('/customers', {
          params: { search: searchTerm, page: 1, limit: 10 },
        });
        if (!Array.isArray(response.data?.data)) {
          throw new Error('Customer search response has an invalid structure.');
        }
        if (active) {
          setCustomerSuggestions(response.data.data);
          setActiveCustomerSuggestionIndex(-1);
        }
      } catch (error) {
        if (active) {
          console.error('Failed to search customers for receipt:', error);
          setCustomerSearchError(
            getApiErrorMessage(error, 'Customers could not be searched.'),
          );
        }
      } finally {
        if (active) setCustomerSearchLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [customerSearchValue]);

  useEffect(() => {
    const closeSuggestionsOutside = (event: PointerEvent) => {
      if (
        customerSearchContainerRef.current &&
        !customerSearchContainerRef.current.contains(event.target as Node)
      ) {
        setShowCustomerSuggestions(false);
      }
    };

    document.addEventListener('pointerdown', closeSuggestionsOutside);
    return () =>
      document.removeEventListener('pointerdown', closeSuggestionsOutside);
  }, []);

  // Filter invoices for selected customer for receipt modal
  const customerUnpaidInvoices = receiptOutstandingInvoices;

  // Auto-allocate entered receipt amount FIFO across customer's invoices (Oldest Due Date First)
  const handleAutoAllocateFIFO = () => {
    const totalToDistribute = Number(receiptAmount) || 0;
    if (totalToDistribute <= 0) {
      alert('Please enter a receipt amount first to auto-allocate.');
      return;
    }
    if (totalToDistribute > MAX_RECEIPT_AMOUNT) {
      setReceiptErrors((previous) => ({
        ...previous,
        amount: 'Maximum receipt amount allowed is ₹50,00,000.',
      }));
      return;
    }
    if (!RUPEE_AMOUNT_PATTERN.test(receiptAmount)) {
      setReceiptErrors((previous) => ({
        ...previous,
        amount: 'Receipt amount must have no more than 2 decimal places.',
      }));
      return;
    }

    let remaining = totalToDistribute;
    const newAllocations: { [id: string]: string } = {};

    // Sort customer unpaid invoices strictly by due date ascending (oldest first)
    const sorted = [...customerUnpaidInvoices].sort(
      (a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime(),
    );

    for (const inv of sorted) {
      if (remaining <= 0) {
        newAllocations[inv.id] = '0.00';
        continue;
      }
      const due = Number(inv.balance_due) || 0;
      const alloc = Math.min(remaining, due);
      newAllocations[inv.id] = Number(alloc.toFixed(2)).toFixed(2);
      remaining = Number((remaining - alloc).toFixed(2));
    }

    setInvoiceAllocations(newAllocations);
    setReceiptErrors((previous) => {
      const next = { ...previous };
      delete next.allocations;
      for (const invoice of customerUnpaidInvoices) {
        delete next[`allocation-${invoice.id}`];
      }
      return next;
    });
  };

  // Open Record Receipt Modal pre-configured for a specific invoice / customer
  const openReceiptModalForInvoice = async (
    inv?: InvoiceRecord,
    presetCustomer?: CustomerRecord,
  ) => {
    receiptIdempotencyRef.current = null;
    setReceiptNumber('');
    let financialYear: ActiveFinancialYear | null = null;
    let financialYearError = '';
    try {
      const response = await api.get('/company/financial-years/active');
      const activeYear = response.data?.data as ActiveFinancialYear | null;
      if (!activeYear?.start_date || !activeYear?.end_date) {
        financialYearError = 'No active Financial Year is configured.';
      } else {
        financialYear = activeYear;
      }
    } catch {
      financialYearError = 'Unable to load the active Financial Year.';
    }
    setActiveFinancialYear(financialYear);
    setActiveFinancialYearError(financialYearError);
    const suggestedDate = receiptDate || getBusinessDateInputValue();
    const receiptDateValue = financialYear
      ? suggestedDate < dateOnly(financialYear.start_date)
        ? dateOnly(financialYear.start_date)
        : suggestedDate > dateOnly(financialYear.end_date)
          ? dateOnly(financialYear.end_date)
          : suggestedDate
      : suggestedDate;
    setReceiptDate(receiptDateValue);
    setReceiptErrors(financialYearError ? { date: financialYearError } : {});
    if (inv) {
      const customer =
        customers.find((item) => item.id === inv.customer_id) || {
          id: inv.customer_id,
          name: inv.customer_name || '',
        };
      selectReceiptCustomer(customer);
      setReceiptAmount(String(inv.balance_due || ''));
      setReceiptRemarks(`Payment for Invoice ${inv.invoice_number}`);
      setInvoiceAllocations({
        [inv.id]: (Number(inv.balance_due) || 0).toFixed(2),
      });
    } else if (presetCustomer) {
      selectReceiptCustomer(presetCustomer);
      setReceiptAmount('');
      setReceiptRemarks('');
    } else {
      receiptInvoiceRequestRef.current += 1;
      setReceiptCustomerId('');
      setSelectedReceiptCustomer(null);
      setCustomerSearchValue('');
      setCustomerSuggestions([]);
      setCustomerSearchLoading(false);
      setCustomerSearchError('');
      setShowCustomerSuggestions(false);
      setActiveCustomerSuggestionIndex(-1);
      setReceiptOutstandingInvoices([]);
      setLoadingReceiptInvoices(false);
      setReceiptInvoicesError('');
      setInvoiceAllocations({});
      setReceiptAmount('');
      setReceiptRemarks('');
    }
    setShowReceiptModal(true);
  };

  // Open Advance Allocation Modal
  // Open View Voucher Modal
  const openVoucherModal = async (receipt: ReceiptRecord) => {
    setSelectedVoucher(receipt);
    setActiveReceiptTab('VOUCHER');
    setSelectedReverseReceipt(receipt);
    setSelectedReceiptForHistory(null);
    setReverseReason('');
    setReverseReasonError('');
    setLoadingReceiptHistory(true);
    try {
      const res = await api.get(`/receipts/${receipt.id}/history`);
      const history = res.data?.data;
      if (!history || typeof history !== 'object') {
        throw new Error('Receipt history response has an invalid structure.');
      }
      setReceiptHistoryData(history);
    } catch (err: unknown) {
      console.error('Failed to load receipt history:', err);
      alert(getApiErrorMessage(err, 'Receipt history could not be loaded.'));
    } finally {
      setLoadingReceiptHistory(false);
    }
  };

  // Download PDF Receipt from server
  const downloadReceiptPdf = async (receiptId: string, receiptNumber: string) => {
    try {
      const response = await api.get(`/receipts/${receiptId}/pdf`, { responseType: 'blob' });
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: 'application/pdf' });
      if (blob.type && !blob.type.includes('pdf')) {
        const errorText = await blob.text();
        throw new Error(errorText || 'Server returned an invalid receipt document');
      }
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Receipt-${receiptNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Failed to download receipt PDF';
      const responseData =
        typeof error === 'object' && error !== null && 'response' in error
          ? (error as { response?: { data?: unknown } }).response?.data
          : undefined;
      if (responseData instanceof Blob) {
        const errorBody = await responseData.text();
        try {
          const parsed = JSON.parse(errorBody);
          message = parsed.message || parsed.error?.message || message;
        } catch {
          if (errorBody) message = errorBody;
        }
      }
      alert(message);
    }
  };

  const printReceipt = () => {
    try {
      window.print();
    } catch (error: unknown) {
      alert(
        error instanceof Error ? error.message : 'Unable to print the receipt.',
      );
    }
  };

  const printCustomerStatement = async () => {
    try {
      await printElementWithCompanyPdfFooter(
        document.getElementById('printable-customer-ledger-receivables'),
      );
    } catch (error: unknown) {
      alert(
        error instanceof Error
          ? error.message
          : 'Unable to print the customer statement.',
      );
    }
  };

  const clearReceiptError = (field: string) => {
    setReceiptErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  };

  const fetchTabCustomerLedger = async (customerId: string) => {
    if (!customerId) return;
    const requestId = ++ledgerRequestRef.current;
    setTabLedgerLoading(true);
    setTabLedgerData(null);
    setTabLedgerError('');
    try {
      const response = await api.get(`/customers/${customerId}/ledger`);
      const ledger = response.data?.data;
      if (!ledger || typeof ledger !== 'object' || !Array.isArray(ledger.ledger)) {
        throw new Error('Customer ledger response has an invalid structure.');
      }
      if (requestId === ledgerRequestRef.current) {
        setTabLedgerData(ledger);
      }
    } catch (err: unknown) {
      console.error('Failed to load tab customer ledger:', err);
      if (requestId === ledgerRequestRef.current) {
        setTabLedgerError(
          getApiErrorMessage(err, 'Customer ledger could not be loaded.'),
        );
      }
    } finally {
      if (requestId === ledgerRequestRef.current) {
        setTabLedgerLoading(false);
      }
    }
  };

  const selectLedgerCustomer = (customer: CustomerRecord) => {
    setSelectedLedgerCustomerId(customer.id);
    setSelectedLedgerCustomer(customer);
    setLedgerCustomerSearchValue('');
    setLedgerCustomerSuggestions([]);
    setLedgerCustomerSearchLoading(false);
    setLedgerCustomerSearchError('');
    setShowLedgerCustomerSuggestions(false);
    setActiveLedgerCustomerSuggestionIndex(-1);
    void fetchTabCustomerLedger(customer.id);
  };

  useEffect(() => {
    const searchTerm = ledgerCustomerSearchValue.trim();
    if (searchTerm.length < 2) return;

    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const response = await api.get('/customers', {
          params: { search: searchTerm, page: 1, limit: 10 },
        });
        if (!Array.isArray(response.data?.data)) {
          throw new Error('Customer search response has an invalid structure.');
        }
        if (active) {
          setLedgerCustomerSuggestions(response.data.data);
          setActiveLedgerCustomerSuggestionIndex(-1);
        }
      } catch (error) {
        if (active) {
          console.error('Failed to search customers for customer ledger:', error);
          setLedgerCustomerSearchError(
            getApiErrorMessage(error, 'Customers could not be searched.'),
          );
        }
      } finally {
        if (active) setLedgerCustomerSearchLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [ledgerCustomerSearchValue]);

  useEffect(() => {
    const closeSuggestionsOutside = (event: PointerEvent) => {
      if (
        ledgerCustomerSearchContainerRef.current &&
        !ledgerCustomerSearchContainerRef.current.contains(event.target as Node)
      ) {
        setShowLedgerCustomerSuggestions(false);
      }
    };

    document.addEventListener('pointerdown', closeSuggestionsOutside);
    return () =>
      document.removeEventListener('pointerdown', closeSuggestionsOutside);
  }, []);

  // Open Invoice Payments History Modal (Multiple payments for 1 invoice)
  const openInvoicePaymentsModal = async (inv: InvoiceRecord) => {
    setSelectedInvoiceForPayments(inv);
    setLoadingInvoicePayments(true);
    setInvoicePaymentsList([]);
    try {
      const res = await api.get(`/invoices/${inv.id}/payments`);
      if (!Array.isArray(res.data?.data)) {
        throw new Error('Invoice payments response has an invalid structure.');
      }
      setInvoicePaymentsList(res.data.data);
    } catch (err: unknown) {
      console.error('Failed to load invoice payments:', err);
      alert(getApiErrorMessage(err, 'Invoice payment history could not be loaded.'));
    } finally {
      setLoadingInvoicePayments(false);
    }
  };

  const getReceiptDuplicateError = async (value: string): Promise<string> => {
    const normalized = value.trim();
    if (!normalized) return '';
    const response = await api.get('/receipts/validate-receipt-number', {
      params: { receipt_number: normalized },
    });
    const duplicate = response.data?.data?.duplicate;
    if (typeof duplicate !== 'boolean') {
      throw new Error('Receipt ID duplicate response is invalid.');
    }
    return duplicate
      ? `Receipt ID ${normalized} is already registered. Please enter a different Receipt ID.`
      : '';
  };

  const applyReceiptDuplicateError = (message: string) => {
    setReceiptErrors((previous) => {
      const next = { ...previous };
      if (message) next.receiptNumber = message;
      else if (next.receiptNumber?.includes('already registered')) {
        delete next.receiptNumber;
      }
      return next;
    });
  };

  const scheduleReceiptDuplicateCheck = (
    value: string,
    delay = 350,
  ) => {
    receiptDuplicateRequestRef.current += 1;
    const requestId = receiptDuplicateRequestRef.current;
    if (receiptDuplicateTimerRef.current) {
      clearTimeout(receiptDuplicateTimerRef.current);
    }
    receiptDuplicateTimerRef.current = setTimeout(async () => {
      try {
        const message = await getReceiptDuplicateError(value);
        if (requestId !== receiptDuplicateRequestRef.current) return;
        applyReceiptDuplicateError(message);
      } catch (error: unknown) {
        if (requestId !== receiptDuplicateRequestRef.current) return;
        console.error('Unable to validate Receipt ID:', error);
      }
    }, delay);
  };

  // Handle Create Receipt Submit
  const handleRecordReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountVal = Number(receiptAmount);
    const errors: Record<string, string> = {};
    if (
      !receiptCustomerId ||
      !selectedReceiptCustomer ||
      selectedReceiptCustomer.id !== receiptCustomerId
    ) {
      errors.customer = 'Please select a customer.';
    }
    if (!receiptDate) {
      errors.date = 'Please enter the receipt date.';
    } else if (!activeFinancialYear) {
      errors.date = activeFinancialYearError || 'No active Financial Year is configured.';
    } else {
      const dateError = receiptDateFinancialYearError(receiptDate, activeFinancialYear);
      if (dateError) errors.date = dateError;
    }
    if (!receiptAmount || !Number.isFinite(amountVal) || amountVal <= 0) {
      errors.amount = 'Please enter a receipt amount greater than zero.';
    } else if (amountVal > MAX_RECEIPT_AMOUNT) {
      errors.amount = 'Maximum receipt amount allowed is ₹50,00,000.';
    } else if (!RUPEE_AMOUNT_PATTERN.test(receiptAmount)) {
      errors.amount = 'Receipt amount must have no more than 2 decimal places.';
    }
    if (!receiptPaymentMode) errors.mode = 'Please select a payment mode.';
    if (!receiptAccountId) errors.account = 'Please select a receiving account.';
    if (receiptRefNumber.trim().length > 100) {
      errors.reference = 'Reference / UTR must not exceed 100 characters.';
    }
    setReceiptErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    // Build allocations array
    const allocations: { invoice_id: string; allocated_amount: number }[] = [];
    let totalAllocated = 0;
    let allocationError = '';
    for (const [invoiceId, rawAmount] of Object.entries(invoiceAllocations)) {
      if (rawAmount === '') continue;
      const allocationAmount = Number(rawAmount);
      if (
        !Number.isFinite(allocationAmount) ||
        allocationAmount < 0 ||
        !RUPEE_AMOUNT_PATTERN.test(rawAmount)
      ) {
        allocationError =
          'Allocation amounts must be non-negative and have no more than 2 decimal places.';
        break;
      }
      if (allocationAmount > MAX_RECEIPT_AMOUNT) {
        allocationError = 'Maximum allocation amount allowed is ₹50,00,000.';
        break;
      }
      const invoice = customerUnpaidInvoices.find((item) => item.id === invoiceId);
      if (!invoice || allocationAmount > Number(invoice.balance_due)) {
        allocationError = `Allocation cannot exceed the outstanding balance of invoice ${invoice?.invoice_number || ''}.`;
        break;
      }
      if (allocationAmount > 0) {
        allocations.push({
          invoice_id: invoiceId,
          allocated_amount: allocationAmount,
        });
        totalAllocated += allocationAmount;
      }
    }

    if (allocationError) {
      setReceiptErrors({ allocations: allocationError });
      return;
    }
    totalAllocated = Number(totalAllocated.toFixed(2));
    if (totalAllocated > amountVal) {
      setReceiptErrors({
        allocations: `Total allocated to invoices (₹${totalAllocated.toFixed(2)}) cannot exceed total receipt amount (₹${amountVal.toFixed(2)}).`,
      });
      return;
    }

    if (receiptDuplicateTimerRef.current) {
      clearTimeout(receiptDuplicateTimerRef.current);
      receiptDuplicateTimerRef.current = null;
    }
    receiptDuplicateRequestRef.current += 1;
    try {
      const duplicateMessage = await getReceiptDuplicateError(receiptNumber);
      if (duplicateMessage) {
        applyReceiptDuplicateError(duplicateMessage);
        setSubmittingReceipt(false);
        return;
      }
    } catch (error: unknown) {
      console.error('Unable to validate Receipt ID:', error);
      setSubmittingReceipt(false);
      return;
    }

    setSubmittingReceipt(true);
    try {
      const receiptRequest = {
        customer_id: receiptCustomerId,
        receipt_number: receiptNumber === '' ? undefined : receiptNumber,
        payment_date: receiptDate,
        amount: amountVal,
        payment_mode: receiptPaymentMode,
        receiving_account_id: receiptAccountId,
        reference_number: receiptRefNumber,
        remarks: receiptRemarks,
        allocations,
      };
      const fingerprint = JSON.stringify(receiptRequest);
      if (receiptIdempotencyRef.current?.fingerprint !== fingerprint) {
        const key =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `receipt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        receiptIdempotencyRef.current = { fingerprint, key };
      }
      const idempotencyKey = receiptIdempotencyRef.current.key;
      const res = await api.post('/receipts', {
        ...receiptRequest,
        idempotency_key: idempotencyKey,
      }, {
        headers: { 'Idempotency-Key': idempotencyKey },
      });

      const postedReceipt = res.data?.data;
      alert(
        `Customer Receipt ${postedReceipt?.receipt_number || ''} recorded successfully!\nBalanced double-entry posted to Bank, Accounts Receivable, and Customer Advances.`,
      );

      // Requirement 1: Automatic Receipt PDF download & instant voucher display
      if (postedReceipt?.id) {
        await downloadReceiptPdf(postedReceipt.id, postedReceipt.receipt_number);
        setSelectedVoucher(postedReceipt);
      }

      setShowReceiptModal(false);
      setReceiptAmount('');
      setReceiptNumber('');
      setReceiptRefNumber('');
      setReceiptRemarks('');
      setReceiptCustomerId('');
      setSelectedReceiptCustomer(null);
      setCustomerSearchValue('');
      setReceiptOutstandingInvoices([]);
      setInvoiceAllocations({});
      receiptIdempotencyRef.current = null;
      loadData();
    } catch (err: unknown) {
      const requestError = err as {
        response?: {
          status?: number;
          data?: { message?: string; error?: { message?: string } };
        };
      };
      const responseMessage =
        requestError.response?.data?.error?.message ||
        requestError.response?.data?.message ||
        getApiErrorMessage(err, 'Failed to record receipt');
      if (
        requestError.response?.status === 409 &&
        typeof responseMessage === 'string'
      ) {
        applyReceiptDuplicateError(
          responseMessage.includes('Receipt ID')
            ? responseMessage
            : `Receipt ID ${receiptNumber.trim()} is already registered. Please enter a different Receipt ID.`,
        );
        return;
      }
      alert(getApiErrorMessage(err, 'Failed to record receipt'));
    } finally {
      setSubmittingReceipt(false);
    }
  };

  // Handle Advance Allocation Submit
  const handleAdvanceAllocationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAdvanceReceipt) return;

    const allocations: { invoice_id: string; allocated_amount: number }[] = [];
    const allocationErrors: Record<string, string> = {};
    for (const [invoiceId, rawAmount] of Object.entries(advanceAllocations)) {
      if (rawAmount === '') continue;
      const amount = Number(rawAmount);
      const invoice = invoices.find((item) => item.id === invoiceId);
      if (
        !Number.isFinite(amount) ||
        amount < 0 ||
        !RUPEE_AMOUNT_PATTERN.test(rawAmount)
      ) {
        allocationErrors[invoiceId] =
          'Enter a non-negative amount with no more than 2 decimal places.';
      } else if (amount > MAX_RECEIPT_AMOUNT) {
        allocationErrors[invoiceId] =
          'Maximum allocation amount allowed is ₹50,00,000.';
      } else if (
        !invoice ||
        amount > Number(invoice.balance_due) ||
        amount > Number(selectedAdvanceReceipt.unallocated_amount)
      ) {
        allocationErrors[invoiceId] =
          'Allocation cannot exceed the invoice balance due or available advance.';
      } else if (amount > 0) {
        allocations.push({ invoice_id: invoiceId, allocated_amount: amount });
      }
    }
    setAdvanceAllocationErrors(allocationErrors);
    if (Object.keys(allocationErrors).length > 0) {
      return;
    }

    const totalAlloc = Number(
      allocations.reduce((sum, a) => sum + a.allocated_amount, 0).toFixed(2),
    );
    const available = Number(selectedAdvanceReceipt.unallocated_amount) || 0;

    if (allocations.length === 0) {
      alert('Please enter an allocation amount for at least one invoice');
      return;
    }
    if (totalAlloc > available) {
      alert(`Total allocated (₹${totalAlloc}) exceeds available unallocated advance (₹${available})`);
      return;
    }

    setSubmittingAdvance(true);
    try {
      await api.post(`/receipts/${selectedAdvanceReceipt.id}/allocate`, {
        allocations,
      });

      alert(
        'Advance allocated successfully!\nAccounting entry posted: Debit Customer Advances (2500), Credit Accounts Receivable (1100).',
      );
      setShowAllocateModal(false);
      setSelectedAdvanceReceipt(null);
      setAdvanceAllocations({});
      setAdvanceAllocationErrors({});
      loadData();
    } catch (err: unknown) {
      alert((err as RequestError).response?.data?.error?.message || 'Failed to allocate advance');
    } finally {
      setSubmittingAdvance(false);
    }
  };

  // Handle Reverse Receipt Submit (Requirement 2: Authorized Reversal)
  const handleReverseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReverseReceipt) return;
    const trimmedReason = reverseReason.trim();
    if (trimmedReason.length < 3) {
      setReverseReasonError('Reversal reason must be at least 3 characters.');
      return;
    }
    setReverseReasonError('');

    setSubmittingReverse(true);
    try {
      await api.post(`/receipts/${selectedReverseReceipt.id}/reverse`, {
        reason: trimmedReason,
      });

      alert(
        'Payment receipt reversed successfully!\nInvoice balance restored, bank balance reversed, and ledger reversal journal recorded.',
      );
      setShowReverseModal(false);
      const reversedId = selectedReverseReceipt.id;
      setSelectedReverseReceipt(null);
      loadData();
      if (selectedVoucher && selectedVoucher.id === reversedId) {
        setSelectedVoucher((prev) => prev ? { ...prev, status: 'REVERSED', reversal_reason: trimmedReason } : prev);
        setActiveReceiptTab('HISTORY');
        try {
          const res = await api.get(`/receipts/${reversedId}/history`);
          setReceiptHistoryData(res.data?.data || res.data);
        } catch (e) {
          console.error(e);
        }
      }
    } catch (err: unknown) {
      alert((err as RequestError).response?.data?.error?.message || 'Failed to reverse receipt');
    } finally {
      setSubmittingReverse(false);
    }
  };

  // Calculations for KPI Cards
  const summary = ageingData.summary || {
    current: 0,
    days1_30: 0,
    days31_60: 0,
    days61_90: 0,
    above90: 0,
    total_outstanding: 0,
    total_advances: 0,
    new_receivables: 0,
    existing_receivables: 0,
  };

  const totalOverdue =
    Number(summary.days1_30 || 0) +
    Number(summary.days31_60 || 0) +
    Number(summary.days61_90 || 0) +
    Number(summary.above90 || 0);

  const filteredTabLedgerRows = useMemo(
    () =>
      filterCustomerLedgerRows(
        tabLedgerData?.ledger || [],
        ledgerStartDate,
        ledgerEndDate,
      ),
    [tabLedgerData?.ledger, ledgerStartDate, ledgerEndDate],
  );

  // Filter Outstanding Invoices
  const filteredInvoices = invoices.filter((inv) => {
    const matchesSearch =
      inv.invoice_number?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      inv.customer_name?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCust = customerFilter === 'ALL' || inv.customer_id === customerFilter;
    const matchesBucket = bucketFilter === 'ALL' || inv.ageing_bucket === bucketFilter;
    const matchesReceivableType =
      invoiceReceivablesFilter === 'ALL' ||
      isNewInvoiceNumber(inv.invoice_number) ===
        (invoiceReceivablesFilter === 'NEW');
    return matchesSearch && matchesCust && matchesBucket && matchesReceivableType;
  });

  // Filter Receipts
  const filteredReceipts = receipts.filter((r) => {
    const matchesSearch =
      r.receipt_number?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.customer?.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.reference_number?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCust = customerFilter === 'ALL' || r.customer_id === customerFilter;
    const matchesStatus = statusFilter === 'ALL' || r.status === statusFilter;
    return (
      matchesSearch &&
      matchesCust &&
      matchesStatus &&
      receiptMatchesReceivablesFilter(r, receiptReceivablesFilter)
    );
  });

  // Filter Customer Ageing
  const filteredCustomerAgeing = (ageingData.customers || []).filter((c) => {
    const matchesSearch = c.customer_name?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCust = customerFilter === 'ALL' || c.customer_id === customerFilter;
    return matchesSearch && matchesCust;
  });
  const invoiceTablePageCount = Math.max(
    1,
    Math.ceil(filteredInvoices.length / invoiceTablePageSize),
  );
  const currentInvoiceTablePage = Math.min(invoiceTablePage, invoiceTablePageCount);
  const paginatedReceivableInvoices = filteredInvoices.slice(
    (currentInvoiceTablePage - 1) * invoiceTablePageSize,
    currentInvoiceTablePage * invoiceTablePageSize,
  );
  const receiptTablePageCount = Math.max(
    1,
    Math.ceil(filteredReceipts.length / receiptTablePageSize),
  );
  const currentReceiptTablePage = Math.min(receiptTablePage, receiptTablePageCount);
  const paginatedReceipts = filteredReceipts.slice(
    (currentReceiptTablePage - 1) * receiptTablePageSize,
    currentReceiptTablePage * receiptTablePageSize,
  );
  const ageingTablePageCount = Math.max(
    1,
    Math.ceil(filteredCustomerAgeing.length / ageingTablePageSize),
  );
  const currentAgeingTablePage = Math.min(ageingTablePage, ageingTablePageCount);
  const paginatedCustomerAgeing = filteredCustomerAgeing.slice(
    (currentAgeingTablePage - 1) * ageingTablePageSize,
    currentAgeingTablePage * ageingTablePageSize,
  );
  const activeTablePageSize =
    activeTab === 'INVOICES'
      ? invoiceTablePageSize
      : activeTab === 'RECEIPTS'
        ? receiptTablePageSize
        : ageingTablePageSize;
  const handleActiveTablePageSizeChange = (pageSize: number) => {
    if (activeTab === 'INVOICES') {
      setInvoiceTablePageSize(pageSize);
      setInvoiceTablePage(1);
    } else if (activeTab === 'RECEIPTS') {
      setReceiptTablePageSize(pageSize);
      setReceiptTablePage(1);
    } else if (activeTab === 'CUSTOMER_AGEING') {
      setAgeingTablePageSize(pageSize);
      setAgeingTablePage(1);
    }
  };

  // Total allocated in active receipt form
  const currentTotalAllocated = Object.values(invoiceAllocations).reduce(
    (sum, val) => sum + (Number(val) || 0),
    0,
  );
  const currentReceiptAmount = Number(receiptAmount) || 0;
  const currentUnallocatedAdvance = Math.max(0, currentReceiptAmount - currentTotalAllocated);

  if (dataLoadError || (loading && !hasLoadedData)) {
    return (
      <div className="flex min-h-screen bg-[#f6f8fb]">
        <Sidebar />
        <main className="flex-1">
          <Header
            eyebrow="ACCOUNTS RECEIVABLE MANAGEMENT"
            title="Receivables & Customer Receipts"
            subtitle="Track customer dues by invoice and ageing buckets, record multi-invoice receipts, manage advances, and generate payment vouchers"
          />
          <div className="mx-auto mt-8 max-w-3xl rounded-xl border border-[#e8edf3] bg-white p-8 text-center">
            {dataLoadError ? (
              <>
                <p role="alert" className="mb-4 text-sm text-[#b64552]">
                  {dataLoadError}
                </p>
                <button
                  type="button"
                  onClick={() => void loadData()}
                  disabled={loading}
                  className="rounded-lg bg-[#173e48] px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                >
                  Retry
                </button>
              </>
            ) : (
              <p className="text-sm text-[#758195]">Loading receivables data...</p>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="receivables-page flex min-h-screen bg-[#f6f8fb]">
      <aside className="no-print">
        <Sidebar />
      </aside>

      <main className="flex-1 flex flex-col min-w-0">
        <div className="no-print">
          <Header
            eyebrow="ACCOUNTS RECEIVABLE MANAGEMENT"
            title="Receivables & Customer Receipts"
            subtitle="Track customer dues by invoice and ageing buckets, record multi-invoice receipts, manage advances, and generate payment vouchers"
          />
        </div>

        <div className="w-full max-w-7xl space-y-6 p-4 sm:p-6 mx-auto no-print">
          {/* Top KPI Cards (SRS 4.4) */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="min-h-10 break-words text-[10px] font-bold leading-4 tracking-wider text-[#8993a5] uppercase">
                Total Outstanding Receivables
              </span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#173e48]">
                {formatINR(summary.total_outstanding)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">
                Total pending collection from customers
              </div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="flex min-h-10 items-start gap-1 break-words text-[10px] font-bold leading-4 tracking-wider text-[#1b9e76] uppercase">
                <Clock className="mt-0.5 h-3 w-3 shrink-0" /> Current (Not Yet Due)
              </span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#1b9e76]">
                {formatINR(summary.current)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">
                Invoices within agreed credit payment term
              </div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="flex min-h-10 items-start gap-1 break-words text-[10px] font-bold leading-4 tracking-wider text-[#d75a67] uppercase">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> Overdue Dues
              </span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#d75a67]">
                {formatINR(totalOverdue)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">
                Outstanding past due date commitments
              </div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="flex min-h-10 items-start gap-1 break-words text-[10px] font-bold leading-4 tracking-wider text-[#2769d7] uppercase">
                <DollarSign className="mt-0.5 h-3 w-3 shrink-0" /> Customer Advances (Liability)
              </span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#2769d7]">
                {formatINR(summary.total_advances)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">
                Unallocated advance payments (Account 2500)
              </div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="flex min-h-10 items-start gap-1 break-words text-[10px] font-bold leading-4 tracking-wider text-[#367b80] uppercase">
                <FileText className="mt-0.5 h-3 w-3 shrink-0" /> New Receivables
              </span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#367b80]">
                {formatINR(summary.new_receivables)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">
                Outstanding balance on new-format invoices
              </div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="flex min-h-10 items-start gap-1 break-words text-[10px] font-bold leading-4 tracking-wider text-[#c18a2a] uppercase">
                <History className="mt-0.5 h-3 w-3 shrink-0" /> Existing Receivables
              </span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#c18a2a]">
                {formatINR(summary.existing_receivables)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">
                Outstanding balance on legacy invoices
              </div>
            </div>
          </div>

          {/* Ageing Buckets Interactive Bar (SRS Section 4.4) */}
          <div className="bg-white p-5 rounded-xl border border-[#e8edf3] shadow-xs space-y-3">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#17223a] flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[#173e48]" />
                  Receivables Ageing Schedule (Due Date Buckets)
                </h3>
                <p className="text-[11px] text-[#758195] mt-0.5">
                  Statutory ageing analysis categorizing customer invoice dues by elapsed days past invoice due date
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
              <div
                onClick={() => {
                  setBucketFilter(bucketFilter === 'CURRENT' ? 'ALL' : 'CURRENT');
                  setInvoiceTablePage(1);
                  setActiveTab('INVOICES');
                }}
                className={`p-3 rounded-lg border cursor-pointer transition-all ${
                  bucketFilter === 'CURRENT'
                    ? 'border-[#1b9e76] bg-[#edf6f4] shadow-xs'
                    : 'border-[#e8edf3] bg-[#fbfcfd] hover:bg-[#edf6f4]/40'
                }`}
              >
                <div className="text-[10px] font-bold text-[#1b9e76] uppercase">Current</div>
                <div className="text-sm font-bold text-[#17223a] mt-0.5">
                  {formatINR(summary.current)}
                </div>
                <div className="text-[10px] text-[#758195]">Not yet due</div>
              </div>

              <div
                onClick={() => {
                  setBucketFilter(bucketFilter === 'DAYS_1_30' ? 'ALL' : 'DAYS_1_30');
                  setInvoiceTablePage(1);
                  setActiveTab('INVOICES');
                }}
                className={`p-3 rounded-lg border cursor-pointer transition-all ${
                  bucketFilter === 'DAYS_1_30'
                    ? 'border-[#c18a2a] bg-[#fff9ed] shadow-xs'
                    : 'border-[#e8edf3] bg-[#fbfcfd] hover:bg-[#fff9ed]/40'
                }`}
              >
                <div className="text-[10px] font-bold text-[#c18a2a] uppercase">1–30 Days</div>
                <div className="text-sm font-bold text-[#17223a] mt-0.5">
                  {formatINR(summary.days1_30)}
                </div>
                <div className="text-[10px] text-[#758195]">1-30 days overdue</div>
              </div>

              <div
                onClick={() => {
                  setBucketFilter(bucketFilter === 'DAYS_31_60' ? 'ALL' : 'DAYS_31_60');
                  setInvoiceTablePage(1);
                  setActiveTab('INVOICES');
                }}
                className={`p-3 rounded-lg border cursor-pointer transition-all ${
                  bucketFilter === 'DAYS_31_60'
                    ? 'border-[#d49422] bg-[#fff4df] shadow-xs'
                    : 'border-[#e8edf3] bg-[#fbfcfd] hover:bg-[#fff4df]/40'
                }`}
              >
                <div className="text-[10px] font-bold text-[#d49422] uppercase">31–60 Days</div>
                <div className="text-sm font-bold text-[#17223a] mt-0.5">
                  {formatINR(summary.days31_60)}
                </div>
                <div className="text-[10px] text-[#758195]">31-60 days overdue</div>
              </div>

              <div
                onClick={() => {
                  setBucketFilter(bucketFilter === 'DAYS_61_90' ? 'ALL' : 'DAYS_61_90');
                  setInvoiceTablePage(1);
                  setActiveTab('INVOICES');
                }}
                className={`p-3 rounded-lg border cursor-pointer transition-all ${
                  bucketFilter === 'DAYS_61_90'
                    ? 'border-[#d75a67] bg-[#feecef] shadow-xs'
                    : 'border-[#e8edf3] bg-[#fbfcfd] hover:bg-[#feecef]/40'
                }`}
              >
                <div className="text-[10px] font-bold text-[#d75a67] uppercase">61–90 Days</div>
                <div className="text-sm font-bold text-[#17223a] mt-0.5">
                  {formatINR(summary.days61_90)}
                </div>
                <div className="text-[10px] text-[#758195]">61-90 days overdue</div>
              </div>

              <div
                onClick={() => {
                  setBucketFilter(bucketFilter === 'ABOVE_90' ? 'ALL' : 'ABOVE_90');
                  setInvoiceTablePage(1);
                  setActiveTab('INVOICES');
                }}
                className={`p-3 rounded-lg border cursor-pointer transition-all col-span-2 sm:col-span-1 ${
                  bucketFilter === 'ABOVE_90'
                    ? 'border-[#842029] bg-[#f8d7da] shadow-xs'
                    : 'border-[#e8edf3] bg-[#fbfcfd] hover:bg-[#f8d7da]/40'
                }`}
              >
                <div className="text-[10px] font-bold text-[#842029] uppercase">Above 90 Days</div>
                <div className="text-sm font-bold text-[#842029] mt-0.5">
                  {formatINR(summary.above90)}
                </div>
                <div className="text-[10px] text-[#758195]">Critical overdues</div>
              </div>
            </div>
          </div>

          {/* Controls Bar: Navigation Tabs & Actions */}
          <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
            <div className="flex min-w-0 max-w-full items-center gap-2 overflow-x-auto border-b border-[#e8edf3] pb-2 md:w-auto md:border-none md:pb-0">
              <button
                onClick={() => setActiveTab('INVOICES')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors shrink-0 ${
                  activeTab === 'INVOICES'
                    ? 'bg-[#173e48] text-white shadow-xs'
                    : 'bg-white text-[#758195] hover:text-[#17223a] border border-[#e8edf3]'
                }`}
              >
                <FileText className="h-4 w-4" />
                <span>Outstanding Invoices ({invoices.length})</span>
              </button>

              <button
                onClick={() => setActiveTab('RECEIPTS')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors shrink-0 ${
                  activeTab === 'RECEIPTS'
                    ? 'bg-[#173e48] text-white shadow-xs'
                    : 'bg-white text-[#758195] hover:text-[#17223a] border border-[#e8edf3]'
                }`}
              >
                <CreditCard className="h-4 w-4" />
                <span>Receipts Register ({receipts.length})</span>
              </button>

              <button
                onClick={() => setActiveTab('CUSTOMER_AGEING')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors shrink-0 ${
                  activeTab === 'CUSTOMER_AGEING'
                    ? 'bg-[#173e48] text-white shadow-xs'
                    : 'bg-white text-[#758195] hover:text-[#17223a] border border-[#e8edf3]'
                }`}
              >
                <Users className="h-4 w-4" />
                <span>Customer Balances & Ageing</span>
              </button>

              <button
                onClick={() => setActiveTab('CUSTOMER_LEDGER')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors shrink-0 ${
                  activeTab === 'CUSTOMER_LEDGER'
                    ? 'bg-[#173e48] text-white shadow-xs'
                    : 'bg-white text-[#758195] hover:text-[#17223a] border border-[#e8edf3]'
                }`}
              >
                <BookOpen className="h-4 w-4" />
                <span>Customer Ledger</span>
              </button>
            </div>

            <div className="flex w-full flex-col items-stretch justify-end gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
              {activeTab !== 'CUSTOMER_LEDGER' && (
                <RowsPerPageSelect
                  pageSize={activeTablePageSize}
                  itemLabel={
                    activeTab === 'INVOICES'
                      ? 'invoices'
                      : activeTab === 'RECEIPTS'
                        ? 'receipts'
                        : 'customers'
                  }
                  onPageSizeChange={handleActiveTablePageSizeChange}
                />
              )}
              <button
                onClick={() => openReceiptModalForInvoice()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#173e48] px-4 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#2059bd] md:w-auto"
              >
                <PlusCircle className="h-4 w-4 text-[#d5ad78]" />
                <span>Record Customer Payment</span>
              </button>
            </div>
          </div>

          {/* Search & Filters Row */}
          {activeTab !== 'CUSTOMER_LEDGER' && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-[#e8edf3] shadow-xs">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#8993a5]" />
                <input
                  type="text"
                  placeholder={
                    activeTab === 'INVOICES'
                      ? 'Search invoice number or customer name...'
                      : activeTab === 'RECEIPTS'
                      ? 'Search receipt number, customer, UTR...'
                      : 'Search customer name...'
                  }
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setInvoiceTablePage(1);
                    setReceiptTablePage(1);
                    setAgeingTablePage(1);
                  }}
                  className="w-full pl-9 pr-4 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={customerFilter}
                  onChange={(e) => {
                    setCustomerFilter(e.target.value);
                    setInvoiceTablePage(1);
                    setReceiptTablePage(1);
                    setAgeingTablePage(1);
                  }}
                  className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                >
                  <option value="ALL">All Customers</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                {activeTab === 'INVOICES' && (
                  <select
                    value={bucketFilter}
                    onChange={(e) => {
                      setBucketFilter(e.target.value);
                      setInvoiceTablePage(1);
                      setReceiptTablePage(1);
                      setAgeingTablePage(1);
                    }}
                    className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                  >
                    <option value="ALL">All Ageing Buckets</option>
                    <option value="CURRENT">Current (Not Yet Due)</option>
                    <option value="DAYS_1_30">1–30 Days Overdue</option>
                    <option value="DAYS_31_60">31–60 Days Overdue</option>
                    <option value="DAYS_61_90">61–90 Days Overdue</option>
                    <option value="ABOVE_90">Above 90 Days Overdue</option>
                  </select>
                )}

                {activeTab === 'INVOICES' && (
                  <select
                    value={invoiceReceivablesFilter}
                    onChange={(e) => {
                      setInvoiceReceivablesFilter(
                        e.target.value as ReceivablesClassificationFilter,
                      );
                      setInvoiceTablePage(1);
                    }}
                    className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                  >
                    <option value="ALL">All Receivables</option>
                    <option value="NEW">New Receivables</option>
                    <option value="EXISTING">Existing Receivables</option>
                  </select>
                )}

                {activeTab === 'RECEIPTS' && (
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setInvoiceTablePage(1);
                      setReceiptTablePage(1);
                      setAgeingTablePage(1);
                    }}
                    className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="POSTED">Posted</option>
                    <option value="REVERSED">Reversed</option>
                  </select>
                )}

                {activeTab === 'RECEIPTS' && (
                  <select
                    value={receiptReceivablesFilter}
                    onChange={(e) => {
                      setReceiptReceivablesFilter(
                        e.target.value as ReceivablesClassificationFilter,
                      );
                      setReceiptTablePage(1);
                    }}
                    className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-medium text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                  >
                    <option value="ALL">All Receipts</option>
                    <option value="NEW">New Receivables</option>
                    <option value="EXISTING">Existing Receivables</option>
                  </select>
                )}
              </div>
            </div>
          )}

          {/* TAB 1: Outstanding Invoices View */}
          {activeTab === 'INVOICES' && (
            <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-xs">
              <div className="p-4 border-b border-[#e8edf3] flex justify-between items-center bg-[#fbfcfd]">
                <div>
                  <h3 className="text-xs font-bold uppercase text-[#17223a]">
                    Outstanding Customer Invoices ({filteredInvoices.length})
                  </h3>
                  <p className="text-[11px] text-[#758195]">
                    Invoices with remaining balance due. Supports partial settlements and installment payments tracking.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[10px] font-bold border-b border-[#e8edf3]">
                    <tr>
                      <th className="py-3 px-4">Invoice #</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4">Invoice Date</th>
                      <th className="py-3 px-4">Due Date</th>
                      <th className="py-3 px-4">Age / Overdue</th>
                      <th className="py-3 px-4">Ageing Bucket</th>
                      <th className="py-3 px-4 text-right">Invoice Total</th>
                      <th className="py-3 px-4 text-right">Paid</th>
                      <th className="py-3 px-4 text-right font-bold text-[#17223a]">Balance Due</th>
                      <th className="py-3 px-4 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {loading ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-[#758195]">
                          Loading outstanding customer receivables...
                        </td>
                      </tr>
                    ) : filteredInvoices.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-12 text-center text-[#758195]">
                          No outstanding invoices matching criteria.
                        </td>
                      </tr>
                    ) : (
                      paginatedReceivableInvoices.map((inv) => (
                        <tr key={inv.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-[#173e48]">
                            {inv.invoice_number}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#17223a]">
                            {inv.customer_name}
                          </td>
                          <td className="py-3 px-4 text-[#758195]">
                            {formatDate(inv.invoice_date)}
                          </td>
                          <td className="py-3 px-4 font-medium text-[#17223a]">
                            {formatDate(inv.due_date)}
                          </td>
                          <td className="py-3 px-4">
                            {Number(inv.days_overdue) > 0 ? (
                              <span className="font-bold text-[#d75a67]">
                                {inv.days_overdue} days overdue
                              </span>
                            ) : (
                              <span className="text-[#1b9e76] font-medium">Within term</span>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                inv.ageing_bucket === 'CURRENT'
                                  ? 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20'
                                  : inv.ageing_bucket === 'DAYS_1_30'
                                  ? 'bg-[#fff9ed] text-[#c18a2a] border border-[#c18a2a]/20'
                                  : inv.ageing_bucket === 'DAYS_31_60'
                                  ? 'bg-[#fff4df] text-[#d49422] border border-[#d49422]/20'
                                  : inv.ageing_bucket === 'DAYS_61_90'
                                  ? 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/20'
                                  : 'bg-[#f8d7da] text-[#842029] border border-[#f5c6cb] font-extrabold'
                              }`}
                            >
                              {inv.ageing_bucket === 'CURRENT'
                                ? 'Current'
                                : inv.ageing_bucket === 'DAYS_1_30'
                                ? '1–30 Days'
                                : inv.ageing_bucket === 'DAYS_31_60'
                                ? '31–60 Days'
                                : inv.ageing_bucket === 'DAYS_61_90'
                                ? '61–90 Days'
                                : 'Above 90 Days'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right text-[#758195]">
                            {formatINR(inv.total_amount)}
                          </td>
                          <td className="py-3 px-4 text-right text-[#1b9e76]">
                            {formatINR(inv.amount_paid)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#173e48] text-sm">
                            {formatINR(inv.balance_due)}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <button
                              onClick={() => openInvoicePaymentsModal(inv)}
                              title="Open Invoice Payments & History"
                              className="px-3 py-1.5 rounded-lg bg-[#edf6f4] hover:bg-[#173e48] text-[#173e48] hover:text-white border border-[#a3e0ce] hover:border-[#173e48] text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs"
                            >
                              <Eye size={13} />
                              <span>View</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {!loading && (
                <PaginationControls
                  page={currentInvoiceTablePage}
                  pageSize={invoiceTablePageSize}
                  totalItems={filteredInvoices.length}
                  itemLabel="invoices"
                  onPageChange={setInvoiceTablePage}
                  onPageSizeChange={(pageSize) => {
                    setInvoiceTablePageSize(pageSize);
                    setInvoiceTablePage(1);
                  }}
                />
              )}
            </div>
          )}

          {/* TAB 2: Receipts Register */}
          {activeTab === 'RECEIPTS' && (
            <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-xs">
              <div className="p-4 border-b border-[#e8edf3] flex justify-between items-center bg-[#fbfcfd]">
                <div>
                  <h3 className="text-xs font-bold uppercase text-[#17223a]">
                    Customer Payment Receipts Register ({filteredReceipts.length})
                  </h3>
                  <p className="text-[11px] text-[#758195]">
                    Double-entry receipt vouchers posted to Cash/Bank, Accounts Receivable, and Customer Advances
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[10px] font-bold border-b border-[#e8edf3]">
                    <tr>
                      <th className="py-3 px-4">Receipt #</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Mode</th>
                      <th className="py-3 px-4">Deposited To</th>
                      <th className="py-3 px-4">Reference / UTR</th>
                      <th className="py-3 px-4 text-right">Received (₹)</th>
                      <th className="py-3 px-4 text-right">Advance (₹)</th>
                      <th className="py-3 px-4 text-center">Status</th>
                      <th className="py-3 px-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {loading ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-[#758195]">
                          Loading customer payment receipts...
                        </td>
                      </tr>
                    ) : filteredReceipts.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-12 text-center text-[#758195]">
                          No customer payment receipts recorded.
                        </td>
                      </tr>
                    ) : (
                      paginatedReceipts.map((r) => (
                        <tr key={r.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          <td className="py-3 px-4 font-mono font-bold text-[#173e48]">
                            {r.receipt_number}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#17223a]">
                            {r.customer?.name}
                          </td>
                          <td className="py-3 px-4 text-[#758195]">
                            {formatDate(r.payment_date)}
                          </td>
                          <td className="py-3 px-4">
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#f6f8fb] text-[#17223a] border border-[#e8edf3]">
                              {r.payment_mode}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-[#17223a] font-medium">
                            {r.receiving_account?.account_name || 'Bank Account'}
                          </td>
                          <td className="py-3 px-4 text-[#758195] font-mono">
                            {r.reference_number || '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#1b9e76] text-sm">
                            {formatINR(r.amount)}
                          </td>
                          <td className="py-3 px-4 text-right font-semibold text-[#2769d7]">
                            {Number(r.unallocated_amount) > 0
                              ? formatINR(r.unallocated_amount)
                              : '-'}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                r.status === 'POSTED'
                                  ? 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20'
                                  : 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/30 line-through'
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <button
                              onClick={() => openVoucherModal(r)}
                              title="Open Receipt Voucher & Sessions"
                              className="px-3 py-1.5 rounded-lg bg-[#edf6f4] hover:bg-[#173e48] text-[#173e48] hover:text-white border border-[#a3e0ce] hover:border-[#173e48] text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs"
                            >
                              <Eye size={13} />
                              <span>View</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {!loading && (
                <PaginationControls
                  page={currentReceiptTablePage}
                  pageSize={receiptTablePageSize}
                  totalItems={filteredReceipts.length}
                  itemLabel="receipts"
                  onPageChange={setReceiptTablePage}
                  onPageSizeChange={(pageSize) => {
                    setReceiptTablePageSize(pageSize);
                    setReceiptTablePage(1);
                  }}
                />
              )}
            </div>
          )}

          {/* TAB 3: Customer-wise Ageing & Balances */}
          {activeTab === 'CUSTOMER_AGEING' && (
            <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-xs">
              <div className="p-4 border-b border-[#e8edf3] flex justify-between items-center bg-[#fbfcfd]">
                <div>
                  <h3 className="text-xs font-bold uppercase text-[#17223a]">
                    Customer-wise Receivables Ageing & Balance Summary
                  </h3>
                  <p className="text-[11px] text-[#758195]">
                    Consolidated subsidiary ledger view showing ageing breakdown per customer
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[10px] font-bold border-b border-[#e8edf3]">
                    <tr>
                      <th className="py-3 px-4">Customer Name</th>
                      <th className="py-3 px-4">GSTIN</th>
                      <th className="py-3 px-4 text-right">Current</th>
                      <th className="py-3 px-4 text-right">1–30 Days</th>
                      <th className="py-3 px-4 text-right">31–60 Days</th>
                      <th className="py-3 px-4 text-right">61–90 Days</th>
                      <th className="py-3 px-4 text-right">Above 90 Days</th>
                      <th className="py-3 px-4 text-right font-bold text-[#173e48]">
                        Total Outstanding
                      </th>
                      <th className="py-3 px-4 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {loading ? (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-[#758195]">
                          Loading customer ageing matrix...
                        </td>
                      </tr>
                    ) : filteredCustomerAgeing.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-12 text-center text-[#758195]">
                          No customer balance records found.
                        </td>
                      </tr>
                    ) : (
                      paginatedCustomerAgeing.map((c) => (
                        <tr key={c.customer_id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          <td className="py-3 px-4 font-bold text-[#17223a]">
                            {c.customer_name}
                          </td>
                          <td className="py-3 px-4 text-[#758195] font-mono">
                            {c.gstin || 'Unregistered'}
                          </td>
                          <td className="py-3 px-4 text-right text-[#1b9e76]">
                            {formatINR(c.current)}
                          </td>
                          <td className="py-3 px-4 text-right text-[#c18a2a]">
                            {formatINR(c.days1_30)}
                          </td>
                          <td className="py-3 px-4 text-right text-[#d49422]">
                            {formatINR(c.days31_60)}
                          </td>
                          <td className="py-3 px-4 text-right text-[#d75a67]">
                            {formatINR(c.days61_90)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#842029]">
                            {formatINR(c.above90)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#173e48] text-sm">
                            {formatINR(c.total_receivable)}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <div className="flex justify-center gap-1.5">
                              <button
                                onClick={() => {
                                  const customer = customers.find(
                                    (item) => item.id === c.customer_id,
                                  ) || {
                                    id: c.customer_id,
                                    name: c.customer_name || '',
                                    gstin: c.gstin,
                                  };
                                  selectLedgerCustomer(customer);
                                  setActiveTab('CUSTOMER_LEDGER');
                                }}
                                className="px-2.5 py-1 rounded-md border border-[#e8edf3] bg-white text-[#173e48] text-[11px] font-bold"
                              >
                                Ledger
                              </button>
                              <button
                                onClick={() => {
                                  const customer = customers.find(
                                    (item) => item.id === c.customer_id,
                                  );
                                  if (customer) {
                                    void openReceiptModalForInvoice(
                                      undefined,
                                      customer,
                                    );
                                  }
                                }}
                                className="px-2.5 py-1 rounded-md bg-[#173e48] hover:bg-[#2059bd] text-white text-[11px] font-bold"
                              >
                                Receive Payment
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {!loading && (
                <PaginationControls
                  page={currentAgeingTablePage}
                  pageSize={ageingTablePageSize}
                  totalItems={filteredCustomerAgeing.length}
                  itemLabel="customers"
                  onPageChange={setAgeingTablePage}
                  onPageSizeChange={(pageSize) => {
                    setAgeingTablePageSize(pageSize);
                    setAgeingTablePage(1);
                  }}
                />
              )}
            </div>
          )}

          {/* TAB 4: Customer Ledger & Statement (Requirement 3: Customer Ledger in Receivables) */}
          {activeTab === 'CUSTOMER_LEDGER' && (
            <div className="space-y-4">
              <div className="bg-white p-4 rounded-xl border border-[#e8edf3] shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="flex-1">
                  <label className="block text-[10px] font-bold text-[#8993a5] uppercase tracking-wider mb-1">
                    Select Customer for Detailed Subsidiary Ledger:
                  </label>
                  <div
                    className="relative w-full sm:w-80"
                    ref={ledgerCustomerSearchContainerRef}
                  >
                    <input
                      type="text"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={showLedgerCustomerSuggestions}
                      aria-controls="ledger-customer-suggestions"
                      aria-activedescendant={
                        activeLedgerCustomerSuggestionIndex >= 0
                          ? `ledger-customer-suggestion-${activeLedgerCustomerSuggestionIndex}`
                          : undefined
                      }
                      autoComplete="off"
                      placeholder="Search customer..."
                      value={
                        selectedLedgerCustomer?.name ?? ledgerCustomerSearchValue
                      }
                      onFocus={() => {
                        if (!selectedLedgerCustomer) {
                          setShowLedgerCustomerSuggestions(true);
                        }
                      }}
                      onChange={(event) => {
                        const value = event.target.value;
                        ledgerRequestRef.current += 1;
                        setSelectedLedgerCustomerId('');
                        setSelectedLedgerCustomer(null);
                        setTabLedgerData(null);
                        setTabLedgerLoading(false);
                        setTabLedgerError('');
                        setLedgerCustomerSearchValue(value);
                        setLedgerCustomerSuggestions([]);
                        setLedgerCustomerSearchLoading(
                          value.trim().length >= 2,
                        );
                        setLedgerCustomerSearchError('');
                        setShowLedgerCustomerSuggestions(true);
                        setActiveLedgerCustomerSuggestionIndex(-1);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'ArrowDown' &&
                          ledgerCustomerSuggestions.length > 0
                        ) {
                          event.preventDefault();
                          setShowLedgerCustomerSuggestions(true);
                          setActiveLedgerCustomerSuggestionIndex((current) =>
                            current >= ledgerCustomerSuggestions.length - 1
                              ? 0
                              : current + 1,
                          );
                        } else if (
                          event.key === 'ArrowUp' &&
                          ledgerCustomerSuggestions.length > 0
                        ) {
                          event.preventDefault();
                          setActiveLedgerCustomerSuggestionIndex((current) =>
                            current <= 0
                              ? ledgerCustomerSuggestions.length - 1
                              : current - 1,
                          );
                        } else if (
                          event.key === 'Enter' &&
                          showLedgerCustomerSuggestions
                        ) {
                          event.preventDefault();
                          const customer =
                            ledgerCustomerSuggestions[
                              activeLedgerCustomerSuggestionIndex
                            ];
                          if (customer) selectLedgerCustomer(customer);
                        } else if (event.key === 'Escape') {
                          setShowLedgerCustomerSuggestions(false);
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] bg-[#f6f8fb] text-xs font-bold text-[#17223a] focus:ring-1 focus:ring-[#367b80]"
                    />
                    {showLedgerCustomerSuggestions && (
                      <div
                        id="ledger-customer-suggestions"
                        role="listbox"
                        className="absolute z-40 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-[#e8edf3] bg-white py-1 shadow-lg"
                      >
                        {ledgerCustomerSearchValue.trim().length < 2 ? (
                          <div className="px-3 py-2 text-[11px] text-[#758195]">
                            Type at least 2 characters to search.
                          </div>
                        ) : ledgerCustomerSearchLoading ? (
                          <div
                            role="status"
                            className="flex items-center gap-2 px-3 py-2 text-[11px] text-[#758195]"
                          >
                            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[#367b80] border-t-transparent" />
                            Searching customers...
                          </div>
                        ) : ledgerCustomerSearchError ? (
                          <div
                            role="alert"
                            className="px-3 py-2 text-[11px] text-[#d75a67]"
                          >
                            {ledgerCustomerSearchError}
                          </div>
                        ) : ledgerCustomerSuggestions.length === 0 ? (
                          <div className="px-3 py-2 text-[11px] text-[#758195]">
                            No customers found.
                          </div>
                        ) : (
                          ledgerCustomerSuggestions.map((customer, index) => (
                            <button
                              key={customer.id}
                              id={`ledger-customer-suggestion-${index}`}
                              type="button"
                              role="option"
                              aria-selected={
                                index === activeLedgerCustomerSuggestionIndex
                              }
                              onMouseEnter={() =>
                                setActiveLedgerCustomerSuggestionIndex(index)
                              }
                              onClick={() => selectLedgerCustomer(customer)}
                              className={`block w-full px-3 py-2 text-left text-xs ${
                                index === activeLedgerCustomerSuggestionIndex
                                  ? 'bg-[#edf6f4] text-[#173e48]'
                                  : 'text-[#17223a] hover:bg-[#f6f8fb]'
                              }`}
                            >
                              {customer.name} —{' '}
                              {customer.gstin
                                ? `GSTIN: ${customer.gstin}`
                                : 'Unregistered (B2C)'}
                              {customer.state ? ` (${customer.state})` : ''}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {tabLedgerData && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={printCustomerStatement}
                      className="no-print flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold hover:bg-[#2059bd] shadow-xs"
                    >
                      <Printer className="h-4 w-4" />
                      <span>Print Customer Statement</span>
                    </button>
                  </div>
                )}
              </div>

              {tabLedgerLoading ? (
                <div className="bg-white p-12 rounded-xl border border-[#e8edf3] text-center text-xs text-[#758195]">
                  Loading customer ledger entries...
                </div>
              ) : tabLedgerError ? (
                <div
                  role="alert"
                  className="bg-white p-12 rounded-xl border border-[#f8bcc4] text-center text-xs text-[#d75a67]"
                >
                  {tabLedgerError}
                </div>
              ) : !selectedLedgerCustomerId || !tabLedgerData ? (
                <div className="bg-white p-12 rounded-xl border border-[#e8edf3] text-center text-xs text-[#758195]">
                  Please select a customer above to view their invoices, payment receipts, and running balance ledger.
                </div>
              ) : (
                <div
                  id="printable-customer-ledger-receivables"
                  className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-xs p-6 space-y-5"
                >
                  <div className="p-4 bg-[#f6f8fb] rounded-xl border border-[#e8edf3]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#173e48] bg-white px-2 py-0.5 rounded text-xs border border-[#173e48]/20">
                        {tabLedgerData.customer?.customer_code || tabLedgerData.customer?.id}
                      </span>
                      {tabLedgerData.customer?.state && (
                        <span className="text-xs text-[#758195]">
                          {tabLedgerData.customer.state}
                          {tabLedgerData.customer.state_code
                            ? ` (${tabLedgerData.customer.state_code})`
                            : ''}
                        </span>
                      )}
                      {tabLedgerData.customer?.status && (
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                            tabLedgerData.customer.status === 'ACTIVE'
                              ? 'bg-[#edf6f4] text-[#1b9e76]'
                              : 'bg-[#fff0f0] text-[#d75a67]'
                          }`}
                        >
                          {tabLedgerData.customer.status}
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl font-bold text-[#17223a] mt-2">
                      {tabLedgerData.customer?.name}
                    </h2>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#758195] mt-1.5">
                      {tabLedgerData.customer?.mobile && (
                        <span className="flex items-center gap-1 font-mono">
                          <Phone className="h-3.5 w-3.5 text-[#8993a5]" />
                          {tabLedgerData.customer.mobile}
                        </span>
                      )}
                      {tabLedgerData.customer?.business_name && (
                        <span>{tabLedgerData.customer.business_name}</span>
                      )}
                      {tabLedgerData.customer?.email && (
                        <span>{tabLedgerData.customer.email}</span>
                      )}
                      {tabLedgerData.customer?.gstin && (
                        <span className="font-mono text-[#173e48] font-bold">
                          GSTIN: {tabLedgerData.customer.gstin}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="customer-financial-kpis grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 bg-[#173e48] text-white rounded-xl border border-[#42636b] overflow-hidden">
                    <div className="p-3.5 border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Opening Balance</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {formatINR(tabLedgerData.summary?.opening_balance)}
                      </strong>
                    </div>
                    <div className="p-3.5 border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Total Invoiced</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {formatINR(tabLedgerData.summary?.total_invoiced)}
                      </strong>
                    </div>
                    <div className="p-3.5 border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Total Receipts</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {formatINR(tabLedgerData.summary?.total_paid)}
                      </strong>
                    </div>
                    <div className="p-3.5 border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Net Outstanding</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {formatINR(tabLedgerData.summary?.outstanding_balance)}
                      </strong>
                    </div>
                    <div className="p-3.5 border-t sm:border-t-0 sm:border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Unadjusted Customer Advance</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {formatINR(tabLedgerData.summary?.unallocated_advances)}
                      </strong>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#17223a]">Customer Ledger Statement</h3>
                        <p className="text-[11px] text-[#8993a5]">
                          Chronological transactions with running balance. A negative balance represents customer advances, shown separately from outstanding receivables.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2 bg-[#f6f8fb] px-2 py-1 rounded border border-[#e8edf3]">
                          <Calendar className="h-3.5 w-3.5 text-[#8993a5]" />
                          <label className="flex items-center gap-1 text-[#758195]">
                            <span className="sr-only">From Date</span>
                            <input
                              type="date"
                              aria-label="From Date"
                              title="From Date"
                              value={ledgerStartDate}
                              onChange={(event) => setLedgerStartDate(event.target.value)}
                              className="bg-transparent text-xs text-[#17223a] focus:outline-none"
                            />
                          </label>
                          <span>to</span>
                          <label className="flex items-center gap-1 text-[#758195]">
                            <span className="sr-only">To Date</span>
                            <input
                              type="date"
                              aria-label="To Date"
                              title="To Date"
                              value={ledgerEndDate}
                              onChange={(event) => setLedgerEndDate(event.target.value)}
                              className="bg-transparent text-xs text-[#17223a] focus:outline-none"
                            />
                          </label>
                        </div>
                        {(ledgerStartDate || ledgerEndDate) && (
                          <button
                            onClick={() => {
                              setLedgerStartDate('');
                              setLedgerEndDate('');
                            }}
                            className="px-2 py-1 text-xs text-[#d75a67] font-semibold hover:underline"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="border border-[#e8edf3] rounded-lg overflow-x-auto">
                      <table className="w-full text-left text-xs min-w-[850px]">
                        <thead className="bg-[#f6f8fb] text-[#8993a5] text-[10px] uppercase font-bold">
                        <tr>
                          <th className="p-3 text-center whitespace-nowrap">Posting Date</th>
                          <th className="p-3 text-center whitespace-nowrap">Type</th>
                          <th className="p-3 whitespace-nowrap">Voucher #</th>
                          <th className="p-3 whitespace-nowrap">Description</th>
                          <th className="p-3 text-right whitespace-nowrap">Debit (₹)</th>
                          <th className="p-3 text-right whitespace-nowrap">Credit (₹)</th>
                          <th className="p-3 text-right font-bold whitespace-nowrap">Running Balance (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e8edf3]">
                        {filteredTabLedgerRows.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-[#8993a5]">
                              No ledger entries match the selected filters.
                            </td>
                          </tr>
                        ) : (
                          filteredTabLedgerRows.map((entry, idx: number) => (
                            <tr key={`${entry.ref_number}-${idx}`} className="hover:bg-[#edf6f4]/40">
                              <td className="p-3 text-center text-[#758195] font-mono whitespace-nowrap text-xs">{formatDate(entry.date)}</td>
                              <td className="p-3 text-center whitespace-nowrap">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                  entry.type === 'INVOICE'
                                    ? 'bg-[#e9f1ff] text-[#2769d7]'
                                    : entry.type === 'CREDIT_NOTE'
                                      ? 'bg-[#fff4e5] text-[#c18a2a]'
                                      : entry.type === 'CUSTOMER_ADVANCE'
                                        ? 'bg-[#fff4e5] text-[#c18a2a]'
                                        : 'bg-[#edf6f4] text-[#1b9e76]'
                                }`}>
                                  {entry.type === 'CUSTOMER_ADVANCE' ? 'CUSTOMER ADVANCE' : entry.type}
                                </span>
                              </td>
                              <td className="p-3 font-mono font-bold text-[#173e48]">{entry.ref_number}</td>
                              <td className="p-3 text-[#17223a]">{entry.description}</td>
                              <td className="p-3 text-right font-medium text-[#17223a]">
                                {Number(entry.debit) > 0 ? formatINR(entry.debit) : '-'}
                              </td>
                              <td className="p-3 text-right font-medium text-[#1b9e76]">
                                {Number(entry.credit) > 0 ? formatINR(entry.credit) : '-'}
                              </td>
                              <td className="p-3 text-right font-bold text-[#173e48]">
                                {formatCustomerLedgerBalance(entry.running_balance)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* MODAL 1: Record Customer Receipt (Multi-Invoice Settlement, FIFO Allocation, Customer Advances) */}
        {showReceiptModal && (
          <div className="no-print fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold text-[#d5ad78] uppercase tracking-wider">
                    Receipt Voucher & Double-Entry Posting
                  </span>
                  <h3 className="text-base font-bold text-[#17223a] flex items-center gap-2">
                    <ArrowDownRight className="h-5 w-5 text-[#173e48]" />
                    Record Customer Payment Receipt
                  </h3>
                </div>
                <button
                  onClick={() => setShowReceiptModal(false)}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleRecordReceipt} className="space-y-4 text-xs">
                {/* Header Inputs */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div
                    className="relative"
                    ref={customerSearchContainerRef}
                  >
                    <label className="block font-bold text-[#17223a] mb-1">
                      Customer <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      type="text"
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={showCustomerSuggestions}
                      aria-controls="receipt-customer-suggestions"
                      aria-activedescendant={
                        activeCustomerSuggestionIndex >= 0
                          ? `receipt-customer-suggestion-${activeCustomerSuggestionIndex}`
                          : undefined
                      }
                      autoComplete="off"
                      placeholder="Search customer..."
                      value={selectedReceiptCustomer?.name ?? customerSearchValue}
                      onFocus={() => {
                        if (!selectedReceiptCustomer) {
                          setShowCustomerSuggestions(true);
                        }
                      }}
                      onChange={(e) => {
                        const value = e.target.value;
                        receiptInvoiceRequestRef.current += 1;
                        setReceiptCustomerId('');
                        setSelectedReceiptCustomer(null);
                        setCustomerSearchValue(value);
                        setCustomerSuggestions([]);
                        setCustomerSearchLoading(value.trim().length >= 2);
                        setCustomerSearchError('');
                        setShowCustomerSuggestions(true);
                        setActiveCustomerSuggestionIndex(-1);
                        setReceiptOutstandingInvoices([]);
                        setLoadingReceiptInvoices(false);
                        setReceiptInvoicesError('');
                        setInvoiceAllocations({});
                        clearReceiptError('customer');
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'ArrowDown' &&
                          customerSuggestions.length > 0
                        ) {
                          event.preventDefault();
                          setShowCustomerSuggestions(true);
                          setActiveCustomerSuggestionIndex((current) =>
                            current >= customerSuggestions.length - 1
                              ? 0
                              : current + 1,
                          );
                        } else if (
                          event.key === 'ArrowUp' &&
                          customerSuggestions.length > 0
                        ) {
                          event.preventDefault();
                          setActiveCustomerSuggestionIndex((current) =>
                            current <= 0
                              ? customerSuggestions.length - 1
                              : current - 1,
                          );
                        } else if (
                          event.key === 'Enter' &&
                          showCustomerSuggestions
                        ) {
                          event.preventDefault();
                          const customer =
                            customerSuggestions[activeCustomerSuggestionIndex];
                          if (customer) selectReceiptCustomer(customer);
                        } else if (event.key === 'Escape') {
                          setShowCustomerSuggestions(false);
                        }
                      }}
                      className={`w-full px-3 py-2 rounded-lg border focus:ring-1 text-xs font-semibold text-[#17223a] ${
                        receiptErrors.customer
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    />
                    {showCustomerSuggestions && (
                      <div
                        id="receipt-customer-suggestions"
                        role="listbox"
                        className="absolute z-40 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-[#e8edf3] bg-white py-1 shadow-lg"
                      >
                        {customerSearchValue.trim().length < 2 ? (
                          <div className="px-3 py-2 text-[11px] text-[#758195]">
                            Type at least 2 characters to search.
                          </div>
                        ) : customerSearchLoading ? (
                          <div
                            role="status"
                            className="flex items-center gap-2 px-3 py-2 text-[11px] text-[#758195]"
                          >
                            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[#367b80] border-t-transparent" />
                            Searching customers...
                          </div>
                        ) : customerSearchError ? (
                          <div
                            role="alert"
                            className="px-3 py-2 text-[11px] text-[#d75a67]"
                          >
                            {customerSearchError}
                          </div>
                        ) : customerSuggestions.length === 0 ? (
                          <div className="px-3 py-2 text-[11px] text-[#758195]">
                            No customers found.
                          </div>
                        ) : (
                          customerSuggestions.map((customer, index) => (
                            <button
                              key={customer.id}
                              id={`receipt-customer-suggestion-${index}`}
                              type="button"
                              role="option"
                              aria-selected={
                                index === activeCustomerSuggestionIndex
                              }
                              onMouseEnter={() =>
                                setActiveCustomerSuggestionIndex(index)
                              }
                              onClick={() => selectReceiptCustomer(customer)}
                              className={`block w-full px-3 py-2 text-left text-xs ${
                                index === activeCustomerSuggestionIndex
                                  ? 'bg-[#edf6f4] text-[#173e48]'
                                  : 'text-[#17223a] hover:bg-[#f6f8fb]'
                              }`}
                            >
                              {customer.name} —{' '}
                              {customer.gstin
                                ? `GSTIN: ${customer.gstin}`
                                : 'Unregistered (B2C)'}
                            </button>
                          ))
                        )}
                      </div>
                    )}
                    {receiptErrors.customer && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{receiptErrors.customer}</p>}
                  </div>

                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Receipt Date <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={receiptDate}
                      min={activeFinancialYear ? dateOnly(activeFinancialYear.start_date) : undefined}
                      max={activeFinancialYear ? dateOnly(activeFinancialYear.end_date) : undefined}
                      onChange={(e) => {
                        const value = e.target.value;
                        setReceiptDate(value);
                        setReceiptErrors((previous) => {
                          const next = { ...previous };
                          const dateError = !value
                            ? 'Please enter the receipt date.'
                            : activeFinancialYear
                              ? receiptDateFinancialYearError(value, activeFinancialYear)
                              : activeFinancialYearError || 'No active Financial Year is configured.';
                          if (dateError) next.date = dateError;
                          else delete next.date;
                          return next;
                        });
                      }}
                      className={`w-full px-3 py-2 rounded-lg border focus:ring-1 text-xs font-medium text-[#17223a] ${
                        receiptErrors.date
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    />
                    {receiptErrors.date && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{receiptErrors.date}</p>}
                  </div>

                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Receipt ID (Optional)
                    </label>
                    <input
                      type="text"
                      value={receiptNumber}
                      onChange={(e) => {
                        const value = e.target.value;
                        setReceiptNumber(value);
                        scheduleReceiptDuplicateCheck(value);
                        setReceiptErrors((previous) => {
                          const next = { ...previous };
                          if (!value.trim() || !next.receiptNumber?.includes('already registered')) {
                            delete next.receiptNumber;
                          }
                          return next;
                        });
                      }}
                      onBlur={() => scheduleReceiptDuplicateCheck(receiptNumber, 0)}
                      placeholder="Enter receipt number (optional)"
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-mono text-[#17223a] ${
                        receiptErrors.receiptNumber
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-1 focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-1 focus:ring-[#367b80]'
                      }`}
                    />
                    {receiptErrors.receiptNumber && (
                      <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">
                        {receiptErrors.receiptNumber}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Total Amount Received (₹) <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      type="number"
                      required
                      min="0.01"
                      max={MAX_RECEIPT_AMOUNT}
                      step="0.01"
                      placeholder="0.00"
                      value={receiptAmount}
                      onChange={(e) => {
                        const amount = e.target.value;
                        setReceiptAmount(amount);
                        setReceiptErrors((previous) => {
                          const next = { ...previous };
                          if (amount && Number(amount) > MAX_RECEIPT_AMOUNT) {
                            next.amount =
                              'Maximum receipt amount allowed is ₹50,00,000.';
                          } else if (
                            amount &&
                            !RUPEE_AMOUNT_PATTERN.test(amount)
                          ) {
                            next.amount =
                              'Receipt amount must have no more than 2 decimal places.';
                          } else {
                            delete next.amount;
                          }
                          return next;
                        });
                      }}
                      className={`w-full px-3 py-2 rounded-lg border font-bold text-sm text-[#173e48] focus:ring-1 ${
                        receiptErrors.amount
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    />
                    {receiptErrors.amount && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{receiptErrors.amount}</p>}
                  </div>

                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Payment Mode <span className="text-[#d75a67]">*</span>
                    </label>
                    <select
                      value={receiptPaymentMode}
                      onChange={(e) => {
                        setReceiptPaymentMode(e.target.value);
                        clearReceiptError('mode');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border focus:ring-1 text-xs font-medium text-[#17223a] ${
                        receiptErrors.mode
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    >
                      <option value="BANK_TRANSFER">Bank Transfer (NEFT/RTGS/IMPS)</option>
                      <option value="UPI">UPI</option>
                      <option value="CHEQUE">Cheque</option>
                      <option value="CASH">Cash in Hand</option>
                      <option value="CREDIT_CARD">Credit Card</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Deposited To <span className="text-[#d75a67]">*</span>
                    </label>
                    <select
                      value={receiptAccountId}
                      onChange={(e) => {
                        setReceiptAccountId(e.target.value);
                        clearReceiptError('account');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border focus:ring-1 text-xs font-medium text-[#17223a] ${
                        receiptErrors.account
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    >
                      {bankAccounts.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.account_name} ({formatINR(b.current_balance)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Reference / UTR / Cheque #
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. UTR12345678"
                      value={receiptRefNumber}
                      onChange={(e) => {
                        setReceiptRefNumber(e.target.value);
                        clearReceiptError('reference');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border font-mono text-xs focus:ring-1 ${
                        receiptErrors.reference
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    />
                    {receiptErrors.reference && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{receiptErrors.reference}</p>}
                  </div>

                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Remarks / Narration</label>
                    <input
                      type="text"
                      placeholder="Payment details..."
                      value={receiptRemarks}
                      onChange={(e) => setReceiptRemarks(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs focus:ring-1 focus:ring-[#367b80]"
                    />
                  </div>
                </div>

                {/* Multi-Invoice Allocation Section (SRS 4.4 & Requirement 5: FIFO Allocation) */}
                <div className="space-y-2 pt-2 border-t border-[#e8edf3]">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold uppercase text-[#17223a]">
                        Allocate Receipt to Invoices
                      </h4>
                      <p className="text-[11px] text-[#758195]">
                        One payment can settle multiple invoices. Enter amounts or click FIFO to auto-allocate oldest invoices first.
                      </p>
                    </div>

                    {customerUnpaidInvoices.length > 0 && (
                      <button
                        type="button"
                        onClick={handleAutoAllocateFIFO}
                        className="px-2.5 py-1 rounded bg-[#edf6f4] hover:bg-[#dfeee9] text-[#173e48] text-[11px] font-bold border border-[#173e48]/20"
                      >
                        ⚡ Auto-allocate (FIFO / Oldest First)
                      </button>
                    )}
                  </div>

                  {!receiptCustomerId ? (
                    <div className="p-3 bg-[#fbfcfd] border border-[#e8edf3] rounded-lg text-center text-[#758195]">
                      Select a customer to load outstanding invoices.
                    </div>
                  ) : loadingReceiptInvoices ? (
                    <div
                      role="status"
                      className="p-3 bg-[#fbfcfd] border border-[#e8edf3] rounded-lg text-center text-[#758195]"
                    >
                      Loading outstanding invoices...
                    </div>
                  ) : receiptInvoicesError ? (
                    <div
                      role="alert"
                      className="p-3 bg-[#fff8f8] border border-[#f8bcc4] rounded-lg text-center text-[#d75a67]"
                    >
                      {receiptInvoicesError}
                    </div>
                  ) : customerUnpaidInvoices.length === 0 ? (
                    <div className="p-3 bg-[#fbfcfd] border border-[#e8edf3] rounded-lg text-center text-[#758195]">
                      No outstanding invoices for this customer. Entire receipt will be recorded as a{' '}
                      <strong>Customer Advance (Liability Account 2500)</strong>.
                    </div>
                  ) : (
                    <div className="border border-[#e8edf3] rounded-lg overflow-hidden max-h-52 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#f6f8fb] text-[#8993a5] text-[10px] uppercase font-bold border-b border-[#e8edf3] sticky top-0">
                          <tr>
                            <th className="p-2">Invoice #</th>
                            <th className="p-2">Due Date</th>
                            <th className="p-2 text-right">Invoice Total</th>
                            <th className="p-2 text-right">Balance Due</th>
                            <th className="p-2 text-right">Allocate (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e8edf3]">
                          {[...customerUnpaidInvoices]
                            .sort((a, b) => new Date(a.due_date).getTime() - new Date(b.due_date).getTime())
                            .map((inv, idx) => (
                              <tr key={inv.id}>
                                <td className="p-2 font-mono font-bold text-[#173e48]">
                                  {inv.invoice_number}
                                  <span className="ml-1.5 px-1.5 py-0.2 rounded text-[9px] font-semibold bg-[#edf6f4] text-[#1b9e76]">
                                    FIFO #{idx + 1}
                                  </span>
                                </td>
                                <td className="p-2 text-[#758195]">{formatDate(inv.due_date)}</td>
                                <td className="p-2 text-right text-[#758195]">
                                  {formatINR(inv.total_amount)}
                                </td>
                                <td className="p-2 text-right font-semibold text-[#17223a]">
                                  {formatINR(inv.balance_due)}
                                </td>
                                <td className="p-2 text-right">
                                  <input
                                    type="number"
                                    min="0"
                                    max={Math.min(
                                      Number(inv.balance_due),
                                      MAX_RECEIPT_AMOUNT,
                                    )}
                                    step="0.01"
                                    value={invoiceAllocations[inv.id] ?? ''}
                                    placeholder="0.00"
                                    onChange={(e) => {
                                      const rawAmount = e.target.value;
                                      setInvoiceAllocations((prev) => ({
                                        ...prev,
                                        [inv.id]: rawAmount,
                                      }));
                                      setReceiptErrors((previous) => {
                                        const next = { ...previous };
                                        const errorKey = `allocation-${inv.id}`;
                                        const allocationAmount = Number(rawAmount);
                                        if (
                                          rawAmount &&
                                          (!Number.isFinite(allocationAmount) ||
                                            allocationAmount < 0 ||
                                            !RUPEE_AMOUNT_PATTERN.test(rawAmount))
                                        ) {
                                          next[errorKey] =
                                            'Enter a non-negative amount with no more than 2 decimal places.';
                                        } else if (
                                          rawAmount &&
                                          allocationAmount > MAX_RECEIPT_AMOUNT
                                        ) {
                                          next[errorKey] =
                                            'Maximum allocation amount allowed is ₹50,00,000.';
                                        } else if (
                                          rawAmount &&
                                          allocationAmount > Number(inv.balance_due)
                                        ) {
                                          next[errorKey] =
                                            'Allocation cannot exceed this invoice balance due.';
                                        } else {
                                          delete next[errorKey];
                                        }
                                        delete next.allocations;
                                        return next;
                                      });
                                    }}
                                    className={`w-24 p-1 rounded border text-right font-bold text-[#173e48] focus:ring-1 focus:ring-[#367b80] ${
                                      receiptErrors[`allocation-${inv.id}`]
                                        ? 'border-[#d75a67] bg-[#fff8f8]'
                                        : 'border-[#e8edf3]'
                                    }`}
                                  />
                                  {receiptErrors[`allocation-${inv.id}`] && (
                                    <p className="mt-1 text-[10px] font-semibold text-[#d75a67]">
                                      {receiptErrors[`allocation-${inv.id}`]}
                                    </p>
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Allocation Summary Card */}
                  <div className="bg-[#f6f8fb] p-3 rounded-lg border border-[#e8edf3] space-y-1 text-xs">
                    <div className="flex justify-between text-[#758195]">
                      <span>Total Amount Received:</span>
                      <span className="font-bold text-[#17223a]">{formatINR(currentReceiptAmount)}</span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>Total Allocated to Invoices:</span>
                      <span className="font-bold text-[#1b9e76]">
                        {formatINR(currentTotalAllocated)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#e8edf3] text-[#2769d7] font-bold">
                      <span>Unallocated Customer Advance (Liability Account 2500):</span>
                      <span>{formatINR(currentUnallocatedAdvance)}</span>
                    </div>
                  </div>
                  {receiptErrors.allocations && (
                    <p className="text-[11px] font-semibold text-[#d75a67]">{receiptErrors.allocations}</p>
                  )}
                </div>

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReceiptModal(false)}
                    className="px-4 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReceipt}
                    className="px-5 py-2 rounded-lg bg-[#173e48] hover:bg-[#2059bd] text-white font-bold flex items-center gap-1.5 shadow-xs"
                  >
                    <Check className="h-4 w-4 text-[#d5ad78]" />
                    <span>Confirm & Post Receipt</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL 2: Allocate Advance to Invoices */}
        {showAllocateModal && selectedAdvanceReceipt && (
          <div className="no-print fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold text-[#2769d7] uppercase tracking-wider">
                    Advance Allocation
                  </span>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Allocate Advance from {selectedAdvanceReceipt.receipt_number}
                  </h3>
                </div>
                <button
                  onClick={() => setShowAllocateModal(false)}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleAdvanceAllocationSubmit} className="space-y-4 text-xs">
                <div className="p-3 bg-[#e9f1ff] rounded-lg border border-[#cbdcf8] flex justify-between items-center text-xs text-[#2769d7]">
                  <span>Available Unallocated Advance:</span>
                  <span className="font-bold text-sm">{formatINR(selectedAdvanceReceipt.unallocated_amount)}</span>
                </div>

                <div className="border border-[#e8edf3] rounded-lg overflow-hidden max-h-52 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#f6f8fb] text-[#8993a5] text-[10px] uppercase font-bold border-b border-[#e8edf3] sticky top-0">
                      <tr>
                        <th className="p-2">Invoice #</th>
                        <th className="p-2 text-right">Balance Due</th>
                        <th className="p-2 text-right">Allocate (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e8edf3]">
                      {invoices
                        .filter(
                          (i) =>
                            i.customer_id === selectedAdvanceReceipt.customer_id &&
                            Number(i.balance_due) > 0,
                        )
                        .map((inv) => (
                          <tr key={inv.id}>
                            <td className="p-2 font-mono font-bold text-[#173e48]">
                              {inv.invoice_number}
                            </td>
                            <td className="p-2 text-right font-semibold text-[#17223a]">
                              {formatINR(inv.balance_due)}
                            </td>
                            <td className="p-2 text-right">
                              <input
                                type="number"
                                min="0"
                                max={Math.min(
                                  Number(inv.balance_due),
                                  Number(selectedAdvanceReceipt.unallocated_amount),
                                  MAX_RECEIPT_AMOUNT,
                                )}
                                step="0.01"
                                value={advanceAllocations[inv.id] ?? ''}
                                placeholder="0.00"
                                onChange={(e) => {
                                  const rawAmount = e.target.value;
                                  setAdvanceAllocations((prev) => ({
                                    ...prev,
                                    [inv.id]: rawAmount,
                                  }));
                                  setAdvanceAllocationErrors((previous) => {
                                    const next = { ...previous };
                                    const amount = Number(rawAmount);
                                    if (
                                      rawAmount &&
                                      (!Number.isFinite(amount) ||
                                        amount < 0 ||
                                        !RUPEE_AMOUNT_PATTERN.test(rawAmount))
                                    ) {
                                      next[inv.id] =
                                        'Enter a non-negative amount with no more than 2 decimal places.';
                                    } else if (
                                      rawAmount &&
                                      amount > MAX_RECEIPT_AMOUNT
                                    ) {
                                      next[inv.id] =
                                        'Maximum allocation amount allowed is ₹50,00,000.';
                                    } else if (
                                      rawAmount &&
                                      (amount > Number(inv.balance_due) ||
                                        amount >
                                          Number(selectedAdvanceReceipt.unallocated_amount))
                                    ) {
                                      next[inv.id] =
                                        'Allocation cannot exceed the invoice balance due or available advance.';
                                    } else {
                                      delete next[inv.id];
                                    }
                                    return next;
                                  });
                                }}
                                className={`w-24 p-1 rounded border text-right font-bold text-[#173e48] focus:ring-1 focus:ring-[#367b80] ${
                                  advanceAllocationErrors[inv.id]
                                    ? 'border-[#d75a67] bg-[#fff8f8]'
                                    : 'border-[#e8edf3]'
                                }`}
                              />
                              {advanceAllocationErrors[inv.id] && (
                                <p className="mt-1 text-[10px] font-semibold text-[#d75a67]">
                                  {advanceAllocationErrors[inv.id]}
                                </p>
                              )}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAllocateModal(false)}
                    className="px-4 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingAdvance}
                    className="px-5 py-2 rounded-lg bg-[#173e48] hover:bg-[#2059bd] text-white font-bold flex items-center gap-1.5 shadow-xs"
                  >
                    <Check className="h-4 w-4 text-[#d5ad78]" />
                    <span>Confirm Allocation</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL 3: Reverse Customer Receipt (Requirement 2: Authorized Reversal) */}
        {showReverseModal && selectedReverseReceipt && (
          <div className="no-print fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold text-[#d75a67] uppercase tracking-wider">
                    Authorized Reversal
                  </span>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Reverse Receipt {selectedReverseReceipt.receipt_number}
                  </h3>
                </div>
                <button
                  onClick={() => setShowReverseModal(false)}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleReverseSubmit} className="space-y-4 text-xs">
                <div className="p-3 bg-[#feecef] border border-[#f5c6cb] rounded-lg text-[#842029] space-y-1">
                  <div className="font-bold flex items-center gap-1">
                    <AlertTriangle className="h-4 w-4 text-[#d75a67]" />
                    <span>Warning: Controlled Double-Entry Reversal</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    This will credit <strong>{formatINR(selectedReverseReceipt.amount)}</strong> back to the receiving account,
                    restore unpaid balances on all settled invoices, and post a balanced reversal journal.
                  </p>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Reversal Reason <span className="text-[#d75a67]">*</span>
                  </label>
                  <textarea
                    required
                    rows={3}
                    placeholder="Provide detailed explanation for this reversal (mandatory for audit compliance)..."
                    value={reverseReason}
                    onChange={(e) => {
                      setReverseReason(e.target.value);
                      if (reverseReasonError) setReverseReasonError('');
                    }}
                    className={`w-full p-2.5 rounded-lg border text-xs focus:ring-1 ${
                      reverseReasonError
                        ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                        : 'border-[#e8edf3] focus:ring-[#367b80]'
                    }`}
                  />
                  {reverseReasonError && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{reverseReasonError}</p>}
                </div>

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReverseModal(false)}
                    className="px-4 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReverse}
                    className="px-5 py-2 rounded-lg bg-[#d75a67] hover:bg-[#c04855] text-white font-bold flex items-center gap-1.5 shadow-xs"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Confirm & Reverse Receipt</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL 4: Printable Official Payment Receipt Voucher Modal (SRS 4.4 - Receipt PDF) */}
        {selectedVoucher && (
          <div className="receipt-modal-overlay fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="receipt-modal-container bg-white rounded-xl max-w-3xl w-full p-6 space-y-6 max-h-[92vh] overflow-y-auto shadow-2xl border border-[#e8edf3]">
              {/* Top Controls Bar with 3 Sessions */}
              <div className="no-print flex items-center justify-between pb-3 border-b border-[#e8edf3] gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* Session 1: Payment Voucher */}
                  <button
                    onClick={() => setActiveReceiptTab('VOUCHER')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeReceiptTab === 'VOUCHER'
                        ? 'bg-[#173e48] text-white shadow-xs'
                        : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>1. Payment Voucher</span>
                  </button>

                  {/* Session 2: Audit & History (Image 2) */}
                  <button
                    onClick={async () => {
                      setActiveReceiptTab('HISTORY');
                      if (!receiptHistoryData) {
                        setLoadingReceiptHistory(true);
                        try {
                          const res = await api.get(`/receipts/${selectedVoucher.id}/history`);
                          setReceiptHistoryData(res.data?.data || res.data);
                        } catch (e) {
                          console.error(e);
                        } finally {
                          setLoadingReceiptHistory(false);
                        }
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeReceiptTab === 'HISTORY'
                        ? 'bg-[#173e48] text-white shadow-xs'
                        : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>2. Audit & History</span>
                  </button>

                  {/* Session 3: Reverse Receipt (Image 1) */}
                  <button
                    onClick={() => {
                      setActiveReceiptTab('REVERSE');
                      setSelectedReverseReceipt(selectedVoucher);
                      setReverseReason('');
                      setReverseReasonError('');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeReceiptTab === 'REVERSE'
                        ? 'bg-[#d75a67] text-white shadow-xs'
                        : selectedVoucher.status === 'REVERSED'
                        ? 'bg-[#feecef] text-[#d75a67]'
                        : 'bg-[#fff4df] text-[#c18a2a] hover:bg-[#ffecc7]'
                    }`}
                  >
                    <FileX className="h-3.5 w-3.5" />
                    <span>3. Reverse Receipt {selectedVoucher.status === 'REVERSED' ? '(Reversed)' : ''}</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      downloadReceiptPdf(selectedVoucher.id, selectedVoucher.receipt_number)
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-[#173e48] hover:bg-[#2059bd] text-white text-xs font-semibold flex items-center gap-1.5 shadow-2xs"
                  >
                    <Download className="h-4 w-4" />
                    <span>PDF</span>
                  </button>
                  <button
                    onClick={printReceipt}
                    disabled={activeReceiptTab !== 'VOUCHER'}
                    className="px-3.5 py-1.5 rounded-lg bg-[#f6f8fb] hover:bg-[#edf6f4] disabled:opacity-50 text-[#17223a] text-xs font-semibold flex items-center gap-1.5 border border-[#e8edf3]"
                  >
                    <Printer className="h-4 w-4 text-[#758195]" />
                    <span>Print</span>
                  </button>
                  <button
                    onClick={() => setSelectedVoucher(null)}
                    className="p-1.5 text-[#758195] hover:text-[#17223a] rounded-lg hover:bg-[#f6f8fb]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Printable Tax Receipt Voucher Content (Single Page Portrait) */}
              {activeReceiptTab === 'VOUCHER' && (
              <div
                id="printable-receipt-voucher"
                className="p-6 bg-white border border-[#e8edf3] rounded-xl space-y-6 text-xs text-[#17223a]"
              >
                {/* Header */}
                <div className="flex justify-between items-start border-b border-[#e8edf3] pb-4">
                  <div>
                    <div className="text-lg font-black tracking-tight text-[#173e48]">
                      DUROZEN TECHNOLOGIES PRIVATE LIMITED
                    </div>
                    <div className="text-[#758195] mt-1">
                      123 Tech Park, Anna Salai, Chennai, Tamil Nadu - 600002
                    </div>
                    <div className="font-semibold text-[#17223a] mt-0.5">
                      GSTIN: <span className="font-mono">33AABCD1234E1Z5</span> • State Code: 33 (Tamil Nadu)
                    </div>
                    <div className="text-[11px] text-[#758195]">
                      CIN: U72200TN2026PTC123456 • Email: billing@durozen.com
                    </div>
                  </div>

                  <div className="text-right">
                    <span className="px-3 py-1 rounded bg-[#173e48] text-white text-[11px] font-extrabold uppercase tracking-wider">
                      PAYMENT RECEIPT
                    </span>
                    <div className="font-mono font-bold text-base text-[#17223a] mt-2">
                      {selectedVoucher.receipt_number}
                    </div>
                    <div className="text-[#758195] mt-0.5">
                      Status:{' '}
                      <span className="font-bold uppercase text-[#1b9e76]">
                        {selectedVoucher.status}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Received From & Details Grid */}
                <div className="grid grid-cols-2 gap-6 bg-[#fbfcfd] p-4 rounded-lg border border-[#e8edf3]">
                  <div className="space-y-1">
                    <div className="text-[10px] font-bold text-[#8993a5] uppercase">
                      Received With Thanks From:
                    </div>
                    <div className="font-bold text-sm text-[#17223a]">
                      {selectedVoucher.customer?.name}
                    </div>
                    <div className="text-[#758195]">
                      {selectedVoucher.customer?.billing_address || 'Address on file'}
                    </div>
                    <div className="font-semibold text-[#17223a]">
                      GSTIN:{' '}
                      <span className="font-mono">
                        {selectedVoucher.customer?.gstin || 'Unregistered / B2C'}
                      </span>
                    </div>
                    <div className="text-[#758195]">
                      State: {selectedVoucher.customer?.state || 'Tamil Nadu'} (Code:{' '}
                      {selectedVoucher.customer?.state_code || '33'})
                    </div>
                  </div>

                  <div className="space-y-1 text-right">
                    <div className="text-[10px] font-bold text-[#8993a5] uppercase">
                      Receipt Metadata:
                    </div>
                    <div>
                      <span className="text-[#758195]">Payment Date:</span>{' '}
                      <span className="font-bold">{formatDate(selectedVoucher.payment_date)}</span>
                    </div>
                    <div>
                      <span className="text-[#758195]">Payment Mode:</span>{' '}
                      <span className="font-bold text-[#173e48]">
                        {selectedVoucher.payment_mode}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#758195]">Deposited Account:</span>{' '}
                      <span className="font-medium">
                        {selectedVoucher.receiving_account?.account_name || 'Bank Account'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#758195]">Reference / UTR #:</span>{' '}
                      <span className="font-mono font-bold">
                        {selectedVoucher.reference_number || '-'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Settled Invoices Table */}
                <div className="space-y-2">
                  <div className="text-[10px] font-bold text-[#8993a5] uppercase tracking-wider">
                    Invoice Settlement Allocations
                  </div>
                  <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-[#f6f8fb] text-[#8993a5] text-[10px] uppercase font-bold border-b border-[#e8edf3]">
                        <tr>
                          <th className="p-2.5">No.</th>
                          <th className="p-2.5">Invoice Number</th>
                          <th className="p-2.5">Invoice Date</th>
                          <th className="p-2.5 text-right">Invoice Amount</th>
                          <th className="p-2.5 text-right font-bold text-[#173e48]">
                            Amount Settled
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e8edf3]">
                        {!selectedVoucher.allocations || selectedVoucher.allocations.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-4 text-center text-[#758195]">
                              No invoice allocations. Entire amount is held as Customer Advance (Liability Account 2500).
                            </td>
                          </tr>
                        ) : (
                          selectedVoucher.allocations.map((alloc, idx: number) => (
                            <tr key={idx}>
                              <td className="p-2.5 text-[#758195]">{idx + 1}</td>
                              <td className="p-2.5 font-mono font-bold text-[#173e48]">
                                {alloc.invoice?.invoice_number || alloc.invoice_id}
                              </td>
                              <td className="p-2.5 text-[#758195]">
                                {formatDate(alloc.invoice?.invoice_date)}
                              </td>
                              <td className="p-2.5 text-right text-[#758195]">
                                {formatINR(alloc.invoice?.total_amount)}
                              </td>
                              <td className="p-2.5 text-right font-bold text-[#1b9e76]">
                                {formatINR(alloc.allocated_amount)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Amount in Words & Totals */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 avoid-break">
                  <div className="space-y-2">
                    <div className="bg-[#fbfcfd] p-3 rounded-lg border border-[#e8edf3]">
                      <span className="text-[10px] font-bold text-[#8993a5] uppercase">
                        Amount in Words:
                      </span>
                      <div className="font-bold text-xs text-[#173e48] mt-0.5">
                        {numberToIndianWords(selectedVoucher.amount)}
                      </div>
                    </div>

                    {selectedVoucher.remarks && (
                      <div className="text-[11px] text-[#758195]">
                        <span className="font-bold text-[#17223a]">Remarks: </span>
                        {selectedVoucher.remarks}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5 bg-[#f6f8fb] p-4 rounded-xl border border-[#e8edf3]">
                    <div className="flex justify-between text-[#758195]">
                      <span>Total Amount Received:</span>
                      <span className="font-extrabold text-base text-[#173e48]">
                        {formatINR(selectedVoucher.amount)}
                      </span>
                    </div>

                    {Number(selectedVoucher.unallocated_amount) > 0 && (
                      <div className="flex justify-between text-xs text-[#2769d7] pt-1 border-t border-[#e8edf3]">
                        <span>Unallocated Customer Advance:</span>
                        <span className="font-bold">
                          {formatINR(selectedVoucher.unallocated_amount)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Signatory Footer */}
                <div className="pt-8 flex justify-end items-end border-t border-[#e8edf3] text-[11px] text-[#758195] avoid-break">
                  <div className="w-full">
                    <div className="flex justify-end">
                      <div className="text-center space-y-8">
                        <div className="font-bold text-[#173e48]">For DUROZEN TECHNOLOGIES PVT. LTD.</div>
                        <div className="border-t border-[#758195]/40 pt-1 text-[10px]">
                          Authorized Signatory
                        </div>
                      </div>
                    </div>
                    <div className="mt-10 flex flex-col items-center">
                      <div className="receipt-footer-divider h-px w-[45%] border-t border-[#758195]/40" />
                      <div className="receipt-thank-you mt-3 text-center text-[10px] font-semibold text-[#758195]">
                        Thankyou For Your Business..
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              )}

              {/* Session 2: Receipt History & Audit Trail (Exact Image 2 Layout) */}
              {activeReceiptTab === 'HISTORY' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-[#e8edf3]">
                    <div>
                      <span className="text-[10px] font-bold text-[#173e48] uppercase tracking-wider">
                        Receipt History & Audit Trail
                      </span>
                      <h3 className="text-base font-bold text-[#17223a]">
                        Receipt {selectedVoucher.receipt_number}
                      </h3>
                    </div>
                  </div>

                  {loadingReceiptHistory ? (
                    <div className="py-8 text-center text-xs text-[#758195]">
                      Loading receipt history and audit logs...
                    </div>
                  ) : (
                    <div className="space-y-4 text-xs">
                      {/* Summary Box */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-[#fbfcfd] rounded-xl border border-[#e8edf3]">
                        <div className="space-y-1.5">
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Customer: </span>
                            <strong className="text-[#17223a]">{selectedVoucher.customer?.name}</strong>
                          </div>
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Amount: </span>
                            <strong className="text-[#1b9e76]">{formatINR(selectedVoucher.amount)}</strong>
                          </div>
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Unallocated Advance: </span>
                            <strong className="text-[#17223a]">{formatINR(selectedVoucher.unallocated_amount)}</strong>
                          </div>
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Payment Mode: </span>
                            <strong className="text-[#17223a]">{selectedVoucher.payment_mode}</strong>
                          </div>
                        </div>
                        <div className="space-y-1.5 sm:text-right">
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Payment Date: </span>
                            <strong className="text-[#17223a]">{formatDate(selectedVoucher.payment_date)}</strong>
                          </div>
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Deposited Account: </span>
                            <strong className="text-[#17223a]">{selectedVoucher.receiving_account?.account_name || selectedVoucher.receiving_account?.name}</strong>
                          </div>
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Status: </span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedVoucher.status === 'POSTED' ? 'bg-[#edf6f4] text-[#1b9e76]' : 'bg-[#feecef] text-[#d75a67]'}`}>
                              {selectedVoucher.status}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#8993a5] uppercase text-[10px] font-bold">Reference / UTR: </span>
                            <span className="font-mono text-[#17223a]">{selectedVoucher.reference_number || '-'}</span>
                          </div>
                        </div>
                      </div>

                      {/* Invoices Settled Breakdown */}
                      <div className="space-y-1.5">
                        <span className="text-[10px] uppercase font-bold text-[#8993a5]">Invoices Settled:</span>
                        <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase text-[10px] font-bold border-b border-[#e8edf3]">
                              <tr>
                                <th className="p-2.5">Invoice #</th>
                                <th className="p-2.5">Due Date</th>
                                <th className="p-2.5 text-right">Allocated (₹)</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#e8edf3]">
                              {(!selectedVoucher.allocations || selectedVoucher.allocations.length === 0) ? (
                                <tr>
                                  <td colSpan={3} className="p-3 text-center text-[#758195]">
                                    No direct invoice allocations (held as Customer Advance).
                                  </td>
                                </tr>
                              ) : (
                                selectedVoucher.allocations.map((alloc, i: number) => (
                                  <tr key={i}>
                                    <td className="p-2.5 font-mono font-bold text-[#173e48]">
                                      {alloc.invoice?.invoice_number || alloc.invoice_id}
                                    </td>
                                    <td className="p-2.5 text-[#758195]">{formatDate(alloc.invoice?.due_date)}</td>
                                    <td className="p-2.5 text-right font-bold text-[#1b9e76]">{formatINR(alloc.allocated_amount)}</td>
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Audit Trail Timeline */}
                      <div className="space-y-2 pt-2 border-t border-[#e8edf3]">
                        <span className="text-[10px] uppercase font-bold text-[#8993a5] flex items-center gap-1">
                          <History className="h-3.5 w-3.5" />
                          Immutable Audit Trail & Posting Timeline
                        </span>
                        <div className="space-y-2">
                          {(!receiptHistoryData?.audit_logs || receiptHistoryData.audit_logs.length === 0) ? (
                            <div className="p-3 bg-[#fbfcfd] border border-[#e8edf3] rounded-lg text-center text-[#758195]">
                              Initial posting timestamp: {formatDate(selectedVoucher.created_at || selectedVoucher.payment_date)}
                            </div>
                          ) : (
                            receiptHistoryData.audit_logs.map((log, idx: number) => (
                              <div key={idx} className="p-3 bg-[#fbfcfd] border border-[#e8edf3] rounded-lg space-y-1 text-xs">
                                <div className="flex justify-between items-center">
                                  <span className="font-bold text-[#173e48]">{log.action}</span>
                                  <span className="text-[#8993a5] text-[10px]">{formatDate(log.created_at)}</span>
                                </div>
                                <div className="text-[11px] text-[#758195]">
                                  User: <span className="text-[#17223a] font-medium">{log.user?.name || log.user?.email || 'CEO Administrator'}</span>
                                </div>
                                {log.notes && (
                                  <div className="text-[11px] text-[#2769d7] italic">Reason / Note: {log.notes}</div>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Session 3: Reverse Receipt (Exact Image 1 Layout) */}
              {activeReceiptTab === 'REVERSE' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-[#e8edf3]">
                    <div>
                      <span className="text-[10px] font-bold text-[#d75a67] uppercase tracking-wider">
                        Authorized Reversal
                      </span>
                      <h3 className="text-base font-bold text-[#17223a]">
                        Reverse Receipt {selectedVoucher.receipt_number}
                      </h3>
                    </div>
                  </div>

                  {selectedVoucher.status === 'REVERSED' ? (
                    <div className="p-4 bg-[#feecef] border border-[#f5c6cb] rounded-xl text-[#842029] space-y-2 text-xs">
                      <div className="font-bold flex items-center gap-1.5 text-sm">
                        <XCircle className="h-5 w-5 text-[#d75a67]" />
                        <span>This Receipt Has Already Been Reversed</span>
                      </div>
                      <p className="text-[11px] leading-relaxed">
                        Reversal transactions have restored unpaid balances to settled invoices, reversed deposited funds from the bank account, and posted a balanced journal entry.
                      </p>
                      {selectedVoucher.reversal_reason && (
                        <div className="pt-2 border-t border-[#f8bcc4] text-[11px]">
                          <strong>Reversal Reason:</strong> {selectedVoucher.reversal_reason}
                        </div>
                      )}
                    </div>
                  ) : (
                    <form onSubmit={handleReverseSubmit} className="space-y-4 text-xs">
                      <div className="p-3.5 bg-[#feecef] border border-[#f5c6cb] rounded-xl text-[#842029] space-y-1">
                        <div className="font-bold flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 text-[#d75a67]" />
                          <span>Warning: Controlled Double-Entry Reversal</span>
                        </div>
                        <p className="text-[11px] leading-relaxed">
                          This will credit <strong>{formatINR(selectedVoucher.amount)}</strong> back to the receiving account,
                          restore unpaid balances on all settled invoices, and post a balanced reversal journal.
                        </p>
                      </div>

                      <div>
                        <label className="block font-bold text-[#17223a] mb-1">
                          Reversal Reason <span className="text-[#d75a67]">*</span>
                        </label>
                        <textarea
                          required
                          rows={3}
                          placeholder="Provide detailed explanation for this reversal (mandatory for audit compliance)..."
                          value={reverseReason}
                          onChange={(e) => {
                            setReverseReason(e.target.value);
                            if (reverseReasonError) setReverseReasonError('');
                          }}
                          className={`w-full p-2.5 rounded-lg border text-xs focus:ring-1 ${
                            reverseReasonError
                              ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                              : 'border-[#e8edf3] focus:ring-[#367b80]'
                          }`}
                        />
                        {reverseReasonError && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{reverseReasonError}</p>}
                      </div>

                      <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveReceiptTab('VOUCHER')}
                          className="px-4 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={submittingReverse}
                          className="px-5 py-2 rounded-lg bg-[#d75a67] text-white font-bold hover:bg-[#b02a37] flex items-center gap-1.5 shadow-xs disabled:opacity-50"
                        >
                          <RotateCcw className="h-4 w-4" />
                          <span>{submittingReverse ? 'Reversing...' : 'Confirm & Reverse Receipt'}</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODAL 5: Invoice Payment History (Requirement 4: Multiple payments on single invoice) */}
        {selectedInvoiceForPayments && (
          <div className="no-print fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold text-[#173e48] uppercase tracking-wider">
                    Invoice Payment Installments History
                  </span>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Payments for Invoice {selectedInvoiceForPayments.invoice_number}
                  </h3>
                </div>
                <button
                  onClick={() => setSelectedInvoiceForPayments(null)}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Invoice Summary Strip */}
              <div className="grid grid-cols-3 gap-3 p-3 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs">
                <div>
                  <span className="text-[#8993a5] text-[10px] uppercase font-bold block">Invoice Total</span>
                  <span className="font-bold text-sm text-[#17223a]">{formatINR(selectedInvoiceForPayments.total_amount)}</span>
                </div>
                <div>
                  <span className="text-[#8993a5] text-[10px] uppercase font-bold block">Amount Paid So Far</span>
                  <span className="font-bold text-sm text-[#1b9e76]">{formatINR(selectedInvoiceForPayments.amount_paid)}</span>
                </div>
                <div>
                  <span className="text-[#8993a5] text-[10px] uppercase font-bold block">Remaining Due</span>
                  <span className="font-bold text-sm text-[#d75a67]">{formatINR(selectedInvoiceForPayments.balance_due)}</span>
                </div>
              </div>

              {loadingInvoicePayments ? (
                <div className="py-8 text-center text-xs text-[#758195]">Loading payments history...</div>
              ) : invoicePaymentsList.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#758195]">
                  No payments recorded yet against this invoice.
                </div>
              ) : (
                <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase text-[10px] font-bold border-b border-[#e8edf3]">
                      <tr>
                        <th className="p-2.5">Receipt #</th>
                        <th className="p-2.5">Date</th>
                        <th className="p-2.5">Payment Mode</th>
                        <th className="p-2.5">Deposited To</th>
                        <th className="p-2.5 text-right font-bold text-[#17223a]">Amount Paid (₹)</th>
                        <th className="p-2.5 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e8edf3]">
                      {invoicePaymentsList.map((alloc, idx: number) => (
                        <tr key={idx} className="hover:bg-[#fbfcfd]">
                          <td className="p-2.5 font-mono font-bold text-[#173e48]">
                            {alloc.payment?.receipt_number || '-'}
                          </td>
                          <td className="p-2.5 text-[#758195]">
                            {formatDate(alloc.payment?.payment_date || alloc.created_at)}
                          </td>
                          <td className="p-2.5 font-medium">{alloc.payment?.payment_mode}</td>
                          <td className="p-2.5 text-[#758195]">
                            {alloc.payment?.receiving_account?.account_name || 'Bank'}
                          </td>
                          <td className="p-2.5 text-right font-bold text-[#1b9e76]">
                            {formatINR(alloc.allocated_amount)}
                          </td>
                          <td className="p-2.5 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              alloc.payment?.status === 'POSTED'
                                ? 'bg-[#edf6f4] text-[#1b9e76]'
                                : 'bg-[#feecef] text-[#d75a67]'
                            }`}>
                              {alloc.payment?.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="pt-3 border-t border-[#e8edf3] flex justify-between items-center">
                <span className="text-[11px] text-[#758195]">
                  {Number(selectedInvoiceForPayments.balance_due) > 0
                    ? `Remaining balance of ${formatINR(selectedInvoiceForPayments.balance_due)} can be settled in multiple payments.`
                    : 'This invoice is fully settled.'}
                </span>

                <div className="flex gap-2">
                  {Number(selectedInvoiceForPayments.balance_due) > 0 && (
                    <button
                      onClick={() => {
                        const inv = selectedInvoiceForPayments;
                        setSelectedInvoiceForPayments(null);
                        openReceiptModalForInvoice(inv);
                      }}
                      className="px-4 py-2 bg-[#173e48] text-white text-xs font-bold rounded-lg hover:bg-[#2059bd]"
                    >
                      Record Next Installment
                    </button>
                  )}
                  <button
                    onClick={() => setSelectedInvoiceForPayments(null)}
                    className="px-4 py-2 bg-[#f6f8fb] border border-[#e8edf3] text-xs font-semibold rounded-lg text-[#758195]"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MODAL 6: Complete Receipt History & Audit Timeline (Requirement 6: Receipt History) */}
        {selectedReceiptForHistory && (
          <div className="no-print fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold text-[#173e48] uppercase tracking-wider">
                    Receipt History & Audit Trail
                  </span>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Receipt {selectedReceiptForHistory.receipt_number}
                  </h3>
                </div>
                <button
                  onClick={() => setSelectedReceiptForHistory(null)}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {loadingReceiptHistory ? (
                <div className="py-8 text-center text-xs text-[#758195]">Loading receipt history and audit logs...</div>
              ) : (
                <div className="space-y-4 text-xs">
                  {/* Summary Box */}
                  <div className="grid grid-cols-2 gap-4 p-3 bg-[#fbfcfd] rounded-lg border border-[#e8edf3]">
                    <div className="space-y-1">
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Customer:</span> <strong className="text-[#17223a]">{selectedReceiptForHistory.customer?.name}</strong></div>
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Amount:</span> <strong className="text-[#1b9e76]">{formatINR(selectedReceiptForHistory.amount)}</strong></div>
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Unallocated Advance:</span> <strong>{formatINR(selectedReceiptForHistory.unallocated_amount)}</strong></div>
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Payment Mode:</span> <strong>{selectedReceiptForHistory.payment_mode}</strong></div>
                    </div>
                    <div className="space-y-1 sm:text-right">
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Payment Date:</span> <strong>{formatDate(selectedReceiptForHistory.payment_date)}</strong></div>
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Deposited Account:</span> <strong>{selectedReceiptForHistory.receiving_account?.account_name}</strong></div>
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Status:</span> <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedReceiptForHistory.status === 'POSTED' ? 'bg-[#edf6f4] text-[#1b9e76]' : 'bg-[#feecef] text-[#d75a67]'}`}>{selectedReceiptForHistory.status}</span></div>
                      <div><span className="text-[#8993a5] uppercase text-[10px] font-bold">Reference / UTR:</span> <span className="font-mono">{selectedReceiptForHistory.reference_number || '-'}</span></div>
                    </div>
                  </div>

                  {/* Settled Invoices Breakdown */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] uppercase font-bold text-[#8993a5]">Invoices Settled:</span>
                    <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase text-[10px] font-bold border-b border-[#e8edf3]">
                          <tr>
                            <th className="p-2">Invoice #</th>
                            <th className="p-2">Due Date</th>
                            <th className="p-2 text-right">Allocated (₹)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e8edf3]">
                          {(selectedReceiptForHistory.allocations || []).map((alloc, i: number) => (
                            <tr key={i}>
                              <td className="p-2 font-mono font-bold text-[#173e48]">
                                {alloc.invoice?.invoice_number || alloc.invoice_id}
                              </td>
                              <td className="p-2 text-[#758195]">{formatDate(alloc.invoice?.due_date)}</td>
                              <td className="p-2 text-right font-bold text-[#1b9e76]">{formatINR(alloc.allocated_amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Audit Trail Timeline */}
                  <div className="space-y-2 pt-2 border-t border-[#e8edf3]">
                    <span className="text-[10px] uppercase font-bold text-[#8993a5] flex items-center gap-1">
                      <History className="h-3.5 w-3.5" />
                      Immutable Audit Trail & Posting Timeline
                    </span>
                    <div className="space-y-2">
                      {(!receiptHistoryData?.audit_logs || receiptHistoryData.audit_logs.length === 0) ? (
                        <div className="p-3 bg-[#fbfcfd] border border-[#e8edf3] rounded-lg text-center text-[#758195]">
                          No additional audit log entries. Initial posting timestamp: {formatDate(selectedReceiptForHistory.created_at || selectedReceiptForHistory.payment_date)}
                        </div>
                      ) : (
                        receiptHistoryData.audit_logs.map((log, idx: number) => (
                          <div key={idx} className="p-3 bg-[#fbfcfd] border border-[#e8edf3] rounded-lg space-y-1 text-xs">
                            <div className="flex justify-between items-center">
                              <span className="font-bold text-[#173e48]">{log.action}</span>
                              <span className="text-[11px] text-[#758195]">{formatDate(log.created_at)}</span>
                            </div>
                            <div className="text-[#758195] text-[11px]">
                              User: <span className="font-semibold text-[#17223a]">{log.user?.name || log.user?.email || 'Authorized System User'}</span>
                            </div>
                            {log.new_values?.reason && (
                              <div className="text-[11px] text-[#d75a67] font-medium">
                                Reversal Reason: {log.new_values.reason}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                <button
                  onClick={() => setSelectedReceiptForHistory(null)}
                  className="px-4 py-2 bg-[#f6f8fb] border border-[#e8edf3] text-xs font-semibold rounded-lg text-[#758195]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Global Print Stylesheet for Receipt Vouchers & Customer Statements (Single-Page Portrait A4) */}
        <style
          dangerouslySetInnerHTML={{
            __html: `
              @media print {
                @page {
                  size: A4 portrait;
                  margin: 6mm 8mm;
                }

                body {
                  background: #ffffff !important;
                  color: #17223a !important;
                  font-size: 8pt !important;
                  margin: 0 !important;
                  padding: 0 !important;
                  -webkit-print-color-adjust: exact !important;
                  print-color-adjust: exact !important;
                }

                body * {
                  visibility: hidden !important;
                }

                .receipt-modal-overlay,
                .receipt-modal-overlay *,
                #printable-receipt-voucher,
                #printable-receipt-voucher *,
                #printable-customer-ledger-receivables,
                #printable-customer-ledger-receivables * {
                  visibility: visible !important;
                }

                aside,
                header,
                nav,
                .no-print,
                button,
                input,
                select {
                  display: none !important;
                }

                .receivables-page > aside,
                .receivables-page > main > :not(.receipt-modal-overlay):not(#printable-customer-ledger-receivables):not(style) {
                  display: none !important;
                }

                .receivables-page {
                  display: block !important;
                  min-height: 0 !important;
                  background: #ffffff !important;
                }

                .receivables-page > main {
                  display: block !important;
                  width: 100% !important;
                  min-height: 0 !important;
                }

                .receipt-modal-overlay {
                  position: static !important;
                  left: 0 !important;
                  top: 0 !important;
                  z-index: 999999 !important;
                  background: none !important;
                  backdrop-filter: none !important;
                  padding: 0 !important;
                  margin: 0 auto !important;
                  width: 100% !important;
                  height: auto !important;
                  overflow: visible !important;
                  display: block !important;
                  border: none !important;
                  box-shadow: none !important;
                }

                .receipt-modal-container {
                  max-width: 100% !important;
                  max-height: none !important;
                  overflow: visible !important;
                  box-shadow: none !important;
                  border: none !important;
                  padding: 0 !important;
                  margin: 0 !important;
                  width: 100% !important;
                  height: auto !important;
                }

                #printable-receipt-voucher,
                #printable-customer-ledger-receivables {
                  display: block !important;
                  width: 100% !important;
                  max-width: 194mm !important;
                  margin: 0 auto !important;
                  box-sizing: border-box !important;
                  border: 1px solid #d1d5db !important;
                  border-radius: 4px !important;
                  box-shadow: none !important;
                  padding: 4mm 6mm !important;
                  height: auto !important;
                  overflow: visible !important;
                  background: #ffffff !important;
                  color: #17223a !important;
                  font-size: 8pt !important;
                  line-height: 1.15 !important;
                  break-inside: avoid !important;
                  page-break-inside: avoid !important;
                }

                #printable-receipt-voucher > *,
                #printable-customer-ledger-receivables > * {
                  margin-top: 1.5mm !important;
                  margin-bottom: 0 !important;
                }

                #printable-receipt-voucher > *:first-child,
                #printable-customer-ledger-receivables > *:first-child {
                  margin-top: 0 !important;
                }

                #printable-receipt-voucher div,
                #printable-receipt-voucher span,
                #printable-receipt-voucher p,
                #printable-receipt-voucher th,
                #printable-receipt-voucher td,
                #printable-customer-ledger-receivables div,
                #printable-customer-ledger-receivables span,
                #printable-customer-ledger-receivables p,
                #printable-customer-ledger-receivables th,
                #printable-customer-ledger-receivables td {
                  font-size: 8pt !important;
                }

                #printable-receipt-voucher .text-lg,
                #printable-customer-ledger-receivables .text-lg {
                  font-size: 13pt !important;
                }

                #printable-receipt-voucher .text-base,
                #printable-customer-ledger-receivables .text-base {
                  font-size: 10.5pt !important;
                }

                table {
                  width: 100% !important;
                  border-collapse: collapse !important;
                  table-layout: fixed !important;
                }

                th,
                td {
                  font-size: 7.5pt !important;
                  padding: 2.5px 3.5px !important;
                  vertical-align: middle !important;
                  word-break: break-word !important;
                }

                thead {
                  display: table-header-group !important;
                }

                tr {
                  page-break-inside: avoid !important;
                  break-inside: avoid !important;
                }

                .avoid-break {
                  page-break-inside: avoid !important;
                  break-inside: avoid !important;
                }

                #printable-receipt-voucher .receipt-footer-divider {
                  width: 45% !important;
                  min-height: 0.2pt !important;
                  border-top: 0.3pt solid #758195 !important;
                }

                #printable-receipt-voucher .receipt-thank-you {
                  margin-top: 3mm !important;
                  font-size: 8pt !important;
                  font-weight: 600 !important;
                  color: #758195 !important;
                  text-align: center !important;
                }
              }
            `,
          }}
        />
      </main>
    </div>
  );
}

