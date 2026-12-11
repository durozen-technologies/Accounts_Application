'use client';

import React, { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR, formatDate } from '../../lib/format';
import api from '../../lib/api';
import { useFinancialYearStore } from '../../store/financial-year.store';
import {
  PlusCircle,
  ShoppingCart,
  X,
  RefreshCw,
  Eye,
  Pencil,
  Plus,
  Trash2,
  FileText,
  Receipt,
  CreditCard,
  Wallet,
  Search,
  Download,
} from 'lucide-react';

interface Vendor {
  id: string;
  name: string;
  state?: string;
  state_code?: string;
  gstin?: string;
}

interface Account {
  id: string;
  code: string;
  name: string;
  account_type: string;
}

interface BillItem {
  id?: string;
  account_id: string;
  description: string;
  hsn_sac?: string;
  quantity: number;
  unit_price: number;
  taxable_value: number;
  tax_rate: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  total_amount?: number;
}

interface VendorBill {
  id: string;
  bill_number: string;
  draft_number?: string | null;
  vendor_bill_number?: string;
  vendor_id?: string;
  vendor?: {
    id?: string;
    name: string;
    state?: string;
    state_code?: string;
  };
  bill_date: string;
  due_date?: string;
  subtotal?: number;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
  amount_paid?: number;
  balance_due: number;
  status: string;
  notes?: string;
  journal_entry_id?: string | null;
  items?: BillItem[];
}

interface ApiErrorResponse {
  error?: {
    message?: string | string[];
  };
  message?: string | string[];
}

interface BillItemForm {
  account_id: string;
  description: string;
  hsn_sac: string;
  quantity: string;
  unit_price: string;
  taxable_value: string;
  tax_rate: string;
}

interface BillSummary {
  total_bills: number;
  draft_bills: number;
  posted_bills: number;
  total_outstanding: number;
}

function getDisplayedBillNumber(
  bill: Pick<VendorBill, 'bill_number' | 'draft_number' | 'status'>,
) {
  return bill.status === 'DRAFT'
    ? bill.draft_number || bill.bill_number
    : bill.bill_number;
}

function isOverdueBill(
  bill: Pick<VendorBill, 'status' | 'due_date' | 'balance_due'>,
) {
  if (
    !['POSTED', 'PARTIALLY_PAID'].includes(bill.status) ||
    Number(bill.balance_due) <= 0 ||
    !bill.due_date
  ) {
    return false;
  }

  return String(bill.due_date).slice(0, 10) < new Date().toISOString().slice(0, 10);
}

function getErrorMessage(err: unknown, fallback: string): string {
  const responseData = axios.isAxiosError<ApiErrorResponse>(err)
    ? err.response?.data
    : undefined;

  const message =
    responseData?.error?.message ?? responseData?.message;

  if (Array.isArray(message)) {
    return message.join(', ');
  }

  return typeof message === 'string' ? message : fallback;
}

function getDateInputValue(value?: string | Date): string {
  if (!value) return '';

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value).slice(0, 10);
  }

  return date.toISOString().slice(0, 10);
}

function createEmptyItem(accountId = ''): BillItemForm {
  return {
    account_id: accountId,
    description: '',
    hsn_sac: '',
    quantity: '1',
    unit_price: '',
    taxable_value: '',
    tax_rate: '18',
  };
}

function getResponseData<T>(response: unknown): T {
  const result = response as {
    data?: {
      data?: {
        data?: T;
      } | T;
    } | T;
  };

  const first = result?.data;
  if (first && typeof first === 'object' && 'data' in first) {
    const second = (first as { data?: unknown }).data;
    if (second && typeof second === 'object' && 'data' in second) {
      return (second as { data: T }).data;
    }
    return second as T;
  }

  return first as T;
}

export default function VendorBillsPage() {
  const activeFinancialYear = useFinancialYearStore(
    (state) => state.activeFinancialYear,
  );
  const fetchFinancialYears = useFinancialYearStore(
    (state) => state.fetchFinancialYears,
  );
  const [bills, setBills] = useState<VendorBill[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<BillSummary>({
    total_bills: 0,
    draft_bills: 0,
    posted_bills: 0,
    total_outstanding: 0,
  });

  const [showModal, setShowModal] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');

  const [showViewModal, setShowViewModal] = useState(false);
  const [viewBill, setViewBill] = useState<VendorBill | null>(null);
  const [viewLoading, setViewLoading] = useState(false);

  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [editingBillNumber, setEditingBillNumber] = useState('');

  const [vendorId, setVendorId] = useState('');
  const [vendorBillNumber, setVendorBillNumber] = useState('');
  const [billDate, setBillDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<'DRAFT' | 'POSTED'>('DRAFT');

  const [items, setItems] = useState<BillItemForm[]>([
    createEmptyItem(),
  ]);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const [postingId, setPostingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Pagination state - added only for pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const normalizedSearch = search.trim().toLowerCase();
  const filteredBills = bills.filter((bill) => {
    const matchesStatus =
      statusFilter === 'ALL' ||
      (statusFilter === 'OVERDUE'
        ? isOverdueBill(bill)
        : bill.status === statusFilter);
    const matchesSearch =
      !normalizedSearch ||
      [
        getDisplayedBillNumber(bill),
        bill.bill_number,
        bill.draft_number,
        bill.vendor_bill_number,
        bill.vendor?.name,
        bill.status?.replace(/_/g, ' '),
      ].some((value) =>
        String(value ?? '')
          .toLowerCase()
          .includes(normalizedSearch),
      );

    return matchesStatus && matchesSearch;
  });

  const totalPages = Math.max(
    1,
    Math.ceil(filteredBills.length / itemsPerPage),
  );

  const startIndex = (currentPage - 1) * itemsPerPage;

  const paginatedBills = filteredBills.slice(
    startIndex,
    startIndex + itemsPerPage,
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setPageError('');

    try {
      const [billRes, vendRes, accRes, summaryRes] = await Promise.all([
        api.get('/vendor-bills'),
        api.get('/vendors'),
        api.get('/accounts'),
        api.get('/vendor-bills/summary'),
      ]);

      const billData = getResponseData<VendorBill[]>(billRes);
      const vendorData = getResponseData<Vendor[]>(vendRes);
      const accountData = getResponseData<Account[]>(accRes);
      const summaryData = getResponseData<Partial<BillSummary>>(summaryRes);
      const requiredSummaryFields = [
        'total_bills',
        'draft_bills',
        'posted_bills',
        'total_outstanding',
      ] as const;
      if (
        !Array.isArray(billData) ||
        !Array.isArray(vendorData) ||
        !Array.isArray(accountData) ||
        !summaryData ||
        !requiredSummaryFields.every(
          (field) =>
            (typeof summaryData[field] === 'number' || typeof summaryData[field] === 'string') &&
            String(summaryData[field]).trim() !== '' &&
            Number.isFinite(Number(summaryData[field])),
        )
      ) {
        throw new Error('Vendor bills response has an invalid structure.');
      }

      setBills(billData);
      setSummary({
        total_bills: Number(summaryData.total_bills),
        draft_bills: Number(summaryData.draft_bills),
        posted_bills:
          Number(summaryData.posted_bills) +
          Number((summaryData as { partially_paid_bills?: number }).partially_paid_bills || 0),
        total_outstanding: Number(summaryData.total_outstanding),
      });
      setCurrentPage(1);

      const vendorList = vendorData;
      setVendors(vendorList);

      setVendorId((previous) =>
        previous || vendorList[0]?.id || '',
      );

      const expenseAccounts = accountData.filter(
        (account) =>
          account.account_type === 'EXPENSE' ||
          account.account_type === 'ASSET',
      );

      setAccounts(expenseAccounts);

      setItems((previous) => {
        if (
          previous.length === 1 &&
          !previous[0].account_id &&
          expenseAccounts[0]?.id
        ) {
          return [
            {
              ...previous[0],
              account_id: expenseAccounts[0].id,
            },
          ];
        }

        return previous;
      });
    } catch (err: unknown) {
      setPageError(
        getErrorMessage(err, 'Unable to load purchase bills.'),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchFinancialYears();
    void Promise.resolve().then(() => loadData());
  }, [loadData, fetchFinancialYears]);

  const resetForm = () => {
    const today = new Date().toISOString().slice(0, 10);
    const defaultDate =
      activeFinancialYear &&
      today >= activeFinancialYear.start_date &&
      today <= activeFinancialYear.end_date
        ? today
        : activeFinancialYear?.start_date || today;

    setVendorId(vendors[0]?.id || '');
    setVendorBillNumber('');
    setBillDate(defaultDate);
    setDueDate(defaultDate);
    setNotes('');
    setStatus('DRAFT');
    setItems([createEmptyItem(accounts[0]?.id || '')]);
    setEditingBillId(null);
    setEditingBillNumber('');
    setError('');
  };

  const openRecordModal = () => {
    resetForm();
    setModalMode('create');
    setShowModal(true);
  };

  const closeRecordModal = () => {
    if (submitting) return;

    setShowModal(false);
    setEditingBillId(null);
    setEditingBillNumber('');
    setError('');
  };

  const updateItem = (
    index: number,
    field: keyof BillItemForm,
    value: string,
  ) => {
    setItems((previous) =>
      previous.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              [field]: value,
              ...(field === 'unit_price'
                ? { taxable_value: value }
                : {}),
            }
          : item,
      ),
    );
  };

  const addItem = () => {
    setItems((previous) => [
      ...previous,
      createEmptyItem(accounts[0]?.id || ''),
    ]);
  };

  const removeItem = (index: number) => {
    if (items.length <= 1) {
      setError('At least one bill item is required.');
      return;
    }

    setItems((previous) =>
      previous.filter((_, itemIndex) => itemIndex !== index),
    );
  };

  const calculateTaxable = () =>
    items.reduce(
      (sum, item) =>
        sum + (Number(item.taxable_value) || 0),
      0,
    );

  const calculateTax = () =>
    items.reduce((sum, item) => {
      const taxable = Number(item.taxable_value) || 0;
      const rate = Number(item.tax_rate) || 0;
      return sum + (taxable * rate) / 100;
    }, 0);

  const calculateTotal = () =>
    calculateTaxable() + calculateTax();

  const validateForm = () => {
    if (!vendorId || !vendorBillNumber.trim()) {
      setError(
        'Vendor and supplier bill number are required.',
      );
      return false;
    }

    if (!billDate || !dueDate) {
      setError('Bill date and due date are required.');
      return false;
    }

    if (
      activeFinancialYear &&
      (billDate < activeFinancialYear.start_date ||
        billDate > activeFinancialYear.end_date ||
        dueDate < activeFinancialYear.start_date ||
        dueDate > activeFinancialYear.end_date)
    ) {
      setError(
        `Bill dates must be within active financial year ${activeFinancialYear.name}`,
      );
      return false;
    }

    if (dueDate < billDate) {
      setError('Due date cannot be earlier than bill date.');
      return false;
    }

    if (items.length === 0) {
      setError('At least one bill item is required.');
      return false;
    }

    for (let index = 0; index < items.length; index++) {
      const item = items[index];

      if (!item.account_id || !item.description.trim()) {
        setError(
          `Item ${index + 1}: account and description are required.`,
        );
        return false;
      }

      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unit_price);
      const taxable = Number(item.taxable_value);
      const rate = Number(item.tax_rate);

      if (!Number.isFinite(quantity) || quantity <= 0) {
        setError(`Item ${index + 1}: enter a valid quantity.`);
        return false;
      }

      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        setError(`Item ${index + 1}: enter a valid unit price.`);
        return false;
      }

      if (!Number.isFinite(taxable) || taxable < 0) {
        setError(`Item ${index + 1}: enter a valid taxable value.`);
        return false;
      }

      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        setError(`Item ${index + 1}: GST rate must be between 0 and 100.`);
        return false;
      }
    }

    return true;
  };

  const buildPayload = () => ({
    vendor_id: vendorId,
    vendor_bill_number: vendorBillNumber.trim(),
    bill_date: billDate,
    due_date: dueDate,
    notes,
    ...(modalMode === 'create' ? { status } : {}),
    items: items.map((item) => ({
      account_id: item.account_id,
      description: item.description.trim(),
      hsn_sac: item.hsn_sac.trim() || undefined,
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      taxable_value: Number(item.taxable_value),
      tax_rate: Number(item.tax_rate),
    })),
  });

  const handleSaveBill = async (
    e: React.FormEvent<HTMLFormElement>,
  ) => {
    e.preventDefault();
    setError('');

    if (!validateForm()) return;

    setSubmitting(true);

    try {
      const payload = buildPayload();

      if (modalMode === 'edit' && editingBillId) {
        await api.patch(
          `/vendor-bills/${editingBillId}`,
          payload,
        );

        window.alert('Draft vendor bill updated successfully.');
      } else {
        const response = await api.post('/vendor-bills', payload);
        const savedBill = getResponseData<VendorBill>(response);

        window.alert(
          status === 'POSTED'
            ? `Vendor purchase bill posted successfully.\nInternal Bill #: ${savedBill?.bill_number || 'Generated automatically'}`
            : `Vendor purchase bill saved as draft.\nInternal Bill #: ${savedBill?.draft_number || savedBill?.bill_number || 'Generated automatically'}`,
        );
      }

      setShowModal(false);
      setEditingBillId(null);
      await loadData();
    } catch (err: unknown) {
      setError(
        getErrorMessage(
          err,
          modalMode === 'edit'
            ? 'Failed to update vendor bill.'
            : 'Failed to record vendor bill.',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewBill = useCallback(async (billId: string) => {
    setViewLoading(true);
    setViewBill(null);
    setShowViewModal(true);

    try {
      const response = await api.get(`/vendor-bills/${billId}`);
      const data = getResponseData<VendorBill>(response);
      setViewBill(data);
    } catch (err: unknown) {
      setShowViewModal(false);
      setPageError(
        getErrorMessage(err, 'Unable to load vendor bill details.'),
      );
    } finally {
      setViewLoading(false);
    }
  }, []);

  const handleDownloadBillPdf = async (bill: VendorBill) => {
    setDownloadingId(bill.id);
    setPageError('');

    try {
      const response = await api.get(
        `/vendor-bills/${bill.id}/pdf`,
        { responseType: 'blob' },
      );
      const blob =
        response.data instanceof Blob
          ? response.data
          : new Blob([response.data], { type: 'application/pdf' });

      if (blob.type && !blob.type.includes('pdf')) {
        const errorText = await blob.text();
        throw new Error(
          errorText || 'Server returned an invalid purchase bill document',
        );
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      const displayNumber = getDisplayedBillNumber(bill);
      link.href = url;
      link.download =
        `Purchase-Bill-${displayNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) {
      setPageError(
        getErrorMessage(err, 'Failed to download purchase bill PDF.'),
      );
    } finally {
      setDownloadingId(null);
    }
  };

  useEffect(() => {
    const billId = new URLSearchParams(window.location.search).get('billId');
    if (billId) {
      void Promise.resolve().then(() => handleViewBill(billId));
    }

    const openNotificationBill = (event: Event) => {
      const notificationBillId = (event as CustomEvent<string>).detail;
      if (notificationBillId) {
        void handleViewBill(notificationBillId);
      }
    };
    window.addEventListener(
      'durozen:open-vendor-bill',
      openNotificationBill,
    );

    return () => {
      window.removeEventListener(
        'durozen:open-vendor-bill',
        openNotificationBill,
      );
    };
  }, [handleViewBill]);

  const handleEditBill = async (billId: string) => {
    setError('');
    setPageError('');

    try {
      const response = await api.get(`/vendor-bills/${billId}`);
      const bill = getResponseData<VendorBill>(response);

      if (bill.status !== 'DRAFT') {
        setPageError('Only DRAFT vendor bills can be edited.');
        return;
      }

      if (
        bill.journal_entry_id ||
        Number(bill.amount_paid || 0) > 0
      ) {
        setPageError(
          'This bill has accounting or payment records and cannot be edited.',
        );
        return;
      }

      setEditingBillId(bill.id);
      setEditingBillNumber(getDisplayedBillNumber(bill));
      setVendorId(bill.vendor_id || bill.vendor?.id || '');
      setVendorBillNumber(bill.vendor_bill_number || '');
      setBillDate(getDateInputValue(bill.bill_date));
      setDueDate(getDateInputValue(bill.due_date));
      setNotes(bill.notes || '');
      setStatus('DRAFT');

      const billItems = Array.isArray(bill.items)
        ? bill.items
        : [];

      setItems(
        billItems.length
          ? billItems.map((item) => ({
              account_id: item.account_id || '',
              description: item.description || '',
              hsn_sac: item.hsn_sac || '',
              quantity: String(item.quantity ?? 1),
              unit_price: String(item.unit_price ?? ''),
              taxable_value: String(item.taxable_value ?? ''),
              tax_rate: String(item.tax_rate ?? 0),
            }))
          : [createEmptyItem(accounts[0]?.id || '')],
      );

      setModalMode('edit');
      setShowModal(true);
    } catch (err: unknown) {
      setPageError(
        getErrorMessage(err, 'Unable to load bill for editing.'),
      );
    }
  };

  const handlePostBill = async (billId: string) => {
    const confirmed = window.confirm(
      'Are you sure you want to post this vendor bill? Once posted, it cannot be edited.',
    );

    if (!confirmed) return;

    setPostingId(billId);
    setPageError('');

    try {
      await api.post(`/vendor-bills/${billId}/post`);
      window.alert('Vendor bill posted successfully!');
      await loadData();
    } catch (err: unknown) {
      setPageError(
        getErrorMessage(err, 'Failed to post vendor bill.'),
      );
    } finally {
      setPostingId(null);
    }
  };

  // DELETE DRAFT VENDOR BILL
  const handleDeleteDraft = async (bill: VendorBill) => {
    if (bill.status !== 'DRAFT') {
      setPageError('Only draft vendor bills can be deleted.');
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to permanently delete this draft?\n\n` +
      `Bill: ${getDisplayedBillNumber(bill)}\n` +
      `Supplier Invoice: ${bill.vendor_bill_number || '-'}\n` +
      `Vendor: ${bill.vendor?.name || '-'}\n` +
      `Amount: ${formatINR(bill.total_amount)}\n\n` +
      `This action cannot be undone.`,
    );

    if (!confirmed) return;

    setDeletingId(bill.id);
    setPageError('');

    try {
      await api.delete(`/vendor-bills/${bill.id}`);

      window.alert('Draft vendor bill deleted successfully.');

      await loadData();
    } catch (err: unknown) {
      setPageError(
        getErrorMessage(err, 'Failed to delete draft vendor bill.'),
      );
    } finally {
      setDeletingId(null);
    }
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg border border-[#e8edf3] outline-none text-[#17223a] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48]/20';

  const labelClass =
    'block font-bold text-[#17223a] mb-1';

  const inputTaxTotal = (bill: VendorBill) =>
    Number(bill.cgst_amount || 0) +
    Number(bill.sgst_amount || 0) +
    Number(bill.igst_amount || 0);

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="ACCOUNTS PAYABLE & ITC"
          title="Purchases & Vendor Bills"
          subtitle="Record vendor invoices, classify input tax credits (ITC) and manage payables"
        />

        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-[#17223a]">
                Purchase Bills Register
              </h2>
              <p className="text-xs text-[#8993a5] mt-1">
                Manage supplier invoices and purchase records
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 justify-end">
              <div className="flex items-center gap-2 text-xs text-[#758195]">
                <span>Rows per page:</span>
                <select
                  value={itemsPerPage}
                  onChange={(e) => {
                    setItemsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="border border-[#e8edf3] rounded-lg px-2 py-2 text-[#17223a] bg-white"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8993a5]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Search bill number or vendor..."
                  aria-label="Search purchase bills"
                  className="w-full rounded-lg border border-[#e8edf3] bg-white py-2 pl-9 pr-3 text-xs text-[#17223a] outline-none focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48]/20"
                />
              </div>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="border border-[#e8edf3] rounded-lg px-2 py-2 text-[#17223a] bg-white"
                aria-label="Purchase bill status"
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="POSTED">Posted</option>
                <option value="PARTIALLY_PAID">Partially Paid</option>
                <option value="PAID">Paid</option>
                <option value="OVERDUE">Overdue</option>
                <option value="CANCELLED">Cancelled</option>
              </select>

              <button
                onClick={openRecordModal}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#173e48] text-white text-xs font-semibold hover:bg-[#214e58] transition-colors shadow-sm"
              >
                <PlusCircle className="h-4 w-4" />
                Record Purchase Bill
              </button>
            </div>
          </div>

          {pageError && (
            <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm flex justify-between gap-3">
              <p>{pageError}</p>
              <button
                onClick={() => void loadData()}
                className="font-bold underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#8993a5]">Total Bills</p>
                <FileText className="h-5 w-5 text-[#367b80]" />
              </div>
              <p className="text-2xl font-bold text-[#17223a] mt-2">
                {loading ? '...' : summary.total_bills}
              </p>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#8993a5]">Draft Bills</p>
                <Receipt className="h-5 w-5 text-amber-600" />
              </div>
              <p className="text-2xl font-bold text-amber-600 mt-2">
                {loading ? '...' : summary.draft_bills}
              </p>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#8993a5]">Posted / Partial</p>
                <CreditCard className="h-5 w-5 text-[#1b9e76]" />
              </div>
              <p className="text-2xl font-bold text-[#1b9e76] mt-2">
                {loading ? '...' : summary.posted_bills}
              </p>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#8993a5]">Total Outstanding</p>
                <Wallet className="h-5 w-5 text-[#c18a2a]" />
              </div>
              <p className="text-xl font-bold text-[#c18a2a] mt-2">
                {loading ? '...' : formatINR(summary.total_outstanding)}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1200px] text-left text-xs">
                <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                  <tr>
                    <th className="py-3.5 px-4">Internal Bill #</th>
                    <th className="py-3.5 px-4">Vendor Bill #</th>
                    <th className="py-3.5 px-4">Vendor</th>
                    <th className="py-3.5 px-4">Bill Date</th>
                    <th className="py-3.5 px-4 text-right">Taxable</th>
                    <th className="py-3.5 px-4 text-right">Input GST</th>
                    <th className="py-3.5 px-4 text-right">Bill Total</th>
                    <th className="py-3.5 px-4 text-right">Balance Due</th>
                    <th className="py-3.5 px-4 text-center">Status</th>
                    <th className="py-3.5 px-4 text-center">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#e8edf3]">
                  {loading ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-[#758195]">
                        <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
                        Loading purchase bills...
                      </td>
                    </tr>
                  ) : filteredBills.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-[#758195]">
                        {bills.length === 0
                          ? 'No purchase bills recorded yet. Click Record Purchase Bill to add one.'
                          : 'No purchase bills match the selected status.'}
                      </td>
                    </tr>
                  ) : (
                    paginatedBills.map((bill) => (
                      <tr
                        key={bill.id}
                        className="hover:bg-[#edf6f4]/40 transition-colors"
                      >
                        <td className="py-3.5 px-4 font-mono font-bold text-[#173e48]">
                          {getDisplayedBillNumber(bill)}
                        </td>

                        <td className="py-3.5 px-4 font-mono text-[#758195]">
                          {bill.vendor_bill_number || '-'}
                        </td>

                        <td className="py-3.5 px-4 font-semibold text-[#17223a]">
                          {bill.vendor?.name || '-'}
                        </td>

                        <td className="py-3.5 px-4 text-[#758195]">
                          {formatDate(bill.bill_date)}
                        </td>

                        <td className="py-3.5 px-4 text-right font-medium text-[#17223a]">
                          {formatINR(bill.taxable_amount)}
                        </td>

                        <td className="py-3.5 px-4 text-right text-[#758195]">
                          {formatINR(inputTaxTotal(bill))}
                        </td>

                        <td className="py-3.5 px-4 text-right font-bold text-[#17223a]">
                          {formatINR(bill.total_amount)}
                        </td>

                        <td className="py-3.5 px-4 text-right font-bold text-[#d75a67]">
                          {formatINR(bill.balance_due)}
                        </td>

                        <td className="py-3.5 px-4 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                              bill.status === 'POSTED'
                                ? 'bg-green-50 text-green-700 border-green-200'
                                : bill.status === 'CANCELLED'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : 'bg-[#fff4df] text-[#c18a2a] border-[#d49422]/20'
                            }`}
                          >
                            {bill.status}
                          </span>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              title="View bill"
                              onClick={() => void handleViewBill(bill.id)}
                              className="p-2 rounded-lg border border-[#e8edf3] text-[#173e48] hover:bg-[#edf6f4]"
                            >
                              <Eye className="h-4 w-4" />
                            </button>

                            <button
                              type="button"
                              title="Download PDF"
                              disabled={downloadingId === bill.id}
                              onClick={() => void handleDownloadBillPdf(bill)}
                              className="p-2 rounded-lg border border-[#e8edf3] text-[#173e48] hover:bg-[#edf6f4] disabled:opacity-50"
                            >
                              <Download className="h-4 w-4" />
                            </button>

                            {bill.status === 'DRAFT' && (
                              <>
                                <button
                                  type="button"
                                  title="Edit draft"
                                  onClick={() => void handleEditBill(bill.id)}
                                  className="p-2 rounded-lg border border-[#e8edf3] text-blue-700 hover:bg-blue-50"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>

                                <button
                                  type="button"
                                  disabled={
                                    postingId === bill.id ||
                                    deletingId === bill.id
                                  }
                                  onClick={() => void handlePostBill(bill.id)}
                                  className="px-2.5 py-2 rounded-lg bg-[#173e48] text-white text-[10px] font-bold disabled:opacity-50"
                                >
                                  {postingId === bill.id ? 'Posting...' : 'Post'}
                                </button>

                                <button
                                  type="button"
                                  title="Delete draft"
                                  disabled={
                                    deletingId === bill.id ||
                                    postingId === bill.id
                                  }
                                  onClick={() => void handleDeleteDraft(bill)}
                                  className="p-2 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50"
                                >
                                  {deletingId === bill.id ? (
                                    <RefreshCw className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination controls - added only for pagination */}
            {!loading && filteredBills.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-[#e8edf3] text-xs">
                <span className="text-[#758195]">
                  Showing {startIndex + 1}–
                  {Math.min(startIndex + itemsPerPage, filteredBills.length)} of{' '}
                  {filteredBills.length}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentPage === 1}
                    onClick={() =>
                      setCurrentPage((page) => Math.max(1, page - 1))
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#e8edf3] disabled:opacity-40"
                  >
                    Previous
                  </button>

                  <span className="text-[#17223a]">
                    Page {currentPage} of {totalPages}
                  </span>

                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() =>
                      setCurrentPage((page) => Math.min(totalPages, page + 1))
                    }
                    className="px-3 py-1.5 rounded-lg border border-[#e8edf3] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* CREATE / EDIT BILL MODAL */}
        {showModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-3xl w-full max-h-[94vh] overflow-y-auto p-6 space-y-5 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <div>
                  <h3 className="text-sm font-bold text-[#17223a] flex items-center gap-2">
                    <ShoppingCart className="h-5 w-5 text-[#173e48]" />
                    {modalMode === 'edit'
                      ? 'Edit Draft Vendor Bill'
                      : 'Record Vendor Purchase Bill'}
                  </h3>
                  <p className="text-[11px] text-[#8993a5] mt-1">
                    {modalMode === 'edit'
                      ? 'Changes are allowed only before posting.'
                      : 'Enter supplier invoice and purchase item details.'}
                  </p>
                  {activeFinancialYear && (
                    <p className="text-[11px] font-semibold text-[#758195] mt-1">
                      Active FY: {activeFinancialYear.name}
                    </p>
                  )}
                </div>

                <button
                  onClick={closeRecordModal}
                  disabled={submitting}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg disabled:opacity-40"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSaveBill} className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>
                      Supplier / Vendor *
                    </label>
                    <select
                      required
                      value={vendorId}
                      onChange={(e) => setVendorId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">Select vendor</option>
                      {vendors.map((vendor) => (
                        <option key={vendor.id} value={vendor.id}>
                          {vendor.name} ({vendor.gstin || '-'} / {vendor.state || '-'})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelClass}>
                      Supplier Invoice / Bill # *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. INV-98765"
                      value={vendorBillNumber}
                      onChange={(e) => setVendorBillNumber(e.target.value)}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                </div>

                <div className="rounded-lg border border-[#dfe7ec] bg-[#f8fafb] px-3 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-[#8993a5]">
                    Internal Bill #
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-[#173e48]">
                    {modalMode === 'edit'
                      ? editingBillNumber
                      : 'Generated automatically after save'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={labelClass}>Bill Date *</label>
                    <input
                      type="date"
                      required
                      min={activeFinancialYear?.start_date}
                      max={activeFinancialYear?.end_date}
                      value={billDate}
                      onChange={(e) => setBillDate(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Due Date *</label>
                    <input
                      type="date"
                      required
                      min={billDate || activeFinancialYear?.start_date}
                      max={activeFinancialYear?.end_date}
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Action</label>
                    <select
                      disabled={modalMode === 'edit'}
                      value={status}
                      onChange={(e) =>
                        setStatus(e.target.value as 'DRAFT' | 'POSTED')
                      }
                      className={`${inputClass} disabled:bg-gray-100`}
                    >
                      <option value="DRAFT">Save Draft</option>
                      {modalMode === 'create' && (
                        <option value="POSTED">Post Bill</option>
                      )}
                    </select>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-[#e8edf3] pb-2">
                    <h4 className="font-bold text-[#17223a]">
                      Purchase Items
                    </h4>

                    <button
                      type="button"
                      onClick={addItem}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#edf6f4] text-[#173e48] font-bold hover:bg-[#dceeea]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Item
                    </button>
                  </div>

                  {items.map((item, index) => (
                    <div
                      key={index}
                      className="rounded-xl border border-[#e8edf3] p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#173e48]">
                          Item {index + 1}
                        </span>

                        <button
                          type="button"
                          disabled={items.length <= 1}
                          onClick={() => removeItem(index)}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 disabled:opacity-30"
                          title="Remove item"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div>
                        <label className={labelClass}>
                          Expense / Asset Account *
                        </label>
                        <select
                          required
                          value={item.account_id}
                          onChange={(e) =>
                            updateItem(index, 'account_id', e.target.value)
                          }
                          className={inputClass}
                        >
                          <option value="">Select account</option>
                          {accounts.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.code} - {account.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className={labelClass}>
                            Item Description *
                          </label>
                          <input
                            required
                            value={item.description}
                            onChange={(e) =>
                              updateItem(index, 'description', e.target.value)
                            }
                            placeholder="Purchase description"
                            className={inputClass}
                          />
                        </div>

                        <div>
                          <label className={labelClass}>
                            HSN / SAC
                          </label>
                          <input
                            value={item.hsn_sac}
                            onChange={(e) =>
                              updateItem(index, 'hsn_sac', e.target.value)
                            }
                            placeholder="Optional"
                            className={inputClass}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className={labelClass}>Quantity *</label>
                          <input
                            type="number"
                            min="0.001"
                            step="0.001"
                            required
                            value={item.quantity}
                            onChange={(e) =>
                              updateItem(index, 'quantity', e.target.value)
                            }
                            className={inputClass}
                          />
                        </div>

                        <div>
                          <label className={labelClass}>
                            Unit Price (₹) *
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            required
                            value={item.unit_price}
                            onChange={(e) =>
                              updateItem(index, 'unit_price', e.target.value)
                            }
                            className={inputClass}
                          />
                        </div>

                        <div>
                          <label className={labelClass}>
                            Taxable Value (₹) *
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            required
                            value={item.taxable_value}
                            onChange={(e) =>
                              updateItem(index, 'taxable_value', e.target.value)
                            }
                            className={inputClass}
                          />
                        </div>

                        <div>
                          <label className={labelClass}>GST Rate *</label>
                          <select
                            value={item.tax_rate}
                            onChange={(e) =>
                              updateItem(index, 'tax_rate', e.target.value)
                            }
                            className={inputClass}
                          >
                            <option value="18">18%</option>
                            <option value="12">12%</option>
                            <option value="5">5%</option>
                            <option value="28">28%</option>
                            <option value="0">0% (Nil)</option>
                          </select>
                        </div>
                      </div>

                      <div className="text-right text-[11px] text-[#758195]">
                        Estimated item total:{' '}
                        <strong className="text-[#173e48]">
                          {formatINR(
                            (Number(item.taxable_value) || 0) *
                              (1 + (Number(item.tax_rate) || 0) / 100),
                          )}
                        </strong>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl bg-[#f6f8fb] border border-[#e8edf3] p-4 space-y-2">
                  <div className="flex justify-between text-[#758195]">
                    <span>Total Taxable Value</span>
                    <strong className="text-[#17223a]">
                      {formatINR(calculateTaxable())}
                    </strong>
                  </div>

                  <div className="flex justify-between text-[#758195]">
                    <span>Estimated GST</span>
                    <strong className="text-[#17223a]">
                      {formatINR(calculateTax())}
                    </strong>
                  </div>

                  <div className="flex justify-between border-t border-[#dce3eb] pt-2 text-sm">
                    <strong className="text-[#17223a]">
                      Estimated Bill Total
                    </strong>
                    <strong className="text-[#173e48]">
                      {formatINR(calculateTotal())}
                    </strong>
                  </div>

                  <p className="text-[10px] text-[#8993a5]">
                    Final CGST / SGST / IGST split is calculated by the backend
                    using your company and vendor state codes.
                  </p>
                </div>

                <div>
                  <label className={labelClass}>Notes</label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional notes"
                    className={inputClass}
                  />
                </div>

                {error && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                    {error}
                  </div>
                )}

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeRecordModal}
                    disabled={submitting}
                    className="px-3.5 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold disabled:opacity-50"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      vendors.length === 0 ||
                      accounts.length === 0
                    }
                    className="px-4 py-2 rounded-lg bg-[#173e48] hover:bg-[#214e58] disabled:opacity-60 text-white font-bold transition-colors shadow-sm"
                  >
                    {submitting
                      ? 'Saving...'
                      : modalMode === 'edit'
                        ? 'Update Draft'
                        : status === 'POSTED'
                          ? 'Post Vendor Bill'
                          : 'Save Draft'}
                  </button>
                </div>

                {(vendors.length === 0 || accounts.length === 0) && (
                  <p className="text-red-600 text-xs">
                    {vendors.length === 0
                      ? 'Add a vendor before recording a bill. '
                      : ''}
                    {accounts.length === 0
                      ? 'No eligible expense or asset accounts found.'
                      : ''}
                  </p>
                )}
              </form>
            </div>
          </div>
        )}

        {/* VIEW BILL MODAL */}
        {showViewModal && (
          <div className="fixed inset-0 z-[60] bg-[#0a2025]/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#e8edf3] pb-3">
                <div>
                  <h3 className="font-bold text-[#17223a] flex items-center gap-2">
                    <Eye className="h-5 w-5 text-[#173e48]" />
                    Vendor Bill Details
                  </h3>
                  <p className="text-[11px] text-[#8993a5] mt-1">
                    Invoice and accounting information
                  </p>
                </div>

                <button
                  onClick={() => {
                    setShowViewModal(false);
                    setViewBill(null);
                  }}
                  className="p-1 text-[#758195] hover:text-[#17223a]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {viewLoading ? (
                <div className="py-12 text-center text-[#758195]">
                  <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
                  Loading bill details...
                </div>
              ) : viewBill ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <p className="text-[#8993a5]">Internal Bill Number</p>
                      <p className="font-bold text-[#173e48] mt-1">
                        {getDisplayedBillNumber(viewBill)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[#8993a5]">Supplier Invoice Number</p>
                      <p className="font-bold text-[#17223a] mt-1">
                        {viewBill.vendor_bill_number || '-'}
                      </p>
                    </div>

                    <div>
                      <p className="text-[#8993a5]">Vendor</p>
                      <p className="font-semibold text-[#17223a] mt-1">
                        {viewBill.vendor?.name || '-'}
                      </p>
                    </div>

                    <div>
                      <p className="text-[#8993a5]">Status</p>
                      <p className="font-bold text-[#173e48] mt-1">
                        {viewBill.status}
                      </p>
                    </div>

                    <div>
                      <p className="text-[#8993a5]">Bill Date</p>
                      <p className="font-semibold text-[#17223a] mt-1">
                        {formatDate(viewBill.bill_date)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[#8993a5]">Due Date</p>
                      <p className="font-semibold text-[#17223a] mt-1">
                        {viewBill.due_date
                          ? formatDate(viewBill.due_date)
                          : '-'}
                      </p>
                    </div>
                  </div>

                  <div className="border border-[#e8edf3] rounded-xl overflow-hidden">
                    <div className="px-4 py-3 bg-[#f6f8fb] font-bold text-[#17223a] text-xs">
                      Bill Items
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[550px] text-xs text-left">
                        <thead className="text-[#8993a5] bg-white border-b border-[#e8edf3]">
                          <tr>
                            <th className="p-3">Description</th>
                            <th className="p-3 text-right">Qty</th>
                            <th className="p-3 text-right">Taxable</th>
                            <th className="p-3 text-right">GST %</th>
                            <th className="p-3 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e8edf3]">
                          {(viewBill.items || []).map((item, index) => (
                            <tr key={item.id || index}>
                              <td className="p-3">
                                <p className="font-semibold text-[#17223a]">
                                  {item.description}
                                </p>
                                {item.hsn_sac && (
                                  <p className="text-[10px] text-[#8993a5]">
                                    HSN/SAC: {item.hsn_sac}
                                  </p>
                                )}
                              </td>
                              <td className="p-3 text-right">
                                {item.quantity}
                              </td>
                              <td className="p-3 text-right">
                                {formatINR(item.taxable_value)}
                              </td>
                              <td className="p-3 text-right">
                                {item.tax_rate}%
                              </td>
                              <td className="p-3 text-right font-semibold">
                                {formatINR(
                                  item.total_amount ??
                                    Number(item.taxable_value) *
                                      (1 + Number(item.tax_rate) / 100),
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#f6f8fb] border border-[#e8edf3] p-4 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#758195]">Taxable Amount</span>
                      <strong>{formatINR(viewBill.taxable_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#758195]">CGST</span>
                      <strong>{formatINR(viewBill.cgst_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#758195]">SGST</span>
                      <strong>{formatINR(viewBill.sgst_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#758195]">IGST</span>
                      <strong>{formatINR(viewBill.igst_amount)}</strong>
                    </div>
                    <div className="flex justify-between border-t border-[#dce3eb] pt-2 text-sm">
                      <strong>Bill Total</strong>
                      <strong className="text-[#173e48]">
                        {formatINR(viewBill.total_amount)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#758195]">Amount Paid</span>
                      <strong>
                        {formatINR(viewBill.amount_paid || 0)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#758195]">Balance Due</span>
                      <strong className="text-[#d75a67]">
                        {formatINR(viewBill.balance_due)}
                      </strong>
                    </div>
                  </div>

                  {viewBill.notes && (
                    <div className="text-xs">
                      <p className="font-bold text-[#17223a] mb-1">Notes</p>
                      <p className="text-[#758195] whitespace-pre-wrap">
                        {viewBill.notes}
                      </p>
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    {viewBill.status === 'DRAFT' && (
                      <button
                        onClick={() => {
                          const id = viewBill.id;
                          setShowViewModal(false);
                          setViewBill(null);
                          void handleEditBill(id);
                        }}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#edf6f4] text-[#173e48] font-bold text-xs"
                      >
                        <Pencil className="h-4 w-4" />
                        Edit Draft
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setShowViewModal(false);
                        setViewBill(null);
                      }}
                      className="px-4 py-2 rounded-lg bg-[#173e48] text-white font-bold text-xs"
                    >
                      Close
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-center text-sm text-[#758195] py-8">
                  Bill details could not be loaded.
                </p>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}