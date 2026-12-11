'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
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
  PlusCircle,
  Eye,
  CheckCircle,
  CheckCheck,
  XCircle,
  Printer,
  X,
  Search,
  CreditCard,
  RotateCcw,
  Download,
  History,
  FileText,
  IndianRupee,
  AlertTriangle,
  Check,
  Receipt,
  Trash2,
} from 'lucide-react';

type Amount = number | string;

interface CustomerSummary {
  id: string;
  name?: string;
  billing_address?: string;
  gstin?: string;
  state?: string;
  state_code?: string;
}

interface InvoiceItem {
  description: string;
  hsn_sac?: string;
  quantity: Amount;
  unit?: string;
  unit_price: Amount;
  discount_amount?: Amount;
  taxable_value: Amount;
  tax_rate: Amount;
  cess_rate?: Amount;
  total_amount: Amount;
}

interface InvoiceRecord {
  id: string;
  invoice_number?: string | null;
  po_reference_number?: string | null;
  customer_id?: string;
  customer?: CustomerSummary;
  invoice_date?: string;
  due_date?: string;
  supply_date?: string;
  place_of_supply?: string;
  is_reverse_charge?: boolean;
  status?: string;
  subtotal?: Amount;
  discount_amount?: Amount;
  taxable_amount?: Amount;
  cgst_amount?: Amount;
  sgst_amount?: Amount;
  igst_amount?: Amount;
  cess_amount?: Amount;
  rounding_adjustment?: Amount;
  total_amount?: Amount;
  amount_paid?: Amount;
  balance_due?: Amount;
  notes?: string;
  terms?: string;
  items?: InvoiceItem[];
  credit_notes?: CreditNoteRecord[];
  payment_allocations?: PaymentRecord[];
}

function getInvoiceAmountSummary(invoice: InvoiceRecord) {
  const invoiceTotal = Math.max(0, Number(invoice.total_amount) || 0);
  const amountPaid = Math.max(0, Number(invoice.amount_paid) || 0);
  const calculatedBalanceDue = Math.max(0, invoiceTotal - amountPaid);
  const storedBalanceDue = Number(invoice.balance_due);
  const balanceDue =
    invoice.balance_due == null || !Number.isFinite(storedBalanceDue)
      ? calculatedBalanceDue
      : Math.max(0, storedBalanceDue);

  return { invoiceTotal, amountPaid, balanceDue };
}

interface InvoiceCustomerCounts {
  newInvoiceCustomers: number;
  existingInvoiceCustomers: number;
}

const NEW_INVOICE_NUMBER_REGEX = /^DZT\/INV\/\d{4}-\d{2}\/\d{4,}$/;

interface BankAccount {
  id: string;
  account_name?: string;
  name?: string;
  bank_name?: string;
  account_type?: string;
  current_balance?: Amount;
}

interface PaymentDetails {
  id?: string;
  receipt_number?: string;
  payment_date?: string;
  payment_mode?: string;
  reference_number?: string;
  amount?: Amount;
  allocated_amount?: Amount;
  status?: string;
  reversal_reason?: string;
  receiving_account?: BankAccount;
}

interface PaymentRecord extends PaymentDetails {
  id: string;
  created_at?: string;
  payment?: PaymentDetails;
  customer_payment?: PaymentDetails;
}

interface CreditNoteRecord {
  id: string;
  credit_note_number?: string;
  credit_note_date: string;
  reason?: string;
  taxable_amount?: Amount;
  total_amount?: Amount;
  status?: string;
}

interface HistoryRecord {
  id: string;
  action?: string;
  created_at: string;
  user?: { name?: string; email?: string };
  new_values?: Record<string, unknown>;
}

interface RequestError {
  response?: {
    data?: {
      message?: string | string[];
      error?: { message?: string | string[] };
    };
  };
}

interface TaxSummaryRow {
  hsn: string;
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  cess: number;
  totalTax: number;
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [invoiceLoadError, setInvoiceLoadError] = useState('');
  const [invoiceCustomerCounts, setInvoiceCustomerCounts] =
    useState<InvoiceCustomerCounts | null>(null);
  const [customerCountsLoading, setCustomerCountsLoading] = useState(true);
  const [customerCountsError, setCustomerCountsError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [customerTypeFilter, setCustomerTypeFilter] = useState('ALL');
  const [invoicePage, setInvoicePage] = useState(1);
  const [invoicePageSize, setInvoicePageSize] = useState(10);
  const [selectedInvoice, setSelectedInvoice] = useState<InvoiceRecord | null>(null);
  const [activeModalTab, setActiveModalTab] = useState<'INVOICE' | 'RECORD_PAYMENT' | 'CREDIT_NOTES' | 'PAYMENTS' | 'HISTORY'>('INVOICE');

  // Payments state
  const [invoicePayments, setInvoicePayments] = useState<PaymentRecord[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(false);

  // Audit history state
  const [historyLogs, setHistoryLogs] = useState<HistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Credit notes state
  const [creditNotes, setCreditNotes] = useState<CreditNoteRecord[]>([]);
  const [loadingCreditNotes, setLoadingCreditNotes] = useState(false);

  // Payment Recording Modal State
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentInvoice, setPaymentInvoice] = useState<InvoiceRecord | null>(null);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [bankAccountsError, setBankAccountsError] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(() => getBusinessDateInputValue());
  const [paymentMode, setPaymentMode] = useState('BANK_TRANSFER');
  const [receivingAccountId, setReceivingAccountId] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [paymentRemarks, setPaymentRemarks] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentErrors, setPaymentErrors] = useState<Record<string, string>>({});
  const paymentIdempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const openedInvoiceNotificationRef = useRef<string | null>(null);

  // Credit Note Modal State
  const [creditNoteModalOpen, setCreditNoteModalOpen] = useState(false);
  const [creditNoteInvoice, setCreditNoteInvoice] = useState<InvoiceRecord | null>(null);
  const [creditNoteDate, setCreditNoteDate] = useState('');
  const [creditNoteReason, setCreditNoteReason] = useState('Sales Return / Deficiency in Service');
  const [customCreditNoteReason, setCustomCreditNoteReason] = useState('');
  const [creditTaxable, setCreditTaxable] = useState('');
  const [creditTax, setCreditTax] = useState('');
  const [creditTotal, setCreditTotal] = useState('');
  const [submittingCreditNote, setSubmittingCreditNote] = useState(false);
  const [creditNoteErrors, setCreditNoteErrors] = useState<Record<string, string>>({});

  // Cancel Invoice Modal State
  const [cancelModalInvoice, setCancelModalInvoice] = useState<InvoiceRecord | null>(null);
  const [cancelReasonInput, setCancelReasonInput] = useState('');
  const [submittingCancelInvoice, setSubmittingCancelInvoice] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [deletingDraftInvoice, setDeletingDraftInvoice] = useState(false);

  const requestInvoices = useCallback(async (): Promise<InvoiceRecord[]> => {
    const res = await api.get('/invoices');
    if (!Array.isArray(res.data?.data)) {
      throw new Error('Invoices response has an invalid structure.');
    }
    return res.data.data;
  }, []);

  const loadInvoiceCustomerCounts = useCallback(async () => {
    try {
      const response = await api.get('/invoices/customer-counts');
      const counts = response.data?.data;
      const newInvoiceCustomers = counts?.newInvoiceCustomers;
      const existingInvoiceCustomers = counts?.existingInvoiceCustomers;
      if (
        typeof newInvoiceCustomers !== 'number' ||
        !Number.isInteger(newInvoiceCustomers) ||
        newInvoiceCustomers < 0 ||
        typeof existingInvoiceCustomers !== 'number' ||
        !Number.isInteger(existingInvoiceCustomers) ||
        existingInvoiceCustomers < 0
      ) {
        throw new Error('Invoice customer counts response has an invalid structure.');
      }
      setInvoiceCustomerCounts({
        newInvoiceCustomers,
        existingInvoiceCustomers,
      });
      setCustomerCountsError('');
    } catch (error) {
      console.error('Failed to load invoice customer counts:', error);
      setInvoiceCustomerCounts(null);
      setCustomerCountsError(
        getApiErrorMessage(error, 'Customer classification counts could not be loaded.'),
      );
    } finally {
      setCustomerCountsLoading(false);
    }
  }, []);

  const loadInvoices = async () => {
    setLoading(true);
    setInvoiceLoadError('');
    setCustomerCountsError('');
    try {
      setInvoices(await requestInvoices());
      setInvoicePage(1);
    } catch (err) {
      console.error(err);
      setInvoiceLoadError(getApiErrorMessage(err, 'Invoice data could not be loaded.'));
    } finally {
      setLoading(false);
      setCustomerCountsLoading(true);
      void loadInvoiceCustomerCounts();
    }
  };

  const downloadInvoicePdf = async (invoiceId: string, invoiceNumber: string) => {
    try {
      const response = await api.get(`/invoices/${invoiceId}/pdf`, { responseType: 'blob' });
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: 'application/pdf' });
      if (blob.type && !blob.type.includes('pdf')) {
        const errorText = await blob.text();
        throw new Error(errorText || 'Server returned an invalid invoice document');
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Invoice-${invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (error) {
      let message = error instanceof Error ? error.message : 'Failed to download tax invoice PDF';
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

  const printInvoice = () => {
    if (activeModalTab !== 'INVOICE') {
      alert('Open the Tax Invoice tab before printing');
      return;
    }
    try {
      window.print();
    } catch (error: unknown) {
      alert(
        error instanceof Error ? error.message : 'Unable to print the invoice.',
      );
    }
  };

  useEffect(() => {
    let active = true;
    void requestInvoices()
      .then((loadedInvoices) => {
        if (active) {
          setInvoices(loadedInvoices);
          setInvoiceLoadError('');
        }
      })
      .catch((err: unknown) => {
        console.error('Failed to load invoices:', err);
        if (active) {
          setInvoiceLoadError(getApiErrorMessage(err, 'Invoice data could not be loaded.'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    void Promise.resolve().then(() => loadInvoiceCustomerCounts());
    void api.get('/cash-bank/accounts')
      .then((res) => {
        if (!active) return;
        if (!Array.isArray(res.data?.data)) {
          throw new Error('Cash and bank accounts response has an invalid structure.');
        }
        const accounts: BankAccount[] = res.data.data;
        setBankAccounts(accounts);
        setBankAccountsError('');
        if (accounts.length > 0) setReceivingAccountId(accounts[0].id);
      })
      .catch((err: unknown) => {
        console.error('Failed to load payment accounts:', err);
        if (active) {
          setBankAccountsError(
            getApiErrorMessage(err, 'Payment accounts could not be loaded.'),
          );
        }
      });
    return () => {
      active = false;
    };
  }, [requestInvoices, loadInvoiceCustomerCounts]);

  const handleOpenView = async (
    inv: InvoiceRecord,
    defaultTab: 'INVOICE' | 'RECORD_PAYMENT' | 'CREDIT_NOTES' | 'PAYMENTS' | 'HISTORY' = 'INVOICE'
  ) => {
    setSelectedInvoice(inv);
    setActiveModalTab(defaultTab);
    setPaymentInvoice(inv);
    setPaymentAmount(String(inv.balance_due || inv.total_amount || ''));
    setPaymentRemarks(`Payment for Invoice ${inv.invoice_number}`);
    setCreditNoteInvoice(inv);
    // Fetch fresh invoice with full relations
    try {
      const freshRes = await api.get(`/invoices/${inv.id}`);
      setSelectedInvoice(freshRes.data.data);
      setPaymentInvoice(freshRes.data.data);
      setPaymentAmount(String(freshRes.data.data.balance_due || ''));
      setCreditNoteInvoice(freshRes.data.data);
    } catch (err) {
      console.error(err);
      alert(getApiErrorMessage(err, 'Invoice details could not be refreshed.'));
    }
  };

  useEffect(() => {
    if (loading || selectedInvoice || typeof window === 'undefined') {
      return;
    }

    const invoiceId = new URLSearchParams(window.location.search).get(
      'invoiceId',
    );
    if (
      !invoiceId ||
      openedInvoiceNotificationRef.current === invoiceId
    ) {
      return;
    }

    const invoice = invoices.find((item) => item.id === invoiceId);
    if (invoice) {
      openedInvoiceNotificationRef.current = invoiceId;
      let active = true;
      void Promise.resolve().then(() => {
        if (active) void handleOpenView(invoice);
      });
      return () => {
        active = false;
      };
    }
  }, [handleOpenView, invoices, loading, selectedInvoice]);

  const handleFetchHistory = async (invId: string) => {
    setLoadingHistory(true);
    try {
      const res = await api.get(`/invoices/${invId}/history`);
      if (!Array.isArray(res.data?.data)) {
        throw new Error('Invoice history response has an invalid structure.');
      }
      setHistoryLogs(res.data.data);
    } catch (err) {
      console.error('Failed to load invoice history:', err);
      alert(getApiErrorMessage(err, 'Invoice history could not be loaded.'));
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleFetchCreditNotes = async (invId: string) => {
    setLoadingCreditNotes(true);
    try {
      const res = await api.get(`/invoices/${invId}/credit-notes`);
      if (!Array.isArray(res.data?.data)) {
        throw new Error('Credit notes response has an invalid structure.');
      }
      setCreditNotes(res.data.data);
    } catch (err) {
      console.error('Failed to load credit notes:', err);
      alert(getApiErrorMessage(err, 'Credit notes could not be loaded.'));
    } finally {
      setLoadingCreditNotes(false);
    }
  };

  const handleFetchPayments = async (invId: string) => {
    setLoadingPayments(true);
    try {
      const res = await api.get(`/invoices/${invId}/payments`);
      if (!Array.isArray(res.data?.data)) {
        throw new Error('Invoice payments response has an invalid structure.');
      }
      setInvoicePayments(res.data.data);
    } catch (err) {
      console.error('Failed to load invoice payments', err);
      alert(getApiErrorMessage(err, 'Invoice payments could not be loaded.'));
    } finally {
      setLoadingPayments(false);
    }
  };

  const handlePost = async (id: string) => {
    if (!confirm('Post this invoice? This assigns a unique statutory financial-year invoice number in the DZT/INV/YYYY-YY/XXXX format and posts double-entry journal transactions into the ledger.')) {
      return;
    }
    try {
      await api.post(`/invoices/${id}/post`);
      alert('Invoice posted successfully with official statutory number!');
      loadInvoices();
      if (selectedInvoice && selectedInvoice.id === id) {
        handleOpenView({ id });
      }
    } catch (err: unknown) {
      alert((err as RequestError).response?.data?.error?.message || 'Failed to post invoice');
    }
  };

  const handleConfirmCancelInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelModalInvoice) return;
    const reason = cancelReasonInput.trim();
    if (!reason) {
      setCancelError('Please enter a reason for cancelling this invoice.');
      return;
    }
    if (
      !window.confirm(
        `Are you sure you want to cancel invoice ${cancelModalInvoice.invoice_number}? This action cannot be undone.`,
      )
    ) {
      return;
    }

    setSubmittingCancelInvoice(true);
    setCancelError('');
    try {
      const response = await api.post<{
        data?: { message?: string };
      }>(`/invoices/${cancelModalInvoice.id}/cancel`, { reason });
      setCancelModalInvoice(null);
      setSelectedInvoice(null);
      await loadInvoices();
      alert(
        response.data.data?.message || 'Invoice cancelled successfully.',
      );
    } catch (err: unknown) {
      const requestError = err as RequestError;
      const backendMessage =
        requestError.response?.data?.error?.message ??
        requestError.response?.data?.message;
      const errorMessage = Array.isArray(backendMessage)
        ? backendMessage.join(', ')
        : backendMessage;
      alert(
        errorMessage ||
          (err instanceof Error ? err.message : 'Failed to cancel invoice'),
      );
    } finally {
      setSubmittingCancelInvoice(false);
    }
  };

  const handleDeleteDraftInvoice = async () => {
    if (!selectedInvoice || selectedInvoice.status !== 'DRAFT') return;
    const invoiceNumber = selectedInvoice.invoice_number || 'without an assigned number';
    if (
      !window.confirm(
        `Permanently delete draft invoice ${invoiceNumber}? Its draft line items will also be deleted. This cannot be undone.`,
      )
    ) {
      return;
    }

    setDeletingDraftInvoice(true);
    try {
      await api.delete(`/invoices/${selectedInvoice.id}`);
      setSelectedInvoice(null);
      await loadInvoices();
      alert('Draft invoice deleted successfully.');
    } catch (error) {
      alert(
        getApiErrorMessage(error, 'Draft invoice could not be deleted.'),
      );
    } finally {
      setDeletingDraftInvoice(false);
    }
  };

  // Open Payment Modal
  const openPaymentModal = (inv: InvoiceRecord) => {
    setPaymentInvoice(inv);
    setPaymentAmount(String(inv.balance_due || inv.total_amount));
    setPaymentRemarks(`Payment for Invoice ${inv.invoice_number}`);
    setPaymentErrors({});
    setPaymentModalOpen(true);
  };

  const clearPaymentError = (field: string) => {
    setPaymentErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  };

  const clearCreditNoteError = (field: string) => {
    setCreditNoteErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  };

  const handleRecordPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentInvoice) return;
    const errors: Record<string, string> = {};
    const amount = Number(paymentAmount);
    if (!paymentDate) errors.date = 'Please enter the payment date.';
    if (!paymentAmount || !Number.isFinite(amount) || amount <= 0) {
      errors.amount = 'Please enter an amount greater than zero.';
    } else if (amount > Number(paymentInvoice.balance_due)) {
      errors.amount = `Payment amount cannot exceed the balance due of ${formatINR(paymentInvoice.balance_due)}.`;
    }
    if (!paymentMode) errors.mode = 'Please select a payment mode.';
    if (!receivingAccountId) errors.account = 'Please select a receiving account.';
    setPaymentErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }
    setSubmittingPayment(true);
    try {
      const paymentRequest = {
        invoice_id: paymentInvoice.id,
        amount,
        payment_date: paymentDate,
        payment_mode: paymentMode,
        receiving_account_id: receivingAccountId,
        reference_number: referenceNumber,
        remarks: paymentRemarks,
      };
      const fingerprint = JSON.stringify(paymentRequest);
      if (paymentIdempotencyRef.current?.fingerprint !== fingerprint) {
        const key =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `payment-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        paymentIdempotencyRef.current = { fingerprint, key };
      }
      const idempotencyKey = paymentIdempotencyRef.current.key;
      const res = await api.post(`/invoices/${paymentInvoice.id}/payments`, {
        amount,
        payment_date: paymentDate,
        payment_mode: paymentMode,
        receiving_account_id: receivingAccountId,
        reference_number: referenceNumber,
        remarks: paymentRemarks,
        idempotency_key: idempotencyKey,
      }, {
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      paymentIdempotencyRef.current = null;

      // Auto download receipt PDF upon payment success (SRS 4.4 / User request)
      const latestReceipt = res.data?.data?.latest_receipt;
      if (latestReceipt?.id) {
        try {
          const pdfRes = await api.get(`/receipts/${latestReceipt.id}/pdf`, { responseType: 'blob' });
          const blob = new Blob([pdfRes.data], { type: 'application/pdf' });
          const url = window.URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `Receipt-${latestReceipt.receipt_number || 'receipt'}.pdf`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          window.URL.revokeObjectURL(url);
        } catch (pdfErr) {
          console.error('Receipt PDF auto-download error:', pdfErr);
        }
      }

      alert('Payment recorded successfully! Receivables and invoice balance updated. Official receipt PDF downloaded.');
      setPaymentModalOpen(false);
      loadInvoices();
      if (selectedInvoice && selectedInvoice.id === paymentInvoice.id) {
        await handleOpenView(paymentInvoice, 'PAYMENTS');
        await handleFetchPayments(paymentInvoice.id);
      }
    } catch (err: unknown) {
      alert((err as RequestError).response?.data?.error?.message || 'Failed to record payment');
    } finally {
      setSubmittingPayment(false);
    }
  };

  // Open Credit Note Modal
  const openCreditNoteModal = (inv: InvoiceRecord) => {
    setCreditNoteInvoice(inv);
    setCreditNoteDate(getBusinessDateInputValue());
    setCreditNoteReason('Sales Return / Deficiency in Service');
    setCustomCreditNoteReason('');
    setCreditTaxable(String(inv.taxable_amount || 0));
    const taxAmt = Number(inv.cgst_amount || 0) + Number(inv.sgst_amount || 0) + Number(inv.igst_amount || 0);
    setCreditTax(String(taxAmt));
    setCreditTotal(String(inv.total_amount || 0));
    setCreditNoteErrors({});
    setCreditNoteModalOpen(true);
  };

  const handleCreditNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!creditNoteInvoice) return;
    const total = Number(creditTotal);
    const errors: Record<string, string> = {};
    if (!creditNoteDate) errors.date = 'Please enter the credit note date.';
    if (!creditNoteReason) errors.reason = 'Please select a credit note reason.';
    if (
      creditNoteReason === 'Other' &&
      customCreditNoteReason.trim().length < 3
    ) {
      errors.reason = 'Please enter a reason for the credit note.';
    }
    if (!creditTotal || !Number.isFinite(total) || total <= 0) {
      errors.total = 'Please enter a credit note total greater than zero.';
    } else if (total > Number(creditNoteInvoice.balance_due)) {
      errors.total = `Credit note total cannot exceed the remaining balance of ${formatINR(creditNoteInvoice.balance_due)}.`;
    }
    setCreditNoteErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }
    setSubmittingCreditNote(true);
    try {
      const isInter = creditNoteInvoice.place_of_supply && creditNoteInvoice.place_of_supply !== 'Tamil Nadu';
      const taxVal = Number(creditTax) || 0;
      await api.post(`/invoices/${creditNoteInvoice.id}/credit-notes`, {
        credit_note_date: creditNoteDate,
        reason:
          creditNoteReason === 'Other'
            ? customCreditNoteReason.trim()
            : creditNoteReason,
        taxable_amount: Number(creditTaxable) || 0,
        cgst_amount: isInter ? 0 : Number((taxVal / 2).toFixed(2)),
        sgst_amount: isInter ? 0 : Number((taxVal / 2).toFixed(2)),
        igst_amount: isInter ? taxVal : 0,
        total_amount: total,
      });
      alert('Credit note issued with controlled double-entry accounting entries (Debit Revenue/GST, Credit AR)!');
      setCreditNoteModalOpen(false);
      loadInvoices();
      if (selectedInvoice && selectedInvoice.id === creditNoteInvoice.id) {
        await handleOpenView(creditNoteInvoice, 'CREDIT_NOTES');
        await handleFetchCreditNotes(creditNoteInvoice.id);
      }
    } catch (err: unknown) {
      alert((err as RequestError).response?.data?.error?.message || 'Failed to issue credit note');
    } finally {
      setSubmittingCreditNote(false);
    }
  };

  const filteredInvoices = invoices.filter((inv) => {
    const invoiceNumber = inv.invoice_number || '';
    const isNewInvoice = NEW_INVOICE_NUMBER_REGEX.test(invoiceNumber);
    const matchesSearch =
      invoiceNumber.toLowerCase().includes(searchTerm.trim().toLowerCase()) ||
      inv.po_reference_number?.toLowerCase().includes(searchTerm.trim().toLowerCase()) ||
      inv.customer?.name?.toLowerCase().includes(searchTerm.trim().toLowerCase());
    const matchesStatus = statusFilter === 'ALL' || inv.status === statusFilter;
    const matchesCustomerType =
      customerTypeFilter === 'ALL' ||
      (customerTypeFilter === 'NEW' && isNewInvoice) ||
      (customerTypeFilter === 'EXISTING' &&
        Boolean(invoiceNumber.trim()) &&
        !isNewInvoice);
    return matchesSearch && matchesStatus && matchesCustomerType;
  });
  const invoicePageCount = Math.max(1, Math.ceil(filteredInvoices.length / invoicePageSize));
  const currentInvoicePage = Math.min(invoicePage, invoicePageCount);
  const paginatedInvoices = filteredInvoices.slice(
    (currentInvoicePage - 1) * invoicePageSize,
    currentInvoicePage * invoicePageSize,
  );

  // Calculate top KPI totals
  const totalInvoiced = invoices.filter((i) => i.status !== 'DRAFT' && i.status !== 'CANCELLED').reduce((acc, i) => acc + Number(i.total_amount || 0), 0);
  const totalReceivable = invoices.filter((i) => i.status !== 'DRAFT' && i.status !== 'CANCELLED').reduce((acc, i) => acc + Number(i.balance_due || 0), 0);
  const totalOverdue = invoices.filter((i) => i.status === 'OVERDUE').reduce((acc, i) => acc + Number(i.balance_due || 0), 0);
  const selectedInvoiceAmountSummary = selectedInvoice
    ? getInvoiceAmountSummary(selectedInvoice)
    : null;

  return (
    <div className="invoices-page flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="SALES & RECEIVABLES"
          title="Sales & Invoices Management"
          subtitle="Statutory GST tax invoices, double-entry revenue posting, credit notes, and collection tracking"
        />

        <div className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6">
          {/* Top Summary KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="min-h-10 break-words text-[10px] font-bold leading-4 tracking-wider text-[#8993a5] uppercase">Total Posted Sales</span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#17223a]">
                {loading || invoiceLoadError ? '—' : formatINR(totalInvoiced)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">Excludes drafts and cancelled invoices</div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="min-h-10 break-words text-[10px] font-bold leading-4 tracking-wider text-[#8993a5] uppercase">Outstanding Receivables</span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#2769d7]">
                {loading || invoiceLoadError ? '—' : formatINR(totalReceivable)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">Pending collection from customers</div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="flex min-h-10 items-start gap-1 break-words text-[10px] font-bold leading-4 tracking-wider text-[#d75a67] uppercase">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> Overdue Invoices
              </span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#d75a67]">
                {loading || invoiceLoadError ? '—' : formatINR(totalOverdue)}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">Calculated from past due date & remaining balance</div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="min-h-10 break-words text-[10px] font-bold leading-4 tracking-wider text-[#8993a5] uppercase">New Invoice Customers</span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#1b9e76]">
                {customerCountsLoading || customerCountsError
                  ? '—'
                  : invoiceCustomerCounts?.newInvoiceCustomers.toLocaleString('en-IN') ?? '—'}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">Unique customers with DZT/INV invoices</div>
            </div>

            <div className="flex h-full min-h-[154px] flex-col rounded-xl border border-[#e8edf3] bg-white p-4 shadow-xs">
              <span className="min-h-10 break-words text-[10px] font-bold leading-4 tracking-wider text-[#8993a5] uppercase">Existing Invoice Customers</span>
              <div className="mt-1 text-xl leading-7 font-bold text-[#2769d7]">
                {customerCountsLoading || customerCountsError
                  ? '—'
                  : invoiceCustomerCounts?.existingInvoiceCustomers.toLocaleString('en-IN') ?? '—'}
              </div>
              <div className="mt-auto pt-3 text-[11px] leading-4 text-[#758195]">Unique customers with legacy invoice numbers</div>
            </div>
          </div>
          {customerCountsError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {customerCountsError}
            </div>
          )}

          {/* Header Controls */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-72">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#8993a5]" />
                <input
                  type="text"
                  placeholder="Search invoice number or customer..."
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setInvoicePage(1);
                  }}
                  className="w-full pl-9 pr-4 py-2 bg-white rounded-lg border border-[#e8edf3] text-xs text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80] shadow-xs"
                />
              </div>

              {invoiceLoadError && (
                <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
                  <p role="alert">{invoiceLoadError}</p>
                  <button
                    type="button"
                    onClick={() => void loadInvoices()}
                    disabled={loading}
                    className="font-bold underline disabled:opacity-60"
                  >
                    Retry
                  </button>
                </div>
              )}

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setInvoicePage(1);
                }}
                className="px-3 py-2 bg-white rounded-lg border border-[#e8edf3] text-xs font-semibold text-[#17223a] focus:outline-none shadow-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Draft (Unposted)</option>
                <option value="POSTED">Posted / Issued</option>
                <option value="PARTIALLY_PAID">Partially Paid</option>
                <option value="PAID">Paid</option>
                <option value="OVERDUE">Overdue</option>
                <option value="CANCELLED">Cancelled</option>
              </select>

              <select
                aria-label="Filter by invoice customer classification"
                value={customerTypeFilter}
                onChange={(e) => {
                  setCustomerTypeFilter(e.target.value);
                  setInvoicePage(1);
                }}
                className="px-3 py-2 bg-white rounded-lg border border-[#e8edf3] text-xs font-semibold text-[#17223a] focus:outline-none shadow-xs"
              >
                <option value="ALL">All Customers</option>
                <option value="NEW">New Customers</option>
                <option value="EXISTING">Existing Customers</option>
              </select>
            </div>

            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <RowsPerPageSelect
                pageSize={invoicePageSize}
                itemLabel="invoices"
                onPageSizeChange={(pageSize) => {
                  setInvoicePageSize(pageSize);
                  setInvoicePage(1);
                }}
              />
              <Link
                href="/invoices/new"
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#173e48] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#214e58] sm:w-auto"
              >
                <PlusCircle className="h-4 w-4 text-[#d5ad78]" />
                <span>Create New Invoice</span>
              </Link>
            </div>
          </div>

          {/* Invoices Data Table */}
          <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-left text-xs">
                <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                  <tr>
                    <th className="py-3.5 px-4">Invoice #</th>
                    <th className="py-3.5 px-4">PO / Reference Number</th>
                    <th className="py-3.5 px-4">Customer</th>
                    <th className="py-3.5 px-4">Date</th>
                    <th className="py-3.5 px-4">Due Date</th>
                    <th className="py-3.5 px-4 text-right">Taxable</th>
                    <th className="py-3.5 px-4 text-right">GST</th>
                    <th className="py-3.5 px-4 text-right">Total</th>
                    <th className="py-3.5 px-4 text-right">Balance Due</th>
                    <th className="py-3.5 px-4 text-center">Status</th>
                    <th className="py-3.5 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf3]">
                  {loading ? (
                    <tr>
                      <td colSpan={11} className="py-12 text-center text-[#758195]">
                        Loading invoices...
                      </td>
                    </tr>
                  ) : invoiceLoadError ? (
                    <tr>
                      <td colSpan={11} className="py-12 text-center text-[#b64552]">
                        Invoice data is unavailable.
                      </td>
                    </tr>
                  ) : filteredInvoices.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-12 text-center text-[#758195]">
                        No invoices found matching criteria.
                      </td>
                    </tr>
                  ) : (
                    paginatedInvoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                        <td className="py-3.5 px-4 font-mono font-bold text-[#173e48]">
                          {inv.invoice_number ?? "Not assigned"}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[#17223a]">
                          {inv.po_reference_number || "—"}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-[#17223a]">
                          {inv.customer?.name || 'Walk-in Customer'}
                        </td>
                        <td className="py-3.5 px-4 text-[#758195]">
                          {formatDate(inv.invoice_date)}
                        </td>
                        <td className="py-3.5 px-4 text-[#758195]">
                          {formatDate(inv.due_date)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-[#17223a]">
                          {formatINR(inv.taxable_amount)}
                        </td>
                        <td className="py-3.5 px-4 text-right text-[#758195]">
                          {formatINR(
                            Number(inv.cgst_amount || 0) +
                              Number(inv.sgst_amount || 0) +
                              Number(inv.igst_amount || 0) +
                              Number(inv.cess_amount || 0),
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-[#17223a]">
                          {formatINR(inv.total_amount)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-[#c18a2a]">
                          {formatINR(inv.balance_due)}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                              inv.status === 'PAID'
                                ? 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20'
                                : inv.status === 'POSTED'
                                ? 'bg-[#e9f1ff] text-[#2769d7] border border-[#2769d7]/20'
                                : inv.status === 'PARTIALLY_PAID'
                                ? 'bg-[#fff4df] text-[#c18a2a] border border-[#d49422]/20'
                                : inv.status === 'OVERDUE'
                                ? 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/30 font-extrabold animate-pulse'
                                : inv.status === 'DRAFT'
                                ? 'bg-[#f6f8fb] text-[#758195] border border-[#e8edf3]'
                                : 'bg-[#f8d7da] text-[#721c24] border border-[#f5c6cb] line-through'
                            }`}
                          >
                            {inv.status}
                          </span>
                        </td>
                        {/* Actions */}
                        <td className="py-3.5 px-4 text-center">
                          <button
                            onClick={() => handleOpenView(inv)}
                            title="Open Invoice View & 5 Sessions"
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
    page={currentInvoicePage}
    pageSize={invoicePageSize}
    totalItems={filteredInvoices.length}
    itemLabel="invoices"
    onPageChange={setInvoicePage}
  />
)}
          </div>
        </div>

        {/* Invoice Detail / Printable Tax Invoice Modal */}
        {selectedInvoice && (
          <div className="invoice-modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-[#0a2025]/60 p-2 backdrop-blur-xs sm:p-4">
            <div className="invoice-modal-container max-h-[92vh] w-full max-w-4xl space-y-4 overflow-y-auto rounded-xl border border-[#e8edf3] bg-white p-3 shadow-2xl sm:space-y-6 sm:p-6">
              {/* Top Modal Controls */}
              <div className="no-print flex flex-col gap-2 border-b border-[#e8edf3] pb-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1">
                  {/* Session 1: Tax Invoice */}
                  <button
                    onClick={() => setActiveModalTab('INVOICE')}
                    className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeModalTab === 'INVOICE'
                        ? 'bg-[#173e48] text-white shadow-xs'
                        : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>1. Tax Invoice</span>
                  </button>

                  {/* Session 2: Record Payment */}
                  <button
                    onClick={() => {
                      setActiveModalTab('RECORD_PAYMENT');
                      setPaymentInvoice(selectedInvoice);
                      setPaymentAmount(String(selectedInvoice.balance_due || selectedInvoice.total_amount || ''));
                      setPaymentRemarks(`Payment for Invoice ${selectedInvoice.invoice_number}`);
                      setPaymentErrors({});
                    }}
                    className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeModalTab === 'RECORD_PAYMENT'
                        ? 'bg-[#173e48] text-white shadow-xs'
                        : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                    }`}
                  >
                    <IndianRupee className="h-3.5 w-3.5" />
                    <span>2. Record Payment</span>
                  </button>

                  {/* Session 3: Credit Notes */}
                  <button
                    onClick={() => {
                      setActiveModalTab('CREDIT_NOTES');
                      handleFetchCreditNotes(selectedInvoice.id);
                    }}
                    className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeModalTab === 'CREDIT_NOTES'
                        ? 'bg-[#173e48] text-white shadow-xs'
                        : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                    }`}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>3. Credit Notes ({selectedInvoice.credit_notes?.length || creditNotes.length || 0})</span>
                  </button>

                  {/* Session 4: Payment History */}
                  <button
                    onClick={() => {
                      setActiveModalTab('PAYMENTS');
                      handleFetchPayments(selectedInvoice.id);
                    }}
                    className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeModalTab === 'PAYMENTS'
                        ? 'bg-[#173e48] text-white shadow-xs'
                        : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                    }`}
                  >
                    <Receipt className="h-3.5 w-3.5" />
                    <span>4. Payment History ({selectedInvoice.payment_allocations?.length || invoicePayments.length || 0})</span>
                  </button>

                  {/* Session 5: Audit History */}
                  <button
                    onClick={() => {
                      setActiveModalTab('HISTORY');
                      handleFetchHistory(selectedInvoice.id);
                    }}
                    className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                      activeModalTab === 'HISTORY'
                        ? 'bg-[#173e48] text-white shadow-xs'
                        : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                    }`}
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>5. Audit History</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  {selectedInvoice.status === 'DRAFT' && (
                    <button
                      onClick={async () => {
                        await handlePost(selectedInvoice.id);
                        const fresh = await api.get(`/invoices/${selectedInvoice.id}`);
                        setSelectedInvoice(fresh.data.data);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#edf6f4] hover:bg-[#d0ece7] text-[#1b9e76] border border-[#9dd4c9] text-xs font-bold flex items-center gap-1 shadow-2xs"
                    >
                      <CheckCheck className="h-3.5 w-3.5" /> Post FY #
                    </button>
                  )}

                  {selectedInvoice.status === 'DRAFT' && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteDraftInvoice()}
                      disabled={deletingDraftInvoice}
                      className="px-2.5 py-1.5 rounded-lg bg-[#feecef] hover:bg-[#fbd2d7] disabled:opacity-60 text-[#d75a67] border border-[#f8bcc4] text-xs font-bold flex items-center gap-1 shadow-2xs"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deletingDraftInvoice ? 'Deleting...' : 'Delete Invoice'}
                    </button>
                  )}

                  <button
                    onClick={() =>
                      downloadInvoicePdf(selectedInvoice.id, selectedInvoice.invoice_number || 'invoice')
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#173e48] hover:bg-[#2059bd] text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <Download className="h-3.5 w-3.5" /> PDF
                  </button>
                  <button
                    onClick={printInvoice}
                    disabled={activeModalTab !== 'INVOICE'}
                    className="px-2.5 py-1.5 rounded-lg bg-[#f6f8fb] hover:bg-[#edf6f4] disabled:opacity-50 text-[#17223a] text-xs font-semibold flex items-center gap-1 border border-[#e8edf3]"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#758195]" /> Print
                  </button>
                  {selectedInvoice.status !== 'DRAFT' &&
                    selectedInvoice.status !== 'CANCELLED' && (
                    <button
                      onClick={() => {
                        setCancelModalInvoice(selectedInvoice);
                        setCancelReasonInput('');
                        setCancelError('');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#feecef] hover:bg-[#fbd2d7] text-[#d75a67] border border-[#f8bcc4] text-xs font-bold flex items-center gap-1 shadow-2xs"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Cancel
                    </button>
                  )}
                  <button
                    onClick={() => setSelectedInvoice(null)}
                    className="p-1.5 text-[#758195] hover:text-[#17223a] rounded-lg hover:bg-[#f6f8fb]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Tab 1: Tax Invoice Printable Document */}
              {activeModalTab === 'INVOICE' && (
                <div id="printable-tax-invoice" className="space-y-4 rounded-xl border border-[#e8edf3] bg-white p-3 text-xs text-[#17223a] sm:space-y-6 sm:p-6">
                  {/* Invoice Header */}
                  <div className="flex justify-between items-start border-b border-[#e8edf3] pb-4">
                    <div>
                      <div className="text-lg font-black tracking-tight text-[#173e48]">
                        DUROZEN TECHNOLOGIES PRIVATE LIMITED
                      </div>
                      <div className="text-[#758195] mt-1">123 Tech Park, Anna Salai, Chennai, Tamil Nadu - 600002</div>
                      <div className="font-semibold text-[#17223a] mt-0.5">
                        GSTIN: <span className="font-mono">33AABCD1234E1Z5</span> • State Code: 33 (Tamil Nadu)
                      </div>
                      <div className="text-[11px] text-[#758195]">CIN: U72200TN2026PTC123456 • Email: billing@durozen.com</div>
                    </div>

                    <div className="text-right">
                      <span className="px-3 py-1 rounded bg-[#173e48] text-white text-[11px] font-extrabold uppercase tracking-wider">
                        TAX INVOICE
                      </span>
                      <div className="font-mono font-bold text-base text-[#17223a] mt-2">
                        {selectedInvoice.invoice_number ?? "Not assigned"}
                      </div>
                      {selectedInvoice.po_reference_number && (
                        <div className="mt-1 text-[11px] text-[#758195]">
                          PO / Reference Number:{' '}
                          <span className="font-mono font-bold text-[#17223a]">
                            {selectedInvoice.po_reference_number}
                          </span>
                        </div>
                      )}
                      <div className="text-[#758195] mt-0.5">
                        Status:{' '}
                        <span className="font-bold uppercase text-[#173e48]">
                          {selectedInvoice.status}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Metadata & Billing Info */}
                  <div className="grid grid-cols-2 gap-6 bg-[#fbfcfd] p-4 rounded-lg border border-[#e8edf3]">
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold text-[#8993a5] uppercase">Billed To (Customer):</div>
                      <div className="font-bold text-sm text-[#17223a]">
                        {selectedInvoice.customer?.name}
                      </div>
                      <div className="text-[#758195]">
                        {selectedInvoice.customer?.billing_address || 'Address on file'}
                      </div>
                      <div className="font-semibold text-[#17223a]">
                        GSTIN: <span className="font-mono">{selectedInvoice.customer?.gstin || 'Unregistered / B2C'}</span>
                      </div>
                      <div className="text-[#758195]">
                        State: {selectedInvoice.customer?.state || 'Tamil Nadu'} (Code: {selectedInvoice.customer?.state_code || '33'})
                      </div>
                    </div>

                    <div className="space-y-1 text-right">
                      <div className="text-[10px] font-bold text-[#8993a5] uppercase">Invoice Details:</div>
                      <div>
                        <span className="text-[#758195]">Invoice Date:</span>{' '}
                        <span className="font-bold">{formatDate(selectedInvoice.invoice_date)}</span>
                      </div>
                      <div>
                        <span className="text-[#758195]">Due Date:</span>{' '}
                        <span className="font-bold text-[#d75a67]">{formatDate(selectedInvoice.due_date)}</span>
                      </div>
                      <div>
                        <span className="text-[#758195]">Supply Date:</span>{' '}
                        <span>{formatDate(selectedInvoice.supply_date || selectedInvoice.invoice_date)}</span>
                      </div>
                      <div>
                        <span className="text-[#758195]">Place of Supply:</span>{' '}
                        <span className="font-bold text-[#173e48]">{selectedInvoice.place_of_supply || 'Tamil Nadu'}</span>
                      </div>
                      <div>
                        <span className="text-[#758195]">Reverse Charge (RCM):</span>{' '}
                        <span className="font-bold">{selectedInvoice.is_reverse_charge ? 'YES' : 'NO'}</span>
                      </div>
                    </div>
                  </div>

                  {selectedInvoice.is_reverse_charge && (
                    <div className="rounded-lg border border-[#f3e5c9] bg-[#fff9ed] p-3 text-xs text-[#694b14]">
                      <div className="font-bold uppercase tracking-wide text-[10px]">
                        Reverse Charge Declaration
                      </div>
                      <p className="mt-1">
                        Tax is payable on reverse charge basis by the recipient. GST of{' '}
                        <strong>
                          {formatINR(
                            Number(selectedInvoice.cgst_amount || 0) +
                              Number(selectedInvoice.sgst_amount || 0) +
                              Number(selectedInvoice.igst_amount || 0) +
                              Number(selectedInvoice.cess_amount || 0),
                          )}
                        </strong>{' '}
                        is payable directly by the recipient to the Government and is not included in the amount payable to the supplier.
                      </p>
                    </div>
                  )}

                  {/* Line Items Table */}
                  <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#f6f8fb] text-[#8993a5] font-bold border-b border-[#e8edf3] text-[10px] uppercase">
                        <tr>
                          <th className="p-2.5">No.</th>
                          <th className="p-2.5">Item Description</th>
                          <th className="p-2.5 font-mono">HSN/SAC</th>
                          <th className="p-2.5 text-center">Qty</th>
                          <th className="p-2.5">Unit</th>
                          <th className="p-2.5 text-right">Rate</th>
                          <th className="p-2.5 text-right">Disc</th>
                          <th className="p-2.5 text-right">Taxable</th>
                          <th className="p-2.5 text-right">Tax Rate</th>
                          <th className="p-2.5 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e8edf3]">
                        {(selectedInvoice.items || []).map((itm, idx) => (
                          <tr key={idx} className="hover:bg-[#edf6f4]/40">
                            <td className="p-2.5 text-[#758195]">{idx + 1}</td>
                            <td className="p-2.5 font-medium text-[#17223a]">{itm.description}</td>
                            <td className="p-2.5 text-[#758195] font-mono">{itm.hsn_sac || '-'}</td>
                            <td className="p-2.5 text-center">{itm.quantity}</td>
                            <td className="p-2.5 text-[#758195]">{itm.unit || 'NOS'}</td>
                            <td className="p-2.5 text-right">{formatINR(itm.unit_price)}</td>
                            <td className="p-2.5 text-right text-[#758195]">
                              {Number(itm.discount_amount) > 0 ? formatINR(itm.discount_amount) : '-'}
                            </td>
                            <td className="p-2.5 text-right font-medium">{formatINR(itm.taxable_value)}</td>
                            <td className="p-2.5 text-right text-[#758195]">{itm.tax_rate}%</td>
                            <td className="p-2.5 text-right font-bold text-[#17223a]">
                              {formatINR(itm.total_amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* GST Tax Component Summary Table */}
                  {selectedInvoice.items && selectedInvoice.items.length > 0 && (
                    <div className="avoid-break space-y-1.5 pt-1">
                      <div className="text-[10px] font-bold text-[#8993a5] uppercase tracking-wider">
                        Tax Component & HSN/SAC Summary
                      </div>
                      <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-[#f6f8fb] text-[#8993a5] font-bold border-b border-[#e8edf3] text-[10px] uppercase">
                            <tr>
                              <th className="p-2">HSN/SAC</th>
                              <th className="p-2 text-right">Taxable Value</th>
                              {selectedInvoice.place_of_supply && selectedInvoice.place_of_supply !== 'Tamil Nadu' ? (
                                <th className="p-2 text-right">IGST Amount</th>
                              ) : (
                                <>
                                  <th className="p-2 text-right">CGST Amount</th>
                                  <th className="p-2 text-right">SGST Amount</th>
                                </>
                              )}
                              <th className="p-2 text-right">Cess</th>
                              <th className="p-2 text-right">Total Tax</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#e8edf3]">
                            {Object.values(
                              (selectedInvoice.items || []).reduce<Record<string, TaxSummaryRow>>((acc, itm) => {
                                const hsn = itm.hsn_sac || 'N/A';
                                const rate = Number(itm.tax_rate) || 0;
                                const key = `${hsn}_${rate}`;
                                if (!acc[key]) {
                                  acc[key] = {
                                    hsn,
                                    rate,
                                    taxable: 0,
                                    cgst: 0,
                                    sgst: 0,
                                    igst: 0,
                                    cess: 0,
                                    totalTax: 0,
                                  };
                                }
                                const tx = Number(itm.taxable_value) || 0;
                                const isInter =
                                  selectedInvoice.place_of_supply &&
                                  selectedInvoice.place_of_supply !== 'Tamil Nadu';
                                const tax = (tx * rate) / 100;
                                const cess = (tx * (Number(itm.cess_rate) || 0)) / 100;
                                acc[key].taxable += tx;
                                if (isInter) {
                                  acc[key].igst += tax;
                                } else {
                                  acc[key].cgst += tax / 2;
                                  acc[key].sgst += tax / 2;
                                }
                                acc[key].cess += cess;
                                acc[key].totalTax += tax + cess;
                                return acc;
                              }, {}),
                            ).map((row, i) => (
                              <tr key={i} className="hover:bg-[#fbfcfd]">
                                <td className="p-2 font-mono font-medium">
                                  {row.hsn} ({row.rate}%)
                                </td>
                                <td className="p-2 text-right font-medium">{formatINR(row.taxable)}</td>
                                {selectedInvoice.place_of_supply && selectedInvoice.place_of_supply !== 'Tamil Nadu' ? (
                                  <td className="p-2 text-right">{formatINR(row.igst)}</td>
                                ) : (
                                  <>
                                    <td className="p-2 text-right">{formatINR(row.cgst)}</td>
                                    <td className="p-2 text-right">{formatINR(row.sgst)}</td>
                                  </>
                                )}
                                <td className="p-2 text-right">{formatINR(row.cess)}</td>
                                <td className="whitespace-nowrap p-2 text-right font-bold text-[#17223a]">{formatINR(row.totalTax)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Amount Chargeable in Words */}
                  <div className="avoid-break bg-[#fbfcfd] p-3 rounded-lg border border-[#e8edf3]">
                    <span className="text-[10px] font-bold text-[#8993a5] uppercase">
                      Amount Chargeable (in words):
                    </span>
                    <div className="font-bold text-xs text-[#173e48] mt-0.5">
                      {numberToIndianWords(selectedInvoice.total_amount)}
                    </div>
                  </div>

                  {/* Summary & Bank Info */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                    <div className="space-y-3 avoid-break">
                      <div className="bg-[#fbfcfd] p-3 rounded-lg border border-[#e8edf3] space-y-1">
                        <div className="font-bold text-[#173e48] text-[11px] uppercase">
                          Bank Details for Payment
                        </div>
                        <div className="text-[11px]">
                          <span className="text-[#758195]">Bank Name:</span> HDFC Bank Ltd.
                        </div>
                        <div className="text-[11px]">
                          <span className="text-[#758195]">Account Name:</span> Durozen Technologies Pvt. Ltd.
                        </div>
                        <div className="text-[11px]">
                          <span className="text-[#758195]">Account Number:</span>{' '}
                          <span className="font-mono font-bold">50200012345678</span>
                        </div>
                        <div className="text-[11px]">
                          <span className="text-[#758195]">IFSC Code:</span>{' '}
                          <span className="font-mono font-bold">HDFC0001234</span>
                        </div>
                        <div className="text-[11px]">
                          <span className="text-[#758195]">Branch:</span> Anna Salai, Chennai
                        </div>
                      </div>

                      {selectedInvoice.notes && (
                        <div>
                          <span className="font-bold text-[10px] uppercase text-[#8993a5]">Customer Notes:</span>
                          <p className="text-[#758195] text-[11px] mt-0.5">{selectedInvoice.notes}</p>
                        </div>
                      )}

                      {selectedInvoice.terms && (
                        <div>
                          <span className="font-bold text-[10px] uppercase text-[#8993a5]">Terms & Conditions:</span>
                          <p className="text-[#758195] text-[11px] mt-0.5">{selectedInvoice.terms}</p>
                        </div>
                      )}
                    </div>

                    {/* Totals Breakdown */}
                    <div className="invoice-payment-summary avoid-break space-y-2 bg-white p-2">
                      <div className="flex justify-between text-[#758195]">
                        <span>Gross Subtotal:</span>
                        <span className="font-semibold text-[#17223a]">
                          {formatINR(selectedInvoice.subtotal)}
                        </span>
                      </div>

                      {Number(selectedInvoice.discount_amount) > 0 && (
                        <div className="flex justify-between text-[#758195]">
                          <span>Total Discounts:</span>
                          <span className="font-semibold text-[#d75a67]">
                            - {formatINR(selectedInvoice.discount_amount)}
                          </span>
                        </div>
                      )}

                      {Number(selectedInvoice.cgst_amount) > 0 && (
                        <div className="flex justify-between text-[#758195]">
                          <span>
                            {selectedInvoice.is_reverse_charge
                              ? 'CGST (recipient payable under RCM):'
                              : 'Central GST (CGST):'}
                          </span>
                          <span className="font-semibold text-[#17223a]">
                            {formatINR(selectedInvoice.cgst_amount)}
                          </span>
                        </div>
                      )}

                      {Number(selectedInvoice.sgst_amount) > 0 && (
                        <div className="flex justify-between text-[#758195]">
                          <span>
                            {selectedInvoice.is_reverse_charge
                              ? 'SGST (recipient payable under RCM):'
                              : 'State GST (SGST):'}
                          </span>
                          <span className="font-semibold text-[#17223a]">
                            {formatINR(selectedInvoice.sgst_amount)}
                          </span>
                        </div>
                      )}

                      {Number(selectedInvoice.igst_amount) > 0 && (
                        <div className="flex justify-between text-[#758195]">
                          <span>
                            {selectedInvoice.is_reverse_charge
                              ? 'IGST (recipient payable under RCM):'
                              : 'Integrated GST (IGST):'}
                          </span>
                          <span className="font-semibold text-[#17223a]">
                            {formatINR(selectedInvoice.igst_amount)}
                          </span>
                        </div>
                      )}

                      {Number(selectedInvoice.cess_amount) > 0 && (
                        <div className="flex justify-between text-[#758195]">
                          <span>
                            {selectedInvoice.is_reverse_charge
                              ? 'Cess (recipient payable under RCM):'
                              : 'GST Cess:'}
                          </span>
                          <span className="font-semibold text-[#17223a]">
                            {formatINR(selectedInvoice.cess_amount)}
                          </span>
                        </div>
                      )}

                      {Number(selectedInvoice.rounding_adjustment) !== 0 && (
                        <div className="flex justify-between text-[#758195]">
                          <span>Rounding Adjustment:</span>
                          <span>{Number(selectedInvoice.rounding_adjustment).toFixed(2)}</span>
                        </div>
                      )}

                      <div className="flex justify-between text-xs text-[#1b9e76]">
                        <span>Amount Paid / Allocated:</span>
                        <span className="font-bold">
                          {formatINR(selectedInvoiceAmountSummary?.amountPaid ?? 0)}
                        </span>
                      </div>

                      <div className="invoice-total-summary avoid-break w-full rounded-lg border-2 border-[#173e48] bg-white p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="invoice-total-heading text-[11px] font-bold uppercase tracking-wide text-[#173e48]">
                              INVOICE TOTAL
                            </div>
                            <div className="invoice-total-subtitle mt-1 text-[10px] text-[#758195]">
                              Total invoice amount including GST
                            </div>
                          </div>
                          <div className="invoice-total-value whitespace-nowrap text-right text-xl font-extrabold tabular-nums text-[#173e48]">
                            {formatINR(selectedInvoiceAmountSummary?.invoiceTotal ?? 0)}
                          </div>
                        </div>
                      </div>

                      <div className="invoice-balance-summary avoid-break mt-2 w-full bg-white px-1 py-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="invoice-balance-heading text-[11px] font-bold uppercase tracking-wide text-[#173e48]">
                              BALANCE DUE
                            </div>
                            <div className="invoice-balance-subtitle mt-0.5 text-[10px] text-[#758195]">
                              Outstanding amount to be paid
                            </div>
                          </div>
                          <div className="invoice-balance-value whitespace-nowrap text-right text-xl font-extrabold tabular-nums text-[#d75a67]">
                            {formatINR(selectedInvoiceAmountSummary?.balanceDue ?? 0)}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Signatory Footer */}
                  <div className="invoice-signatory-footer pt-8 flex justify-end items-end border-t border-[#e8edf3] text-[11px] text-[#758195] avoid-break">
                    <div className="w-full">
                      <div className="flex justify-end">
                        <div className="text-center space-y-8">
                          <div className="font-bold text-[#173e48]">For DUROZEN TECHNOLOGIES PVT. LTD.</div>
                          <div className="border-t border-[#758195]/40 pt-1 text-[10px]">Authorized Signatory</div>
                        </div>
                      </div>
                      <div className="mt-10 flex flex-col items-center">
                        <div className="invoice-footer-divider h-px w-[45%] border-t border-[#758195]/40" />
                        <div className="invoice-thank-you mt-3 text-center text-[10px] font-semibold text-[#758195]">
                          Thankyou For Your Business..
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Modal Action Bar inside Invoice */}
                  <div className="no-print pt-4 flex items-center justify-end gap-3 border-t border-[#e8edf3]">
                    {selectedInvoice.status === 'DRAFT' && (
                      <button
                        onClick={() => handlePost(selectedInvoice.id)}
                        className="px-4 py-2 bg-[#173e48] text-white rounded-lg text-xs font-bold hover:bg-[#2059bd] flex items-center gap-1.5 shadow-xs"
                      >
                        <CheckCircle className="h-4 w-4 text-[#d5ad78]" />
                        <span>Post & Assign Statutory #</span>
                      </button>
                    )}

                    {(selectedInvoice.status === 'POSTED' ||
                      selectedInvoice.status === 'PARTIALLY_PAID' ||
                      selectedInvoice.status === 'OVERDUE') && (
                      <button
                        onClick={() => openPaymentModal(selectedInvoice)}
                        className="px-4 py-2 bg-[#2769d7] text-white rounded-lg text-xs font-bold hover:bg-[#2059bd] flex items-center gap-1.5 shadow-xs"
                      >
                        <CreditCard className="h-4 w-4" />
                        <span>Record Payment</span>
                      </button>
                    )}

                    {(selectedInvoice.status === 'POSTED' ||
                      selectedInvoice.status === 'PARTIALLY_PAID' ||
                      selectedInvoice.status === 'PAID') && (
                      <button
                        onClick={() => openCreditNoteModal(selectedInvoice)}
                        className="px-4 py-2 bg-[#fff4df] text-[#c18a2a] border border-[#d49422]/20 rounded-lg text-xs font-bold hover:bg-[#ffecc7] flex items-center gap-1.5 shadow-xs"
                      >
                        <RotateCcw className="h-4 w-4" />
                        <span>Issue Credit Note</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Session 2: Record Payment */}
              {activeModalTab === 'RECORD_PAYMENT' && (
                <div className="space-y-5">
                  {/* Financial Balance Summary Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-4 rounded-xl bg-[#f6f8fb] border border-[#e8edf3]">
                      <div className="text-[10px] font-bold text-[#758195] uppercase tracking-wider">Total Invoice Value</div>
                      <div className="text-lg font-bold font-mono text-[#17223a] mt-1">
                        {formatINR(selectedInvoice.total_amount)}
                      </div>
                      <div className="text-[11px] text-[#758195] mt-0.5">Statutory billed total</div>
                    </div>

                    <div className="p-4 rounded-xl bg-[#edf6f4] border border-[#a3e0ce]">
                      <div className="text-[10px] font-bold text-[#1b9e76] uppercase tracking-wider">Total Paid So Far</div>
                      <div className="text-lg font-bold font-mono text-[#1b9e76] mt-1">
                        {formatINR(Number(selectedInvoice.total_amount || 0) - Number(selectedInvoice.balance_due || 0))}
                      </div>
                      <div className="text-[11px] text-[#1b9e76]/80 mt-0.5">Recorded collections</div>
                    </div>

                    <div className={`p-4 rounded-xl border ${
                      Number(selectedInvoice.balance_due || 0) > 0
                        ? 'bg-[#f0f4fd] border-[#bfd4f9]'
                        : 'bg-[#edf6f4] border-[#a3e0ce]'
                    }`}>
                      <div className={`text-[10px] font-bold uppercase tracking-wider ${
                        Number(selectedInvoice.balance_due || 0) > 0 ? 'text-[#2769d7]' : 'text-[#1b9e76]'
                      }`}>
                        Remaining Balance Due
                      </div>
                      <div className={`text-lg font-bold font-mono mt-1 ${
                        Number(selectedInvoice.balance_due || 0) > 0 ? 'text-[#2769d7]' : 'text-[#1b9e76]'
                      }`}>
                        {formatINR(selectedInvoice.balance_due)}
                      </div>
                      <div className="text-[11px] text-[#758195] mt-0.5">
                        {Number(selectedInvoice.balance_due || 0) > 0 ? 'Pending collection' : 'Fully Paid'}
                      </div>
                    </div>
                  </div>

                  {/* If Draft */}
                  {selectedInvoice.status === 'DRAFT' && (
                    <div className="p-4 rounded-xl bg-[#fff4df] border border-[#f3e5c9] flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <AlertTriangle className="h-5 w-5 text-[#c18a2a] shrink-0" />
                        <div>
                          <h4 className="text-xs font-bold text-[#c18a2a]">Invoice is in DRAFT Status</h4>
                          <p className="text-[11px] text-[#758195] mt-0.5">
                            Draft invoices cannot receive payments. Please post this invoice to allocate official financial-year numbering and generate ledger journal entries first.
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          await handlePost(selectedInvoice.id);
                          const fresh = await api.get(`/invoices/${selectedInvoice.id}`);
                          setSelectedInvoice(fresh.data.data);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#173e48] text-white text-xs font-bold shrink-0 hover:bg-[#2059bd] shadow-xs flex items-center gap-1"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        <span>Post Invoice Now</span>
                      </button>
                    </div>
                  )}

                  {/* If Cancelled */}
                  {selectedInvoice.status === 'CANCELLED' && (
                    <div className="p-4 rounded-xl bg-[#feecef] border border-[#f8bcc4] flex items-center gap-3">
                      <XCircle className="h-5 w-5 text-[#d75a67] shrink-0" />
                      <div>
                        <h4 className="text-xs font-bold text-[#d75a67]">Invoice is CANCELLED</h4>
                        <p className="text-[11px] text-[#758195] mt-0.5">
                          Payments cannot be recorded against cancelled tax invoices as accounting transactions have been reversed.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* If Fully Paid */}
                  {selectedInvoice.status !== 'DRAFT' && selectedInvoice.status !== 'CANCELLED' && Number(selectedInvoice.balance_due || 0) <= 0 && (
                    <div className="p-6 rounded-xl bg-[#edf6f4] border border-[#a3e0ce] text-center space-y-3">
                      <div className="w-12 h-12 rounded-full bg-[#1b9e76]/10 text-[#1b9e76] flex items-center justify-center mx-auto">
                        <CheckCircle className="h-6 w-6" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-[#1b9e76]">Invoice is Fully Settled & Paid!</h4>
                        <p className="text-xs text-[#758195] max-w-md mx-auto mt-1">
                          All payments for invoice {selectedInvoice.invoice_number} have been collected and verified against customer ledger.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          setActiveModalTab('PAYMENTS');
                          handleFetchPayments(selectedInvoice.id);
                        }}
                        className="px-4 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold hover:bg-[#2059bd] shadow-xs inline-flex items-center gap-2"
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        <span>View Receipts & Payment History (Tab 4)</span>
                      </button>
                    </div>
                  )}

                  {/* Payment Form when balance due > 0 and not Draft/Cancelled */}
                  {selectedInvoice.status !== 'DRAFT' && selectedInvoice.status !== 'CANCELLED' && Number(selectedInvoice.balance_due || 0) > 0 && (
                    <form noValidate onSubmit={handleRecordPaymentSubmit} className="space-y-4 bg-white p-5 rounded-xl border border-[#e8edf3] shadow-xs">
                      <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                        <div>
                          <h4 className="text-xs font-bold uppercase tracking-wider text-[#17223a]">
                            Record Customer Payment Receipt
                          </h4>
                          <p className="text-[11px] text-[#758195] mt-0.5">
                            Posts double-entry receipt voucher (Debit Cash/Bank, Credit AR) & generates official PDF receipt.
                          </p>
                        </div>
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#f0f4fd] text-[#2769d7] border border-[#bfd4f9]">
                          Balance Due: {formatINR(selectedInvoice.balance_due)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-bold text-[#17223a] mb-1">
                            Payment Date <span className="text-[#d75a67]">*</span>
                          </label>
                          <input
                            type="date"
                            value={paymentDate}
                            onChange={(e) => {
                              setPaymentDate(e.target.value);
                              clearPaymentError('date');
                            }}
                            className="w-full px-3 py-2 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg text-xs font-medium text-[#17223a] focus:bg-white focus:border-[#173e48] outline-none transition-all"
                          />
                          {paymentErrors.date && (
                            <p className="text-[10px] text-[#d75a67] mt-1 font-semibold">{paymentErrors.date}</p>
                          )}
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-xs font-bold text-[#17223a]">
                              Amount to Collect (₹) <span className="text-[#d75a67]">*</span>
                            </label>
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentAmount(String(selectedInvoice.balance_due || ''));
                                clearPaymentError('amount');
                              }}
                              className="text-[10px] font-bold text-[#2769d7] hover:underline"
                            >
                              Collect Full ({formatINR(selectedInvoice.balance_due)})
                            </button>
                          </div>
                          <div className="relative">
                            <span className="absolute left-3 top-2.5 text-xs text-[#758195] font-bold">₹</span>
                            <input
                              type="number"
                              step="0.01"
                              placeholder="0.00"
                              value={paymentAmount}
                              onChange={(e) => {
                                setPaymentAmount(e.target.value);
                                clearPaymentError('amount');
                              }}
                              className="w-full pl-7 pr-3 py-2 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg text-xs font-bold font-mono text-[#17223a] focus:bg-white focus:border-[#173e48] outline-none transition-all"
                            />
                          </div>
                          {paymentErrors.amount && (
                            <p className="text-[10px] text-[#d75a67] mt-1 font-semibold">{paymentErrors.amount}</p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-[#17223a] mb-1">
                            Payment Mode <span className="text-[#d75a67]">*</span>
                          </label>
                          <select
                            value={paymentMode}
                            onChange={(e) => {
                              setPaymentMode(e.target.value);
                              clearPaymentError('mode');
                            }}
                            className="w-full px-3 py-2 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg text-xs font-medium text-[#17223a] focus:bg-white focus:border-[#173e48] outline-none transition-all"
                          >
                            <option value="BANK_TRANSFER">Bank Transfer (NEFT / RTGS / IMPS)</option>
                            <option value="UPI">UPI / QR Code</option>
                            <option value="CHEQUE">Cheque / Demand Draft</option>
                            <option value="CASH">Cash</option>
                          </select>
                          {paymentErrors.mode && (
                            <p className="text-[10px] text-[#d75a67] mt-1 font-semibold">{paymentErrors.mode}</p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-[#17223a] mb-1">
                            Deposit To Account <span className="text-[#d75a67]">*</span>
                          </label>
                          <select
                            value={receivingAccountId}
                            onChange={(e) => {
                              setReceivingAccountId(e.target.value);
                              clearPaymentError('account');
                            }}
                            className="w-full px-3 py-2 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg text-xs font-medium text-[#17223a] focus:bg-white focus:border-[#173e48] outline-none transition-all"
                          >
                            <option value="">-- Select Bank / Cash Account --</option>
                            {bankAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.account_name || acc.name} ({acc.account_type}) - Balance: {formatINR(acc.current_balance)}
                              </option>
                            ))}
                          </select>
                          {paymentErrors.account && (
                            <p className="text-[10px] text-[#d75a67] mt-1 font-semibold">{paymentErrors.account}</p>
                          )}
                          {bankAccountsError && (
                            <p role="alert" className="mt-1 text-[10px] font-semibold text-[#d75a67]">
                              {bankAccountsError}
                            </p>
                          )}
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-[#17223a] mb-1">
                            Reference / UTR / Cheque Number
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. UTR128938210 / Cheque # 00123"
                            value={referenceNumber}
                            onChange={(e) => setReferenceNumber(e.target.value)}
                            className="w-full px-3 py-2 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg text-xs font-mono text-[#17223a] focus:bg-white focus:border-[#173e48] outline-none transition-all"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-[#17223a] mb-1">
                            Payment Remarks / Notes
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. Final settlement via HDFC NetBanking"
                            value={paymentRemarks}
                            onChange={(e) => setPaymentRemarks(e.target.value)}
                            className="w-full px-3 py-2 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg text-xs text-[#17223a] focus:bg-white focus:border-[#173e48] outline-none transition-all"
                          />
                        </div>
                      </div>

                      <div className="pt-3 border-t border-[#e8edf3] flex items-center justify-between">
                        <div className="text-[11px] text-[#758195]">
                          Auto-generates official receipt voucher PDF upon submission.
                        </div>
                        <button
                          type="submit"
                          disabled={submittingPayment}
                          className="px-5 py-2.5 rounded-lg bg-[#173e48] text-white text-xs font-bold hover:bg-[#2059bd] shadow-md flex items-center gap-2 transition-all disabled:opacity-50"
                        >
                          <CreditCard className="h-4 w-4" />
                          <span>{submittingPayment ? 'Recording Payment...' : 'Record Payment & Download Receipt'}</span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Session 3: Credit Notes */}
              {activeModalTab === 'CREDIT_NOTES' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-[#17223a] uppercase tracking-wider">
                        Credit Notes Issued Against this Invoice
                      </span>
                      <div className="text-[11px] text-[#758195] mt-0.5">
                        Statutory sales returns and pricing adjustments
                      </div>
                    </div>
                    {selectedInvoice.status !== 'DRAFT' && selectedInvoice.status !== 'CANCELLED' && (
                      <button
                        onClick={() => openCreditNoteModal(selectedInvoice)}
                        className="px-3 py-1.5 bg-[#173e48] text-white rounded-lg text-xs font-bold hover:bg-[#2059bd] flex items-center gap-1.5 shadow-xs"
                      >
                        <PlusCircle className="h-3.5 w-3.5 text-[#d5ad78]" />
                        <span>Issue New Credit Note</span>
                      </button>
                    )}
                  </div>

                  {loadingCreditNotes ? (
                    <div className="text-center py-8 text-xs text-[#758195]">Loading credit notes...</div>
                  ) : creditNotes.length === 0 ? (
                    <div className="text-center py-8 text-xs text-[#758195] border border-[#e8edf3] rounded-lg bg-[#f6f8fb]">
                      No credit notes issued against this invoice.
                    </div>
                  ) : (
                    <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase text-[10px] font-bold border-b border-[#e8edf3]">
                          <tr>
                            <th className="p-3">Credit Note #</th>
                            <th className="p-3">Date</th>
                            <th className="p-3">Reason</th>
                            <th className="p-3 text-right">Taxable</th>
                            <th className="p-3 text-right">Credit Total</th>
                            <th className="p-3 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e8edf3]">
                          {creditNotes.map((cn) => (
                            <tr key={cn.id} className="hover:bg-[#edf6f4]/40">
                              <td className="p-3 font-mono font-bold text-[#173e48]">
                                {cn.credit_note_number}
                              </td>
                              <td className="p-3 text-[#758195]">{formatDate(cn.credit_note_date)}</td>
                              <td className="p-3 font-medium text-[#17223a]">{cn.reason}</td>
                              <td className="p-3 text-right font-medium text-[#17223a]">
                                {formatINR(cn.taxable_amount)}
                              </td>
                              <td className="p-3 text-right font-bold text-[#d75a67]">
                                - {formatINR(cn.total_amount)}
                              </td>
                              <td className="p-3 text-center">
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#edf6f4] text-[#1b9e76]">
                                  {cn.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Session 4: Payment History */}
              {activeModalTab === 'PAYMENTS' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-bold text-[#17223a] uppercase tracking-wider">
                        Payment Installments Allocated to this Invoice
                      </span>
                      <div className="text-[11px] text-[#758195] mt-0.5">
                        Multiple payments permitted per invoice. Balance due:{' '}
                        <span className="font-bold text-[#2769d7]">
                          {formatINR(selectedInvoice.balance_due)}
                        </span>
                      </div>
                    </div>

                    {Number(selectedInvoice.balance_due || 0) > 0 &&
                      selectedInvoice.status !== 'CANCELLED' &&
                      selectedInvoice.status !== 'DRAFT' && (
                        <button
                          onClick={() => {
                            setActiveModalTab('RECORD_PAYMENT');
                            setPaymentInvoice(selectedInvoice);
                            setPaymentAmount(String(selectedInvoice.balance_due || ''));
                            setPaymentRemarks(`Payment for Invoice ${selectedInvoice.invoice_number}`);
                            setPaymentErrors({});
                          }}
                          className="px-3 py-1.5 bg-[#173e48] text-white rounded-lg text-xs font-bold hover:bg-[#2059bd] flex items-center gap-1.5 shadow-xs"
                        >
                          <CreditCard className="h-3.5 w-3.5" />
                          <span>Record Payment (Session 2)</span>
                        </button>
                      )}
                  </div>

                  {loadingPayments ? (
                    <div className="text-center py-8 text-xs text-[#758195]">Loading payments...</div>
                  ) : invoicePayments.length === 0 ? (
                    <div className="text-center py-8 text-xs text-[#758195] border border-[#e8edf3] rounded-lg bg-[#f6f8fb]">
                      No payments recorded against this invoice yet.
                    </div>
                  ) : (
                    <div className="border border-[#e8edf3] rounded-lg overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase text-[10px] font-bold border-b border-[#e8edf3]">
                          <tr>
                            <th className="p-3">Receipt #</th>
                            <th className="p-3">Date</th>
                            <th className="p-3">Mode</th>
                            <th className="p-3">Reference / UTR</th>
                            <th className="p-3">Receiving Account</th>
                            <th className="p-3 text-right">Amount</th>
                            <th className="p-3 text-center">Status</th>
                            <th className="p-3 text-center">Receipt PDF</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e8edf3]">
                          {invoicePayments.map((p, pIdx) => {
                            const cp = p.payment || p.customer_payment || {};
                            const isReversed = cp.status === 'REVERSED';
                            return (
                              <tr key={p.id || pIdx} className={`hover:bg-[#edf6f4]/40 ${isReversed ? 'bg-[#feecef]/20' : ''}`}>
                                <td className="p-3 font-mono font-bold text-[#173e48]">
                                  {cp.receipt_number || p.receipt_number || 'N/A'}
                                </td>
                                <td className="p-3 text-[#758195]">
                                  {formatDate(cp.payment_date || p.payment_date || p.created_at)}
                                </td>
                                <td className="p-3 font-medium text-[#17223a]">
                                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#f6f8fb] border border-[#e8edf3]">
                                    {cp.payment_mode || p.payment_mode || 'BANK'}
                                  </span>
                                </td>
                                <td className="p-3 font-mono text-[#758195]">
                                  {cp.reference_number || p.reference_number || '-'}
                                </td>
                                <td className="p-3 text-[#17223a]">
                                  {cp.receiving_account?.account_name || cp.receiving_account?.name || '-'}
                                </td>
                                <td className="p-3 text-right">
                                  {isReversed ? (
                                    <div className="flex flex-col items-end">
                                      <span className="line-through text-[#8993a5] font-mono font-medium">
                                        {formatINR(p.allocated_amount || p.amount)}
                                      </span>
                                      <span className="text-[10px] text-[#d75a67] font-bold">
                                        Reversed
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="font-bold font-mono text-[#1b9e76]">
                                      {formatINR(p.allocated_amount || p.amount)}
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-center">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    isReversed
                                      ? 'bg-[#feecef] text-[#d75a67] border border-[#f8bcc4]'
                                      : 'bg-[#edf6f4] text-[#1b9e76] border border-[#a3e0ce]'
                                  }`}>
                                    {cp.status || 'POSTED'}
                                  </span>
                                  {isReversed && cp.reversal_reason && (
                                    <div className="text-[9px] text-[#d75a67] italic mt-0.5 max-w-[140px] truncate mx-auto" title={cp.reversal_reason}>
                                      {cp.reversal_reason}
                                    </div>
                                  )}
                                </td>
                                <td className="p-3 text-center">
                                  {cp.id && (
                                    <button
                                      onClick={async () => {
                                        try {
                                          const res = await api.get(`/receipts/${cp.id}/pdf`, {
                                            responseType: 'blob',
                                          });
                                          const blob = new Blob([res.data], {
                                            type: 'application/pdf',
                                          });
                                          const u = window.URL.createObjectURL(blob);
                                          const l = document.createElement('a');
                                          l.href = u;
                                          l.download = `Receipt-${cp.receipt_number || 'receipt'}.pdf`;
                                          document.body.appendChild(l);
                                          l.click();
                                          l.remove();
                                          window.URL.revokeObjectURL(u);
                                        } catch {
                                          alert('Receipt PDF not available for this record');
                                        }
                                      }}
                                      className="px-2 py-1 rounded bg-[#edf6f4] hover:bg-[#d0ece7] text-[#173e48] text-[10px] font-bold inline-flex items-center gap-1 shadow-2xs"
                                    >
                                      <Download className="h-3 w-3" /> PDF
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Session 5: Audit Trail & Posting History */}
              {activeModalTab === 'HISTORY' && (
                <div className="space-y-4">
                  <div className="text-xs font-bold text-[#17223a] uppercase tracking-wider">
                    Full Change & Posting Audit Trail
                  </div>
                  {loadingHistory ? (
                    <div className="text-center py-8 text-xs text-[#758195]">Loading history...</div>
                  ) : historyLogs.length === 0 ? (
                    <div className="text-center py-8 text-xs text-[#758195]">
                      No audit events logged yet for this invoice.
                    </div>
                  ) : (
                    <div className="relative pl-6 border-l-2 border-[#e8edf3] space-y-6">
                      {historyLogs.map((log) => (
                        <div key={log.id} className="relative">
                          <div className="absolute -left-[31px] top-0.5 h-4 w-4 rounded-full bg-[#173e48] border-2 border-white" />
                          <div className="text-xs">
                            <span className="font-bold text-[#17223a]">{log.action}</span>
                            <span className="text-[#8993a5] ml-2">
                              {new Date(log.created_at).toLocaleString()}
                            </span>
                            <div className="text-[#758195] mt-1">
                              By: {log.user?.name || log.user?.email || 'System'}
                            </div>
                            {log.new_values && (
                              <pre className="mt-1.5 p-2 bg-[#f6f8fb] rounded border border-[#e8edf3] text-[10px] text-[#17223a] font-mono overflow-x-auto">
                                {JSON.stringify(log.new_values, null, 2)}
                              </pre>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Cancel Invoice Modal Dialog */}
        {cancelModalInvoice && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold uppercase text-[#d75a67]">
                    Invoice Cancellation
                  </span>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Reason for cancelling invoice
                  </h3>
                </div>
                <button
                  onClick={() => setCancelModalInvoice(null)}
                  className="p-1 text-[#758195] hover:text-[#17223a]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleConfirmCancelInvoice} className="space-y-4 text-xs">
                <div className="p-3 bg-[#feecef] border border-[#f8bcc4] rounded-lg text-[#d75a67] space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" />
                    <span>Warning: Statutory Ledger Reversal</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    Cancelling invoice <strong>{cancelModalInvoice.invoice_number}</strong> will reverse all double-entry ledger journals. This cancellation cannot be undone.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Reason for cancelling invoice <span className="text-[#d75a67]">*</span>
                  </label>
                  <textarea
                    rows={3}
                    required
                    placeholder="Enter reason for cancelling this invoice (e.g. Order cancelled by customer, duplicated invoice)..."
                    value={cancelReasonInput}
                    onChange={(e) => {
                      setCancelReasonInput(e.target.value);
                      if (cancelError) setCancelError('');
                    }}
                    className="w-full px-3 py-2 bg-[#f6f8fb] border border-[#e8edf3] rounded-lg text-xs font-medium text-[#17223a] focus:bg-white focus:border-[#d75a67] outline-none transition-all"
                  />
                  {cancelError && (
                    <p className="text-[10px] text-[#d75a67] mt-1 font-semibold">{cancelError}</p>
                  )}
                </div>

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setCancelModalInvoice(null)}
                    className="px-4 py-2 rounded-lg border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#f6f8fb]"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={submittingCancelInvoice}
                    className="px-5 py-2 rounded-lg bg-[#d75a67] text-white font-bold hover:bg-[#c24b58] shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" />
                    <span>{submittingCancelInvoice ? 'Cancelling...' : 'OK'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Record Payment Direct Modal */}
        {paymentModalOpen && paymentInvoice && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold uppercase text-[#8993a5]">
                    Receivables Collection
                  </span>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Record Payment: {paymentInvoice.invoice_number}
                  </h3>
                </div>
                <button
                  onClick={() => setPaymentModalOpen(false)}
                  className="p-1 text-[#758195] hover:text-[#17223a]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form noValidate onSubmit={handleRecordPaymentSubmit} className="space-y-4 text-xs">
                <div className="bg-[#f6f8fb] p-3 rounded-lg border border-[#e8edf3] flex justify-between items-center">
                  <div>
                    <span className="text-[#758195]">Customer:</span>{' '}
                    <span className="font-bold text-[#17223a]">{paymentInvoice.customer?.name}</span>
                  </div>
                  <div>
                    <span className="text-[#758195]">Remaining Due:</span>{' '}
                    <span className="font-bold text-[#c18a2a]">
                      {formatINR(paymentInvoice.balance_due)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#17223a] mb-1">
                      Payment Date <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      type="date"
                      required
                      value={paymentDate}
                      onChange={(e) => {
                        setPaymentDate(e.target.value);
                        clearPaymentError('date');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-medium focus:ring-1 ${
                        paymentErrors.date
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    />
                    {paymentErrors.date && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{paymentErrors.date}</p>}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#17223a] mb-1">
                      Amount to Pay (₹) <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      type="number"
                      required
                      step="any"
                      min="1"
                      value={paymentAmount}
                      onChange={(e) => {
                        setPaymentAmount(e.target.value);
                        clearPaymentError('amount');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-bold text-[#17223a] focus:ring-1 ${
                        paymentErrors.amount
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    />
                    {paymentErrors.amount && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{paymentErrors.amount}</p>}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#17223a] mb-1">
                      Payment Mode <span className="text-[#d75a67]">*</span>
                    </label>
                    <select
                      value={paymentMode}
                      required
                      onChange={(e) => {
                        setPaymentMode(e.target.value);
                        clearPaymentError('mode');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold focus:ring-1 ${
                        paymentErrors.mode
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    >
                      <option value="BANK_TRANSFER">Bank Transfer (NEFT/RTGS/IMPS)</option>
                      <option value="UPI">UPI</option>
                      <option value="CHEQUE">Cheque</option>
                      <option value="CASH">Cash</option>
                      <option value="CREDIT_CARD">Credit Card</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#17223a] mb-1">
                      Receiving Account <span className="text-[#d75a67]">*</span>
                    </label>
                    <select
                      value={receivingAccountId}
                      required
                      onChange={(e) => {
                        setReceivingAccountId(e.target.value);
                        clearPaymentError('account');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-medium focus:ring-1 ${
                        paymentErrors.account
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    >
                      <option value="">-- Select Receiving Account --</option>
                      {bankAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.account_name} ({acc.bank_name || 'Cash'})
                        </option>
                      ))}
                    </select>
                    {paymentErrors.account && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{paymentErrors.account}</p>}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Reference / UTR / Cheque #
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. UTR123456789"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs focus:ring-1 focus:ring-[#367b80]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Remarks
                  </label>
                  <input
                    type="text"
                    value={paymentRemarks}
                    onChange={(e) => setPaymentRemarks(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs focus:ring-1 focus:ring-[#367b80]"
                  />
                </div>

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setPaymentModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#f6f8fb]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingPayment}
                    className="px-5 py-2 rounded-lg bg-[#2769d7] text-white font-bold hover:bg-[#2059bd] shadow-sm flex items-center gap-1.5"
                  >
                    <Check className="h-4 w-4" />
                    <span>Confirm & Post Receipt</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Issue Credit Note Modal */}
        {creditNoteModalOpen && creditNoteInvoice && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <span className="text-[10px] font-bold uppercase text-[#c18a2a]">
                    Statutory Adjustment
                  </span>
                  <h3 className="text-base font-bold text-[#17223a]">
                    Issue Credit Note against {creditNoteInvoice.invoice_number}
                  </h3>
                </div>
                <button
                  onClick={() => setCreditNoteModalOpen(false)}
                  className="p-1 text-[#758195] hover:text-[#17223a]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form noValidate onSubmit={handleCreditNoteSubmit} className="space-y-4 text-xs">
                <div className="bg-[#fff4df] p-3 rounded-lg border border-[#f3e5c9] text-[#c18a2a]">
                  Controlled accounting entry: Automatically debits Service Revenue / Returns & Output GST, and credits Accounts Receivable.
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Credit Note Date <span className="text-[#d75a67]">*</span>
                  </label>
                  <input
                    type="date"
                  required
                    value={creditNoteDate}
                  onChange={(e) => {
                    setCreditNoteDate(e.target.value);
                    clearCreditNoteError('date');
                  }}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-medium focus:ring-1 ${
                    creditNoteErrors.date
                      ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                      : 'border-[#e8edf3] focus:ring-[#367b80]'
                  }`}
                  />
                  {creditNoteErrors.date && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{creditNoteErrors.date}</p>}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#17223a] mb-1">
                    Reason for Credit Note <span className="text-[#d75a67]">*</span>
                  </label>
                  <select
                    value={creditNoteReason}
                    required
                    onChange={(e) => {
                      setCreditNoteReason(e.target.value);
                      if (e.target.value !== 'Other') {
                        setCustomCreditNoteReason('');
                      }
                      clearCreditNoteError('reason');
                    }}
                    className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold focus:ring-1 ${
                      creditNoteErrors.reason
                        ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                        : 'border-[#e8edf3] focus:ring-[#367b80]'
                    }`}
                  >
                    <option value="">-- Select Reason --</option>
                    <option value="Sales Return / Deficiency in Service">Sales Return / Deficiency in Service</option>
                    <option value="Correction in Invoice / Rate Difference">Correction in Invoice / Rate Difference</option>
                    <option value="Post-Sale Discount">Post-Sale Discount</option>
                    <option value="Cancellation / Order Short-Close">Cancellation / Order Short-Close</option>
                    <option value="Other">Other</option>
                  </select>
                  {creditNoteErrors.reason && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{creditNoteErrors.reason}</p>}
                  {creditNoteReason === 'Other' && (
                    <div className="mt-2">
                      <input
                        type="text"
                        value={customCreditNoteReason}
                        maxLength={500}
                        required
                        onChange={(e) => {
                          setCustomCreditNoteReason(e.target.value);
                          clearCreditNoteError('reason');
                        }}
                        placeholder="Enter the credit note reason"
                        className={`w-full px-3 py-2 rounded-lg border text-xs font-medium focus:ring-1 ${
                          creditNoteErrors.reason
                            ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                            : 'border-[#e8edf3] focus:ring-[#367b80]'
                        }`}
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#17223a] mb-1">
                      Taxable Credit (₹)
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={creditTaxable}
                      onChange={(e) => {
                        const val = e.target.value;
                        setCreditTaxable(val);
                        const tax = Number(val) * 0.18;
                        setCreditTax(tax.toFixed(2));
                        setCreditTotal((Number(val) + tax).toFixed(2));
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs font-medium focus:ring-1 focus:ring-[#367b80]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#17223a] mb-1">
                      GST Credit (₹)
                    </label>
                    <input
                      type="number"
                      step="any"
                      value={creditTax}
                      onChange={(e) => {
                        setCreditTax(e.target.value);
                        setCreditTotal((Number(creditTaxable || 0) + Number(e.target.value)).toFixed(2));
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs font-medium focus:ring-1 focus:ring-[#367b80]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-[#17223a] mb-1">
                      Total Credit (₹) <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      type="number"
                      required
                      min="0.01"
                      step="any"
                      value={creditTotal}
                      onChange={(e) => {
                        setCreditTotal(e.target.value);
                        clearCreditNoteError('total');
                      }}
                      className={`w-full px-3 py-2 rounded-lg border text-xs font-bold text-[#173e48] focus:ring-1 ${
                        creditNoteErrors.total
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : 'border-[#e8edf3] focus:ring-[#367b80]'
                      }`}
                    />
                    {creditNoteErrors.total && <p className="mt-1 text-[11px] font-semibold text-[#d75a67]">{creditNoteErrors.total}</p>}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setCreditNoteModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#f6f8fb]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingCreditNote}
                    className="px-5 py-2 rounded-lg bg-[#c18a2a] text-white font-bold hover:bg-[#b07b22] shadow-sm flex items-center gap-1.5"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>Issue Credit Note</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <style
          dangerouslySetInnerHTML={{
            __html: `
              @media print {
                @page {
                  size: A4 portrait;
                  margin: 4mm 6mm;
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

                .invoice-modal-overlay,
                .invoice-modal-overlay * {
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

                .invoices-page > aside,
                .invoices-page > main > :not(.invoice-modal-overlay):not(style) {
                  display: none !important;
                }

                .invoices-page {
                  display: block !important;
                  min-height: 0 !important;
                  background: #ffffff !important;
                }

                .invoices-page > main {
                  display: block !important;
                  width: 100% !important;
                  min-height: 0 !important;
                }

                .invoice-modal-overlay {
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

                .invoice-modal-container {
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

                #printable-tax-invoice {
                  display: block !important;
                  width: 100% !important;
                  max-width: 198mm !important;
                  margin: 0 auto !important;
                  box-sizing: border-box !important;
                  border: 1px solid #d1d5db !important;
                  border-radius: 4px !important;
                  box-shadow: none !important;
                  padding: 2mm 3mm !important;
                  height: auto !important;
                  overflow: visible !important;
                  background: #ffffff !important;
                  color: #17223a !important;
                  font-size: 7.5pt !important;
                  line-height: 1.08 !important;
                }

                #printable-tax-invoice,
                #printable-tax-invoice * {
                  visibility: visible !important;
                }

                #printable-tax-invoice > * {
                  margin-top: 1mm !important;
                  margin-bottom: 0 !important;
                }

                #printable-tax-invoice > :first-child {
                  padding-bottom: 2mm !important;
                }

                #printable-tax-invoice > *:first-child {
                  margin-top: 0 !important;
                }

                #printable-tax-invoice div,
                #printable-tax-invoice span,
                #printable-tax-invoice p,
                #printable-tax-invoice th,
                #printable-tax-invoice td {
                  font-size: 7.5pt !important;
                }

                #printable-tax-invoice .text-lg {
                  font-size: 11pt !important;
                }

                #printable-tax-invoice .text-base {
                  font-size: 9pt !important;
                }

                #printable-tax-invoice .bg-\\[\\#fbfcfd\\],
                #printable-tax-invoice .bg-\\[\\#f6f8fb\\] {
                  padding: 2mm !important;
                }

                #printable-tax-invoice .gap-6 {
                  gap: 3mm !important;
                }

                #printable-tax-invoice .space-y-1 > :not([hidden]) ~ :not([hidden]),
                #printable-tax-invoice .space-y-1\\.5 > :not([hidden]) ~ :not([hidden]),
                #printable-tax-invoice .space-y-2 > :not([hidden]) ~ :not([hidden]),
                #printable-tax-invoice .space-y-3 > :not([hidden]) ~ :not([hidden]) {
                  margin-top: 1mm !important;
                }

                #printable-tax-invoice table th,
                #printable-tax-invoice table td {
                  font-size: 7pt !important;
                  padding: 1.5px 2.5px !important;
                }

                table {
                  width: 100% !important;
                  border-collapse: collapse !important;
                  table-layout: fixed !important;
                }

                th,
                td {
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
                  page-break-inside: auto !important;
                  break-inside: auto !important;
                }

                #printable-tax-invoice .invoice-payment-summary,
                #printable-tax-invoice .invoice-total-summary,
                #printable-tax-invoice .invoice-balance-summary {
                  page-break-inside: avoid !important;
                  break-inside: avoid !important;
                  -webkit-print-color-adjust: exact !important;
                  print-color-adjust: exact !important;
                }

                #printable-tax-invoice .invoice-payment-summary {
                  background: #ffffff !important;
                  border: 0 !important;
                  padding: 0 !important;
                }

                #printable-tax-invoice .invoice-total-summary {
                  background: #ffffff !important;
                  border: 1.2pt solid #173e48 !important;
                  padding: 2.5mm !important;
                }

                #printable-tax-invoice .invoice-balance-summary {
                  background: #ffffff !important;
                  border: 0 !important;
                  padding: 1mm 0.5mm !important;
                }

                #printable-tax-invoice .invoice-total-heading,
                #printable-tax-invoice .invoice-balance-heading {
                  font-size: 8pt !important;
                }

                #printable-tax-invoice .invoice-total-subtitle,
                #printable-tax-invoice .invoice-balance-subtitle {
                  font-size: 6.5pt !important;
                }

                #printable-tax-invoice .invoice-total-value,
                #printable-tax-invoice .invoice-balance-value {
                  font-size: 13pt !important;
                  line-height: 1.1 !important;
                  color: #d75a67 !important;
                }

                #printable-tax-invoice > .pt-8 {
                  padding-top: 2mm !important;
                }

                #printable-tax-invoice .invoice-signatory-footer {
                  padding-top: 2mm !important;
                }

                #printable-tax-invoice .invoice-footer-divider {
                  width: 45% !important;
                  min-height: 0.2pt !important;
                  border-top: 0.3pt solid #758195 !important;
                }

                #printable-tax-invoice .invoice-thank-you {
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
