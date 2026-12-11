'use client';

import React, { useCallback, useEffect, useState, useMemo } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR, formatDate } from '../../lib/format';
import api, { getApiErrorMessage } from '../../lib/api';
import {
  filterCustomerLedgerRows,
  formatCustomerLedgerBalance,
} from './customer-ledger-utils';

import type { LucideIcon } from 'lucide-react';
import {
  PlusCircle,
  Search,
  Eye,
  X,
  Building,
  Phone,
  Mail,
  Pencil,
  RefreshCw,
  FileText,
  CreditCard,
  Receipt,
  BookOpen,
  Clock,
  Wallet,
  AlertCircle,
  CheckCircle,

  User,
  Download,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Calendar,
} from 'lucide-react';

const INDIAN_STATES = [
  { name: 'Andhra Pradesh', code: '37' },
  { name: 'Arunachal Pradesh', code: '12' },
  { name: 'Assam', code: '18' },
  { name: 'Bihar', code: '10' },
  { name: 'Chhattisgarh', code: '22' },
  { name: 'Goa', code: '30' },
  { name: 'Gujarat', code: '24' },
  { name: 'Haryana', code: '06' },
  { name: 'Himachal Pradesh', code: '02' },
  { name: 'Jharkhand', code: '20' },
  { name: 'Karnataka', code: '29' },
  { name: 'Kerala', code: '32' },
  { name: 'Madhya Pradesh', code: '23' },
  { name: 'Maharashtra', code: '27' },
  { name: 'Manipur', code: '14' },
  { name: 'Meghalaya', code: '17' },
  { name: 'Mizoram', code: '15' },
  { name: 'Nagaland', code: '13' },
  { name: 'Odisha', code: '21' },
  { name: 'Punjab', code: '03' },
  { name: 'Rajasthan', code: '08' },
  { name: 'Sikkim', code: '11' },
  { name: 'Tamil Nadu', code: '33' },
  { name: 'Telangana', code: '36' },
  { name: 'Tripura', code: '16' },
  { name: 'Uttar Pradesh', code: '09' },
  { name: 'Uttarakhand', code: '05' },
  { name: 'West Bengal', code: '19' },
  { name: 'Delhi', code: '07' },
  { name: 'Jammu and Kashmir', code: '01' },
  { name: 'Ladakh', code: '38' },
  { name: 'Puducherry', code: '34' },
  { name: 'Chandigarh', code: '04' },
  { name: 'Andaman and Nicobar Islands', code: '35' },
  { name: 'Dadra and Nagar Haveli and Daman and Diu', code: '26' },
  { name: 'Lakshadweep', code: '31' },
];

const normalizeStateStr = (str: string) => (str || '').toLowerCase().replace(/[\s\-_]+/g, '');

const findMatchingState = (query: string) => {
  if (!query || !query.trim()) return null;
  const qClean = query.trim();
  const qNorm = normalizeStateStr(qClean);

  // 1. Exact code match (e.g. "33")
  const codeMatch = INDIAN_STATES.find(
    (s) => s.code === qClean || s.code === qClean.padStart(2, '0'),
  );
  if (codeMatch) return codeMatch;

  // 2. Exact normalized name match (e.g. "tamilnadu" matches "Tamil Nadu")
  const exactNormMatch = INDIAN_STATES.find((s) => normalizeStateStr(s.name) === qNorm);
  if (exactNormMatch) return exactNormMatch;

  // 3. Normalized starts-with match
  const startsWithMatch = INDIAN_STATES.find((s) => normalizeStateStr(s.name).startsWith(qNorm));
  if (startsWithMatch) return startsWithMatch;

  // 4. Loose substring match
  const subMatch = INDIAN_STATES.find(
    (s) => normalizeStateStr(s.name).includes(qNorm) || s.code.includes(qClean),
  );
  if (subMatch) return subMatch;

  return null;
};

type ProfileTab =
  | 'OVERVIEW'
  | 'INVOICES'
  | 'RECEIPTS'
  | 'CREDIT_NOTES'
  | 'OUTSTANDING'
  | 'LEDGER'
  | 'AGEING';

type SortColumn =
  | 'customer_code'
  | 'name'
  | 'business_name'
  | 'mobile'
  | 'email'
  | 'gstin'
  | 'state'
  | 'opening_balance'
  | 'total_invoiced'
  | 'total_received'
  | 'outstanding_balance'
  | 'status'
  | 'created_at';

type Amount = number | string | null | undefined;

interface CustomerRecord {
  id: string;
  party_id?: string;
  customer_code?: string;
  name: string;
  business_name?: string;
  contact_person?: string;
  mobile?: string;
  email?: string;
  gstin?: string;
  billing_address?: string;
  city?: string;
  state?: string;
  state_code?: string | number;
  opening_balance?: Amount;
  total_invoiced?: Amount;
  total_received?: Amount;
  outstanding_balance?: Amount;
  status?: string;
  created_at?: string;
  party?: {
    vendor?: {
      id: string;
      vendor_code: string;
    } | null;
  } | null;
}

interface CustomerForm {
  name: string;
  businessName: string;
  contactPerson: string;
  mobile: string;
  email: string;
  gstin: string;
  address: string;
  city: string;
  state: string;
  stateCode: string;
  openingBalance: string;
  status: string;
  businessRoles: Array<'CUSTOMER' | 'VENDOR'>;
}

type CustomerFormField = Exclude<keyof CustomerForm, 'businessRoles'>;

interface CustomerInvoice {
  id?: string;
  invoice_number?: string;
  invoice_date?: string;
  due_date?: string;
  taxable_amount?: Amount;
  gst_amount?: Amount;
  total_amount?: Amount;
  amount_received?: Amount;
  remaining_amount?: Amount;
  balance_due?: Amount;
  status?: string;
  days_overdue?: number;
  bucket?: string;
}

interface CustomerPayment {
  id?: string;
  receipt_number?: string;
  payment_date?: string;
  payment_mode?: string;
  receiving_account_name?: string;
  reference_number?: string;
  amount?: Amount;
  allocated_amount?: Amount;
  unallocated_amount?: Amount;
  status?: string;
}

interface CustomerCreditNote {
  id?: string;
  credit_note_number?: string;
  credit_note_date?: string;
  original_invoice_number?: string;
  reason?: string;
  taxable_amount?: Amount;
  gst_amount?: Amount;
  total_credit_amount?: Amount;
  status?: string;
}

interface LedgerRow {
  date: string;
  type?: string;
  ref_number?: string;
  description?: string;
  debit?: number;
  credit?: number;
  running_balance?: Amount;
}

interface CustomerLedger {
  summary?: {
    opening_balance?: Amount;
    total_invoiced?: Amount;
    total_paid?: Amount;
    total_allocated_payments?: Amount;
    total_credit_notes?: Amount;
    outstanding_balance?: Amount;
    unallocated_advances?: Amount;
    last_transaction_date?: string;
  };
  ageing?: {
    current?: Amount;
    days1_30?: Amount;
    days31_60?: Amount;
    days61_90?: Amount;
    above90?: Amount;
    invoices?: CustomerInvoice[];
  };
  invoices?: CustomerInvoice[];
  payments?: CustomerPayment[];
  credit_notes?: CustomerCreditNote[];
  ledger?: LedgerRow[];
}

interface ApiError {
  message?: string;
  response?: {
    data?: {
      error?: { message?: string };
      message?: string;
    };
  };
}

interface CustomerRequest {
  name: string;
  business_name?: string;
  contact_person?: string;
  mobile: string;
  email?: string;
  gstin?: string;
  billing_address: string;
  city: string;
  state: string;
  state_code: string;
  status: string;
  opening_balance?: number;
  business_roles: Array<'CUSTOMER' | 'VENDOR'>;
}

interface CustomerRoleSummary {
  total_customers: number;
  active_customers: number;
  inactive_customers: number;
  total_vendors: number;
  both_roles: number;
}

const EMPTY_LEDGER_ROWS: LedgerRow[] = [];

// No predefined state or stateCode (starts empty as requested)
const EMPTY_FORM: CustomerForm = {
  name: '',
  businessName: '',
  contactPerson: '',
  mobile: '',
  email: '',
  gstin: '',
  address: '',
  city: '',
  state: '',
  stateCode: '',
  openingBalance: '0',
  status: 'ACTIVE',
  businessRoles: ['CUSTOMER'],
};

const inputClass =
  'w-full px-3 py-2 rounded-lg border border-[#d5e0dd] text-xs text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80] focus:border-transparent';

const labelClass = 'block text-xs font-bold text-[#17223a] mb-1';

const money = (value: Amount) => formatINR(Number(value || 0));
const customerNameError = 'Customer name can contain letters and spaces only.';

const getErrorMessage = (err: unknown) => {
  const requestError = typeof err === 'object' && err !== null ? err as ApiError : {};
  return (
    requestError.response?.data?.error?.message ||
    requestError.response?.data?.message ||
    requestError.message ||
    'Something went wrong. Please try again.'
  );
};

export default function CustomersPage() {
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [roleSummary, setRoleSummary] = useState<CustomerRoleSummary | null>(null);
  const [roleSummaryLoading, setRoleSummaryLoading] = useState(true);
  const [roleSummaryError, setRoleSummaryError] = useState('');

  // Search & Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [gstinFilter, setGstinFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [stateFilter, setStateFilter] = useState('ALL');

  // Sorting
  const [sortColumn, setSortColumn] = useState<SortColumn>('name');
  const [sortDirection, setSortDirection] = useState<'ASC' | 'DESC'>('ASC');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [customersError, setCustomersError] = useState('');

  // Form State
  const [form, setForm] = useState<CustomerForm>({ ...EMPTY_FORM });
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ [key: string]: string }>({});
  const [touched, setTouched] = useState<{ [key: string]: boolean }>({});
  const [stateSearch, setStateSearch] = useState('');
  const [showStateDropdown, setShowStateDropdown] = useState(false);

  // Customer Profile State
  const [profileCustomer, setProfileCustomer] = useState<CustomerRecord | null>(null);
  const [customerLedger, setCustomerLedger] = useState<CustomerLedger | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileTab, setProfileTab] = useState<ProfileTab>('OVERVIEW');
  const [receivablesPage, setReceivablesPage] = useState(1);
  const receivablesPageSize = 10;

  // Ledger Date Filters
  const [ledgerStartDate, setLedgerStartDate] = useState('');
  const [ledgerEndDate, setLedgerEndDate] = useState('');

  // --------------------------------------------------
  // LOAD CUSTOMERS
  // --------------------------------------------------
  const loadCustomers = useCallback(async () => {
    setLoading(true);
    setCustomersError('');
    try {
      const res = await api.get('/customers');
      const result = res.data?.data;
      const data = Array.isArray(result) ? result : result?.customers;
      if (!Array.isArray(data)) {
        throw new Error('Customer response has an invalid structure.');
      }
      setCustomers(data);
    } catch (err) {
      setCustomersError(
        getApiErrorMessage(err, 'Customer records could not be loaded.'),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRoleSummary = useCallback(async () => {
    setRoleSummaryLoading(true);
    setRoleSummaryError('');
    try {
      const res = await api.get('/customers/role-summary');
      const data = res.data?.data?.data ?? res.data?.data;
      const fields: Array<keyof CustomerRoleSummary> = [
        'total_customers',
        'active_customers',
        'inactive_customers',
        'total_vendors',
        'both_roles',
      ];
      if (
        !data ||
        typeof data !== 'object' ||
        !fields.every(
          (field) =>
            (typeof data[field] === 'number' ||
              typeof data[field] === 'string') &&
            String(data[field]).trim() !== '' &&
            Number.isFinite(Number(data[field])),
        )
      ) {
        throw new Error('Customer and Vendor summary has an invalid structure.');
      }
      setRoleSummary({
        total_customers: Number(data.total_customers),
        active_customers: Number(data.active_customers),
        inactive_customers: Number(data.inactive_customers),
        total_vendors: Number(data.total_vendors),
        both_roles: Number(data.both_roles),
      });
    } catch (err) {
      setRoleSummary(null);
      setRoleSummaryError(
        getApiErrorMessage(err, 'Customer and Vendor counts could not be loaded.'),
      );
    } finally {
      setRoleSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      void loadCustomers();
      void loadRoleSummary();
    });
    return () => {
      active = false;
    };
  }, [loadCustomers, loadRoleSummary]);

  // --------------------------------------------------
  // FORM HELPERS & STRICT VALIDATION
  // --------------------------------------------------
  const validateForm = (currentForm = form) => {
    const errors: { [key: string]: string } = {};

    // 1. Customer Name (Mandatory)
    if (!currentForm.name || !currentForm.name.trim()) {
      errors.name = 'Please enter the customer name.';
    } else if (/[^\p{L}\p{M} ]/u.test(currentForm.name)) {
      errors.name = customerNameError;
    }

    // 2. Mobile Number (Mandatory, strictly 10 digits starting with 6-9, duplicate check)
    const cleanMobile = (currentForm.mobile || '').replace(/\D/g, '');
    if (!currentForm.mobile || !currentForm.mobile.trim()) {
      errors.mobile = 'Mobile Number is mandatory.';
    } else if (cleanMobile.length !== 10) {
      errors.mobile = `Mobile number must be exactly 10 digits (currently ${cleanMobile.length} digits).`;
    } else if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      errors.mobile = 'Mobile number must start with 6, 7, 8, or 9.';
    } else {
      const mobileDuplicate = customers.find((c) => {
        if (editingCustomer && c.id === editingCustomer.id) return false;
        const existingDigits = String(c.mobile || '').replace(/\D/g, '');
        return existingDigits === cleanMobile;
      });
      if (mobileDuplicate) {
        errors.mobile = `Mobile number "${cleanMobile}" already registered for customer "${mobileDuplicate.name}" (${mobileDuplicate.customer_code}).`;
      }
    }

    // 3. Email (Optional) — strict validation rules:
    //    • Must have exactly ONE @ symbol (not at start, not at end, not @@)
    //    • Must have at least one character before @  (local part: sowmi)
    //    • Must have a valid domain after @           (domain: gmail)
    //    • Must end with a dot + at least 2 letters  (extension: .com / .in / .co)
    //    Reject: @@, @gmail.com, sowmi@, sowmi@@gmail.com, sowmi@gmail, sowmi@.com
    if (currentForm.email && currentForm.email.trim()) {
      const cleanEmail = currentForm.email.trim();

      const atMatches = cleanEmail.match(/@/g);

      if (!atMatches || atMatches.length === 0) {
        // No @ at all
        errors.email = 'Email must contain exactly one @ symbol (e.g. sowmi@gmail.com).';
      } else if (atMatches.length > 1) {
        // Multiple @ symbols like sowmi@@gmail.com
        errors.email = 'Email cannot have more than one @ symbol. Remove extra @ (e.g. sowmi@gmail.com).';
      } else {
        // Exactly one @ — now check the parts
        const atIndex = cleanEmail.indexOf('@');
        const localPart = cleanEmail.slice(0, atIndex);       // "sowmi"
        const domainPart = cleanEmail.slice(atIndex + 1);     // "gmail.com"

        if (localPart.length === 0) {
          // Nothing before @  → @gmail.com
          errors.email = 'Email must have a name before @ (e.g. sowmi@gmail.com).';
        } else if (domainPart.length === 0) {
          // Nothing after @  → sowmi@
          errors.email = 'Email must have a domain after @ (e.g. sowmi@gmail.com).';
        } else if (!domainPart.includes('.')) {
          // No dot in domain → sowmi@gmail
          errors.email = 'Email domain must include a dot and extension (e.g. sowmi@gmail.com).';
        } else if (domainPart.startsWith('.')) {
          // Domain starts with dot → sowmi@.com
          errors.email = 'Email domain cannot start with a dot (e.g. sowmi@gmail.com).';
        } else {
          // Full format check: name@domain.ext
          const fullPattern = /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/;
          if (!fullPattern.test(cleanEmail)) {
            errors.email = 'Invalid email format. Use format: sowmi@gmail.com';
          }
        }
      }
    }

    // 4. GSTIN (Optional, exactly 15 characters and unique)
    if (currentForm.gstin && currentForm.gstin.trim()) {
      const cleanGstin = currentForm.gstin.trim().toUpperCase();

      if (cleanGstin.length !== 15) {
        errors.gstin = 'GSTIN must be exactly 15 characters.';
      } else if (!/^[A-Z0-9]{15}$/.test(cleanGstin)) {
        errors.gstin = 'GSTIN may contain only letters and numbers.';
      } else {
        const gstinDuplicate = customers.find((c) => {
          if (editingCustomer && c.id === editingCustomer.id) return false;
          return String(c.gstin || '').trim().toUpperCase() === cleanGstin;
        });
        if (gstinDuplicate) {
          errors.gstin = 'This GSTIN is already registered.';
        }
      }
    }

    // 5. Billing Address (Mandatory)
    if (!currentForm.address || !currentForm.address.trim()) {
      errors.address = 'Billing Address is mandatory.';
    }

    // 6. City (Mandatory)
    if (!currentForm.city || !currentForm.city.trim()) {
      errors.city = 'City is mandatory.';
    }

    // 7. State & State Code (Mandatory)
    if (!currentForm.state || !currentForm.stateCode) {
      errors.state = 'State and State Code are mandatory for GST compliance.';
    }

    // 8. Opening Balance (Non-negative)
    const opening = Number(currentForm.openingBalance);
    if (!Number.isFinite(opening) || opening < 0) {
      errors.openingBalance = 'Opening balance cannot be negative.';
    }

    return errors;
  };

  const updateForm = (field: CustomerFormField, value: string) => {
    let cleanVal = value;
    const hasInvalidNameCharacters =
      field === 'name' && /[^\p{L}\p{M} ]/u.test(value);
    const updated: CustomerForm = {
      ...form,
    };

    if (field === 'name') {
      cleanVal = value.replace(/[^\p{L}\p{M} ]/gu, '');
      updated[field] = cleanVal;
    } else if (field === 'mobile') {
      cleanVal = value.replace(/\D/g, '').slice(0, 10);
      updated[field] = cleanVal;
    } else if (field === 'gstin') {
      cleanVal = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
      updated[field] = cleanVal;

      // Auto-populate State & State Code from first 2 digits of GSTIN if not set or different
      if (cleanVal.length >= 2) {
        const prefix = cleanVal.slice(0, 2);
        const matched = INDIAN_STATES.find((s) => s.code === prefix);
        if (matched && (!form.stateCode || form.stateCode !== matched.code)) {
          updated.state = matched.name;
          updated.stateCode = matched.code;
          setStateSearch(matched.name);
        }
      }
    } else {
      updated[field] = cleanVal;
    }

    setForm(updated);
    setFormError('');

    if (hasInvalidNameCharacters) {
      setTouched((prev) => ({ ...prev, name: true }));
      setFieldErrors((prev) => ({ ...prev, name: customerNameError }));
    } else if (touched[field]) {
      const errs = validateForm(updated);
      setFieldErrors(errs);
    }
  };

  const handleBlur = (field: CustomerFormField) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const errs = validateForm(form);
    setFieldErrors(errs);
  };

  const handleStateSelect = (selectedState: { name: string; code: string }) => {
    const updated = {
      ...form,
      state: selectedState.name,
      stateCode: selectedState.code,
    };
    setForm(updated);
    setStateSearch(selectedState.name);
    setShowStateDropdown(false);
    setFormError('');

    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.state;
      return next;
    });
  };

  // Reset form with NO PREDEFINED STATE/CODE (starts empty as requested)
  const resetForm = () => {
    setForm({ ...EMPTY_FORM });
    setStateSearch('');
    setShowStateDropdown(false);
    setEditingCustomer(null);
    setFormError('');
    setFieldErrors({});
    setTouched({});
  };

  const openCreateModal = () => {
    resetForm();
    setShowCreateModal(true);
  };

  const openEditCustomer = (customer: CustomerRecord) => {
    setEditingCustomer(customer);
    const loaded: CustomerForm = {
      name: customer.name || '',
      businessName: customer.business_name || '',
      contactPerson: customer.contact_person || '',
      mobile: customer.mobile || '',
      email: customer.email || '',
      gstin: customer.gstin || '',
      address: customer.billing_address || '',
      city: customer.city || '',
      state: customer.state || '',
      stateCode: String(customer.state_code || ''),
      openingBalance: String(customer.opening_balance || '0'),
      status: customer.status || 'ACTIVE',
      businessRoles: customer.party?.vendor
        ? ['CUSTOMER', 'VENDOR']
        : ['CUSTOMER'],
    };
    setForm(loaded);
    setStateSearch(customer.state || '');
    setFormError('');
    setFieldErrors({});
    setTouched({});
    setShowCreateModal(true);
  };

  // --------------------------------------------------
  // QUICK CUSTOMER STATUS TOGGLE (ACTIVE <-> INACTIVE)
  // --------------------------------------------------
  const handleToggleStatus = async (customer: CustomerRecord) => {
    const newStatus = customer.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const actionText = newStatus === 'ACTIVE' ? 'activate' : 'deactivate';
    if (
      !confirm(
        `Are you sure you want to ${actionText} customer "${customer.name}" (${customer.customer_code})?`,
      )
    ) {
      return;
    }
    try {
      await api.put(`/customers/${customer.id}`, { status: newStatus });
      alert(`Customer "${customer.name}" status changed to ${newStatus} successfully!`);
      await loadCustomers();
      if (profileCustomer && profileCustomer.id === customer.id) {
        setProfileCustomer((prev) => prev ? { ...prev, status: newStatus } : prev);
      }
    } catch (err: unknown) {
      alert(getErrorMessage(err));
    }
  };

  // --------------------------------------------------
  // CREATE / UPDATE CUSTOMER
  // --------------------------------------------------
  const handleSubmitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();

    // Mark all touched to display inline errors beneath all invalid fields
    setTouched({
      name: true,
      mobile: true,
      email: true,
      gstin: true,
      address: true,
      city: true,
      state: true,
      openingBalance: true,
    });

    const errors = validateForm(form);
    setFieldErrors(errors);

    if (!form.businessRoles.length) {
      setFormError('Select at least one business role.');
      return;
    }

    const firstError = Object.values(errors)[0];
    if (firstError) {
      setFormError(firstError);
      return;
    }

    if (
      !form.businessRoles.includes('CUSTOMER') &&
      Number(form.openingBalance) !== 0
    ) {
      setFormError(
        'Opening balance applies to the Customer role. Set it to zero for a Vendor-only party.',
      );
      return;
    }

    setSubmitting(true);
    setFormError('');

    const payload: CustomerRequest = {
      name: form.name.trim(),
      business_name: form.businessName.trim() || undefined,
      contact_person: form.contactPerson.trim() || undefined,
      mobile: form.mobile.trim(),
      email: form.email.trim() || undefined,
      gstin: form.gstin.trim().toUpperCase() || undefined,
      billing_address: form.address.trim(),
      city: form.city.trim(),
      state: form.state,
      state_code: form.stateCode,
      status: form.status, // Transmits ACTIVE or INACTIVE
      business_roles: form.businessRoles,
    };

    try {
      if (payload.gstin) {
        const vendorResponse = await api.get('/vendors');
        const vendorResult =
          vendorResponse.data?.data?.data ?? vendorResponse.data?.data;
        if (!Array.isArray(vendorResult)) {
          throw new Error('Vendor response has an invalid structure.');
        }
        const duplicateVendor = (
          vendorResult as Array<{ gstin?: string; party_id?: string }>
        ).some(
          (vendor) =>
            String(vendor.gstin || '').trim().toUpperCase() === payload.gstin &&
            (!editingCustomer?.party_id ||
              vendor.party_id !== editingCustomer.party_id),
        );
        if (duplicateVendor) {
          setFieldErrors((previous) => ({
            ...previous,
            gstin: 'This GSTIN is already registered.',
          }));
          setFormError('This GSTIN is already registered.');
          return;
        }
      }

      if (editingCustomer) {
        await api.put(`/customers/${editingCustomer.id}`, payload);
        alert('Customer updated successfully!');
      } else if (form.businessRoles.includes('CUSTOMER')) {
        payload.opening_balance = Number(form.openingBalance) || 0;
        await api.post('/customers', payload);
        alert('Customer created successfully!');
      } else {
        await api.post('/vendors', {
          name: payload.name,
          business_name: payload.business_name,
          contact_person: payload.contact_person,
          mobile: payload.mobile,
          email: payload.email,
          gstin: payload.gstin,
          address: payload.billing_address,
          city: payload.city,
          state: payload.state,
          state_code: payload.state_code,
          status: payload.status,
          business_roles: payload.business_roles,
        });
        alert('Vendor created successfully!');
      }

      setShowCreateModal(false);
      resetForm();
      await Promise.all([loadCustomers(), loadRoleSummary()]);
    } catch (err: unknown) {
      const msg = getErrorMessage(err);
      setFormError(msg);
      if (msg.toLowerCase().includes('mobile')) {
        setFieldErrors((prev) => ({ ...prev, mobile: msg }));
        setTouched((prev) => ({ ...prev, mobile: true }));
      }
      if (msg.toLowerCase().includes('gstin')) {
        setFieldErrors((prev) => ({ ...prev, gstin: msg }));
        setTouched((prev) => ({ ...prev, gstin: true }));
      }
    } finally {
      setSubmitting(false);
    }
  };

  // --------------------------------------------------
  // CUSTOMER PROFILE & LEDGER
  // --------------------------------------------------
  const openCustomerProfile = async (customer: CustomerRecord) => {
    setProfileCustomer(customer);
    setCustomerLedger(null);
    setProfileTab('OVERVIEW');
    setReceivablesPage(1);
    setProfileError('');
    setLedgerLoading(true);
    setLedgerStartDate('');
    setLedgerEndDate('');

    try {
      const res = await api.get(`/customers/${customer.id}/ledger`);
      const data = res.data?.data;
      if (
        !data ||
        typeof data !== 'object' ||
        !data.summary ||
        typeof data.summary !== 'object' ||
        !data.ageing ||
        typeof data.ageing !== 'object' ||
        !Array.isArray(data.invoices) ||
        !Array.isArray(data.payments) ||
        !Array.isArray(data.credit_notes) ||
        !Array.isArray(data.ledger)
      ) {
        throw new Error('Customer ledger response has an invalid structure.');
      }
      setCustomerLedger(data);
    } catch (err: unknown) {
      console.error('Customer ledger error:', err);
      setProfileError(getErrorMessage(err));
    } finally {
      setLedgerLoading(false);
    }
  };

  const closeCustomerProfile = () => {
    setProfileCustomer(null);
    setCustomerLedger(null);
    setProfileError('');
  };

  // --------------------------------------------------
  // FILTERING, SORTING & PAGINATION
  // --------------------------------------------------
  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      const q = searchTerm.trim().toLowerCase();
      const matchesSearch =
        !q ||
        c.name?.toLowerCase().includes(q) ||
        c.customer_code?.toLowerCase().includes(q) ||
        c.business_name?.toLowerCase().includes(q) ||
        c.contact_person?.toLowerCase().includes(q) ||
        c.mobile?.includes(q) ||
        c.gstin?.toLowerCase().includes(q) ||
        c.city?.toLowerCase().includes(q);

      const hasGSTIN = Boolean(c.gstin?.trim());
      const matchesGSTIN =
        gstinFilter === 'ALL'
          ? true
          : gstinFilter === 'B2B'
            ? hasGSTIN
            : !hasGSTIN;

      const matchesStatus =
        statusFilter === 'ALL'
          ? true
          : String(c.status || 'ACTIVE').toUpperCase() === statusFilter.toUpperCase();

      const matchesState =
        stateFilter === 'ALL'
          ? true
          : String(c.state || '').toLowerCase() === stateFilter.toLowerCase();

      return matchesSearch && matchesGSTIN && matchesStatus && matchesState;
    });
  }, [customers, searchTerm, gstinFilter, statusFilter, stateFilter]);

  const sortedCustomers = useMemo(() => {
    return [...filteredCustomers].sort((a, b) => {
      let valA: string | number | null | undefined = a[sortColumn];
      let valB: string | number | null | undefined = b[sortColumn];

      if (
        ['opening_balance', 'total_invoiced', 'total_received', 'outstanding_balance'].includes(
          sortColumn,
        )
      ) {
        valA = Number(valA || 0);
        valB = Number(valB || 0);
      } else if (sortColumn === 'created_at') {
        valA = new Date(valA || 0).getTime();
        valB = new Date(valB || 0).getTime();
      } else {
        valA = String(valA || '').toLowerCase();
        valB = String(valB || '').toLowerCase();
      }

      if (valA < valB) return sortDirection === 'ASC' ? -1 : 1;
      if (valA > valB) return sortDirection === 'ASC' ? 1 : -1;
      return 0;
    });
  }, [filteredCustomers, sortColumn, sortDirection]);

  const totalPages = Math.max(1, Math.ceil(sortedCustomers.length / pageSize));
  const paginatedCustomers = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedCustomers.slice(start, start + pageSize);
  }, [sortedCustomers, currentPage, pageSize]);

  const handleSort = (col: SortColumn) => {
    if (sortColumn === col) {
      setSortDirection((prev) => (prev === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortColumn(col);
      setSortDirection('ASC');
    }
  };

  // --------------------------------------------------
  // EXPORT TO CSV / EXCEL
  // --------------------------------------------------
  const exportToCSV = () => {
    if (filteredCustomers.length === 0) {
      alert('No customer records to export.');
      return;
    }

    const headers = [
      'Customer ID',
      'Customer Name',
      'Business Name',
      'Mobile Number',
      'Email',
      'GSTIN',
      'State',
      'Opening Balance (INR)',
      'Total Invoiced (INR)',
      'Total Received (INR)',
      'Outstanding Balance (INR)',
      'Customer Status',
      'Created Date',
    ];

    const rows = filteredCustomers.map((c) => {
      const createdDate = formatDate(c.created_at);

      return [
        `="${c.customer_code || c.id}"`,
        `"${c.name?.replace(/"/g, '""') || ''}"`,
        `"${c.business_name?.replace(/"/g, '""') || ''}"`,
        c.mobile ? `="${c.mobile}"` : '""',
        `"${c.email?.replace(/"/g, '""') || ''}"`,
        c.gstin ? `="${c.gstin}"` : '""',
        `"${c.state || ''} (${c.state_code || ''})"`,
        Number(c.opening_balance || 0).toFixed(2),
        Number(c.total_invoiced || 0).toFixed(2),
        Number(c.total_received || 0).toFixed(2),
        Number(c.outstanding_balance || 0).toFixed(2),
        `"${c.status || 'ACTIVE'}"`,
        `="${createdDate}"`,
      ];
    });

    const csvContent =
      '\uFEFF' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute(
      'download',
      `DUROZEN_CUSTOMERS_${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // --------------------------------------------------
  // SUMMARY KPI TOTALS
  // --------------------------------------------------
  const totalInvoicedAll = customers.reduce(
    (sum, c) => sum + Number(c.total_invoiced || 0),
    0,
  );

  const totalOutstandingAll = customers.reduce(
    (sum, c) => sum + Number(c.outstanding_balance || 0),
    0,
  );

  const ledger = customerLedger || {};
  const summary = ledger.summary || {};
  const ageing = ledger.ageing || {};

  const invoices = ledger.invoices || [];
  const payments = ledger.payments || [];
  const creditNotes = ledger.credit_notes || [];
  const ageingInvoices = ageing.invoices || [];
  const receivablesTotalPages = Math.max(1, Math.ceil(ageingInvoices.length / receivablesPageSize));
  const paginatedAgeingInvoices = ageingInvoices.slice(
    (receivablesPage - 1) * receivablesPageSize,
    receivablesPage * receivablesPageSize,
  );
  const rawLedgerRows = ledger.ledger || EMPTY_LEDGER_ROWS;

  // Filtered Ledger Rows by Date
  const filteredLedgerRows = useMemo(() => {
    return filterCustomerLedgerRows(
      rawLedgerRows,
      ledgerStartDate,
      ledgerEndDate,
    );
  }, [rawLedgerRows, ledgerStartDate, ledgerEndDate]);

  const uniqueStates = useMemo(() => {
    const set = new Set<string>();
    customers.forEach((c) => {
      if (c.state) set.add(c.state);
    });
    return Array.from(set).sort();
  }, [customers]);

  const tabs: {
    id: ProfileTab;
    label: string;
    icon: LucideIcon;
    count?: number;
  }[] = [
    { id: 'OVERVIEW', label: '1. Overview', icon: User },
    { id: 'INVOICES', label: '2. Invoices', icon: FileText, count: invoices.length },
    { id: 'AGEING', label: '3. Receivables Ageing', icon: Clock, count: ageingInvoices.length },
    { id: 'RECEIPTS', label: '4. Receipts', icon: Receipt, count: payments.length },
    { id: 'CREDIT_NOTES', label: '5. Credit Notes', icon: CreditCard, count: creditNotes.length },
    { id: 'OUTSTANDING', label: '6. Outstanding', icon: Wallet },
    { id: 'LEDGER', label: '7. Customer Ledger', icon: BookOpen, count: rawLedgerRows.length },
  ];

  return (
    <div className="customers-page flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="CLIENT DIRECTORY & FINANCIAL CONTROL"
          title="Customer Management"
          subtitle="Customer Profiles, GST Validation, Invoices, Receipts, Derived Ledger, and Receivables Ageing"
        />

        <div className="p-4 md:p-6 space-y-5 max-w-[1400px] mx-auto w-full">
          {/* SUMMARY CARDS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4">
            <div className="bg-white rounded-xl border border-[#e8edf3] p-4 shadow-xs">
              <div className="flex justify-between items-center">
                <span className="text-xs text-[#8993a5] font-semibold">Total Customers</span>
                <User className="h-4 w-4 text-[#367b80]" />
              </div>
              <div className="text-2xl font-bold text-[#173e48] mt-2">
                {roleSummaryLoading ? '...' : roleSummary?.total_customers ?? '—'}
              </div>
              <div className="text-[11px] text-[#8993a5] mt-1">Master customer entities</div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-4 shadow-xs">
              <div className="flex justify-between items-center">
                <span className="text-xs text-[#8993a5] font-semibold">Active Customers</span>
                <CheckCircle className="h-4 w-4 text-[#1b9e76]" />
              </div>
              <div className="text-2xl font-bold text-[#1b9e76] mt-2">
                {roleSummaryLoading ? '...' : roleSummary?.active_customers ?? '—'}
              </div>
              <div className="text-[11px] text-[#8993a5] mt-1">Operating customer records</div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-4 shadow-xs">
              <div className="flex justify-between items-center">
                <span className="text-xs text-[#8993a5] font-semibold">Inactive Customers</span>
                <AlertCircle className="h-4 w-4 text-[#d75a67]" />
              </div>
              <div className="text-2xl font-bold text-[#d75a67] mt-2">
                {roleSummaryLoading ? '...' : roleSummary?.inactive_customers ?? '—'}
              </div>
              <div className="text-[11px] text-[#8993a5] mt-1">Inactive customer records</div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-4 shadow-xs">
              <div className="flex justify-between items-center">
                <span className="text-xs text-[#8993a5] font-semibold">Total Invoiced</span>
                <FileText className="h-4 w-4 text-[#367b80]" />
              </div>
              <div className="text-xl font-bold text-[#173e48] mt-2">{money(totalInvoicedAll)}</div>
              <div className="text-[11px] text-[#8993a5] mt-1">Total posted sales invoices</div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-4 shadow-xs">
              <div className="flex justify-between items-center">
                <span className="text-xs text-[#8993a5] font-semibold">Outstanding Balance</span>
                <Wallet className="h-4 w-4 text-[#c18a2a]" />
              </div>
              <div className="text-xl font-bold text-[#c18a2a] mt-2">{money(totalOutstandingAll)}</div>
              <div className="text-[11px] text-[#8993a5] mt-1">Derived net receivables balance</div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] p-4 shadow-xs">
              <div className="flex justify-between items-center">
                <span className="text-xs text-[#8993a5] font-semibold">Customer &amp; Vendor</span>
                <User className="h-4 w-4 text-[#367b80]" />
              </div>
              <div className="mt-2 space-y-1 text-[11px]">
                <div className="flex justify-between text-[#758195]">
                  <span>Customers</span>
                  <span className="font-bold text-[#173e48]">
                    {roleSummaryLoading ? '...' : roleSummary?.total_customers ?? '—'}
                  </span>
                </div>
                <div className="flex justify-between text-[#758195]">
                  <span>Vendors</span>
                  <span className="font-bold text-[#173e48]">
                    {roleSummaryLoading ? '...' : roleSummary?.total_vendors ?? '—'}
                  </span>
                </div>
                <div className="flex justify-between text-[#758195]">
                  <span>Both Roles</span>
                  <span className="font-bold text-[#173e48]">
                    {roleSummaryLoading ? '...' : roleSummary?.both_roles ?? '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {roleSummaryError && (
            <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
              <p role="alert">{roleSummaryError}</p>
              <button
                type="button"
                onClick={() => void loadRoleSummary()}
                disabled={roleSummaryLoading}
                className="font-bold underline disabled:opacity-60"
              >
                Retry
              </button>
            </div>
          )}

          {/* CONTROLS BAR: SEARCH & FILTERS */}
          <div className="bg-white rounded-xl border border-[#e8edf3] p-4 shadow-xs space-y-3">
            <div className="flex flex-col lg:flex-row justify-between gap-3">
              <div className="grid grid-cols-1 flex-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                {/* Search */}
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#8993a5]" />
                  <input
                    type="text"
                    placeholder="Search name, ID, phone, GSTIN..."
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="w-full pl-9 pr-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                  />
                </div>

                {/* State Filter */}
                <select
                  value={stateFilter}
                  onChange={(e) => {
                    setStateFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-semibold text-[#17223a]"
                >
                  <option value="ALL">All States</option>
                  {uniqueStates.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>

                {/* Tax Treatment Filter */}
                <select
                  value={gstinFilter}
                  onChange={(e) => {
                    setGstinFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-semibold text-[#17223a]"
                >
                  <option value="ALL">All Tax Treatments</option>
                  <option value="B2B">Registered (GSTIN / B2B)</option>
                  <option value="B2C">Unregistered (B2C)</option>
                </select>

                {/* Customer Status Filter */}
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 bg-[#f6f8fb] rounded-lg border border-[#e8edf3] text-xs font-semibold text-[#17223a]"
                >
                  <option value="ALL">All Customer Statuses</option>
                  <option value="ACTIVE">Active Records</option>
                  <option value="INACTIVE">Inactive Records</option>
                </select>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                <button
                  onClick={exportToCSV}
                  title="Export Customer Directory to Excel/CSV"
                  className="px-3 py-2 rounded-lg bg-white border border-[#e8edf3] text-[#173e48] hover:bg-[#edf6f4] text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <Download className="h-4 w-4 text-[#367b80]" />
                  <span>Export CSV</span>
                </button>

                <button
                  onClick={openCreateModal}
                  className="px-4 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold hover:bg-[#214e58] flex items-center gap-1.5 shadow-xs transition-colors"
                >
                  <PlusCircle className="h-4 w-4 text-[#d5ad78]" />
                  <span>Add Customer</span>
                </button>
              </div>
            </div>
          </div>

          {customersError && (
            <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
              <p role="alert">{customersError}</p>
              <button
                type="button"
                onClick={() => void loadCustomers()}
                disabled={loading}
                className="font-bold underline disabled:opacity-60"
              >
                Retry
              </button>
            </div>
          )}

          {/* PHASE 3: CUSTOMER LIST DATA TABLE WITH ALL 13 REQUIRED COLUMNS */}
          <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-xs">
            <div className="flex flex-col justify-between gap-2 border-b border-[#e8edf3] bg-[#fcfdfe] px-4 py-3 sm:flex-row sm:items-center sm:px-5">
              <div>
                <h3 className="text-sm font-bold text-[#17223a]">Customer Directory</h3>
                <p className="text-[11px] text-[#8993a5] mt-0.5">
                  Showing {paginatedCustomers.length} of {filteredCustomers.length} customer records
                </p>
              </div>

              {/* Page Size Selector */}
              <div className="flex items-center gap-2 text-xs text-[#758195]">
                <span>Rows per page:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="px-2 py-1 rounded border border-[#e8edf3] bg-white text-xs font-semibold"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[1300px]">
                <thead className="bg-[#f6f8fb] text-[#8993a5] text-[10px] font-bold uppercase tracking-wider border-b border-[#e8edf3]">
                  <tr>
                    <th
                      className="py-3 px-3 cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('customer_code')}
                    >
                      <div className="flex items-center gap-1">
                        <span>Customer ID</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th
                      className="py-3 px-3 cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('name')}
                    >
                      <div className="flex items-center gap-1">
                        <span>Customer Name</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th
                      className="py-3 px-3 cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('business_name')}
                    >
                      <div className="flex items-center gap-1">
                        <span>Business Name</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th className="py-3 px-3">Mobile Number</th>
                    <th className="py-3 px-3">Email</th>
                    <th className="py-3 px-3">GSTIN</th>
                    <th
                      className="py-3 px-3 cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('state')}
                    >
                      <div className="flex items-center gap-1">
                        <span>State</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th
                      className="py-3 px-3 text-right cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('opening_balance')}
                    >
                      <div className="flex items-center justify-end gap-1">
                        <span>Opening Bal</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th
                      className="py-3 px-3 text-right cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('total_invoiced')}
                    >
                      <div className="flex items-center justify-end gap-1">
                        <span>Total Invoiced</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th
                      className="py-3 px-3 text-right cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('total_received')}
                    >
                      <div className="flex items-center justify-end gap-1">
                        <span>Total Received</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th
                      className="py-3 px-3 text-right cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('outstanding_balance')}
                    >
                      <div className="flex items-center justify-end gap-1">
                        <span>Outstanding</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th className="py-3 px-3 text-center">Customer Status</th>
                    <th
                      className="py-3 px-3 text-center cursor-pointer hover:bg-[#eef2f6]"
                      onClick={() => handleSort('created_at')}
                    >
                      <div className="flex items-center justify-center gap-1">
                        <span>Created Date</span>
                        <ArrowUpDown className="h-3 w-3" />
                      </div>
                    </th>
                    <th className="py-3 px-3 text-center">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#e8edf3]">
                  {paginatedCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="py-14 text-center text-[#8993a5]">
                        {loading
                          ? 'Loading customer directory...'
                          : customersError
                            ? 'Customer directory data is unavailable.'
                            : 'No customers found matching search criteria.'}
                      </td>
                    </tr>
                  ) : (
                    paginatedCustomers.map((c) => {
                      const active = String(c.status || 'ACTIVE').toUpperCase() === 'ACTIVE';

                      return (
                        <tr key={c.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          {/* 1. Customer ID */}
                          <td className="py-3 px-3 font-mono font-bold text-[#173e48]">
                            {c.customer_code || c.id}
                          </td>

                          {/* 2. Customer Name */}
                          <td className="py-3 px-3 font-bold text-[#17223a]">
                            {c.name}
                          </td>

                          {/* 3. Business Name */}
                          <td className="py-3 px-3 text-[#758195]">
                            {c.business_name || '-'}
                          </td>

                          {/* 4. Mobile Number */}
                          <td className="py-3 px-3 font-mono text-[#17223a]">
                            {c.mobile}
                          </td>

                          {/* 5. Email */}
                          <td className="py-3 px-3 text-[#758195]">
                            {c.email || '-'}
                          </td>

                          {/* 6. GSTIN */}
                          <td className="py-3 px-3">
                            {c.gstin ? (
                              <span className="font-mono font-bold text-[#173e48] bg-[#edf6f4] px-1.5 py-0.5 rounded border border-[#1b9e76]/20">
                                {c.gstin}
                              </span>
                            ) : (
                              <span className="text-[#8993a5]">B2C</span>
                            )}
                          </td>

                          {/* 7. State */}
                          <td className="py-3 px-3 text-[#17223a]">
                            {c.state} ({c.state_code})
                          </td>

                          {/* 8. Opening Balance */}
                          <td className="py-3 px-3 text-right font-medium text-[#758195]">
                            {money(c.opening_balance)}
                          </td>

                          {/* 9. Total Invoiced */}
                          <td className="py-3 px-3 text-right font-bold text-[#17223a]">
                            {money(c.total_invoiced)}
                          </td>

                          {/* 10. Total Received */}
                          <td className="py-3 px-3 text-right font-bold text-[#1b9e76]">
                            {money(c.total_received)}
                          </td>

                          {/* 11. Outstanding Balance */}
                          <td className="py-3 px-3 text-right font-bold text-[#c18a2a]">
                            {money(c.outstanding_balance)}
                          </td>

                          {/* 12. Customer Status */}
                          <td className="py-3 px-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                active ? 'bg-[#edf6f4] text-[#1b9e76]' : 'bg-[#fff0f0] text-[#d75a67]'
                              }`}
                            >
                              {c.status || 'ACTIVE'}
                            </span>
                          </td>

                          {/* 13. Created Date */}
                          <td className="py-3 px-3 text-center text-[#758195] text-[11px]">
                            {formatDate(c.created_at)}
                          </td>

                          {/* 14. Actions */}
                          <td className="py-3 px-3 text-center">
                            <button
                              onClick={() => openCustomerProfile(c)}
                              title="Open Customer Profile & Sessions"
                              className="px-3 py-1.5 rounded-lg bg-[#edf6f4] hover:bg-[#173e48] text-[#173e48] hover:text-white border border-[#a3e0ce] hover:border-[#173e48] text-xs font-semibold inline-flex items-center gap-1.5 transition-all shadow-2xs"
                            >
                              <Eye size={13} />
                              <span>View</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="px-5 py-3 border-t border-[#e8edf3] flex justify-between items-center bg-[#fcfdfe] text-xs">
                <span className="text-[#758195]">
                  Page {currentPage} of {totalPages}
                </span>

                <div className="flex items-center gap-1">
                  <button
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded border border-[#e8edf3] text-[#17223a] disabled:opacity-40 hover:bg-[#f6f8fb]"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>

                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                    .map((pageNum, idx, arr) => (
                      <React.Fragment key={pageNum}>
                        {idx > 0 && arr[idx - 1] !== pageNum - 1 && (
                          <span className="px-1 text-[#8993a5]">...</span>
                        )}
                        <button
                          onClick={() => setCurrentPage(pageNum)}
                          className={`px-2.5 py-1 rounded text-xs font-bold ${
                            currentPage === pageNum
                              ? 'bg-[#173e48] text-white'
                              : 'border border-[#e8edf3] text-[#17223a] hover:bg-[#f6f8fb]'
                          }`}
                        >
                          {pageNum}
                        </button>
                      </React.Fragment>
                    ))}

                  <button
                    disabled={currentPage === totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="p-1.5 rounded border border-[#e8edf3] text-[#17223a] disabled:opacity-40 hover:bg-[#f6f8fb]"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ==================================================
            PHASE 4: CUSTOMER PROFILE MODAL (7 SESSIONS AS PER SRS)
        ================================================== */}
        {profileCustomer && (
          <div className="customer-profile-print fixed inset-0 z-50 flex items-center justify-center bg-[#0a2025]/60 p-2 backdrop-blur-xs sm:p-5">
            <div className="max-h-[94vh] w-full max-w-6xl space-y-4 overflow-y-auto rounded-xl border border-[#e8edf3] bg-white p-3 shadow-2xl sm:space-y-6 sm:p-6">
              {/* Top Modal Controls Bar - matching Invoices design */}
              <div className="no-print flex flex-col gap-2 border-b border-[#e8edf3] pb-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-1">
                  {tabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = profileTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setProfileTab(tab.id)}
                        className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors ${
                          active
                            ? 'bg-[#173e48] text-white shadow-xs'
                            : 'bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{tab.label}</span>
                        {tab.count !== undefined && (
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${active ? 'bg-white/20' : 'bg-[#e8edf3]'}`}>
                            {tab.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <button
                    onClick={() => {
                      closeCustomerProfile();
                      openEditCustomer(profileCustomer);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#fff4df] hover:bg-[#ffecc7] text-[#c18a2a] border border-[#d49422]/20 text-xs font-bold flex items-center gap-1 shadow-2xs"
                  >
                    <Pencil size={13} />
                    <span>Edit Profile</span>
                  </button>
                  <button
                    onClick={closeCustomerProfile}
                    className="p-1.5 rounded-lg hover:bg-[#f6f8fb] text-[#758195] hover:text-[#17223a]"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Profile Header Summary */}
              <div className="p-4 bg-[#f6f8fb] rounded-xl border border-[#e8edf3]">
                <div className="flex justify-between items-start gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#173e48] bg-white px-2 py-0.5 rounded text-xs border border-[#173e48]/20">
                        {profileCustomer.customer_code || profileCustomer.id}
                      </span>
                      <span className="text-xs text-[#758195]">
                        {profileCustomer.state} ({profileCustomer.state_code})
                      </span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                        profileCustomer.status === 'ACTIVE' ? 'bg-[#edf6f4] text-[#1b9e76]' : 'bg-[#fff0f0] text-[#d75a67]'
                      }`}>
                        {profileCustomer.status || 'ACTIVE'}
                      </span>
                      <button
                        onClick={() => handleToggleStatus(profileCustomer)}
                        className={`no-print text-[11px] font-bold px-2.5 py-0.5 rounded border transition-colors ${
                          profileCustomer.status === 'ACTIVE'
                            ? 'border-[#f5c6cb] text-[#d75a67] hover:bg-[#feecef]'
                            : 'border-[#a3e0ce] text-[#1b9e76] hover:bg-[#edf6f4]'
                        }`}
                      >
                        {profileCustomer.status === 'ACTIVE' ? 'Set as INACTIVE' : 'Set as ACTIVE'}
                      </button>
                    </div>

                    <h2 className="text-xl font-bold text-[#17223a] mt-2">{profileCustomer.name}</h2>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#758195] mt-1.5">
                      {profileCustomer.business_name && (
                        <span className="flex items-center gap-1">
                          <Building className="h-3.5 w-3.5 text-[#8993a5]" />
                          {profileCustomer.business_name}
                        </span>
                      )}
                      <span className="flex items-center gap-1 font-mono">
                        <Phone className="h-3.5 w-3.5 text-[#8993a5]" />
                        {profileCustomer.mobile}
                      </span>
                      {profileCustomer.email && (
                        <span className="flex items-center gap-1">
                          <Mail className="h-3.5 w-3.5 text-[#8993a5]" />
                          {profileCustomer.email}
                        </span>
                      )}
                      {profileCustomer.gstin && (
                        <span className="font-mono text-[#173e48] font-bold">
                          GSTIN: {profileCustomer.gstin}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Profile Body */}
              {ledgerLoading ? (
                <div className="py-20 text-center text-xs text-[#758195]">
                  <RefreshCw className="h-6 w-6 mx-auto mb-3 animate-spin text-[#367b80]" />
                  Loading customer financial records & ledger...
                </div>
              ) : profileError ? (
                <div className="p-8 text-center">
                  <AlertCircle className="h-8 w-8 text-[#d75a67] mx-auto mb-3" />
                  <p className="text-sm font-semibold text-[#17223a]">Unable to load customer ledger</p>
                  <p className="text-xs text-[#758195] mt-1">{profileError}</p>
                </div>
              ) : (
                <div className="space-y-5">
                  {/* Financial KPI Banner */}
                  <div className="customer-financial-kpis grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 bg-[#173e48] text-white rounded-xl border border-[#42636b] overflow-hidden">
                    <div className="p-3.5 border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Opening Balance</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {money(summary.opening_balance)}
                      </strong>
                    </div>
                    <div className="p-3.5 border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Total Invoiced</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {money(summary.total_invoiced)}
                      </strong>
                    </div>
                    <div className="p-3.5 border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Total Receipts</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {money(summary.total_paid)}
                      </strong>
                    </div>
                    <div className="p-3.5">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Net Outstanding</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {money(summary.outstanding_balance)}
                      </strong>
                    </div>
                    <div className="p-3.5 border-t sm:border-t-0 sm:border-r border-[#42636b]">
                      <span className="text-[10px] text-[#bfd1d1] uppercase font-bold block">Unadjusted Customer Advance</span>
                      <strong className="text-lg font-bold text-white block mt-0.5">
                        {money(summary.unallocated_advances)}
                      </strong>
                    </div>
                  </div>

                  {/* TAB 1: OVERVIEW */}
                  {profileTab === 'OVERVIEW' && (
                    <div className="space-y-4">
                      <h3 className="text-sm font-bold text-[#17223a]">Customer Financial Overview</h3>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <InfoCard title="Total Invoices" value={invoices.length} icon={<FileText className="h-4 w-4" />} />
                        <InfoCard title="Payment Receipts" value={payments.length} icon={<Receipt className="h-4 w-4" />} />
                        <InfoCard title="Credit Notes" value={creditNotes.length} icon={<CreditCard className="h-4 w-4" />} />
                        <InfoCard title="Ledger Entries" value={rawLedgerRows.length} icon={<BookOpen className="h-4 w-4" />} />
                      </div>

                      {/* Unallocated Advances & Last Transaction Info Strip */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="bg-[#edf6f4] border border-[#d2e4e1] rounded-xl p-4">
                          <span className="text-[10px] uppercase font-bold text-[#173e48] block">
                            Unallocated Customer Advances
                          </span>
                          <div className="text-xl font-bold text-[#1b9e76] mt-1">
                            {money(summary.unallocated_advances)}
                          </div>
                          <p className="text-[11px] text-[#758195] mt-1">
                            Held as advance customer liability; not recognized as revenue until allocated to an invoice.
                          </p>
                        </div>

                        <div className="bg-[#f6f8fb] border border-[#e8edf3] rounded-xl p-4">
                          <span className="text-[10px] uppercase font-bold text-[#758195] block">
                            Last Transaction Date
                          </span>
                          <div className="text-xl font-bold text-[#17223a] mt-1">
                            {summary.last_transaction_date ? formatDate(summary.last_transaction_date) : 'No transactions'}
                          </div>
                          <p className="text-[11px] text-[#758195] mt-1">
                            Latest posting date across invoices, receipts, and credit notes.
                          </p>
                        </div>
                      </div>

                      {/* Customer Entity Information Card */}
                      <div className="bg-[#f6f8fb] border border-[#e8edf3] rounded-xl p-4">
                        <h4 className="font-bold text-xs text-[#17223a] mb-3">Customer Entity Master Data</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                          <Detail label="Customer Name" value={profileCustomer.name} />
                          <Detail label="Business Name" value={profileCustomer.business_name} />
                          <Detail label="Contact Person" value={profileCustomer.contact_person} />
                          <Detail label="Mobile Number" value={profileCustomer.mobile} />
                          <Detail label="Email" value={profileCustomer.email} />
                          <Detail label="GSTIN" value={profileCustomer.gstin} />
                          <Detail label="Billing Address" value={profileCustomer.billing_address} />
                          <Detail label="City" value={profileCustomer.city} />
                          <Detail label="State & Code" value={`${profileCustomer.state} (${profileCustomer.state_code})`} />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 2: INVOICES */}
                  {profileTab === 'INVOICES' && (
                    <TransactionTable
                      title="Customer Sales Invoices"
                      columns={[
                        'Invoice #',
                        'Invoice Date',
                        'Due Date',
                        'Taxable Amount',
                        'GST Amount',
                        'Invoice Total',
                        'Amount Received',
                        'Remaining Amount',
                        'Status',
                      ]}
                      rows={invoices.map((inv) => [
                        inv.invoice_number || '-',
                        formatDate(inv.invoice_date),
                        formatDate(inv.due_date),
                        money(inv.taxable_amount),
                        money(inv.gst_amount),
                        money(inv.total_amount),
                        money(inv.amount_received),
                        money(inv.remaining_amount),
                        inv.status || '-',
                      ])}
                      empty="No sales invoices found for this customer."
                    />
                  )}

                  {/* TAB 3: RECEIPTS */}
                  {profileTab === 'RECEIPTS' && (
                    <TransactionTable
                      title="Payment Receipts & Allocations"
                      columns={[
                        'Receipt #',
                        'Payment Date',
                        'Payment Mode',
                        'Receiving Account',
                        'Reference #',
                        'Payment Amount',
                        'Allocated Amount',
                        'Unallocated Amount',
                        'Status',
                      ]}
                      rows={payments.map((p) => [
                        p.receipt_number || '-',
                        formatDate(p.payment_date),
                        p.payment_mode || '-',
                        p.receiving_account_name || '-',
                        p.reference_number || '-',
                        money(p.amount),
                        money(p.allocated_amount),
                        money(p.unallocated_amount),
                        p.status || '-',
                      ])}
                      empty="No payment receipts found for this customer."
                    />
                  )}

                  {/* TAB 4: CREDIT NOTES */}
                  {profileTab === 'CREDIT_NOTES' && (
                    <TransactionTable
                      title="Customer Credit Notes"
                      columns={[
                        'Credit Note #',
                        'Date',
                        'Original Invoice Ref',
                        'Reason',
                        'Taxable Amount',
                        'GST Amount',
                        'Total Credit Amount',
                        'Status',
                      ]}
                      rows={creditNotes.map((cn) => [
                        cn.credit_note_number || '-',
                        formatDate(cn.credit_note_date),
                        cn.original_invoice_number || '-',
                        cn.reason || '-',
                        money(cn.taxable_amount),
                        money(cn.gst_amount),
                        money(cn.total_credit_amount),
                        cn.status || '-',
                      ])}
                      empty="No credit notes found for this customer."
                    />
                  )}

                  {/* TAB 5: OUTSTANDING */}
                  {profileTab === 'OUTSTANDING' && (
                    <div className="space-y-4">
                      <div className="bg-[#173e48] rounded-xl p-5 text-white">
                        <span className="text-[10px] uppercase font-bold text-[#bfd1d1]">
                          Outstanding Balance Calculation
                        </span>
                        <h2 className="text-2xl font-bold mt-1 text-[#ffd08a]">
                          {money(summary.outstanding_balance)}
                        </h2>
                        <p className="text-xs text-[#bfd1d1] mt-2">
                          Outstanding Balance = Posted Invoices ({money(summary.total_invoiced)}) − Allocated Receipts ({money(summary.total_allocated_payments)}) − Applicable Credit Notes ({money(summary.total_credit_notes)}) + Opening Balance ({money(summary.opening_balance)})
                        </p>
                      </div>

                      <TransactionTable
                        title="Unpaid & Partially Paid Invoices"
                        columns={[
                          'Invoice #',
                          'Invoice Date',
                          'Due Date',
                          'Invoice Total',
                          'Amount Received',
                          'Balance Due',
                          'Status',
                        ]}
                        rows={invoices
                          .filter((inv) => Number(inv.remaining_amount || inv.balance_due || 0) > 0)
                          .map((inv) => [
                            inv.invoice_number || '-',
                            formatDate(inv.invoice_date),
                            formatDate(inv.due_date),
                            money(inv.total_amount),
                            money(inv.amount_received),
                            money(inv.remaining_amount),
                            inv.status || '-',
                          ])}
                        empty="All posted invoices are fully settled."
                      />
                    </div>
                  )}

                  {/* TAB 6: CUSTOMER LEDGER */}
                  {profileTab === 'LEDGER' && (
                    <div className="space-y-3">
                      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-[#17223a]">Customer Ledger Statement</h3>
                          <p className="text-[11px] text-[#8993a5]">
                            Chronological transactions with running balance. A negative balance represents customer advances, shown separately from outstanding receivables.
                          </p>
                        </div>

                        {/* Date Filters */}
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <div className="flex items-center gap-1 bg-[#f6f8fb] px-2 py-1 rounded border border-[#e8edf3]">
                            <Calendar className="h-3.5 w-3.5 text-[#8993a5]" />
                            <input
                              type="date"
                              value={ledgerStartDate}
                              onChange={(e) => setLedgerStartDate(e.target.value)}
                              className="bg-transparent text-xs text-[#17223a] focus:outline-none"
                            />
                            <span>to</span>
                            <input
                              type="date"
                              value={ledgerEndDate}
                              onChange={(e) => setLedgerEndDate(e.target.value)}
                              className="bg-transparent text-xs text-[#17223a] focus:outline-none"
                            />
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
                            {filteredLedgerRows.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="py-8 text-center text-[#8993a5]">
                                  No ledger entries match the selected filters.
                                </td>
                              </tr>
                            ) : (
                              filteredLedgerRows.map((row, idx) => (
                                <tr key={idx} className="hover:bg-[#edf6f4]/40">
                                  <td className="p-3 text-center text-[#758195] font-mono whitespace-nowrap text-xs">{formatDate(row.date)}</td>
                                  <td className="p-3 text-center whitespace-nowrap">
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                        row.type === 'INVOICE'
                                          ? 'bg-[#e9f1ff] text-[#2769d7]'
                                          : row.type === 'CREDIT_NOTE'
                                            ? 'bg-[#fff4e5] text-[#c18a2a]'
                                            : row.type === 'CUSTOMER_ADVANCE'
                                              ? 'bg-[#fff4e5] text-[#c18a2a]'
                                              : 'bg-[#edf6f4] text-[#1b9e76]'
                                      }`}
                                    >
                                      {row.type === 'CUSTOMER_ADVANCE' ? 'CUSTOMER ADVANCE' : row.type}
                                    </span>
                                  </td>
                                  <td className="p-3 font-mono font-bold text-[#173e48]">{row.ref_number}</td>
                                  <td className="p-3 text-[#17223a]">{row.description}</td>
                                  <td className="p-3 text-right font-medium text-[#17223a]">
                                    {Number(row.debit) > 0 ? money(row.debit) : '-'}
                                  </td>
                                  <td className="p-3 text-right font-medium text-[#1b9e76]">
                                    {Number(row.credit) > 0 ? money(row.credit) : '-'}
                                  </td>
                                  <td className="p-3 text-right font-bold text-[#173e48]">
                                    {formatCustomerLedgerBalance(row.running_balance)}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB 3: RECEIVABLES AGEING */}
                  {profileTab === 'AGEING' && (
                    <div className="space-y-4">
                      <div>
                        <h3 className="text-sm font-bold text-[#17223a]">Receivables Ageing Analysis</h3>
                        <p className="text-[11px] text-[#8993a5]">
                          Outstanding balances categorized by statutory due-date ageing buckets
                        </p>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        <AgeingCard title="Current (Not Due)" value={ageing.current} color="text-[#173e48]" />
                        <AgeingCard title="1–30 Days Overdue" value={ageing.days1_30} color="text-[#1b9e76]" />
                        <AgeingCard title="31–60 Days Overdue" value={ageing.days31_60} color="text-[#c18a2a]" />
                        <AgeingCard title="61–90 Days Overdue" value={ageing.days61_90} color="text-[#d49422]" />
                        <AgeingCard title="Above 90 Days Overdue" value={ageing.above90} color="text-[#d75a67]" />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 text-[#758195]">
                          <span>
                            Showing {ageingInvoices.length === 0 ? 0 : (receivablesPage - 1) * receivablesPageSize + 1}
                            {'–'}
                            {Math.min(receivablesPage * receivablesPageSize, ageingInvoices.length)} of {ageingInvoices.length}
                          </span>
                        </div>
                      </div>

                      {/* Invoice-wise Ageing Table */}
                      <TransactionTable
                        title="Invoice-wise Overdue Analysis"
                        columns={[
                          'Invoice #',
                          'Invoice Date',
                          'Due Date',
                          'Days Overdue',
                          'Invoice Total',
                          'Balance Due',
                          'Ageing Category',
                        ]}
                        rows={paginatedAgeingInvoices.map((inv) => [
                          inv.invoice_number,
                          formatDate(inv.invoice_date),
                          formatDate(inv.due_date),
                          Number(inv.days_overdue) > 0 ? `${inv.days_overdue} days` : 'Current',
                          money(inv.total_amount),
                          money(inv.balance_due),
                          inv.bucket?.replace(/_/g, ' ') || 'CURRENT',
                        ])}
                        empty="No overdue invoices for this customer."
                      />
                      <div className="flex justify-end gap-2 border-t border-[#e8edf3] pt-3 text-xs">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={receivablesPage === 1}
                            onClick={() => setReceivablesPage((page) => Math.max(1, page - 1))}
                            className="rounded border border-[#e8edf3] px-2.5 py-1 font-semibold text-[#17223a] hover:bg-[#f6f8fb] disabled:opacity-40"
                          >
                            Previous
                          </button>
                          <span className="text-[#758195]">
                            Page {receivablesPage} of {receivablesTotalPages}
                          </span>
                          <button
                            type="button"
                            disabled={receivablesPage === receivablesTotalPages}
                            onClick={() =>
                              setReceivablesPage((page) => Math.min(receivablesTotalPages, page + 1))
                            }
                            className="rounded border border-[#e8edf3] px-2.5 py-1 font-semibold text-[#17223a] hover:bg-[#f6f8fb] disabled:opacity-40"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================================================
            PHASE 2: CUSTOMER CREATE / EDIT MODAL
        ================================================== */}
        {showCreateModal && (
          <div className="fixed inset-0 z-[60] bg-[#0a2025]/60 backdrop-blur-xs flex items-center justify-center p-3">
            <div className="bg-white rounded-xl max-w-2xl w-full max-h-[94vh] overflow-y-auto shadow-2xl border border-[#e8edf3]">
              <div className="p-5 border-b border-[#e8edf3] flex justify-between items-center">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                    Customer Master
                  </span>
                  <h3 className="text-base font-bold text-[#17223a] mt-0.5">
                    {editingCustomer ? 'Edit Customer Entity' : 'Add New Customer'}
                  </h3>
                </div>

                <button
                  onClick={() => {
                    setShowCreateModal(false);
                    resetForm();
                  }}
                  className="p-1.5 rounded-lg hover:bg-[#f6f8fb] text-[#758195]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleSubmitCustomer} className="p-5 space-y-4 text-xs">
                {/* 1. Customer ID (Auto-generated unique, read-only) */}
                <div className="p-3 rounded-lg bg-[#edf6f4] border border-[#dfe5e4] flex justify-between items-center">
                  <span className="font-bold text-[#173e48]">
                    {form.businessRoles.includes('CUSTOMER') ? 'Customer ID:' : 'Vendor ID:'}
                  </span>
                  <span className="font-mono font-bold text-[#173e48]">
                    {editingCustomer
                      ? editingCustomer.customer_code || editingCustomer.id
                      : form.businessRoles.includes('CUSTOMER')
                        ? 'Auto-generated by system (e.g. CUST-0001)'
                        : 'Auto-generated by system (e.g. VEN-00001)'}
                  </span>
                </div>

                <fieldset className="rounded-lg border border-[#d5e0dd] p-3">
                  <legend className="px-1 text-xs font-bold text-[#17223a]">
                    Business Role <span className="text-[#d75a67]">*</span>
                  </legend>
                  <div className="flex flex-wrap gap-5">
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#17223a]">
                      <input
                        type="checkbox"
                        checked={form.businessRoles.includes('CUSTOMER')}
                        disabled={Boolean(editingCustomer)}
                        onChange={(event) => {
                          const businessRoles: CustomerForm['businessRoles'] =
                            event.target.checked
                              ? form.businessRoles.includes('VENDOR')
                                ? ['CUSTOMER', 'VENDOR']
                                : ['CUSTOMER']
                              : form.businessRoles.filter(
                                  (role) => role !== 'CUSTOMER',
                                );
                          setForm((current) => ({ ...current, businessRoles }));
                        }}
                        className="h-4 w-4 accent-[#367b80]"
                      />
                      Customer
                    </label>
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#17223a]">
                      <input
                        type="checkbox"
                        checked={form.businessRoles.includes('VENDOR')}
                        disabled={Boolean(editingCustomer?.party?.vendor)}
                        onChange={(event) => {
                          const businessRoles: CustomerForm['businessRoles'] =
                            event.target.checked
                              ? form.businessRoles.includes('CUSTOMER')
                                ? ['CUSTOMER', 'VENDOR']
                                : ['VENDOR']
                              : form.businessRoles.filter(
                                  (role) => role !== 'VENDOR',
                                );
                          setForm((current) => ({
                            ...current,
                            businessRoles,
                          }));
                        }}
                        className="h-4 w-4 accent-[#367b80]"
                      />
                      Vendor
                    </label>
                  </div>
                  <p className="mt-2 text-[10px] text-[#758195]">
                    Select Customer, Vendor, or both roles for this party.
                  </p>
                </fieldset>

                {/* 2. Customer Name (Mandatory) */}
                <div>
                  <label className={labelClass}>
                    Customer Name <span className="text-[#d75a67]">*</span>
                  </label>
                  <input
                    maxLength={255}
                    value={form.name}
                    onBlur={() => handleBlur('name')}
                    onChange={(e) => updateForm('name', e.target.value)}
                    placeholder="Legal or trade name"
                    className={`${inputClass} ${
                      touched.name && fieldErrors.name
                        ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                        : ''
                    }`}
                  />
                  {touched.name && fieldErrors.name && (
                    <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                      <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                      {fieldErrors.name}
                    </p>
                  )}
                </div>

                {/* 3. Business Name / Contact Person (Optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>Business Name (Optional)</label>
                    <input
                      value={form.businessName}
                      onChange={(e) => updateForm('businessName', e.target.value)}
                      placeholder="e.g. Acme Tech Solutions"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Contact Person (Optional)</label>
                    <input
                      value={form.contactPerson}
                      onChange={(e) => updateForm('contactPerson', e.target.value)}
                      placeholder="e.g. Ramesh Kumar"
                      className={inputClass}
                    />
                  </div>
                </div>

                {/* 4. Mobile Number (Mandatory) & 5. Email (Optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>
                      Mobile Number (10 Digits) <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      type="tel"
                      maxLength={10}
                      value={form.mobile}
                      onBlur={() => handleBlur('mobile')}
                      onChange={(e) => updateForm('mobile', e.target.value)}
                      placeholder="e.g. 9876543210"
                      className={`${inputClass} font-mono ${
                        touched.mobile && fieldErrors.mobile
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : ''
                      }`}
                    />
                    {touched.mobile && fieldErrors.mobile ? (
                      <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                        {fieldErrors.mobile}
                      </p>
                    ) : (
                      <p className="text-[10px] text-[#8993a5] mt-1">
                        Strictly 10 digits starting with 6, 7, 8, or 9.
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelClass}>Email Address (Optional)</label>
                    <input
                      type="text"
                      autoComplete="email"
                      value={form.email}
                      onBlur={() => handleBlur('email')}
                      onChange={(e) => updateForm('email', e.target.value)}
                      placeholder="e.g. sowmi@gmail.com"
                      className={`${inputClass} ${
                        touched.email && fieldErrors.email
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : ''
                      }`}
                    />
                    {touched.email && fieldErrors.email ? (
                      <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                        {fieldErrors.email}
                      </p>
                    ) : (
                      <p className="text-[10px] text-[#8993a5] mt-1">
                        Format: name@domain.com — exactly one @ required.
                      </p>
                    
                    )}
                  </div>
                </div>

                {/* 6. GSTIN (Optional, exactly 15 characters and unique) */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className={labelClass}>GSTIN (15 Characters)</label>
                  </div>
                  <input
                    maxLength={15}
                    value={form.gstin}
                    onBlur={() => handleBlur('gstin')}
                    onChange={(e) => updateForm('gstin', e.target.value)}
                    placeholder="Enter 15-character GSTIN"
                    className={`${inputClass} font-mono uppercase ${
                      touched.gstin && fieldErrors.gstin
                        ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                        : ''
                    }`}
                  />

                  {touched.gstin && fieldErrors.gstin ? (
                    <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                      <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                      {fieldErrors.gstin}
                    </p>
                  ) : (
                    <p className="text-[10px] text-[#8993a5] mt-1">
                      GSTIN must be exactly 15 characters.
                    </p>
                  )}
                </div>

                {/* 7. Billing Address (Mandatory) & City (Mandatory) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className={labelClass}>
                      Billing Address <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      value={form.address}
                      onBlur={() => handleBlur('address')}
                      onChange={(e) => updateForm('address', e.target.value)}
                      placeholder="Street address, building, floor"
                      className={`${inputClass} ${
                        touched.address && fieldErrors.address
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : ''
                      }`}
                    />
                    {touched.address && fieldErrors.address && (
                      <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                        {fieldErrors.address}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelClass}>
                      City <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      value={form.city}
                      onBlur={() => handleBlur('city')}
                      onChange={(e) => updateForm('city', e.target.value)}
                      placeholder="e.g. Chennai"
                      className={`${inputClass} ${
                        touched.city && fieldErrors.city
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : ''
                      }`}
                    />
                    {touched.city && fieldErrors.city && (
                      <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                        {fieldErrors.city}
                      </p>
                    )}
                  </div>
                </div>

                {/* 8. State (Searchable) & 9. State Code (Auto-populated) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2 relative">
                    <label className={labelClass}>
                      Billing State <span className="text-[#d75a67]">*</span> (Searchable)
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={stateSearch}
                        onFocus={() => setShowStateDropdown(true)}
                        onBlur={() => {
                          if (stateSearch.trim()) {
                            const matched = findMatchingState(stateSearch);
                            if (matched) {
                              handleStateSelect(matched);
                            } else {
                              handleBlur('state');
                            }
                          } else {
                            handleBlur('state');
                          }
                          setTimeout(() => setShowStateDropdown(false), 250);
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          setStateSearch(val);
                          setShowStateDropdown(true);

                          const matched = findMatchingState(val);
                          if (matched) {
                            const updated = {
                              ...form,
                              state: matched.name,
                              stateCode: matched.code,
                            };
                            setForm(updated);
                            setFieldErrors((prev) => {
                              const next = { ...prev };
                              delete next.state;
                              return next;
                            });
                          } else {
                            setForm((prev) => ({ ...prev, state: '', stateCode: '' }));
                          }
                        }}
                        placeholder="Search state (e.g. Tamil Nadu or tamilnadu) or code (33)..."
                        className={`${inputClass} pr-8 ${
                          touched.state && fieldErrors.state
                            ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                            : ''
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowStateDropdown(!showStateDropdown)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#758195] hover:text-[#17223a] p-1"
                        tabIndex={-1}
                        title="Toggle states list"
                      >
                        <ChevronDown className="h-4 w-4" />
                      </button>
                    </div>
                    {touched.state && fieldErrors.state && (
                      <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                        {fieldErrors.state}
                      </p>
                    )}

                    {showStateDropdown && (
                      <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto bg-white rounded-lg border border-[#e8edf3] shadow-lg z-30">
                        {INDIAN_STATES.filter((s) => {
                          if (!stateSearch.trim()) return true;
                          const q = normalizeStateStr(stateSearch);
                          return (
                            normalizeStateStr(s.name).includes(q) ||
                            s.code.includes(stateSearch.trim())
                          );
                        }).map((s) => (
                          <div
                            key={s.code}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleStateSelect(s);
                            }}
                            className={`px-3 py-2 text-xs cursor-pointer flex justify-between items-center transition-colors ${
                              form.stateCode === s.code
                                ? 'bg-[#edf6f4] font-bold text-[#173e48]'
                                : 'hover:bg-[#f6f8fb] text-[#17223a]'
                            }`}
                          >
                            <span className="font-semibold">{s.name}</span>
                            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#f0f4f8] text-[#173e48] font-bold">
                              Code: {s.code}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <label className={labelClass}>
                      State Code <span className="text-[#d75a67]">*</span>
                    </label>
                    <input
                      readOnly
                      value={form.stateCode}
                      placeholder="Auto"
                      className={`${inputClass} bg-[#f6f8fb] font-mono font-bold text-[#173e48] ${
                        touched.state && fieldErrors.state
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : ''
                      }`}
                    />
                  </div>
                </div>

                {/* 10. Opening Balance (Non-negative, disabled when editing) */}
                {!editingCustomer && (
                  <div>
                    <label className={labelClass}>Opening Balance (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.openingBalance}
                      onBlur={() => handleBlur('openingBalance')}
                      onChange={(e) => updateForm('openingBalance', e.target.value)}
                      className={`${inputClass} font-mono ${
                        touched.openingBalance && fieldErrors.openingBalance
                          ? 'border-[#d75a67] bg-[#fff8f8] focus:ring-[#d75a67]'
                          : ''
                      }`}
                    />
                    {touched.openingBalance && fieldErrors.openingBalance ? (
                      <p className="text-[11px] text-[#d75a67] mt-1 font-semibold flex items-center gap-1">
                        <AlertCircle className="h-3.5 w-3.5 inline shrink-0" />
                        {fieldErrors.openingBalance}
                      </p>
                    ) : (
                      <p className="text-[10px] text-[#8993a5] mt-1">
                        Controlled balance. Must be non-negative.
                      </p>
                    )}
                  </div>
                )}

                {/* 11. Customer Status (ACTIVE <-> INACTIVE toggle) */}
                <div>
                  <label className={labelClass}>Customer Status</label>
                  <select
                    value={form.status || 'ACTIVE'}
                    onChange={(e) => updateForm('status', e.target.value)}
                    className={`${inputClass} font-semibold ${
                      form.status === 'ACTIVE' ? 'text-[#1b9e76]' : 'text-[#d75a67]'
                    }`}
                  >
                    <option value="ACTIVE">ACTIVE (Enabled for invoices and transactions)</option>
                    <option value="INACTIVE">INACTIVE (Temporarily deactivated / on hold)</option>
                  </select>
                  <p className="text-[10px] text-[#8993a5] mt-1">
                    Toggle to ACTIVE or INACTIVE to control invoicing and payment operations for this customer.
                  </p>
                </div>

                {/* Form Error Message */}
                {formError && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-[#fff0f0] border border-[#f4d0d0] text-[#c43d4c] text-xs">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                {/* Modal Buttons */}
                <div className="flex justify-end gap-2 pt-3 border-t border-[#e8edf3]">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setShowCreateModal(false);
                      resetForm();
                    }}
                    className="px-4 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] text-xs font-bold hover:bg-[#edf1f7]"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold hover:bg-[#214e58] flex items-center gap-2 disabled:opacity-50"
                  >
                    {submitting && <RefreshCw className="h-4 w-4 animate-spin" />}
                    <span>{submitting ? 'Saving...' : editingCustomer ? 'Update Customer' : 'Save Customer'}</span>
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
                @page { size: A4 portrait; margin: 6mm 8mm; }
                body { margin: 0 !important; padding: 0 !important; background: #fff !important; color: #111 !important; font-size: 8pt !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                body * { visibility: hidden !important; }
                .customer-profile-print,
                .customer-profile-print * { visibility: visible !important; }
                aside, header, nav, .no-print, button, input, select { display: none !important; }
                .customers-page > aside,
                .customers-page > main > :not(.customer-profile-print):not(style) { display: none !important; }
                .customers-page { display: block !important; min-height: 0 !important; background: #fff !important; }
                .customers-page > main { display: block !important; width: 100% !important; min-height: 0 !important; }
                .customer-profile-print { position: static !important; left: 0 !important; top: 0 !important; z-index: 999999 !important; display: block !important; width: 100% !important; max-width: 194mm !important; height: auto !important; overflow: visible !important; padding: 4mm 6mm !important; margin: 0 auto !important; background: #fff !important; backdrop-filter: none !important; box-sizing: border-box !important; border: 1px solid #d1d5db !important; border-radius: 4px !important; break-inside: avoid !important; page-break-inside: avoid !important; }
                .customer-profile-print > div { max-width: 100% !important; max-height: none !important; overflow: visible !important; width: 100% !important; height: auto !important; margin: 0 auto !important; border: 0 !important; box-shadow: none !important; box-sizing: border-box !important; }
                .customer-profile-print .overflow-y-auto,
                .customer-profile-print .overflow-x-auto { overflow: visible !important; max-height: none !important; }
                .customer-profile-print button,
                .customer-profile-print .no-print { display: none !important; }
                .customer-profile-print * { color: #111 !important; }
                .customer-profile-print .customer-financial-kpis { background: #173e48 !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                .customer-profile-print .customer-financial-kpis span { color: #fff !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                .customer-profile-print .customer-financial-kpis strong { color: #fff !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                .customer-profile-print { line-height: 1.15 !important; break-inside: avoid !important; page-break-inside: avoid !important; }
                .customer-profile-print h2 { font-size: 13pt !important; }
                .customer-profile-print h3 { font-size: 9.5pt !important; }
                .customer-profile-print p,
                .customer-profile-print span,
                .customer-profile-print div,
                .customer-profile-print th,
                .customer-profile-print td { font-size: 8pt !important; }
                .customer-profile-print table { width: 100% !important; border-collapse: collapse !important; table-layout: fixed !important; }
                .customer-profile-print th,
                .customer-profile-print td { padding: 2.5px 3.5px !important; }
                .customer-profile-print th,
                .customer-profile-print td { vertical-align: middle !important; word-break: break-word !important; }
                .customer-profile-print tr { break-inside: avoid !important; page-break-inside: avoid !important; }
              }
            `,
          }}
        />
      </main>
    </div>
  );
}

// Reusable Helper Components
function InfoCard({ title, value, icon }: { title: string; value: React.ReactNode; icon: React.ReactNode }) {
  return (
    <div className="bg-white border border-[#e8edf3] rounded-xl p-3.5 shadow-xs">
      <div className="flex items-center justify-between text-[#8993a5]">
        <span className="text-[11px] font-semibold">{title}</span>
        {icon}
      </div>
      <p className="text-xl font-bold text-[#173e48] mt-1.5">{value}</p>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[10px] text-[#8993a5] font-semibold uppercase">{label}</p>
      <p className="text-xs text-[#17223a] font-medium mt-0.5 break-words">{value || '-'}</p>
    </div>
  );
}

function AgeingCard({ title, value, color }: { title: string; value: Amount; color: string }) {
  return (
    <div className="bg-[#f6f8fb] border border-[#e8edf3] rounded-xl p-3 text-center">
      <p className="text-[10px] font-bold text-[#8993a5]">{title}</p>
      <p className={`text-sm font-bold mt-1.5 ${color}`}>{money(value)}</p>
    </div>
  );
}

function TransactionTable({
  title,
  columns,
  rows,
  empty,
}: {
  title: string;
  columns: string[];
  rows: React.ReactNode[][];
  empty: string;
}) {
  return (
    <div className="space-y-2.5">
      <h3 className="text-sm font-bold text-[#17223a]">{title}</h3>
      <div className="border border-[#e8edf3] rounded-lg overflow-x-auto">
        <table className="w-full min-w-[850px] text-xs">
          <thead className="bg-[#f6f8fb] text-[#8993a5] text-[10px] uppercase font-bold">
            <tr>
              {columns.map((col, idx) => {
                const lower = col.toLowerCase();
                const isDate = lower.includes('date');
                const isAmount =
                  lower.includes('amount') ||
                  lower.includes('balance') ||
                  lower.includes('total') ||
                  lower.includes('received') ||
                  lower.includes('taxable') ||
                  lower.includes('gst') ||
                  lower.includes('₹');
                const isCenter = isDate || lower === 'status';

                return (
                  <th
                    key={idx}
                    className={`p-3 whitespace-nowrap ${
                      isAmount ? 'text-right' : isCenter ? 'text-center' : 'text-left'
                    }`}
                  >
                    {col}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e8edf3]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="py-8 text-center text-[#8993a5]">
                  {empty}
                </td>
              </tr>
            ) : (
              rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#edf6f4]/40">
                  {row.map((cell, cIdx) => {
                    const col = (columns[cIdx] || '').toLowerCase();
                    const isDate = col.includes('date');
                    const isAmount =
                      col.includes('amount') ||
                      col.includes('balance') ||
                      col.includes('total') ||
                      col.includes('received') ||
                      col.includes('taxable') ||
                      col.includes('gst') ||
                      col.includes('₹');
                    const isCenter = isDate || col === 'status';

                    return (
                      <td
                        key={cIdx}
                        className={`p-3 whitespace-nowrap font-medium ${
                          isAmount
                            ? 'text-right font-mono text-[#17223a]'
                            : isDate
                              ? 'text-center font-mono text-xs text-[#758195]'
                              : isCenter
                                ? 'text-center'
                                : 'text-left text-[#17223a]'
                        }`}
                      >
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
