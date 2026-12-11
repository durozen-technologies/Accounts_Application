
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
  FileText,
  X,
  RefreshCw,
  Eye,
  CheckCircle,
  Search,
} from 'lucide-react';

interface VendorBill {
  id: string;
  bill_number: string;
  vendor_bill_number?: string;
  vendor_id?: string;
  vendor?: { name: string };
  bill_date: string;
  total_amount: number;
  balance_due: number;
  status: string;
}

interface VendorDebitNote {
  id: string;
  note_number: string;
  vendor_id: string;
  bill_id: string;
  vendor?: { name: string };
  bill?: VendorBill;
  note_date: string;
  reason: string;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  total_amount: number;
  status: string;
  journal_entry_id?: string | null;
  journal_entry?: { status: string } | null;
}

interface VendorDebitNotesPageResult {
  records: VendorDebitNote[];
  currentPage: number;
  limit: number;
  rowsPerPage: number;
  totalRecords: number;
  totalPages: number;
}

interface ApiErrorResponse {
  error?: { message?: string | string[] };
  message?: string | string[];
}

function getErrorMessage(err: unknown, fallback: string): string {
  const data = axios.isAxiosError<ApiErrorResponse>(err)
    ? err.response?.data
    : undefined;

  const message = data?.error?.message ?? data?.message;

  if (Array.isArray(message)) return message.join(', ');
  return typeof message === 'string' ? message : fallback;
}

function getResponseData<T>(response: unknown): T {
  const result = response as {
    data?: { data?: { data?: T } | T } | T;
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

function getTodayDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

export default function VendorDebitNotesPage() {
  const activeFinancialYear = useFinancialYearStore(
    (state) => state.activeFinancialYear,
  );
  const fetchFinancialYears = useFinancialYearStore(
    (state) => state.fetchFinancialYears,
  );
  const [notes, setNotes] = useState<VendorDebitNote[]>([]);
  const [bills, setBills] = useState<VendorBill[]>([]);
  const [loading, setLoading] = useState(true);
  const [notesLoading, setNotesLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const appliedSearchRef = React.useRef('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [pageInfo, setPageInfo] = useState({
    totalRecords: 0,
    totalPages: 0,
  });
  const effectiveSearch = debouncedSearch;

  useEffect(() => {
    const nextSearch = search.trim().length >= 2 ? search.trim() : '';
    const timeout = window.setTimeout(() => {
      setCurrentPage(1);
      if (appliedSearchRef.current === nextSearch) {
        setNotesLoading(false);
        return;
      }

      appliedSearchRef.current = nextSearch;
      setDebouncedSearch(nextSearch);
    }, 250);

    return () => window.clearTimeout(timeout);
  }, [search]);

  const [showModal, setShowModal] = useState(false);
  const [showViewModal, setShowViewModal] = useState(false);
  const [selectedNote, setSelectedNote] =
    useState<VendorDebitNote | null>(null);

  const [billId, setBillId] = useState('');
  const [noteDate, setNoteDate] = useState('');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [postingId, setPostingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');

  const fetchBills = useCallback(async () => {
    const billsRes = await api.get('/vendor-bills');
    const billData = getResponseData<VendorBill[]>(billsRes);
    if (!Array.isArray(billData)) {
      throw new Error('Vendor bills response has an invalid structure.');
    }
    const availableBills = billData.filter(
      (bill) =>
        ['POSTED', 'PARTIALLY_PAID'].includes(bill.status) &&
        Number(bill.balance_due) > 0,
    );

    return availableBills;
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setNotesLoading(true);
    setNotes([]);
    setPageError('');

    try {
      const availableBills = await fetchBills();
      setBills(availableBills);

      setBillId((previous) =>
        availableBills.some((bill) => bill.id === previous)
          ? previous
          : availableBills[0]?.id || '',
      );
      setRefreshVersion((version) => version + 1);
    } catch (err: unknown) {
      setPageError(
        getErrorMessage(err, 'Unable to load vendor debit notes.'),
      );
    } finally {
      setLoading(false);
    }
  }, [fetchBills]);

  useEffect(() => {
    void fetchFinancialYears();
    let cancelled = false;

    fetchBills()
      .then((availableBills) => {
        if (cancelled) return;

        setBills(availableBills);

        setBillId((previous) =>
          availableBills.some((bill) => bill.id === previous)
            ? previous
            : availableBills[0]?.id || '',
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;

        setPageError(
          getErrorMessage(err, 'Unable to load vendor debit notes.'),
        );
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [fetchBills, fetchFinancialYears]);

  useEffect(() => {
    let cancelled = false;

    api
      .get('/vendor-debit-notes', {
        params: {
          page: currentPage,
          limit: rowsPerPage,
          status: statusFilter === 'ALL' ? undefined : statusFilter,
          search: effectiveSearch || undefined,
        },
      })
      .then((response) => {
        const data = getResponseData<VendorDebitNotesPageResult>(response);
        if (
          !data ||
          !Array.isArray(data.records) ||
          !Number.isInteger(data.currentPage) ||
          !Number.isInteger(data.limit) ||
          !Number.isInteger(data.rowsPerPage) ||
          !Number.isInteger(data.totalRecords) ||
          !Number.isInteger(data.totalPages)
        ) {
          throw new Error('Vendor debit notes response has an invalid structure.');
        }

        if (cancelled) return;
        setNotes(data.records);
        setPageInfo({
          totalRecords: data.totalRecords,
          totalPages: data.totalPages,
        });
        if (data.limit !== rowsPerPage) {
          setNotesLoading(true);
          setRowsPerPage(data.limit);
        }
        if (data.currentPage !== currentPage) {
          setNotesLoading(true);
          setCurrentPage(data.currentPage);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setNotes([]);
        setPageError(
          getErrorMessage(err, 'Unable to load vendor debit notes.'),
        );
      })
      .finally(() => {
        if (!cancelled) {
          setNotesLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentPage, effectiveSearch, refreshVersion, rowsPerPage, statusFilter]);

  const handleRefresh = () => {
    void loadData();
  };

  const selectedBill = bills.find((bill) => bill.id === billId);

  const resetForm = () => {
    const today = getTodayDate();
    const defaultDate =
      activeFinancialYear &&
      today >= activeFinancialYear.start_date &&
      today <= activeFinancialYear.end_date
        ? today
        : activeFinancialYear?.start_date || today;
    setBillId(bills[0]?.id || '');
    setNoteDate(defaultDate);
    setReason('');
    setAmount('');
    setFormError('');
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError('');

    const numericAmount = Number(amount);

    if (!billId) {
      setFormError('Please select a vendor bill.');
      return;
    }

    if (!reason.trim()) {
      setFormError('Please enter the debit note reason.');
      return;
    }

    if (!noteDate) {
      setFormError('Please select the note date.');
      return;
    }

    if (
      activeFinancialYear &&
      (noteDate < activeFinancialYear.start_date ||
        noteDate > activeFinancialYear.end_date)
    ) {
      setFormError(
        `Debit note date must be within active financial year ${activeFinancialYear.name}`,
      );
      return;
    }

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError('Enter a valid debit note amount.');
      return;
    }

    if (
      selectedBill &&
      numericAmount > Number(selectedBill.balance_due)
    ) {
      setFormError('Amount cannot exceed the outstanding bill balance.');
      return;
    }

    setSubmitting(true);

    try {
      await api.post('/vendor-debit-notes', {
        bill_id: billId,
        note_date: noteDate,
        reason: reason.trim(),
        amount: numericAmount,
      });

      window.alert('Vendor debit note created successfully.');

      setShowModal(false);
      resetForm();
      await loadData();
    } catch (err: unknown) {
      setFormError(
        getErrorMessage(err, 'Failed to create vendor debit note.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleView = async (id: string) => {
    setSelectedNote(null);
    setShowViewModal(true);

    try {
      const response = await api.get(`/vendor-debit-notes/${id}`);
      const data = getResponseData<VendorDebitNote>(response);
      setSelectedNote(data);
    } catch (err: unknown) {
      setShowViewModal(false);
      setPageError(
        getErrorMessage(err, 'Unable to load debit note details.'),
      );
    }
  };

  const handlePost = async (note: VendorDebitNote) => {
    if (note.status !== 'DRAFT') return;

    const confirmed = window.confirm(
      `Post vendor debit note ${note.note_number} for ${formatINR(note.total_amount)}?\n\nThis will create an accounting journal entry and reduce the vendor bill balance.`,
    );

    if (!confirmed) return;

    setPostingId(note.id);
    setPageError('');

    try {
      await api.post(`/vendor-debit-notes/${note.id}/post`);

      window.alert('Vendor debit note posted successfully.');

      if (selectedNote?.id === note.id) {
        const response = await api.get(`/vendor-debit-notes/${note.id}`);
        setSelectedNote(getResponseData<VendorDebitNote>(response));
      }

      await loadData();
    } catch (err: unknown) {
      setPageError(
        getErrorMessage(err, 'Failed to post vendor debit note.'),
      );
    } finally {
      setPostingId(null);
    }
  };

  const inputClass =
    'w-full px-3 py-2.5 rounded-lg border border-[#e8edf3] outline-none text-[#17223a] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48]/20';

  const labelClass = 'block font-bold text-[#17223a] mb-1';

  const taxTotal = (note: VendorDebitNote) =>
    Number(note.cgst_amount || 0) +
    Number(note.sgst_amount || 0) +
    Number(note.igst_amount || 0);

  const getDisplayedStatus = (note: VendorDebitNote) =>
    note.journal_entry?.status === 'REVERSED' ? 'REVERSED' : note.status;

  const firstRecord =
    pageInfo.totalRecords === 0
      ? 0
      : (currentPage - 1) * rowsPerPage + 1;
  const lastRecord = Math.min(
    currentPage * rowsPerPage,
    pageInfo.totalRecords,
  );

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="ACCOUNTS PAYABLE"
          title="Vendor Debit Notes"
          subtitle="Record purchase returns, reduce vendor payables and manage debit notes"
        />

        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div>
                <h2 className="text-sm font-bold text-[#17223a]">
                  Debit Notes Register
                </h2>
                <p className="text-xs text-[#8993a5] mt-1">
                  Create and post debit notes against posted vendor bills
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-[#17223a]">
                <span className="whitespace-nowrap">Rows Per Page</span>
                <select
                  value={rowsPerPage}
                  onChange={(event) => {
                    setRowsPerPage(Number(event.target.value));
                    setCurrentPage(1);
                    setNotesLoading(true);
                  }}
                  className="rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs text-[#17223a] outline-none focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48]/20"
                >
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={30}>30</option>
                </select>
              </label>
            </div>

            <button
              onClick={() => {
                resetForm();
                setShowModal(true);
              }}
              disabled={bills.length === 0}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#173e48] text-white text-xs font-semibold hover:bg-[#214e58] disabled:opacity-50"
            >
              <PlusCircle className="h-4 w-4" />
              Create Debit Note
            </button>
          </div>

          {pageError && (
            <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm flex justify-between gap-3">
              <p>{pageError}</p>
              <button
                onClick={handleRefresh}
                className="font-bold underline shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <label className="relative flex-1">
              <span className="block text-xs font-semibold text-[#17223a] mb-1.5">
                Search
              </span>
              <Search className="absolute left-3 top-[34px] h-4 w-4 text-[#8993a5]" />
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  const nextSearch = event.target.value;
                  const trimmedSearch = nextSearch.trim();
                  const nextEffectiveSearch =
                    trimmedSearch.length >= 2 ? trimmedSearch : '';
                  setSearch(nextSearch);
                  if (
                    nextEffectiveSearch !== effectiveSearch ||
                    currentPage !== 1
                  ) {
                    setNotesLoading(true);
                    setPageError('');
                  }
                }}
                placeholder="Search debit note, vendor or bill"
                className="w-full rounded-lg border border-[#e8edf3] bg-white py-2.5 pl-9 pr-3 text-xs text-[#17223a] outline-none focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48]/20"
              />
            </label>

            <label className="w-full sm:w-52">
              <span className="block text-xs font-semibold text-[#17223a] mb-1.5">
                Status
              </span>
              <select
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value);
                  setCurrentPage(1);
                  setNotesLoading(true);
                  setPageError('');
                }}
                className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2.5 text-xs text-[#17223a] outline-none focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48]/20"
              >
                <option value="ALL">All Statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="POSTED">Posted</option>
                <option value="REVERSED">Reversed</option>
              </select>
            </label>
          </div>

          <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-left text-xs">
                <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                  <tr>
                    <th className="py-3.5 px-4">Debit Note #</th>
                    <th className="py-3.5 px-4">Vendor</th>
                    <th className="py-3.5 px-4">Vendor Bill</th>
                    <th className="py-3.5 px-4">Note Date</th>
                    <th className="py-3.5 px-4 text-right">Taxable</th>
                    <th className="py-3.5 px-4 text-right">GST</th>
                    <th className="py-3.5 px-4 text-right">Total</th>
                    <th className="py-3.5 px-4 text-center">Status</th>
                    <th className="py-3.5 px-4 text-center">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#e8edf3]">
                  {loading || notesLoading ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-[#758195]">
                        <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
                        Loading debit notes...
                      </td>
                    </tr>
                  ) : notes.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-[#758195]">
                        {effectiveSearch || statusFilter !== 'ALL'
                          ? 'No records found.'
                          : 'No vendor debit notes recorded yet.'}
                      </td>
                    </tr>
                  ) : (
                    notes.map((note) => (
                      <tr key={note.id} className="hover:bg-[#edf6f4]/40">
                        <td className="py-3.5 px-4 font-mono font-bold text-[#173e48]">
                          {note.note_number}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-[#17223a]">
                          {note.vendor?.name || '-'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[#758195]">
                          {note.bill?.bill_number ||
                            bills.find((bill) => bill.id === note.bill_id)?.bill_number ||
                            '-'}
                        </td>
                        <td className="py-3.5 px-4 text-[#758195]">
                          {formatDate(note.note_date)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          {formatINR(note.taxable_amount)}
                        </td>
                        <td className="py-3.5 px-4 text-right text-[#758195]">
                          {formatINR(taxTotal(note))}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-[#17223a]">
                          {formatINR(note.total_amount)}
                        </td>
                        <td className="py-3.5 px-4 text-center">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                              getDisplayedStatus(note) === 'POSTED'
                                ? 'bg-green-50 text-green-700 border-green-200'
                                : getDisplayedStatus(note) === 'REVERSED'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : 'bg-[#fff4df] text-[#c18a2a] border-[#d49422]/20'
                            }`}
                          >
                            {getDisplayedStatus(note)}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              title="View debit note"
                              onClick={() => void handleView(note.id)}
                              className="p-2 rounded-lg border border-[#e8edf3] text-[#173e48] hover:bg-[#edf6f4]"
                            >
                              <Eye className="h-4 w-4" />
                            </button>

                            {note.status === 'DRAFT' && (
                              <button
                                type="button"
                                disabled={postingId === note.id}
                                onClick={() => void handlePost(note)}
                                className="px-3 py-2 rounded-lg bg-[#173e48] text-white text-[10px] font-bold disabled:opacity-50"
                              >
                                {postingId === note.id ? 'Posting...' : 'Post'}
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
            <div className="flex flex-col gap-3 border-t border-[#e8edf3] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs text-[#758195]">
                <span>
                  Total records: {pageInfo.totalRecords} (showing {firstRecord}–{lastRecord})
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <span className="text-xs text-[#758195]">
                  Page {pageInfo.totalRecords === 0 ? 0 : currentPage} of {pageInfo.totalPages}
                </span>
                <button
                  type="button"
                  disabled={loading || notesLoading || currentPage <= 1}
                  onClick={() => {
                    setNotesLoading(true);
                    setPageError('');
                    setCurrentPage((page) => Math.max(1, page - 1));
                  }}
                  className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-semibold text-[#173e48] hover:bg-[#edf6f4] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={
                    loading || notesLoading ||
                    pageInfo.totalPages === 0 ||
                    currentPage >= pageInfo.totalPages
                  }
                  onClick={() => {
                    setNotesLoading(true);
                    setPageError('');
                    setCurrentPage((page) =>
                      Math.min(pageInfo.totalPages, page + 1),
                    );
                  }}
                  className="rounded-lg border border-[#e8edf3] px-3 py-2 text-xs font-semibold text-[#173e48] hover:bg-[#edf6f4] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>

        {showModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-xl w-full p-6 space-y-5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#e8edf3] pb-3">
                <div>
                  <h3 className="text-sm font-bold text-[#17223a] flex items-center gap-2">
                    <FileText className="h-5 w-5 text-[#173e48]" />
                    Create Vendor Debit Note
                  </h3>
                  <p className="text-[11px] text-[#8993a5] mt-1">
                    Select a posted bill and enter the debit amount
                  </p>
                  {activeFinancialYear && (
                    <p className="text-[11px] font-semibold text-[#758195] mt-1">
                      Active FY: {activeFinancialYear.name}
                    </p>
                  )}
                </div>
                <button
                  onClick={() => setShowModal(false)}
                  disabled={submitting}
                  className="p-1 text-[#758195]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleCreate} className="space-y-4 text-xs">
                <div>
                  <label className={labelClass}>Posted Vendor Bill *</label>
                  <select
                    required
                    value={billId}
                    onChange={(e) => setBillId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">Select vendor bill</option>
                    {bills.map((bill) => (
                      <option key={bill.id} value={bill.id}>
                        {bill.bill_number} — {bill.vendor?.name || 'Vendor'} — Balance: {formatINR(bill.balance_due)}
                      </option>
                    ))}
                  </select>
                  {selectedBill && (
                    <p className="mt-2 text-[#758195]">
                      Outstanding balance:{' '}
                      <strong className="text-[#173e48]">
                        {formatINR(selectedBill.balance_due)}
                      </strong>
                    </p>
                  )}
                </div>

                <div>
                  <label className={labelClass}>Debit Note Date *</label>
                  <input
                    type="date"
                    required
                    min={activeFinancialYear?.start_date}
                    max={activeFinancialYear?.end_date}
                    value={noteDate}
                    onChange={(e) => setNoteDate(e.target.value)}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className={labelClass}>Reason *</label>
                  <textarea
                    required
                    rows={3}
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Enter purchase return / price adjustment reason"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className={labelClass}>Debit Note Amount (₹) *</label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    max={selectedBill?.balance_due}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="Enter amount including GST"
                    className={inputClass}
                  />
                  {selectedBill && (
                    <p className="mt-1 text-[10px] text-[#8993a5]">
                      Maximum allowed: {formatINR(selectedBill.balance_due)}
                    </p>
                  )}
                </div>

                {formError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                    {formError}
                  </div>
                )}

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    disabled={submitting}
                    className="px-4 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || bills.length === 0}
                    className="px-4 py-2 rounded-lg bg-[#173e48] text-white font-bold disabled:opacity-50"
                  >
                    {submitting ? 'Saving...' : 'Create Debit Note'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {showViewModal && (
          <div className="fixed inset-0 z-[60] bg-[#0a2025]/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#e8edf3] pb-3">
                <div>
                  <h3 className="font-bold text-[#17223a] flex items-center gap-2">
                    <Eye className="h-5 w-5 text-[#173e48]" />
                    Debit Note Details
                  </h3>
                </div>
                <button
                  onClick={() => {
                    setShowViewModal(false);
                    setSelectedNote(null);
                  }}
                  className="p-1 text-[#758195]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {!selectedNote ? (
                <div className="py-10 text-center text-[#758195]">
                  <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
                  Loading debit note...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div>
                      <p className="text-[#8993a5]">Debit Note Number</p>
                      <p className="font-bold text-[#173e48] mt-1">
                        {selectedNote.note_number}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#8993a5]">Status</p>
                      <p className="font-bold mt-1">{selectedNote.status}</p>
                    </div>
                    <div>
                      <p className="text-[#8993a5]">Vendor</p>
                      <p className="font-semibold mt-1">
                        {selectedNote.vendor?.name || '-'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#8993a5]">Date</p>
                      <p className="font-semibold mt-1">
                        {formatDate(selectedNote.note_date)}
                      </p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-[#8993a5]">Reason</p>
                      <p className="font-semibold mt-1 whitespace-pre-wrap">
                        {selectedNote.reason}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#f6f8fb] border border-[#e8edf3] p-4 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span>Taxable Amount</span>
                      <strong>{formatINR(selectedNote.taxable_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>CGST</span>
                      <strong>{formatINR(selectedNote.cgst_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>SGST</span>
                      <strong>{formatINR(selectedNote.sgst_amount)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>IGST</span>
                      <strong>{formatINR(selectedNote.igst_amount)}</strong>
                    </div>
                    <div className="flex justify-between border-t border-[#dce3eb] pt-2 text-sm">
                      <strong>Total Debit Note</strong>
                      <strong className="text-[#173e48]">
                        {formatINR(selectedNote.total_amount)}
                      </strong>
                    </div>
                  </div>

                  {selectedNote.journal_entry_id && (
                    <div className="text-xs text-green-700 flex items-center gap-2">
                      <CheckCircle className="h-4 w-4" />
                      Journal entry created: {selectedNote.journal_entry_id}
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    {selectedNote.status === 'DRAFT' && (
                      <button
                        onClick={() => void handlePost(selectedNote)}
                        disabled={postingId === selectedNote.id}
                        className="px-4 py-2 rounded-lg bg-[#173e48] text-white font-bold text-xs disabled:opacity-50"
                      >
                        {postingId === selectedNote.id ? 'Posting...' : 'Post Debit Note'}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setShowViewModal(false);
                        setSelectedNote(null);
                      }}
                      className="px-4 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-bold text-xs"
                    >
                      Close
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
