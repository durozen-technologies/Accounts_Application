
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import api from '../../lib/api';
import { INDIAN_GST_STATES } from '../../lib/indian-gst-states';
import {
  PlusCircle,
  Building,
  X,
  Pencil,
  Trash2,
  BookOpen,
  RefreshCw,
  Search,
  User,
  CheckCircle,
  FileText,
  Wallet,
} from 'lucide-react';

interface Vendor {
  id: string;
  party_id?: string;
  vendor_code: string;
  name: string;
  contact_person?: string;
  mobile: string;
  email?: string;
  gstin?: string;
  address: string;
  city: string;
  state: string;
  state_code: string;
  pincode?: string;
  bank_name?: string;
  bank_account_number?: string;
  bank_ifsc?: string;
  status?: string;
}

interface VendorSummary {
  total_vendors: number;
  active_vendors: number;
  inactive_vendors: number;
  total_outstanding: number;
}

interface VendorForm {
  status: 'ACTIVE' | 'INACTIVE';
  businessRoles: Array<'CUSTOMER' | 'VENDOR'>;
  name: string;
  contact_person: string;
  mobile: string;
  email: string;
  gstin: string;
  address: string;
  city: string;
  state: string;
  state_code: string;
  pincode: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
}

type VendorFormField = Exclude<keyof VendorForm, 'businessRoles'>;

interface LedgerData {
  vendor?: {
    name: string;
    vendor_code: string;
  };
  summary?: {
    total_billed: number;
    total_paid: number;
    outstanding_balance: number;
  };
  ageing?: Record<string, number>;
  entries?: Array<{
    id: string;
    date: string;
    type: string;
    reference: string;
    description: string;
    debit: number;
    credit: number;
    balance: number;
  }>;
}

interface ApiErrorResponse {
  error?: {
    message?: string | string[];
  };
  message?: string | string[];
}

const emptyForm: VendorForm = {
  status: 'ACTIVE',
  businessRoles: ['VENDOR'],
  name: '',
  contact_person: '',
  mobile: '',
  email: '',
  gstin: '',
  address: '',
  city: '',
  state: '',
  state_code: '',
  pincode: '',
  bank_name: '',
  bank_account_number: '',
  bank_ifsc: '',
};

const inputClass =
  'w-full px-3 py-2.5 rounded-lg border border-[#d5e0dd] bg-white text-sm text-[#17223a] outline-none focus:ring-2 focus:ring-[#2769d7] focus:border-transparent';

const labelClass =
  'block text-xs font-bold text-[#17223a] mb-1.5';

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

function formatMoney(value: number | string | undefined) {
  return Number(value || 0).toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  });
}

export default function VendorsPage() {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Vendor summary
  const [summary, setSummary] = useState<VendorSummary | null>(null);

  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState('');

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [showModal, setShowModal] = useState(false);
  const [editingVendor, setEditingVendor] = useState<Vendor | null>(null);
  const [form, setForm] = useState<VendorForm>(emptyForm);
  const [stateSuggestionsOpen, setStateSuggestionsOpen] = useState(false);
  const [activeStateSuggestionIndex, setActiveStateSuggestionIndex] =
    useState(-1);
  const [formError, setFormError] = useState('');
  const [gstinError, setGstinError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [ledgerVendor, setLedgerVendor] = useState<Vendor | null>(null);
  const [ledger, setLedger] = useState<LedgerData | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState('');

  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadVendors = useCallback(async () => {
    try {
      const res = await api.get('/vendors');
      const data = res.data?.data?.data ?? res.data?.data;
      if (!Array.isArray(data)) {
        throw new Error('Vendors response has an invalid structure.');
      }
      setVendors(data);
      setListError('');
    } catch (err: unknown) {
      setListError(
        getErrorMessage(err, 'Unable to load vendors. Please try again.'),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Load vendor summary from backend
  const loadSummary = useCallback(async () => {
    setSummaryLoading(true);
    setSummaryError('');
    try {
      const res = await api.get('/vendors/summary');
      const data = res.data?.data?.data ?? res.data?.data;
      if (
        !data ||
        typeof data !== 'object' ||
        !['total_vendors', 'active_vendors', 'inactive_vendors', 'total_outstanding'].every(
          (field) =>
            (typeof data[field] === 'number' || typeof data[field] === 'string') &&
            String(data[field]).trim() !== '' &&
            Number.isFinite(Number(data[field])),
        )
      ) {
        throw new Error('Vendor summary response has an invalid structure.');
      }
      setSummary({
        total_vendors: Number(data.total_vendors),
        active_vendors: Number(data.active_vendors),
        inactive_vendors: Number(data.inactive_vendors),
        total_outstanding: Number(data.total_outstanding),
      });
    } catch (err) {
      setSummary(null);
      setSummaryError(getErrorMessage(err, 'Unable to load vendor summary.'));
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => {
      loadVendors();
      loadSummary();
    });
  }, [loadVendors, loadSummary]);

  const refreshVendorData = async () => {
    await Promise.all([loadVendors(), loadSummary()]);
  };

  const updateField = (field: VendorFormField, value: string) => {
    const updatedValue =
      field === 'gstin'
        ? value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15)
        : value;
    setForm((previous) => ({
      ...previous,
      [field]: updatedValue,
    }));
    if (field === 'gstin') {
      setGstinError('');
      setFormError('');
    }
  };

  const stateSuggestions =
    form.state.trim().length >= 2
      ? INDIAN_GST_STATES.filter((state) =>
          state.name.toLowerCase().includes(form.state.trim().toLowerCase()),
        )
      : [];

  const selectStateSuggestion = (state: (typeof INDIAN_GST_STATES)[number]) => {
    setForm((previous) => ({
      ...previous,
      state: state.name,
      state_code: state.code,
    }));
    setStateSuggestionsOpen(false);
    setActiveStateSuggestionIndex(-1);
  };

  const handleStateKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === 'Escape') {
      setStateSuggestionsOpen(false);
      setActiveStateSuggestionIndex(-1);
      return;
    }

    if (!stateSuggestionsOpen || stateSuggestions.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveStateSuggestionIndex((index) =>
        index < stateSuggestions.length - 1 ? index + 1 : 0,
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveStateSuggestionIndex((index) =>
        index > 0 ? index - 1 : stateSuggestions.length - 1,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selectStateSuggestion(
        stateSuggestions[
          activeStateSuggestionIndex >= 0
            ? activeStateSuggestionIndex
            : 0
        ],
      );
    }
  };

  const openAddModal = () => {
    setEditingVendor(null);
    setForm({ ...emptyForm });
    setStateSuggestionsOpen(false);
    setActiveStateSuggestionIndex(-1);
    setFormError('');
    setGstinError('');
    setShowModal(true);
  };

  const openEditModal = (vendor: Vendor) => {
    setEditingVendor(vendor);

    setForm({
      status:
        String(vendor.status || 'ACTIVE').toUpperCase() === 'INACTIVE'
          ? 'INACTIVE'
          : 'ACTIVE',
      businessRoles: ['VENDOR'],
      name: vendor.name || '',
      contact_person: vendor.contact_person || '',
      mobile: vendor.mobile || '',
      email: vendor.email || '',
      gstin: vendor.gstin || '',
      address: vendor.address || '',
      city: vendor.city || '',
      state: vendor.state || '',
      state_code: vendor.state_code || '',
      pincode: vendor.pincode || '',
      bank_name: vendor.bank_name || '',
      bank_account_number: vendor.bank_account_number || '',
      bank_ifsc: vendor.bank_ifsc || '',
    });

    setStateSuggestionsOpen(false);
    setActiveStateSuggestionIndex(-1);
    setFormError('');
    setGstinError('');
    setShowModal(true);
  };

  const closeFormModal = () => {
    setShowModal(false);
    setEditingVendor(null);
    setForm({ ...emptyForm });
    setStateSuggestionsOpen(false);
    setActiveStateSuggestionIndex(-1);
    setFormError('');
    setGstinError('');
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError('');
    setGstinError('');

    if (!form.name.trim()) {
      setFormError('Vendor name is required.');
      return;
    }

    if (!/^[6-9]\d{9}$/.test(form.mobile.trim())) {
      setFormError('Enter a valid 10-digit Indian mobile number.');
      return;
    }

    if (!form.address.trim()) {
      setFormError('Billing address is required.');
      return;
    }

    if (!form.city.trim()) {
      setFormError('City is required.');
      return;
    }

    if (!form.state.trim()) {
      setFormError('State is required.');
      return;
    }

    if (!/^\d{2}$/.test(form.state_code.trim())) {
      setFormError('State code must contain exactly 2 digits.');
      return;
    }

    const pincode = form.pincode.trim();

    if (pincode && !/^[1-9][0-9]{5}$/.test(pincode)) {
      setFormError('Enter a valid 6-digit Indian pincode.');
      return;
    }

    const gstin = form.gstin.trim().toUpperCase();

    if (gstin && gstin.length !== 15) {
      setGstinError('GSTIN must be exactly 15 characters.');
      setFormError('GSTIN must be exactly 15 characters.');
      return;
    }

    if (gstin && !/^[A-Z0-9]{15}$/.test(gstin)) {
      setGstinError('GSTIN may contain only letters and numbers.');
      setFormError('GSTIN may contain only letters and numbers.');
      return;
    }

    const duplicateVendor = vendors.some(
      (vendor) =>
        vendor.id !== editingVendor?.id &&
        String(vendor.gstin || '').trim().toUpperCase() === gstin &&
        Boolean(gstin),
    );
    if (duplicateVendor) {
      setGstinError('This GSTIN is already registered.');
      setFormError('This GSTIN is already registered.');
      return;
    }

    if (
      form.email.trim() &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())
    ) {
      setFormError('Enter a valid email address.');
      return;
    }

    const bankName = form.bank_name.trim();
    const accountNumber = form.bank_account_number.trim();
    const ifsc = form.bank_ifsc.trim().toUpperCase();

    const hasAnyBankDetail = Boolean(
      bankName || accountNumber || ifsc,
    );

    if (
      hasAnyBankDetail &&
      (!bankName || !accountNumber || !ifsc)
    ) {
      setFormError(
        'Enter Bank Name, Account Number and IFSC Code together.',
      );
      return;
    }

    if (
      accountNumber &&
      !/^[0-9]{9,18}$/.test(accountNumber)
    ) {
      setFormError(
        'Bank account number must contain 9 to 18 digits.',
      );
      return;
    }

    if (
      ifsc &&
      !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)
    ) {
      setFormError('Enter a valid 11-character IFSC code.');
      return;
    }

    setSubmitting(true);

    const payload = {
      name: form.name.trim(),
      contact_person: form.contact_person.trim() || undefined,
      mobile: form.mobile.trim(),
      email: form.email.trim() || undefined,
      gstin: gstin || undefined,
      address: form.address.trim(),
      city: form.city.trim(),
      state: form.state.trim(),
      state_code: form.state_code.trim(),
      pincode: pincode || undefined,
      bank_name: bankName || undefined,
      bank_account_number: accountNumber || undefined,
      bank_ifsc: ifsc || undefined,
      ...(!editingVendor ? { business_roles: form.businessRoles } : {}),
      ...(editingVendor ? { status: form.status } : {}),
    };

    try {
      if (gstin) {
        const customerResponse = await api.get('/customers');
        const customerResult =
          customerResponse.data?.data?.customers ??
          customerResponse.data?.data;
        if (!Array.isArray(customerResult)) {
          throw new Error('Customer response has an invalid structure.');
        }
        const duplicateCustomer = (
          customerResult as Array<{ gstin?: string; party_id?: string }>
        ).some(
          (customer) =>
            String(customer.gstin || '').trim().toUpperCase() === gstin &&
            (!editingVendor?.party_id ||
              customer.party_id !== editingVendor.party_id),
        );
        if (duplicateCustomer) {
          setGstinError('This GSTIN is already registered.');
          setFormError('This GSTIN is already registered.');
          return;
        }
      }

      if (editingVendor) {
        await api.patch(`/vendors/${editingVendor.id}`, payload);
      } else {
        await api.post('/vendors', payload);
      }

      closeFormModal();
      await refreshVendorData();
    } catch (err: unknown) {
      const message = getErrorMessage(
        err,
        editingVendor
          ? 'Failed to update vendor.'
          : 'Failed to create vendor.',
      );
      setFormError(message);
      if (message.toLowerCase().includes('gstin')) {
        setGstinError(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (vendor: Vendor) => {
    const confirmed = window.confirm(
      `Are you sure you want to delete ${vendor.name} (${vendor.vendor_code})?`,
    );

    if (!confirmed) return;

    setDeletingId(vendor.id);

    try {
      await api.delete(`/vendors/${vendor.id}`);
      await refreshVendorData();
    } catch (err: unknown) {
      window.alert(
        getErrorMessage(
          err,
          'Unable to delete vendor. Check whether purchase records exist.',
        ),
      );
    } finally {
      setDeletingId(null);
    }
  };

  const openLedger = async (vendor: Vendor) => {
    setLedgerVendor(vendor);
    setLedger(null);
    setLedgerError('');
    setLedgerLoading(true);

    try {
      const res = await api.get(`/vendors/${vendor.id}/ledger`);
      const data = res.data?.data?.data ?? res.data?.data;
      if (
        !data ||
        typeof data !== 'object' ||
        !Array.isArray(data.entries) ||
        !data.summary ||
        typeof data.summary !== 'object'
      ) {
        throw new Error('Vendor ledger response has an invalid structure.');
      }
      setLedger(data);
    } catch (err: unknown) {
      setLedgerError(
        getErrorMessage(err, 'Unable to load vendor ledger.'),
      );
    } finally {
      setLedgerLoading(false);
    }
  };

  const closeLedger = () => {
    setLedgerVendor(null);
    setLedger(null);
    setLedgerError('');
  };

  const filteredVendors = vendors.filter((vendor) => {
    const query = search.toLowerCase();
    const matchesStatus =
      statusFilter === 'ALL' ||
      String(vendor.status || 'ACTIVE').toUpperCase() === statusFilter;

    return (
      matchesStatus &&
      (
        vendor.name?.toLowerCase().includes(query) ||
        vendor.vendor_code?.toLowerCase().includes(query) ||
        vendor.mobile?.includes(query) ||
        vendor.gstin?.toLowerCase().includes(query)
      )
    );
  });

  const totalPages = Math.max(
    1,
    Math.ceil(filteredVendors.length / pageSize),
  );

  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedVendors = filteredVendors.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize,
  );

  const startRow =
    filteredVendors.length === 0
      ? 0
      : (safeCurrentPage - 1) * pageSize + 1;

  const endRow = Math.min(
    safeCurrentPage * pageSize,
    filteredVendors.length,
  );

  const renderInput = (
    label: string,
    field: VendorFormField,
    options: {
      required?: boolean;
      type?: string;
      maxLength?: number;
      placeholder?: string;
      uppercase?: boolean;
      readOnly?: boolean;
    } = {},
  ) => (
    <div>
      <label className={labelClass}>
        {label} {options.required && <span className="text-red-500">*</span>}
      </label>

      <input
        type={options.type || 'text'}
        required={options.required}
        maxLength={options.maxLength}
        placeholder={options.placeholder || ''}
        readOnly={options.readOnly}
        value={form[field]}
        onChange={(e) =>
          updateField(
            field,
            options.uppercase
              ? e.target.value.toUpperCase()
              : e.target.value,
          )
        }
        className={inputClass}
      />
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="SUPPLIER DIRECTORY"
          title="Vendor & Supplier Management"
          subtitle="Manage vendor details, tax information, bank details and account ledgers"
        />

        <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto w-full">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#17223a]">
                Vendors
              </h2>
              <p className="text-xs text-[#8993a5] mt-1">
                Manage your supplier directory
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-3 py-2.5 rounded-lg border border-[#e1e7ee] bg-white text-xs outline-none focus:ring-2 focus:ring-[#2769d7]"
                aria-label="Vendors per page"
              >
                <option value={10}>10 per page</option>
                <option value={25}>25 per page</option>
                <option value={50}>50 per page</option>
                <option value={100}>100 per page</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setCurrentPage(1);
                }}
                className="px-3 py-2.5 rounded-lg border border-[#e1e7ee] bg-white text-xs outline-none focus:ring-2 focus:ring-[#2769d7]"
                aria-label="Vendor status"
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>

              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8993a5]" />
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Search vendors..."
                  className="w-full sm:w-56 pl-9 pr-3 py-2.5 rounded-lg border border-[#e1e7ee] bg-white text-xs outline-none focus:ring-2 focus:ring-[#2769d7]"
                />
              </div>

              <button
                onClick={openAddModal}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#173e48] hover:bg-[#214e58] text-white text-xs font-bold transition-all shadow-sm"
              >
                <PlusCircle className="h-4 w-4 text-[#d5ad78]" />
                Add Vendor
              </button>
            </div>
          </div>

          {/* VENDOR SUMMARY CARDS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#8993a5]">
                    Total Vendors
                  </p>
                  <p className="text-2xl font-bold text-[#17223a] mt-2">
                    {summaryLoading ? '...' : summary?.total_vendors ?? '—'}
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-blue-50 flex items-center justify-center">
                  <User className="h-5 w-5 text-blue-600" />
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#8993a5]">
                    Active Vendors
                  </p>
                  <p className="text-2xl font-bold text-[#1b9e76] mt-2">
                    {summaryLoading ? '...' : summary?.active_vendors ?? '—'}
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-green-50 flex items-center justify-center">
                  <CheckCircle className="h-5 w-5 text-green-600" />
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#8993a5]">
                    Inactive Vendors
                  </p>
                  <p className="text-2xl font-bold text-red-600 mt-2">
                    {summaryLoading ? '...' : summary?.inactive_vendors ?? '—'}
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-red-50 flex items-center justify-center">
                  <FileText className="h-5 w-5 text-red-600" />
                </div>
              </div>
            </div>

            {/* <div className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#8993a5]">
                    Total Outstanding
                  </p>
                  <p className="text-xl font-bold text-[#d97706] mt-2">
                    {summaryLoading
                      ? '...'
                      : summary
                        ? formatMoney(summary.total_outstanding)
                        : '—'}
                  </p>
                </div>
                <div className="h-11 w-11 rounded-xl bg-amber-50 flex items-center justify-center">
                  <Wallet className="h-5 w-5 text-amber-600" />
                </div>
              </div>
            </div> */}
          </div>

          {summaryError && (
            <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
              <p role="alert">{summaryError}</p>
              <button
                type="button"
                onClick={() => void loadSummary()}
                disabled={summaryLoading}
                className="font-bold underline disabled:opacity-60"
              >
                Retry
              </button>
            </div>
          )}

          {listError && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-lg p-4 text-sm text-red-700">
              <p>{listError}</p>
              <button
                onClick={() => {
                  setLoading(true);
                  void refreshVendorData();
                }}
                className="font-bold underline"
              >
                Retry
              </button>
            </div>
          )}

          <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left text-xs">
                <thead className="bg-[#f6f8fb] text-[#8993a5] text-[10px] font-bold uppercase tracking-wider border-b border-[#e8edf3]">
                  <tr>
                    <th className="p-4">Code</th>
                    <th className="p-4">Vendor</th>
                    <th className="p-4">Contact</th>
                    <th className="p-4">GSTIN</th>
                    <th className="p-4">Location</th>
                    <th className="p-4">Bank Information</th>
                    <th className="p-4 text-center">Status</th>
                    <th className="p-4 text-center">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#eef1f5]">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center text-[#8993a5]">
                        <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
                        Loading vendors...
                      </td>
                    </tr>
                  ) : filteredVendors.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-12 text-center">
                        <Building className="h-8 w-8 mx-auto mb-3 text-[#b8c2cf]" />
                        <p className="font-bold text-[#17223a]">
                          No vendors found
                        </p>
                        <p className="text-[#8993a5] mt-1">
                          Add a vendor or change your search.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    paginatedVendors.map((vendor) => {
                      const active =
                        String(vendor.status || 'ACTIVE').toUpperCase() === 'ACTIVE';

                      return (
                        <tr
                          key={vendor.id}
                          className="hover:bg-[#f8fafc] transition-colors"
                        >
                          <td className="p-4 font-mono font-bold text-[#173e48]">
                            {vendor.vendor_code}
                          </td>

                          <td className="p-4">
                            <p className="font-bold text-[#17223a]">
                              {vendor.name}
                            </p>
                            {vendor.contact_person && (
                              <p className="text-[11px] text-[#8993a5] mt-1">
                                Contact: {vendor.contact_person}
                              </p>
                            )}
                          </td>

                          <td className="p-4 text-[#758195]">
                            <p>{vendor.mobile}</p>
                            <p className="mt-1">{vendor.email || '-'}</p>
                          </td>

                          <td className="p-4 font-mono text-[#17223a]">
                            {vendor.gstin || '-'}
                          </td>

                          <td className="p-4 text-[#758195]">
                            <p>{vendor.city}</p>
                            <p className="mt-1">
                              {vendor.state} ({vendor.state_code})
                            </p>
                          </td>

                          <td className="p-4 text-[#758195]">
                            {vendor.bank_name ? (
                              <>
                                <p className="font-semibold text-[#17223a]">
                                  {vendor.bank_name}
                                </p>
                                <p className="mt-1">
                                  {vendor.bank_account_number || '-'}
                                </p>
                                <p className="mt-1">
                                  {vendor.bank_ifsc || '-'}
                                </p>
                              </>
                            ) : (
                              '-'
                            )}
                          </td>

                          <td className="p-4 text-center">
                            <span
                              className={`font-bold text-[10px] px-2.5 py-1 rounded ${
                                active
                                  ? 'text-[#1b9e76] bg-[#edf6f4]'
                                  : 'text-red-600 bg-red-50'
                              }`}
                            >
                              {vendor.status || 'ACTIVE'}
                            </span>
                          </td>

                          <td className="p-4">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                title="View Ledger"
                                onClick={() => openLedger(vendor)}
                                className="p-2 rounded-lg text-[#2769d7] hover:bg-blue-50"
                              >
                                <BookOpen className="h-4 w-4" />
                              </button>

                              <button
                                title="Edit Vendor"
                                onClick={() => openEditModal(vendor)}
                                className="p-2 rounded-lg text-[#173e48] hover:bg-[#edf6f4]"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>

                              <button
                                title="Delete Vendor"
                                onClick={() => handleDelete(vendor)}
                                disabled={deletingId === vendor.id}
                                className="p-2 rounded-lg text-red-500 hover:bg-red-50 disabled:opacity-40"
                              >
                                {deletingId === vendor.id ? (
                                  <RefreshCw className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination footer */}
          {!loading && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-xl border border-[#e8edf3] px-4 py-3">
              <p className="text-xs text-[#8993a5]">
                Showing {startRow}–{endRow} of {filteredVendors.length} vendors
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCurrentPage((page) => Math.max(1, page - 1))
                  }
                  disabled={safeCurrentPage === 1}
                  className="px-3 py-2 rounded-lg border border-[#e1e7ee] text-xs font-semibold text-[#17223a] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Previous
                </button>

                <span className="text-xs text-[#758195]">
                  Page {safeCurrentPage} of {totalPages}
                </span>

                <button
                  type="button"
                  onClick={() =>
                    setCurrentPage((page) => Math.min(totalPages, page + 1))
                  }
                  disabled={safeCurrentPage === totalPages}
                  className="px-3 py-2 rounded-lg border border-[#e1e7ee] text-xs font-semibold text-[#17223a] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Add / Edit Vendor Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-sm flex items-center justify-center p-3">
          <div className="bg-white rounded-xl max-w-3xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 z-10 bg-white flex items-center justify-between p-5 border-b border-[#e8edf3]">
              <div>
                <h3 className="font-bold text-base text-[#17223a]">
                  {editingVendor ? 'Edit Vendor' : 'Add New Vendor'}
                </h3>
                <p className="text-xs text-[#8993a5] mt-1">
                  Enter vendor and supplier information
                </p>
              </div>

              <button
                onClick={closeFormModal}
                disabled={submitting}
                className="p-2 rounded-lg text-[#8993a5] hover:bg-[#f1f4f8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-6">
              {!editingVendor && (
                <fieldset className="rounded-lg border border-[#d5e0dd] p-3">
                  <legend className="px-1 text-xs font-bold text-[#17223a]">
                    Business Role <span className="text-red-500">*</span>
                  </legend>
                  <div className="flex flex-wrap gap-5">
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#17223a]">
                      <input
                        type="checkbox"
                        checked={form.businessRoles.includes('VENDOR')}
                        disabled
                        className="h-4 w-4 accent-[#2769d7]"
                      />
                      Vendor
                    </label>
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#17223a]">
                      <input
                        type="checkbox"
                        checked={form.businessRoles.includes('CUSTOMER')}
                        onChange={(event) => {
                          const businessRoles: VendorForm['businessRoles'] =
                            event.target.checked
                              ? ['VENDOR', 'CUSTOMER']
                              : ['VENDOR'];
                          setForm((previous) => ({
                            ...previous,
                            businessRoles,
                          }));
                        }}
                        className="h-4 w-4 accent-[#2769d7]"
                      />
                      Customer
                    </label>
                  </div>
                  <p className="mt-2 text-[10px] text-[#758195]">
                    Vendor is required here. Select Customer to add both roles to the same party.
                  </p>
                </fieldset>
              )}

              <section className="space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#173e48] border-b pb-2">
                  Basic Information
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {editingVendor && (
                    <div>
                      <label className={labelClass}>Status</label>
                      <select
                        value={form.status}
                        onChange={(e) => {
                          const status = e.target.value;
                          if (
                            status === 'ACTIVE' ||
                            status === 'INACTIVE'
                          ) {
                            setForm((previous) => ({
                              ...previous,
                              status,
                            }));
                          }
                        }}
                        className={inputClass}
                      >
                        <option value="ACTIVE">Active</option>
                        <option value="INACTIVE">Inactive</option>
                      </select>
                    </div>
                  )}

                  {renderInput('Vendor / Business Name', 'name', {
                    required: true,
                  })}

                  {renderInput('Contact Person', 'contact_person')}

                  {renderInput('Mobile / Phone', 'mobile', {
                    required: true,
                    maxLength: 10,
                    placeholder: '10-digit mobile number',
                  })}

                  {renderInput('Email Address', 'email', {
                    type: 'email',
                  })}

                  <div>
                    {renderInput('GSTIN', 'gstin', {
                      maxLength: 15,
                      uppercase: true,
                      placeholder: '15-character GSTIN',
                    })}
                    {gstinError && (
                      <p role="alert" className="mt-1 text-[11px] font-semibold text-[#d75a67]">
                        {gstinError}
                      </p>
                    )}
                  </div>
                </div>
              </section>

              <section className="space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#173e48] border-b pb-2">
                  Billing Address
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    {renderInput('Billing Address', 'address', {
                      required: true,
                    })}
                  </div>

                  {renderInput('City', 'city', { required: true })}

                  <div className="relative">
                    <label className={labelClass}>
                      State <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={form.state}
                      role="combobox"
                      aria-autocomplete="list"
                      aria-expanded={stateSuggestionsOpen}
                      aria-controls="vendor-state-suggestions"
                      aria-activedescendant={
                        activeStateSuggestionIndex >= 0
                          ? `vendor-state-suggestion-${activeStateSuggestionIndex}`
                          : undefined
                      }
                      onFocus={() => {
                        if (form.state.trim().length >= 2) {
                          setStateSuggestionsOpen(true);
                        }
                      }}
                      onBlur={() => {
                        window.setTimeout(
                          () => setStateSuggestionsOpen(false),
                          100,
                        );
                      }}
                      onKeyDown={handleStateKeyDown}
                      onChange={(e) => {
                        const value = e.target.value;
                        setForm((previous) => ({
                          ...previous,
                          state: value,
                          state_code: '',
                        }));
                        setStateSuggestionsOpen(value.trim().length >= 2);
                        setActiveStateSuggestionIndex(-1);
                      }}
                      className={inputClass}
                    />
                    {stateSuggestionsOpen && stateSuggestions.length > 0 && (
                      <div
                        id="vendor-state-suggestions"
                        role="listbox"
                        className="absolute left-0 right-0 top-full z-50 mt-1 max-h-56 overflow-y-auto rounded-lg border border-[#d5e0dd] bg-white py-1 shadow-lg"
                      >
                        {stateSuggestions.map((state, index) => (
                          <button
                            key={`${state.code}-${state.name}`}
                            id={`vendor-state-suggestion-${index}`}
                            type="button"
                            role="option"
                            aria-selected={activeStateSuggestionIndex === index}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => selectStateSuggestion(state)}
                            className={`flex w-full items-center justify-between px-3 py-2.5 text-left text-sm text-[#17223a] hover:bg-[#f1f4f8] ${
                              activeStateSuggestionIndex === index
                                ? 'bg-[#f1f4f8]'
                                : ''
                            }`}
                          >
                            <span>{state.name}</span>
                            <span className="ml-3 shrink-0 text-xs text-[#758195]">
                              {state.code}
                              {state.legacy ? ' — legacy' : ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {renderInput('State Code', 'state_code', {
                    required: true,
                    maxLength: 2,
                    placeholder: '2-digit code',
                    readOnly: true,
                  })}

                  {renderInput('Pincode', 'pincode', {
                    maxLength: 6,
                    placeholder: '6-digit pincode',
                  })}
                </div>
              </section>

              <section className="space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#173e48] border-b pb-2">
                  Bank Information
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {renderInput('Bank Name', 'bank_name')}

                  {renderInput('Account Number', 'bank_account_number', {
                    maxLength: 18,
                    placeholder: '9–18 digit account number',
                  })}

                  {renderInput('IFSC Code', 'bank_ifsc', {
                    uppercase: true,
                    maxLength: 11,
                    placeholder: '11-character IFSC code',
                  })}
                </div>
              </section>

              {formError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                  {formError}
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t border-[#e8edf3]">
                <button
                  type="button"
                  onClick={closeFormModal}
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] text-xs font-bold"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-lg bg-[#173e48] hover:bg-[#214e58] disabled:opacity-60 text-white text-xs font-bold"
                >
                  {submitting
                    ? 'Saving...'
                    : editingVendor
                      ? 'Update Vendor'
                      : 'Save Vendor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Vendor Ledger Modal */}
      {ledgerVendor && (
        <div className="fixed inset-0 z-50 bg-[#0a2025]/60 backdrop-blur-sm flex items-center justify-center p-3">
          <div className="bg-white rounded-xl max-w-5xl w-full max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 z-10 bg-white flex items-center justify-between p-5 border-b border-[#e8edf3]">
              <div>
                <h3 className="font-bold text-base text-[#17223a]">
                  Vendor Ledger
                </h3>
                <p className="text-xs text-[#8993a5] mt-1">
                  {ledgerVendor.name} · {ledgerVendor.vendor_code}
                </p>
              </div>

              <button
                onClick={closeLedger}
                className="p-2 rounded-lg text-[#8993a5] hover:bg-[#f1f4f8]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {ledgerLoading ? (
                <div className="py-16 text-center text-[#8993a5]">
                  <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-3" />
                  Loading vendor ledger...
                </div>
              ) : ledgerError ? (
                <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
                  {ledgerError}
                </div>
              ) : ledger ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-4 rounded-xl bg-[#f6f8fb] border border-[#e8edf3]">
                      <p className="text-xs text-[#8993a5] font-semibold">
                        Total Billed
                      </p>
                      <p className="text-lg font-bold text-[#17223a] mt-2">
                        {formatMoney(ledger.summary?.total_billed)}
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-[#f6f8fb] border border-[#e8edf3]">
                      <p className="text-xs text-[#8993a5] font-semibold">
                        Total Paid
                      </p>
                      <p className="text-lg font-bold text-[#1b9e76] mt-2">
                        {formatMoney(ledger.summary?.total_paid)}
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-[#f6f8fb] border border-[#e8edf3]">
                      <p className="text-xs text-[#8993a5] font-semibold">
                        Outstanding Balance
                      </p>
                      <p className="text-lg font-bold text-[#d97706] mt-2">
                        {formatMoney(ledger.summary?.outstanding_balance)}
                      </p>
                    </div>
                  </div>

                  <section>
                    <h4 className="text-sm font-bold text-[#17223a] mb-3">
                      Outstanding Ageing
                    </h4>

                    <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                      {[
                        ['Current', 'current'],
                        ['1–30 Days', 'days_1_30'],
                        ['31–60 Days', 'days_31_60'],
                        ['61–90 Days', 'days_61_90'],
                        ['Above 90 Days', 'above_90'],
                      ].map(([label, key]) => (
                        <div
                          key={key}
                          className="p-3 rounded-lg border border-[#e8edf3]"
                        >
                          <p className="text-[10px] text-[#8993a5] font-semibold">
                            {label}
                          </p>
                          <p className="text-sm font-bold text-[#17223a] mt-2">
                            {formatMoney(ledger.ageing?.[key])}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section>
                    <h4 className="text-sm font-bold text-[#17223a] mb-3">
                      Transaction History
                    </h4>

                    <div className="overflow-x-auto border border-[#e8edf3] rounded-lg">
                      <table className="w-full min-w-[700px] text-xs text-left">
                        <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase text-[10px]">
                          <tr>
                            <th className="p-3">Date</th>
                            <th className="p-3">Type</th>
                            <th className="p-3">Reference</th>
                            <th className="p-3">Description</th>
                            <th className="p-3 text-right">Debit</th>
                            <th className="p-3 text-right">Credit</th>
                            <th className="p-3 text-right">Balance</th>
                          </tr>
                        </thead>

                        <tbody className="divide-y divide-[#eef1f5]">
                          {(ledger.entries || []).length === 0 ? (
                            <tr>
                              <td colSpan={7} className="p-8 text-center text-[#8993a5]">
                                No ledger transactions found.
                              </td>
                            </tr>
                          ) : (
                            ledger.entries?.map((entry) => (
                              <tr key={entry.id}>
                                <td className="p-3">
                                  {new Date(entry.date).toLocaleDateString('en-IN')}
                                </td>
                                <td className="p-3 font-bold">
                                  {entry.type}
                                </td>
                                <td className="p-3 font-mono">
                                  {entry.reference}
                                </td>
                                <td className="p-3">
                                  {entry.description}
                                </td>
                                <td className="p-3 text-right">
                                  {formatMoney(entry.debit)}
                                </td>
                                <td className="p-3 text-right">
                                  {formatMoney(entry.credit)}
                                </td>
                                <td className="p-3 text-right font-bold">
                                  {formatMoney(entry.balance)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
