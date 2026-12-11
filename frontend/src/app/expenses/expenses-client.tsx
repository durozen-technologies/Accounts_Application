'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import {
  formatINR,
  formatDate,
  getBusinessDateInputValue,
} from '../../lib/format';
import api from '../../lib/api';
import { addCompanyPdfHeaders } from '../../lib/company-pdf-header';
import { useFinancialYearStore } from '../../store/financial-year.store';
import { useAuthStore } from '../../store/auth.store';
import { jsPDF } from 'jspdf';
import {
  PlusCircle,
  Receipt,
  X,
  Pencil,
  Eye,
  RotateCcw,
  CheckCircle,
  Tag,
  RefreshCw,
  Trash2,
  FileDown,
  Upload,
} from 'lucide-react';
import axios from 'axios';

interface ExpenseCategory {
  id: string;
  name: string;
  account_id?: string | null;
  is_active?: boolean;
  account?: LedgerAccount;
}

interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  account_type: string;
  is_active: boolean;
}

interface Vendor {
  id: string;
  name: string;
  vendor_code: string;
  status?: string;
}

interface Employee {
  id: string;
  employee_code: string;
  name: string;
  status: string;
}

interface BankAccount {
  id: string;
  account_name: string;
  current_balance: number | string;
  ledger_account_id: string;
  is_active: boolean;
}

interface Expense {
  id: string;
  expense_number: string;
  draft_number?: string | null;
  category_id: string;
  category?: ExpenseCategory;
  vendor_id?: string | null;
  vendor?: Vendor | null;
  employee_id?: string | null;
  recurring_frequency?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | null;
  next_recurring_date?: string | null;
  recurring_end_date?: string | null;
  description: string;
  expense_date: string;
  payment_account_id?: string | null;
  payment_account?: BankAccount | null;
  payment_mode?: string | null;
  bill_number?: string | null;
  remarks?: string | null;
  taxable_amount: number | string;
  cgst_amount: number | string;
  sgst_amount: number | string;
  igst_amount: number | string;
  total_amount: number | string;
  expense_type: string;
  fixed_asset_account_id?: string | null;
  status: 'DRAFT' | 'POSTED' | 'REVERSED';
  journal_entry_id?: string | null;
  voucher_type?: 'VOUCHER' | 'NON_VOUCHER' | null;
  voucher_no?: string | null;
  voucher_id?: string | null;
  non_voucher_reference?: string | null;
}

interface ExpenseProofAttachment {
  id: string;
  file_name: string;
  file_size: number;
  mime_type: string;
}

interface LocalExpenseProof {
  file: File;
  previewUrl: string | null;
}

interface ApiEnvelope<T> {
  data?: T;
  success?: boolean;
}

function getDisplayedExpenseNumber(expense: Expense) {
  return expense.status === 'DRAFT'
    ? expense.draft_number || expense.expense_number
    : expense.expense_number;
}

type ExpenseForm = {
  category_id: string;
  vendor_id: string;
  employee_id: string;
  description: string;
  expense_date: string;
  taxable_amount: string;
  gst_rate: string;
  gst_type: 'INTRA' | 'INTER';
  payment_account_id: string;
  payment_mode: string;
  bill_number: string;
  remarks: string;
  expense_type: string;
  recurring_frequency: '' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
  next_recurring_date: string;
  recurring_end_date: string;
  fixed_asset_account_id: string;
  status: 'DRAFT' | 'POSTED';
};

const initialForm: ExpenseForm = {
  category_id: '',
  vendor_id: '',
  employee_id: '',
  description: '',
  expense_date: getBusinessDateInputValue(),
  taxable_amount: '0',
  gst_rate: '0',
  gst_type: 'INTRA',
  payment_account_id: '',
  payment_mode: 'BANK_TRANSFER',
  bill_number: '',
  remarks: '',
  expense_type: 'CASH_BANK',
  recurring_frequency: '',
  next_recurring_date: '',
  recurring_end_date: '',
  fixed_asset_account_id: '',
  status: 'DRAFT',
};

function unwrapList<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];

  if (value && typeof value === 'object') {
    const record = value as ApiEnvelope<T[]>;
    if (Array.isArray(record.data)) return record.data;
  }

  throw new Error('List response has an invalid structure.');
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const responseData: unknown = err.response?.data;

    if (responseData && typeof responseData === 'object') {
      const data = responseData as {
        message?: string | string[];
        error?: { message?: string } | string;
      };

      if (typeof data.error === 'object' && data.error?.message) {
        return data.error.message;
      }

      if (typeof data.error === 'string') {
        return data.error;
      }

      if (Array.isArray(data.message)) {
        return data.message.join(', ');
      }

      if (typeof data.message === 'string') {
        return data.message;
      }
    }
  }

  return fallback;
}

function toDateInput(value: string): string {
  if (!value) return getBusinessDateInputValue();
  return value.slice(0, 10);
}

function money(value: number | string | undefined): string {
  return formatINR(Number(value || 0));
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unable to read image proof'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Unable to read image proof'));
    reader.readAsDataURL(blob);
  });
}

export default function ExpensesPage() {
  const user = useAuthStore((state) => state.user);
  const canReverseExpenses =
    user?.role === 'CEO' ||
    (user?.role === 'ACCOUNTANT' &&
      user.reversal_page_permissions?.EXPENSES === true);
  const activeFinancialYear = useFinancialYearStore(
    (state) => state.activeFinancialYear,
  );
  const businessToday = getBusinessDateInputValue();
  const expenseDateMinimum = activeFinancialYear
    ? toDateInput(activeFinancialYear.start_date)
    : undefined;
  const expenseDateMaximum = activeFinancialYear
    ? [businessToday, toDateInput(activeFinancialYear.end_date)].sort()[0]
    : businessToday;
  const fetchFinancialYears = useFinancialYearStore(
    (state) => state.fetchFinancialYears,
  );
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [ledgerAccounts, setLedgerAccounts] = useState<LedgerAccount[]>([]);
  const [assetLedgerAccounts, setAssetLedgerAccounts] = useState<LedgerAccount[]>([]);

  const [showModal, setShowModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [selectedExpense, setSelectedExpense] = useState<Expense | null>(null);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [classificationExpense, setClassificationExpense] =
    useState<Expense | null>(null);
  const [classificationType, setClassificationType] = useState<
    'VOUCHER' | 'NON_VOUCHER' | null
  >(null);
  const [classificationReference, setClassificationReference] = useState('');
  const [classificationDate, setClassificationDate] = useState('');
  const [classificationDescription, setClassificationDescription] =
    useState('');
  const [voucherId, setVoucherId] = useState('');
  const [voucherProofFiles, setVoucherProofFiles] = useState<
    LocalExpenseProof[]
  >([]);
  const [classificationLoading, setClassificationLoading] = useState(false);
  const [classificationSubmitting, setClassificationSubmitting] =
    useState(false);
  const [classificationError, setClassificationError] = useState('');
  const [detailProofs, setDetailProofs] = useState<ExpenseProofAttachment[]>(
    [],
  );
  const [detailProofsLoading, setDetailProofsLoading] = useState(false);
  const [detailProofsError, setDetailProofsError] = useState('');
  const [pdfLoadingExpenseId, setPdfLoadingExpenseId] = useState<string | null>(
    null,
  );

  const [form, setForm] = useState<ExpenseForm>(initialForm);
  const [categoryName, setCategoryName] = useState('');
  const [categoryAccountId, setCategoryAccountId] = useState('');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const setField = <K extends keyof ExpenseForm>(
    key: K,
    value: ExpenseForm[K],
  ) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const [
        expenseResponse,
        categoryResponse,
        bankResponse,
        vendorResponse,
        employeeResponse,
        accountResponse,
      ] = await Promise.all([
        api.get('/expenses'),
        api.get('/expenses/categories'),
        api.get('/cash-bank/accounts'),
        api.get('/vendors'),
        api.get('/employees'),
        api.get('/accounts'),
      ]);

      setExpenses(unwrapList<Expense>(expenseResponse.data));
      setCategories(unwrapList<ExpenseCategory>(categoryResponse.data));

      setBankAccounts(
        unwrapList<BankAccount>(bankResponse.data).filter(
          (account) => account.is_active,
        ),
      );

      setVendors(
        unwrapList<Vendor>(vendorResponse.data).filter(
          (vendor) => !vendor.status || vendor.status === 'ACTIVE',
        ),
      );
      setEmployees(unwrapList<Employee>(employeeResponse.data));

      setLedgerAccounts(
        unwrapList<LedgerAccount>(accountResponse.data).filter(
          (account) =>
            account.account_type === 'EXPENSE' && account.is_active,
        ),
      );

      setAssetLedgerAccounts(
        unwrapList<LedgerAccount>(accountResponse.data).filter(
          (account) => account.account_type === 'ASSET' && account.is_active,
        ),
      );

      setCurrentPage(1);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load expense data'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchFinancialYears();
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadData, fetchFinancialYears]);

  const resetForm = () => {
    const defaultExpenseDate =
      activeFinancialYear &&
      businessToday >= toDateInput(activeFinancialYear.start_date) &&
      businessToday <= toDateInput(activeFinancialYear.end_date)
        ? businessToday
        : expenseDateMinimum || businessToday;
    setForm({
      ...initialForm,
      expense_date: defaultExpenseDate,
      category_id: categories[0]?.id || '',
      payment_account_id: bankAccounts[0]?.id || '',
    });
    setEditingExpense(null);
    setError('');
  };

  const openCreateModal = () => {
    resetForm();
    setShowModal(true);
  };

  const openEditModal = (expense: Expense) => {
    const taxable = Number(expense.taxable_amount || 0);
    const cgst = Number(expense.cgst_amount || 0);
    const sgst = Number(expense.sgst_amount || 0);
    const igst = Number(expense.igst_amount || 0);

    const rate =
      taxable > 0
        ? ((cgst + sgst + igst) / taxable) * 100
        : 0;

    setEditingExpense(expense);
    setForm({
      category_id: expense.category_id || expense.category?.id || '',
      vendor_id: expense.vendor_id || '',
      employee_id: expense.employee_id || '',
      description: expense.description || '',
      expense_date: toDateInput(expense.expense_date),
      taxable_amount: String(taxable),
      gst_rate: String(Math.round(rate * 100) / 100),
      gst_type: igst > 0 ? 'INTER' : 'INTRA',
      payment_account_id: expense.payment_account_id || '',
      payment_mode: expense.payment_mode || 'BANK_TRANSFER',
      bill_number: expense.bill_number || '',
      remarks: expense.remarks || '',
      expense_type: expense.expense_type || 'CASH_BANK',
      recurring_frequency: expense.recurring_frequency || '',
      next_recurring_date: expense.next_recurring_date
        ? toDateInput(expense.next_recurring_date)
        : '',
      recurring_end_date: expense.recurring_end_date
        ? toDateInput(expense.recurring_end_date)
        : '',
      fixed_asset_account_id: expense.fixed_asset_account_id || '',
      status: 'DRAFT',
    });
    setError('');
    setShowModal(true);
  };

  const taxable = Number(form.taxable_amount) || 0;
  const rate = Number(form.gst_rate) || 0;

  const calculatedTax = Math.round(taxable * rate) / 100;
  const cgst =
    form.gst_type === 'INTRA'
      ? Math.round((calculatedTax / 2) * 100) / 100
      : 0;
  const sgst =
    form.gst_type === 'INTRA'
      ? Math.round((calculatedTax / 2) * 100) / 100
      : 0;
  const igst =
    form.gst_type === 'INTER' ? calculatedTax : 0;

  const total = Math.round(
    (taxable + cgst + sgst + igst) * 100,
  ) / 100;

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');

    if (!form.category_id) {
      setError('Please select an expense category');
      return;
    }

    if (!form.description.trim()) {
      setError('Description is required');
      return;
    }

    if (!form.expense_date) {
      setError('Expense date is required');
      return;
    }
    if (
      activeFinancialYear &&
      (form.expense_date < toDateInput(activeFinancialYear.start_date) ||
        form.expense_date > toDateInput(activeFinancialYear.end_date))
    ) {
      setError(
        `Expense date must be within active financial year ${activeFinancialYear.name}`,
      );
      return;
    }
    if (form.expense_date > expenseDateMaximum) {
      setError('Expense date cannot be in the future.');
      return;
    }

    if (!Number.isFinite(taxable) || taxable <= 0) {
      setError('Enter a valid taxable amount');
      return;
    }

    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      setError('Enter a valid GST rate');
      return;
    }

    if (
      form.expense_type === 'CASH_BANK' &&
      !form.payment_account_id
    ) {
      setError('Select a cash/bank payment account');
      return;
    }

    if (
      form.expense_type === 'REIMBURSEMENT' &&
      !form.employee_id
    ) {
      setError('Select an employee for this reimbursement expense');
      return;
    }

    if (
      form.expense_type === 'RECURRING' &&
      !form.recurring_frequency
    ) {
      setError('Select a recurring frequency');
      return;
    }

    if (
      form.expense_type === 'RECURRING' &&
      !form.next_recurring_date
    ) {
      setError('Select the next recurring date');
      return;
    }

    if (
      form.expense_type === 'RECURRING' &&
      form.status === 'POSTED'
    ) {
      setError('Recurring expenses must be saved as drafts');
      return;
    }

    if (
      form.expense_type === 'CAPITAL_PURCHASE' &&
      !form.fixed_asset_account_id
    ) {
      setError('Select a fixed asset ledger account');
      return;
    }

    if (
      form.expense_type === 'CAPITAL_PURCHASE' &&
      form.status === 'POSTED' &&
      !form.payment_account_id &&
      !form.vendor_id
    ) {
      setError('Select a payment account or vendor for this capital purchase');
      return;
    }

    setSubmitting(true);

    const payload = {
      category_id: form.category_id,
      vendor_id: form.vendor_id || (editingExpense ? null : undefined),
      employee_id:
        form.expense_type === 'REIMBURSEMENT' ||
        form.expense_type === 'RECURRING'
          ? form.employee_id || (editingExpense ? null : undefined)
          : editingExpense
            ? null
            : undefined,
      description: form.description.trim(),
      expense_date: form.expense_date,
      taxable_amount: taxable,
      cgst_amount: cgst,
      sgst_amount: sgst,
      igst_amount: igst,
      payment_account_id:
        form.expense_type === 'CASH_BANK' ||
        form.expense_type === 'CAPITAL_PURCHASE'
          ? form.payment_account_id || (editingExpense ? null : undefined)
          : editingExpense
            ? null
            : undefined,
      payment_mode:
        form.expense_type === 'CASH_BANK'
          ? form.payment_mode
          : undefined,
      bill_number: form.bill_number.trim() || undefined,
      remarks: form.remarks.trim() || undefined,
      expense_type: form.expense_type,
      recurring_frequency:
        form.expense_type === 'RECURRING'
          ? form.recurring_frequency || (editingExpense ? null : undefined)
          : editingExpense
            ? null
            : undefined,
      next_recurring_date:
        form.expense_type === 'RECURRING'
          ? form.next_recurring_date || (editingExpense ? null : undefined)
          : editingExpense
            ? null
            : undefined,
      recurring_end_date:
        form.expense_type === 'RECURRING'
          ? form.recurring_end_date || (editingExpense ? null : undefined)
          : editingExpense
            ? null
            : undefined,
      fixed_asset_account_id:
        form.expense_type === 'CAPITAL_PURCHASE'
          ? form.fixed_asset_account_id || undefined
          : undefined,
      status: editingExpense ? undefined : form.status,
    };

    try {
      if (editingExpense) {
        await api.patch(
          `/expenses/${editingExpense.id}`,
          payload,
        );
        alert('Draft expense updated successfully');
      } else {
        await api.post('/expenses', payload);
        alert(
          form.status === 'POSTED'
            ? 'Expense created and posted successfully'
            : 'Expense saved as draft successfully',
        );
      }

      setShowModal(false);
      resetForm();
      await loadData();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to save expense'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateCategory = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setCategoryError('');

    if (!categoryName.trim() || !categoryAccountId) {
      setCategoryError(
        'Category name and expense ledger account are required',
      );
      return;
    }

    setSubmitting(true);

    try {
      await api.post('/expenses/categories', {
        name: categoryName.trim(),
        account_id: categoryAccountId,
        is_active: true,
      });

      setCategoryName('');
      setCategoryAccountId('');
      setShowCategoryModal(false);
      await loadData();
      alert('Expense category created successfully');
    } catch (err: unknown) {
      setCategoryError(
        getErrorMessage(err, 'Failed to create category'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostExpense = async (expense: Expense) => {
    if (
      !window.confirm(
        `Post expense ${getDisplayedExpenseNumber(expense)} to accounting?`,
      )
    ) {
      return;
    }

    setError('');

    try {
      await api.post(`/expenses/${expense.id}/post`);
      alert('Expense posted successfully');
      await loadData();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to post expense'));
    }
  };

  const handleDeleteDraft = async (expense: Expense) => {
    if (expense.status !== 'DRAFT') {
      setError('Only draft expenses can be deleted.');
      return;
    }

    const confirmed = window.confirm(
      `Are you sure you want to permanently delete this draft expense?\n\n` +
      `Expense: ${getDisplayedExpenseNumber(expense)}\n` +
      `Description: ${expense.description}\n` +
      `Amount: ${formatINR(Number(expense.total_amount || 0))}\n\n` +
      `This action cannot be undone.`,
    );

    if (!confirmed) return;

    setDeletingId(expense.id);
    setError('');

    try {
      await api.delete(`/expenses/${expense.id}`);
      alert('Draft expense deleted successfully.');
      await loadData();
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, 'Failed to delete draft expense.'),
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleReverseExpense = async (expense: Expense) => {
    const confirmed = window.confirm(
      `Are you sure you want to reverse ${expense.expense_number}? This will create a reversal journal.`,
    );

    if (!confirmed) return;

    const reason = window.prompt('Enter the reversal reason');

    if (!reason?.trim()) {
      alert('Reversal reason is required');
      return;
    }

    setError('');

    try {
      await api.post(`/expenses/${expense.id}/reverse`, {
        reason: reason.trim(),
      });

      alert('Expense reversed successfully');
      await loadData();
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, 'Failed to reverse expense'),
      );
    }
  };

  const openClassificationForm = async (
    expense: Expense,
    voucherType: 'VOUCHER' | 'NON_VOUCHER',
  ) => {
    setClassificationExpense(expense);
    setClassificationType(voucherType);
    setClassificationDate(toDateInput(expense.expense_date));
    setClassificationDescription(expense.description);
    setClassificationReference('');
    setVoucherId('');
    setVoucherProofFiles([]);
    setClassificationError('');
    setClassificationLoading(true);

    try {
      const response = await api.get(
        `/expenses/${expense.id}/classification-reference/${voucherType}`,
      );
      const responseData = response.data as {
        reference?: string;
        data?: { reference?: string };
      };
      const reference =
        responseData.data?.reference ?? responseData.reference;
      if (!reference) {
        throw new Error('Unable to generate an expense reference.');
      }
      setClassificationReference(reference);
    } catch (requestError: unknown) {
      setClassificationError(
        getErrorMessage(
          requestError,
          'Unable to generate an expense reference.',
        ),
      );
    } finally {
      setClassificationLoading(false);
    }
  };

  const closeClassificationForm = () => {
    voucherProofFiles.forEach((proof) => {
      if (proof.previewUrl) URL.revokeObjectURL(proof.previewUrl);
    });
    setClassificationExpense(null);
    setClassificationType(null);
    setClassificationReference('');
    setClassificationDate('');
    setClassificationDescription('');
    setVoucherId('');
    setVoucherProofFiles([]);
    setClassificationError('');
  };

  const handleVoucherProofSelection = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (voucherProofFiles.length + selectedFiles.length > 10) {
      setClassificationError('You can upload a maximum of 10 proof files.');
      return;
    }

    const allowedMimeTypes: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
    };
    const acceptedFiles: LocalExpenseProof[] = [];

    for (const file of selectedFiles) {
      const extension = file.name
        .slice(file.name.lastIndexOf('.'))
        .toLowerCase();
      if (
        !allowedMimeTypes[extension] ||
        (file.type && file.type !== allowedMimeTypes[extension]) ||
        file.size === 0 ||
        file.size > 10 * 1024 * 1024
      ) {
        setClassificationError(
          'Proofs must be PDF, JPG, JPEG or PNG files no larger than 10 MB each.',
        );
        acceptedFiles.forEach((proof) => {
          if (proof.previewUrl) URL.revokeObjectURL(proof.previewUrl);
        });
        return;
      }

      acceptedFiles.push({
        file,
        previewUrl: file.type.startsWith('image/')
          ? URL.createObjectURL(file)
          : null,
      });
    }

    setClassificationError('');
    setVoucherProofFiles((current) => [...current, ...acceptedFiles]);
  };

  const removeVoucherProof = (fileToRemove: File) => {
    setVoucherProofFiles((current) => {
      const removed = current.find((proof) => proof.file === fileToRemove);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((proof) => proof.file !== fileToRemove);
    });
  };

  const handleClassificationSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (!classificationExpense || !classificationType) return;

    if (
      classificationType === 'VOUCHER' &&
      !voucherId.trim()
    ) {
      setClassificationError('Voucher ID is required.');
      return;
    }
    if (
      classificationType === 'VOUCHER' &&
      expenses.some(
        (expense) =>
          expense.voucher_id?.trim().toLowerCase() ===
          voucherId.trim().toLowerCase(),
      )
    ) {
      setClassificationError('Voucher ID already exists.');
      return;
    }
    if (
      classificationType === 'VOUCHER' &&
      voucherProofFiles.length === 0
    ) {
      setClassificationError('Upload at least one expense proof.');
      return;
    }

    setClassificationSubmitting(true);
    setClassificationError('');
    try {
      const url = `/expenses/${classificationExpense.id}/classification`;
      if (classificationType === 'VOUCHER') {
        const formData = new FormData();
        formData.append('voucher_type', classificationType);
        formData.append('voucher_id', voucherId.trim());
        formData.append('expense_date', classificationDate);
        formData.append('description', classificationDescription.trim());
        voucherProofFiles.forEach(({ file }) =>
          formData.append('proofs', file),
        );
        await api.post(url, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      } else {
        await api.post(url, {
          voucher_type: classificationType,
          expense_date: classificationDate,
          description: classificationDescription.trim(),
        });
      }

      closeClassificationForm();
      await loadData();
    } catch (requestError: unknown) {
      setClassificationError(
        getErrorMessage(requestError, 'Failed to save expense classification.'),
      );
    } finally {
      setClassificationSubmitting(false);
    }
  };

  const handleDownloadProof = async (
    attachment: ExpenseProofAttachment,
  ) => {
    try {
      const response = await api.get(`/attachments/file/${attachment.id}`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(response.data as Blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.file_name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (requestError: unknown) {
      setDetailProofsError(
        getErrorMessage(requestError, 'Failed to download expense proof.'),
      );
    }
  };

  const handleOpenProof = async (attachment: ExpenseProofAttachment) => {
    try {
      const response = await api.get(`/attachments/file/${attachment.id}`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(response.data as Blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (requestError: unknown) {
      setDetailProofsError(
        getErrorMessage(requestError, 'Failed to open expense proof.'),
      );
    }
  };

  const handleDownloadExpensePdf = async (expense: Expense) => {
    if (
      expense.voucher_type !== 'VOUCHER' &&
      expense.voucher_type !== 'NON_VOUCHER'
    ) {
      return;
    }

    setPdfLoadingExpenseId(expense.id);
    setError('');
    try {
      const attachments =
        expense.voucher_type === 'VOUCHER'
          ? unwrapList<ExpenseProofAttachment>(
              (
                await api.get(`/attachments/expense-voucher/${expense.id}`)
              ).data,
            )
          : [];
      const pdf = new jsPDF();
      const left = 18;
      let y = 38;
      const reference =
        expense.voucher_type === 'VOUCHER'
          ? expense.voucher_no || 'Voucher'
          : expense.non_voucher_reference || 'Reference';

      const addField = (label: string, value: string) => {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10);
        pdf.text(label, left, y);
        y += 5;
        pdf.setFont('helvetica', 'normal');
        const lines = pdf.splitTextToSize(value || '-', 174);
        pdf.text(lines, left, y);
        y += lines.length * 5 + 4;
      };

      addField(
        expense.voucher_type === 'VOUCHER' ? 'Voucher No' : 'Reference No',
        reference,
      );
      if (expense.voucher_type === 'VOUCHER') {
        addField('Voucher ID', expense.voucher_id || '');
      } else {
        addField('Classification', 'Non-Voucher');
      }
      addField('Date', formatDate(expense.expense_date));
      addField('Description', expense.description);
      addField('Payment Mode', expense.payment_mode || '');
      const pdfAmount = new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(Number(expense.total_amount || 0));
      addField('Amount', `INR ${pdfAmount}`);

      if (attachments.length > 0) {
        addField(
          'Uploaded Proofs',
          attachments.map((attachment) => attachment.file_name).join('\n'),
        );
      }

      for (const attachment of attachments) {
        if (
          attachment.mime_type !== 'image/jpeg' &&
          attachment.mime_type !== 'image/png'
        ) {
          continue;
        }
        const response = await api.get(
          `/attachments/file/${attachment.id}`,
          { responseType: 'blob' },
        );
        const imageData = await blobToDataUrl(response.data as Blob);
        const imageProperties = pdf.getImageProperties(imageData);
        const scale = Math.min(
          170 / imageProperties.width,
          220 / imageProperties.height,
          1,
        );
        const width = imageProperties.width * scale;
        const height = imageProperties.height * scale;
        if (y + height > 275) {
          pdf.addPage();
          y = 38;
        }
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9);
        pdf.text(attachment.file_name, left, y);
        y += 5;
        pdf.addImage(
          imageData,
          attachment.mime_type === 'image/png' ? 'PNG' : 'JPEG',
          left,
          y,
          width,
          height,
        );
        y += height + 8;
      }

      await addCompanyPdfHeaders(
        pdf,
        expense.voucher_type === 'VOUCHER'
          ? 'PAYMENT VOUCHER'
          : 'NON-VOUCHER EXPENSE',
        y,
      );
      pdf.save(`${reference.replace(/[^\w.-]/g, '_')}.pdf`);
    } catch (requestError: unknown) {
      setError(
        getErrorMessage(requestError, 'Failed to generate expense PDF.'),
      );
    } finally {
      setPdfLoadingExpenseId(null);
    }
  };

  const handleViewExpense = async (expense: Expense) => {
    setError('');
    setDetailProofs([]);
    setDetailProofsLoading(false);
    setDetailProofsError('');

    try {
      const response = await api.get(`/expenses/${expense.id}`);
      const data = response.data as Expense | ApiEnvelope<Expense>;
      const detail =
        data && typeof data === 'object' && 'data' in data
          ? data.data
          : data;

      const detailedExpense = detail as Expense;
      setSelectedExpense(detailedExpense);
      if (detailedExpense.voucher_type === 'VOUCHER') {
        setDetailProofsLoading(true);
        try {
          const proofResponse = await api.get(
            `/attachments/expense-voucher/${expense.id}`,
          );
          setDetailProofs(
            unwrapList<ExpenseProofAttachment>(proofResponse.data),
          );
        } catch (proofError: unknown) {
          setDetailProofsError(
            getErrorMessage(proofError, 'Failed to load voucher proofs.'),
          );
        } finally {
          setDetailProofsLoading(false);
        }
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load expense details'));
    }
  };

  const filteredExpenses = expenses.filter((expense) => {
    const query = search.trim().toLowerCase();

    const matchesSearch =
      !query ||
      getDisplayedExpenseNumber(expense).toLowerCase().includes(query) ||
      expense.description.toLowerCase().includes(query) ||
      (expense.category?.name || '').toLowerCase().includes(query) ||
      (expense.vendor?.name || '').toLowerCase().includes(query);

    const matchesStatus =
      statusFilter === 'ALL' || expense.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  // Pagination calculations
  const totalPages = Math.max(
    1,
    Math.ceil(filteredExpenses.length / itemsPerPage),
  );

  const startIndex = (currentPage - 1) * itemsPerPage;

  const paginatedExpenses = filteredExpenses.slice(
    startIndex,
    startIndex + itemsPerPage,
  );

  const draftCount = expenses.filter(
    (expense) => expense.status === 'DRAFT',
  ).length;

  const postedCount = expenses.filter(
    (expense) => expense.status === 'POSTED',
  ).length;

  const reversedCount = expenses.filter(
    (expense) => expense.status === 'REVERSED',
  ).length;

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex min-w-0 flex-1 flex-col">
        <Header
          eyebrow="EXPENSE TRACKING"
          title="Operating Expenses Management"
          subtitle="Record, classify and manage business expenses"
        />

        <div className="mx-auto w-full max-w-7xl space-y-6 p-4 md:p-6">
          {error && !showModal && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-[#e8edf3] bg-white p-4">
              <p className="text-xs font-semibold text-[#8993a5]">
                DRAFT EXPENSES
              </p>
              <p className="mt-2 text-2xl font-bold text-amber-600">
                {draftCount}
              </p>
            </div>

            <div className="rounded-xl border border-[#e8edf3] bg-white p-4">
              <p className="text-xs font-semibold text-[#8993a5]">
                POSTED EXPENSES
              </p>
              <p className="mt-2 text-2xl font-bold text-emerald-600">
                {postedCount}
              </p>
            </div>

            <div className="rounded-xl border border-[#e8edf3] bg-white p-4">
              <p className="text-xs font-semibold text-[#8993a5]">
                REVERSED EXPENSES
              </p>
              <p className="mt-2 text-2xl font-bold text-red-600">
                {reversedCount}
              </p>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-sm font-bold text-[#17223a]">
                Expense Transactions
              </h2>
              <p className="mt-1 text-xs text-[#8993a5]">
                Manage expense records and accounting postings
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {/* Rows per page selector */}
              <div className="flex items-center gap-2 text-xs text-[#758195]">
                <span className="whitespace-nowrap">Rows per page:</span>
                <select
                  value={itemsPerPage}
                  onChange={(event) => {
                    setItemsPerPage(Number(event.target.value));
                    setCurrentPage(1);
                  }}
                  className="rounded-lg border border-[#e8edf3] bg-white px-2 py-2 text-[#17223a] outline-none focus:border-[#173e48]"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  setCategoryError('');
                  setShowCategoryModal(true);
                }}
                className="flex items-center gap-2 rounded-lg border border-[#173e48] bg-white px-3 py-2 text-xs font-semibold text-[#173e48] hover:bg-[#edf6f4]"
              >
                <Tag className="h-4 w-4" />
                Add Category
              </button>

              <button
                type="button"
                onClick={openCreateModal}
                className="flex items-center gap-2 rounded-lg bg-[#173e48] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#214e58]"
              >
                <PlusCircle className="h-4 w-4" />
                Record Expense
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search expense number, description, category..."
              className="min-w-0 flex-1 rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-sm outline-none focus:border-[#173e48]"
            />

            <select
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setCurrentPage(1);
              }}
              className="rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-sm outline-none focus:border-[#173e48]"
            >
              <option value="ALL">All Statuses</option>
              <option value="DRAFT">Draft</option>
              <option value="POSTED">Posted</option>
              <option value="REVERSED">Reversed</option>
            </select>

            <button
              type="button"
              onClick={() => void loadData()}
              className="flex items-center justify-center gap-2 rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs font-semibold text-[#173e48]"
            >
              <RefreshCw className="h-4 w-4" />
              Refresh
            </button>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left text-xs">
                <thead className="border-b border-[#e8edf3] bg-[#f6f8fb] text-[10px] font-semibold uppercase tracking-wider text-[#8993a5]">
                  <tr>
                    <th className="px-4 py-3.5">Expense #</th>
                    <th className="px-4 py-3.5">Category</th>
                    <th className="px-4 py-3.5">Description</th>
                    <th className="px-4 py-3.5">Date</th>
                    <th className="px-4 py-3.5">Vendor</th>
                    <th className="px-4 py-3.5 text-right">Taxable</th>
                    <th className="px-4 py-3.5 text-right">Total</th>
                    <th className="px-4 py-3.5 text-center">Status</th>
                    <th className="px-4 py-3.5 text-center">Voucher Type</th>
                    <th className="px-4 py-3.5 text-center">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#e8edf3]">
                  {loading ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="py-12 text-center text-[#758195]"
                      >
                        Loading expenses...
                      </td>
                    </tr>
                  ) : filteredExpenses.length === 0 ? (
                    <tr>
                      <td
                        colSpan={10}
                        className="py-12 text-center text-[#758195]"
                      >
                        No matching expenses found.
                      </td>
                    </tr>
                  ) : (
                    paginatedExpenses.map((expense) => (
                      <tr
                        key={expense.id}
                        className="transition-colors hover:bg-[#edf6f4]/40"
                      >
                        <td className="px-4 py-3.5 font-mono font-bold text-[#173e48]">
                          {getDisplayedExpenseNumber(expense)}
                        </td>

                        <td className="px-4 py-3.5 font-semibold text-[#17223a]">
                          {expense.category?.name || '-'}
                        </td>

                        <td className="max-w-[220px] truncate px-4 py-3.5 text-[#17223a]">
                          {expense.description}
                        </td>

                        <td className="px-4 py-3.5 text-[#758195]">
                          {formatDate(expense.expense_date)}
                        </td>

                        <td className="px-4 py-3.5 text-[#17223a]">
                          {expense.vendor?.name || '-'}
                        </td>

                        <td className="px-4 py-3.5 text-right font-medium">
                          {money(expense.taxable_amount)}
                        </td>

                        <td className="px-4 py-3.5 text-right font-bold text-[#17223a]">
                          {money(expense.total_amount)}
                        </td>

                        <td className="px-4 py-3.5 text-center">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold ${
                              expense.status === 'DRAFT'
                                ? 'border-amber-200 bg-amber-50 text-amber-700'
                                : expense.status === 'POSTED'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-red-200 bg-red-50 text-red-700'
                            }`}
                          >
                            {expense.status}
                          </span>
                        </td>

                        <td className="px-3 py-3.5 text-center">
                          {expense.voucher_type ? (
                            <span className="inline-flex whitespace-nowrap rounded-full bg-[#edf6f4] px-2.5 py-1 text-[10px] font-bold text-[#173e48]">
                              {expense.voucher_type === 'VOUCHER'
                                ? 'Voucher'
                                : 'Non-Voucher'}
                            </span>
                          ) : (
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void openClassificationForm(expense, 'VOUCHER')
                                }
                                className="rounded-md border border-[#d5e0dd] px-2 py-1 text-[10px] font-semibold text-[#173e48] hover:bg-[#edf6f4]"
                              >
                                Voucher
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void openClassificationForm(
                                    expense,
                                    'NON_VOUCHER',
                                  )
                                }
                                className="rounded-md border border-[#e8edf3] px-2 py-1 text-[10px] font-semibold text-[#758195] hover:bg-[#f6f8fb]"
                              >
                                Non-Voucher
                              </button>
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              title="View details"
                              onClick={() => void handleViewExpense(expense)}
                              className="rounded-md p-1.5 text-blue-600 hover:bg-blue-50"
                            >
                              <Eye className="h-4 w-4" />
                            </button>

                            {expense.voucher_type && (
                              <button
                                type="button"
                                title={
                                  expense.voucher_type === 'VOUCHER'
                                    ? 'Download voucher PDF'
                                    : 'Download non-voucher PDF'
                                }
                                disabled={pdfLoadingExpenseId === expense.id}
                                onClick={() =>
                                  void handleDownloadExpensePdf(expense)
                                }
                                className="rounded-md p-1.5 text-[#173e48] hover:bg-[#edf6f4] disabled:opacity-50"
                              >
                                {pdfLoadingExpenseId === expense.id ? (
                                  <RefreshCw className="h-4 w-4 animate-spin" />
                                ) : (
                                  <FileDown className="h-4 w-4" />
                                )}
                              </button>
                            )}

                            {expense.status === 'DRAFT' && (
                              <>
                                <button
                                  type="button"
                                  title="Edit draft"
                                  onClick={() => openEditModal(expense)}
                                  className="rounded-md p-1.5 text-amber-600 hover:bg-amber-50"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>

                                <button
                                  type="button"
                                  title="Delete draft"
                                  disabled={deletingId === expense.id}
                                  onClick={() => void handleDeleteDraft(expense)}
                                  className="rounded-md p-1.5 text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {deletingId === expense.id ? (
                                    <RefreshCw className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  title="Post expense"
                                  onClick={() => void handlePostExpense(expense)}
                                  className="rounded-md p-1.5 text-emerald-600 hover:bg-emerald-50"
                                >
                                  <CheckCircle className="h-4 w-4" />
                                </button>
                              </>
                            )}

                            {expense.status === 'POSTED' && canReverseExpenses && (
                              <button
                                type="button"
                                title="Reverse expense"
                                onClick={() => void handleReverseExpense(expense)}
                                className="rounded-md p-1.5 text-red-600 hover:bg-red-50"
                              >
                                <RotateCcw className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination controls */}
            {!loading && filteredExpenses.length > 0 && (
              <div className="flex items-center justify-between gap-3 border-t border-[#e8edf3] px-4 py-3 text-xs">
                <span className="text-[#758195]">
                  Showing {startIndex + 1}–
                  {Math.min(startIndex + itemsPerPage, filteredExpenses.length)} of{' '}
                  {filteredExpenses.length}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentPage === 1}
                    onClick={() =>
                      setCurrentPage((page) => Math.max(1, page - 1))
                    }
                    className="rounded-lg border border-[#e8edf3] px-3 py-1.5 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Previous
                  </button>

                  <span className="whitespace-nowrap text-[#17223a]">
                    Page {currentPage} of {totalPages}
                  </span>

                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() =>
                      setCurrentPage((page) => Math.min(totalPages, page + 1))
                    }
                    className="rounded-lg border border-[#e8edf3] px-3 py-1.5 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>

          {showModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0a2025]/60 p-4 backdrop-blur-sm">
              <div className="my-auto max-h-[94vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-xl border border-[#e8edf3] bg-white p-5 shadow-2xl md:p-6">
                <div className="flex items-center justify-between border-b border-[#e8edf3] pb-3">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[#17223a]">
                    <Receipt className="h-5 w-5 text-[#173e48]" />
                    {editingExpense ? 'Edit Draft Expense' : 'Record Expense'}
                  </h3>
                  {activeFinancialYear && (
                    <p className="text-[11px] font-semibold text-[#758195]">
                      Active FY: {activeFinancialYear.name}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    className="rounded-lg p-1 text-[#758195] hover:bg-gray-100"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Expense Category *
                      </label>
                      <select
                        required
                        value={form.category_id}
                        onChange={(event) =>
                          setField('category_id', event.target.value)
                        }
                        className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                      >
                        <option value="">Select category</option>
                        {categories
                          .filter((category) => category.is_active !== false)
                          .map((category) => (
                            <option key={category.id} value={category.id}>
                              {category.name}
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Vendor
                      </label>
                      <select
                        value={form.vendor_id}
                        onChange={(event) =>
                          setField('vendor_id', event.target.value)
                        }
                        className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                      >
                        <option value="">No vendor</option>
                        {vendors.map((vendor) => (
                          <option key={vendor.id} value={vendor.id}>
                            {vendor.name} ({vendor.vendor_code})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block font-bold text-[#17223a]">
                      Description *
                    </label>
                    <input
                      required
                      maxLength={500}
                      value={form.description}
                      onChange={(event) =>
                        setField('description', event.target.value)
                      }
                      placeholder="e.g. Office rent for current month"
                      className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Expense Date *
                      </label>
                      <input
                        required
                        type="date"
                        min={expenseDateMinimum}
                        max={expenseDateMaximum}
                        value={form.expense_date}
                        onChange={(event) =>
                          setField('expense_date', event.target.value)
                        }
                        className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Bill / Voucher Number
                      </label>
                      <input
                        maxLength={100}
                        value={form.bill_number}
                        onChange={(event) =>
                          setField('bill_number', event.target.value)
                        }
                        placeholder="VCH-0042"
                        className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Expense Type *
                      </label>
                      <select
                        value={form.expense_type}
                        onChange={(event) =>
                          setField('expense_type', event.target.value)
                        }
                        className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                      >
                        <option value="CASH_BANK">Cash / Bank</option>
                        <option value="CREDIT">Credit Expense</option>
                        <option value="REIMBURSEMENT">
                          Employee Reimbursement
                        </option>
                        <option value="RECURRING">Recurring</option>
                        <option value="CAPITAL_PURCHASE">Capital Purchase / Fixed Asset</option>
                      </select>
                    </div>

                    {form.expense_type === 'CAPITAL_PURCHASE' && (
                      <div className="md:col-span-2">
                        <label className="mb-1 block font-bold text-[#17223a]">
                          Fixed Asset Ledger Account *
                        </label>
                        <select
                          value={form.fixed_asset_account_id}
                          onChange={(event) =>
                            setField('fixed_asset_account_id', event.target.value)
                          }
                          className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                        >
                          <option value="">Select an ASSET ledger account</option>
                          {assetLedgerAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.code} - {account.name}
                            </option>
                          ))}
                        </select>
                        {assetLedgerAccounts.length === 0 && (
                          <p className="mt-1 text-sm text-red-600">
                            No active ASSET ledger accounts found. Create one in Chart of Accounts first.
                          </p>
                        )}
                      </div>
                    )}

                    {!editingExpense && (
                      <div>
                        <label className="mb-1 block font-bold text-[#17223a]">
                          Record Action *
                        </label>
                        <select
                          value={form.status}
                          onChange={(event) =>
                            setField(
                              'status',
                              event.target.value as 'DRAFT' | 'POSTED',
                            )
                          }
                          className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                        >
                          <option value="DRAFT">Save as Draft</option>
                          <option value="POSTED">Post Now</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {(form.expense_type === 'REIMBURSEMENT' ||
                    form.expense_type === 'RECURRING') && (
                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Employee
                        {form.expense_type === 'REIMBURSEMENT' ? ' *' : ' (optional)'}
                      </label>
                      <select
                        required={form.expense_type === 'REIMBURSEMENT'}
                        value={form.employee_id}
                        onChange={(event) =>
                          setField('employee_id', event.target.value)
                        }
                        className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                      >
                        <option value="">Select employee</option>
                        {employees.map((employee) => (
                          <option key={employee.id} value={employee.id}>
                            {employee.name} ({employee.employee_code})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {form.expense_type === 'RECURRING' && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div>
                        <label className="mb-1 block font-bold text-[#17223a]">
                          Recurring Frequency *
                        </label>
                        <select
                          required
                          value={form.recurring_frequency}
                          onChange={(event) =>
                            setField(
                              'recurring_frequency',
                              event.target.value as ExpenseForm['recurring_frequency'],
                            )
                          }
                          className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                        >
                          <option value="">Select frequency</option>
                          <option value="DAILY">Daily</option>
                          <option value="WEEKLY">Weekly</option>
                          <option value="MONTHLY">Monthly</option>
                          <option value="QUARTERLY">Quarterly</option>
                          <option value="YEARLY">Yearly</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block font-bold text-[#17223a]">
                          Next Recurring Date *
                        </label>
                        <input
                          required
                          type="date"
                          value={form.next_recurring_date}
                          onChange={(event) =>
                            setField('next_recurring_date', event.target.value)
                          }
                          className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-bold text-[#17223a]">
                          Recurring End Date
                        </label>
                        <input
                          type="date"
                          value={form.recurring_end_date}
                          onChange={(event) =>
                            setField('recurring_end_date', event.target.value)
                          }
                          className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                        />
                      </div>
                    </div>
                  )}

                  <div className="rounded-lg border border-[#e8edf3] bg-[#f9fafc] p-4">
                    <h4 className="mb-3 font-bold text-[#17223a]">
                      Amount & GST Details
                    </h4>

                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      <div>
                        <label className="mb-1 block font-semibold">
                          Taxable Amount (₹) *
                        </label>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                          value={form.taxable_amount}
                          onChange={(event) =>
                            setField('taxable_amount', event.target.value)
                          }
                          className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2.5 outline-none focus:border-[#173e48]"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block font-semibold">
                          GST Rate
                        </label>
                        <select
                          value={form.gst_rate}
                          onChange={(event) =>
                            setField('gst_rate', event.target.value)
                          }
                          className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2.5 outline-none focus:border-[#173e48]"
                        >
                          <option value="0">0%</option>
                          <option value="5">5%</option>
                          <option value="12">12%</option>
                          <option value="18">18%</option>
                          <option value="28">28%</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block font-semibold">
                          GST Type
                        </label>
                        <select
                          value={form.gst_type}
                          onChange={(event) =>
                            setField(
                              'gst_type',
                              event.target.value as 'INTRA' | 'INTER',
                            )
                          }
                          className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2.5 outline-none focus:border-[#173e48]"
                        >
                          <option value="INTRA">CGST + SGST</option>
                          <option value="INTER">IGST</option>
                        </select>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                      <div>
                        <p className="text-[10px] text-[#8993a5]">CGST</p>
                        <p className="mt-1 font-bold">{money(cgst)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#8993a5]">SGST</p>
                        <p className="mt-1 font-bold">{money(sgst)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#8993a5]">IGST</p>
                        <p className="mt-1 font-bold">{money(igst)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#8993a5]">
                          TOTAL AMOUNT
                        </p>
                        <p className="mt-1 text-base font-bold text-[#173e48]">
                          {money(total)}
                        </p>
                      </div>
                    </div>
                  </div>

                  {(form.expense_type === 'CASH_BANK' ||
                    form.expense_type === 'CAPITAL_PURCHASE') && (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block font-bold text-[#17223a]">
                          {form.expense_type === 'CASH_BANK' ? 'Paid From *' : 'Paid From (optional)'}
                        </label>
                        <select
                          required={form.expense_type === 'CASH_BANK'}
                          value={form.payment_account_id}
                          onChange={(event) =>
                            setField(
                              'payment_account_id',
                              event.target.value,
                            )
                          }
                          className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                        >
                          <option value="">Select account</option>
                          {bankAccounts.map((account) => (
                            <option key={account.id} value={account.id}>
                              {account.account_name} —{' '}
                              {money(account.current_balance)}
                            </option>
                          ))}
                        </select>
                      </div>

                      {form.expense_type === 'CASH_BANK' && <div>
                        <label className="mb-1 block font-bold text-[#17223a]">
                          Payment Mode
                        </label>
                        <select
                          value={form.payment_mode}
                          onChange={(event) =>
                            setField('payment_mode', event.target.value)
                          }
                          className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                        >
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                          <option value="UPI">UPI</option>
                          <option value="CASH">Cash</option>
                          <option value="CHEQUE">Cheque</option>
                          <option value="OTHER">Other</option>
                        </select>
                      </div>}
                    </div>
                  )}

                  {form.expense_type !== 'CASH_BANK' && (
                    <p className="rounded-lg border border-blue-100 bg-blue-50 p-3 text-xs text-blue-700">
                      {form.expense_type === 'CREDIT'
                        ? 'This expense will be credited to Accounts Payable when posted.'
                        : form.expense_type === 'REIMBURSEMENT'
                          ? 'This expense will be credited to Employee Reimbursement Liability when posted.'
                          : form.expense_type === 'CAPITAL_PURCHASE'
                            ? 'This purchase will be debited to the selected Fixed Asset ledger. Choose Paid From for a cash/bank purchase, or select a vendor for a credit purchase.'
                            : 'Recurring expenses must be saved as drafts.'}
                    </p>
                  )}

                  <div>
                    <label className="mb-1 block font-bold text-[#17223a]">
                      Remarks
                    </label>
                    <textarea
                      rows={2}
                      maxLength={1000}
                      value={form.remarks}
                      onChange={(event) =>
                        setField('remarks', event.target.value)
                      }
                      placeholder="Additional notes..."
                      className="w-full resize-y rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                    />
                  </div>

                  {error && (
                    <p
                      role="alert"
                      className="rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-600"
                    >
                      {error}
                    </p>
                  )}

                  <div className="flex flex-wrap justify-end gap-2 border-t border-[#e8edf3] pt-4">
                    <button
                      type="button"
                      onClick={() => setShowModal(false)}
                      className="rounded-lg border border-[#e8edf3] px-4 py-2.5 font-semibold text-[#758195] hover:bg-gray-50"
                    >
                      Cancel
                    </button>

                    <button
                      type="submit"
                      disabled={submitting || categories.length === 0}
                      className="rounded-lg bg-[#173e48] px-5 py-2.5 font-bold text-white hover:bg-[#214e58] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {submitting
                        ? 'Saving...'
                        : editingExpense
                          ? 'Update Draft'
                          : form.status === 'POSTED'
                            ? 'Confirm & Post'
                            : 'Save Draft'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {classificationExpense && classificationType && (
            <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-[#0a2025]/60 p-4 backdrop-blur-sm">
              <div className="my-auto w-full max-w-lg space-y-4 rounded-xl border border-[#e8edf3] bg-white p-5 shadow-2xl md:p-6">
                <div className="flex items-center justify-between border-b border-[#e8edf3] pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#17223a]">
                      {classificationType === 'VOUCHER'
                        ? 'Add Voucher Expense'
                        : 'Add Non-Voucher Expense'}
                    </h3>
                  </div>
                </div>

                <form
                  onSubmit={handleClassificationSubmit}
                  className="space-y-3 text-xs"
                >
                  <div>
                    <label className="mb-1 block font-bold text-[#17223a]">
                      Date
                    </label>
                    <input
                      required
                      type="date"
                      min={expenseDateMinimum}
                      max={expenseDateMaximum}
                      value={classificationDate}
                      readOnly={classificationExpense.status !== 'DRAFT'}
                      onChange={(event) =>
                        setClassificationDate(event.target.value)
                      }
                      className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48] read-only:bg-[#f6f8fb]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block font-bold text-[#17223a]">
                      {classificationType === 'VOUCHER'
                        ? 'Voucher No'
                        : 'Reference No'}
                    </label>
                    <input
                      readOnly
                      value={
                        classificationLoading
                          ? 'Generating...'
                          : classificationReference
                      }
                      className="w-full rounded-lg border border-[#e8edf3] bg-[#f6f8fb] px-3 py-2.5 text-[#758195]"
                    />
                  </div>

                  {classificationType === 'VOUCHER' && (
                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Voucher ID *
                      </label>
                      <input
                        required
                        maxLength={100}
                        value={voucherId}
                        onChange={(event) => setVoucherId(event.target.value)}
                        placeholder="Enter Voucher ID"
                        className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block font-bold text-[#17223a]">
                      Description
                    </label>
                    <input
                      required
                      maxLength={500}
                      value={classificationDescription}
                      readOnly={classificationExpense.status !== 'DRAFT'}
                      onChange={(event) =>
                        setClassificationDescription(event.target.value)
                      }
                      className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 outline-none focus:border-[#173e48] read-only:bg-[#f6f8fb]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block font-bold text-[#17223a]">
                      Payment Mode
                    </label>
                    <input
                      readOnly
                      value={classificationExpense.payment_mode || 'Not specified'}
                      className="w-full rounded-lg border border-[#e8edf3] bg-[#f6f8fb] px-3 py-2.5 text-[#758195]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block font-bold text-[#17223a]">
                      Amount
                    </label>
                    <input
                      readOnly
                      value={formatINR(
                        Number(classificationExpense.total_amount || 0),
                      )}
                      className="w-full rounded-lg border border-[#e8edf3] bg-[#f6f8fb] px-3 py-2.5 font-bold text-[#173e48]"
                    />
                  </div>

                  {classificationType === 'VOUCHER' && (
                    <div>
                      <label className="mb-1 block font-bold text-[#17223a]">
                        Upload Expense Proof *
                      </label>
                      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#b8c9c5] bg-[#f9fafc] px-3 py-3 text-xs font-semibold text-[#173e48] hover:bg-[#edf6f4]">
                        <Upload className="h-4 w-4" />
                        Select PDF, JPG or PNG files
                        <input
                          type="file"
                          multiple
                          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                          onChange={handleVoucherProofSelection}
                          className="sr-only"
                        />
                      </label>
                      <div className="mt-2 space-y-2">
                        {voucherProofFiles.map(({ file, previewUrl }) => (
                          <div
                            key={`${file.name}-${file.lastModified}-${file.size}`}
                            className="flex items-center justify-between gap-3 rounded-lg border border-[#e8edf3] px-3 py-2"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {previewUrl && (
                                <Image
                                  src={previewUrl}
                                  alt={`Preview of ${file.name}`}
                                  width={40}
                                  height={40}
                                  unoptimized
                                  className="h-10 w-10 rounded object-cover"
                                />
                              )}
                              <span className="truncate text-[#17223a]">
                                {file.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeVoucherProof(file)}
                              aria-label={`Remove ${file.name}`}
                              className="shrink-0 rounded-md p-1 text-red-600 hover:bg-red-50"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {classificationError && (
                    <p
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700"
                    >
                      {classificationError}
                    </p>
                  )}

                  <div className="flex justify-end gap-2 border-t border-[#e8edf3] pt-3">
                    <button
                      type="button"
                      onClick={closeClassificationForm}
                      disabled={classificationSubmitting}
                      className="rounded-lg border border-[#e8edf3] px-4 py-2.5 text-xs font-semibold text-[#758195]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={
                        classificationSubmitting ||
                        classificationLoading ||
                        !classificationReference
                      }
                      className="rounded-lg bg-[#173e48] px-4 py-2.5 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {classificationSubmitting
                        ? 'Saving...'
                        : classificationType === 'VOUCHER'
                          ? 'Save Voucher'
                          : 'Save Non-Voucher'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {showCategoryModal && (
            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0a2025]/60 p-4 backdrop-blur-sm">
              <div className="w-full max-w-md space-y-4 rounded-xl bg-white p-6 shadow-2xl">
                <div className="flex items-center justify-between border-b border-[#e8edf3] pb-3">
                  <h3 className="text-sm font-bold text-[#17223a]">
                    Create Expense Category
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowCategoryModal(false)}
                    className="rounded-lg p-1 hover:bg-gray-100"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <form onSubmit={handleCreateCategory} className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-bold">
                      Category Name *
                    </label>
                    <input
                      required
                      maxLength={100}
                      value={categoryName}
                      onChange={(event) =>
                        setCategoryName(event.target.value)
                      }
                      placeholder="e.g. Office Rent"
                      className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 text-sm outline-none focus:border-[#173e48]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold">
                      Expense Ledger Account *
                    </label>
                    <select
                      required
                      value={categoryAccountId}
                      onChange={(event) =>
                        setCategoryAccountId(event.target.value)
                      }
                      className="w-full rounded-lg border border-[#e8edf3] px-3 py-2.5 text-sm outline-none focus:border-[#173e48]"
                    >
                      <option value="">Select expense account</option>
                      {ledgerAccounts.map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.code} - {account.name}
                        </option>
                      ))}
                    </select>

                    {ledgerAccounts.length === 0 && (
                      <p className="mt-1 text-[11px] text-amber-700">
                        No active expense ledger accounts found.
                      </p>
                    )}
                  </div>

                  {categoryError && (
                    <p
                      role="alert"
                      className="text-xs font-semibold text-red-600"
                    >
                      {categoryError}
                    </p>
                  )}

                  <div className="flex justify-end gap-2 border-t border-[#e8edf3] pt-3">
                    <button
                      type="button"
                      onClick={() => setShowCategoryModal(false)}
                      className="rounded-lg border border-[#e8edf3] px-4 py-2 text-xs font-semibold"
                    >
                      Cancel
                    </button>

                    <button
                      type="submit"
                      disabled={submitting || ledgerAccounts.length === 0}
                      className="rounded-lg bg-[#173e48] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {submitting ? 'Creating...' : 'Create Category'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {selectedExpense && (
            <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-[#0a2025]/60 p-4 backdrop-blur-sm">
              <div className="my-auto w-full max-w-xl space-y-4 rounded-xl bg-white p-6 shadow-2xl">
                <div className="flex items-center justify-between border-b border-[#e8edf3] pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#17223a]">
                      Expense Details
                    </h3>
                    <p className="mt-1 font-mono text-xs text-[#173e48]">
                      {getDisplayedExpenseNumber(selectedExpense)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedExpense(null)}
                    className="rounded-lg p-1 hover:bg-gray-100"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs">
                  <div>
                    <p className="text-[#8993a5]">Category</p>
                    <p className="mt-1 font-semibold">
                      {selectedExpense.category?.name || '-'}
                    </p>
                  </div>

                  <div>
                    <p className="text-[#8993a5]">Status</p>
                    <p className="mt-1 font-bold">
                      {selectedExpense.status}
                    </p>
                  </div>

                  <div>
                    <p className="text-[#8993a5]">Description</p>
                    <p className="mt-1 font-semibold">
                      {selectedExpense.description}
                    </p>
                  </div>

                  <div>
                    <p className="text-[#8993a5]">Date</p>
                    <p className="mt-1 font-semibold">
                      {formatDate(selectedExpense.expense_date)}
                    </p>
                  </div>

                  <div>
                    <p className="text-[#8993a5]">Vendor</p>
                    <p className="mt-1 font-semibold">
                      {selectedExpense.vendor?.name || '-'}
                    </p>
                  </div>

                  <div>
                    <p className="text-[#8993a5]">Expense Type</p>
                    <p className="mt-1 font-semibold">
                      {selectedExpense.expense_type}
                    </p>
                  </div>

                  <div>
                    <p className="text-[#8993a5]">Bill Number</p>
                    <p className="mt-1 font-semibold">
                      {selectedExpense.bill_number || '-'}
                    </p>
                  </div>

                  <div>
                    <p className="text-[#8993a5]">Payment Account</p>
                    <p className="mt-1 font-semibold">
                      {selectedExpense.payment_account?.account_name || '-'}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-[#e8edf3] bg-[#f9fafc] p-4">
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span>Taxable Amount</span>
                      <strong>{money(selectedExpense.taxable_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>CGST</span>
                      <strong>{money(selectedExpense.cgst_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>SGST</span>
                      <strong>{money(selectedExpense.sgst_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>IGST</span>
                      <strong>{money(selectedExpense.igst_amount)}</strong>
                    </div>
                    <div className="flex justify-between border-t border-[#e8edf3] pt-3 text-sm font-bold text-[#173e48]">
                      <span>Total Amount</span>
                      <strong>{money(selectedExpense.total_amount)}</strong>
                    </div>
                  </div>
                </div>

                <div>
                  <p className="text-xs text-[#8993a5]">Remarks</p>
                  <p className="mt-1 whitespace-pre-wrap text-xs text-[#17223a]">
                    {selectedExpense.remarks || '-'}
                  </p>
                </div>

                <div>
                  <p className="text-xs text-[#8993a5]">Journal Entry ID</p>
                  <p className="mt-1 break-all font-mono text-[11px] text-[#173e48]">
                    {selectedExpense.journal_entry_id || 'Not posted'}
                  </p>
                </div>

                {selectedExpense.voucher_type && (
                  <div className="rounded-lg border border-[#e8edf3] p-3">
                    <p className="text-xs font-bold text-[#17223a]">
                      {selectedExpense.voucher_type === 'VOUCHER'
                        ? 'Voucher Details and Proofs'
                        : 'Non-Voucher Reference'}
                    </p>
                    {selectedExpense.voucher_type === 'VOUCHER' ? (
                      <div className="mt-2 space-y-2">
                        <div className="grid gap-2 text-xs sm:grid-cols-2">
                          <p>
                            <span className="text-[#8993a5]">Voucher No:</span>{' '}
                            <span className="font-mono font-semibold">
                              {selectedExpense.voucher_no || '-'}
                            </span>
                          </p>
                          <p>
                            <span className="text-[#8993a5]">Voucher ID:</span>{' '}
                            <span className="font-mono font-semibold">
                              {selectedExpense.voucher_id || '-'}
                            </span>
                          </p>
                        </div>
                        {detailProofsLoading ? (
                          <p className="text-xs text-[#758195]">
                            Loading proof files...
                          </p>
                        ) : detailProofsError ? (
                          <p role="alert" className="text-xs text-red-600">
                            {detailProofsError}
                          </p>
                        ) : detailProofs.length > 0 ? (
                          <div className="space-y-2">
                            {detailProofs.map((attachment) => (
                              <div
                                key={attachment.id}
                                className="flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="min-w-0 truncate text-[#758195]">
                                  {attachment.file_name}
                                </span>
                                <div className="flex shrink-0 gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleOpenProof(attachment)
                                    }
                                    className="font-semibold text-[#173e48] hover:underline"
                                  >
                                    View
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleDownloadProof(attachment)
                                    }
                                    className="font-semibold text-[#173e48] hover:underline"
                                  >
                                    Download
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-[#758195]">
                            No voucher proof files found.
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="mt-1 font-mono text-xs text-[#758195]">
                        {selectedExpense.non_voucher_reference || '-'}
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setSelectedExpense(null)}
                  className="w-full rounded-lg bg-[#173e48] py-2.5 text-xs font-bold text-white hover:bg-[#214e58]"
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}