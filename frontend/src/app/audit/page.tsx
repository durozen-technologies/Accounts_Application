
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Activity,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Filter,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

import api from '../../lib/api';
import { useAuthStore } from '../../store/auth.store';
import Header from '../../components/Header';
import Sidebar from '../../components/Sidebar';

interface AuditUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface AuditRecord {
  id: string;
  user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
  user: AuditUser | null;
}

interface Pagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface AuditResponse {
  data: AuditRecord[];
  pagination: Pagination;
}

const getNewValue = (record: AuditRecord, key: string): string | null => {
  const value = record.new_values?.[key];

  if (value === null || value === undefined || value === '') {
    return null;
  }

  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : null;
};

const initialPagination: Pagination = {
  total: 0,
  page: 1,
  limit: 20,
  totalPages: 0,
};

export default function AuditPage() {
  const router = useRouter();
  const { user, isLoading: authLoading } = useAuthStore();

  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [pagination, setPagination] = useState(initialPagination);

  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [userId, setUserId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');

  const [selectedRecord, setSelectedRecord] =
    useState<AuditRecord | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!authLoading && user && user.role !== 'CEO') {
      router.replace('/');
    }
  }, [authLoading, user, router]);

  const fetchAuditLogs = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');

    try {
      const params: Record<string, string | number> = {
        page,
        limit: pagination.limit,
      };

      if (action) params.action = action;
      if (entityType) params.entityType = entityType;
      if (userId) params.userId = userId;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const response = await api.get('/audit', { params });

      const result: AuditResponse = response.data.data;

      setRecords(result.data || []);
      setPagination(result.pagination || initialPagination);
    } catch (err: unknown) {
      console.error('Failed to load audit logs:', err);
      setError('Unable to load audit logs. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [action, entityType, userId, startDate, endDate, pagination.limit]);

  useEffect(() => {
    if (authLoading || !user || user.role !== 'CEO') return;

    void fetchAuditLogs(1);
  }, [authLoading, user, fetchAuditLogs]);

  const filteredRecords = useMemo(() => {
    const term = search.trim().toLowerCase();

    if (!term) return records;

    return records.filter((record) =>
      [
        record.action,
        record.entity_type,
        record.entity_id,
        record.ip_address,
        record.user?.name,
        record.user?.email,
        getNewValue(record, 'email'),
        getNewValue(record, 'reason'),
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term)),
    );
  }, [records, search]);

  const resetFilters = () => {
    setAction('');
    setEntityType('');
    setUserId('');
    setStartDate('');
    setEndDate('');
    setSearch('');
  };

  const formatDate = (value: string) =>
    new Date(value).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

  const actionStyle = (value: string) => {
    if (value.includes('FAILED')) {
      return 'bg-red-50 text-red-700 border-red-100';
    }

    if (value.includes('LOGIN') || value.includes('REACTIVATED')) {
      return 'bg-emerald-50 text-emerald-700 border-emerald-100';
    }

    if (value.includes('DEACTIVATED') || value.includes('RESET')) {
      return 'bg-amber-50 text-amber-700 border-amber-100';
    }

    return 'bg-blue-50 text-blue-700 border-blue-100';
  };

  if (authLoading || !user || user.role !== 'CEO') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex items-center gap-2 text-xs font-medium text-[#758195]">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Verifying administrator access...
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="min-w-0 flex-1">
        <Header
          eyebrow="Security & Administration"
          title="Audit Logs"
          subtitle="Monitor user activities and system events"
        />

        <div className="mx-auto max-w-[1600px] space-y-5 p-3 sm:p-5 lg:p-7">

          {/* Page Heading */}
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#173e48]" />
                <h2 className="text-base font-bold text-[#17223a]">
                  System Activity
                </h2>
              </div>
              <p className="mt-1 text-xs text-[#758195]">
                Review authentication, account and administrative events.
              </p>
            </div>

            <button
              onClick={() => fetchAuditLogs(pagination.page)}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#dfe5ed] bg-white px-3 py-2 text-xs font-semibold text-[#334155] shadow-sm transition hover:bg-gray-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Summary */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                  Total Events
                </p>
                <Activity className="h-4 w-4 text-[#2769d7]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-[#17223a]">
                {pagination.total.toLocaleString('en-IN')}
              </p>
              <p className="mt-1 text-[10px] text-[#8993a5]">
                Matching audit records
              </p>
            </div>

            <div className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                  Current Page
                </p>
                <CalendarDays className="h-4 w-4 text-[#1b9e76]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-[#17223a]">
                {pagination.page}
                <span className="ml-1 text-sm font-medium text-[#8993a5]">
                  / {pagination.totalPages}
                </span>
              </p>
              <p className="mt-1 text-[10px] text-[#8993a5]">
                Paginated results
              </p>
            </div>

            <div className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">
                  Records Per Page
                </p>
                <Clock className="h-4 w-4 text-[#d5ad78]" />
              </div>
              <select
                value={pagination.limit}
                onChange={(event) => {
                  const limit = Number(event.target.value);
                  setPagination((previous) => ({
                    ...previous,
                    limit,
                    page: 1,
                  }));
                }}
                className="mt-2 rounded-md border border-[#e8edf3] bg-white px-2 py-1.5 text-sm font-bold text-[#17223a] outline-none focus:border-[#2769d7]"
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <p className="mt-1 text-[10px] text-[#8993a5]">
                Entries displayed per page
              </p>
            </div>
          </div>

          {/* Filters */}
          <section className="rounded-xl border border-[#e8edf3] bg-white p-4 shadow-sm">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-[#173e48]" />
                <h3 className="text-xs font-bold text-[#17223a]">
                  Filter Audit Records
                </h3>
              </div>

              <button
                onClick={resetFilters}
                className="flex items-center gap-1 text-[10px] font-semibold text-[#2769d7] hover:underline"
              >
                <X className="h-3 w-3" />
                Clear filters
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  Action
                </label>
                <select
                  value={action}
                  onChange={(event) => setAction(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                >
                  <option value="">All Actions</option>
                  <option value="LOGIN">LOGIN</option>
                  <option value="LOGOUT">LOGOUT</option>
                  <option value="LOGIN_FAILED">LOGIN_FAILED</option>
                  <option value="TOKEN_REFRESH">TOKEN_REFRESH</option>
                  <option value="PASSWORD_CHANGE">PASSWORD_CHANGE</option>
                  <option value="ACCOUNTANT_PASSWORD_RESET">ACCOUNTANT_PASSWORD_RESET</option>
                  <option value="ACCOUNTANT_DEACTIVATED">ACCOUNTANT_DEACTIVATED</option>
                  <option value="ACCOUNTANT_REACTIVATED">ACCOUNTANT_REACTIVATED</option>
                  <option value="CEO_PASSWORD_RESET_VIA_CLI">CEO_PASSWORD_RESET_VIA_CLI</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  Entity Type
                </label>
                <select
                  value={entityType}
                  onChange={(event) => setEntityType(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                >
                  <option value="">All Entities</option>
                  <option value="AUTH">AUTH</option>
                  <option value="USER">USER</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  User ID
                </label>
                <input
                  value={userId}
                  onChange={(event) => setUserId(event.target.value)}
                  placeholder="Enter user UUID"
                  className="w-full rounded-lg border border-[#e8edf3] px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  Start Date
                </label>
                <input
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(event) => setStartDate(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[10px] font-semibold text-[#758195]">
                  End Date
                </label>
                <input
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(event) => setEndDate(event.target.value)}
                  className="w-full rounded-lg border border-[#e8edf3] px-3 py-2 text-xs outline-none focus:border-[#2769d7]"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8993a5]" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search current page by user, action, entity or IP..."
                  className="w-full rounded-lg border border-[#e8edf3] py-2 pl-9 pr-3 text-xs outline-none focus:border-[#2769d7]"
                />
              </div>

              <button
                onClick={() => fetchAuditLogs(1)}
                disabled={loading}
                className="rounded-lg bg-[#173e48] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#245762] disabled:opacity-50"
              >
                Apply Filters
              </button>
            </div>
          </section>

          {/* Audit Table */}
          <section className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-[#edf0f4] px-4 py-3">
              <div>
                <h3 className="text-xs font-bold text-[#17223a]">
                  Audit Activity
                </h3>
                <p className="mt-0.5 text-[10px] text-[#8993a5]">
                  Latest system events first
                </p>
              </div>
              <span className="rounded-full bg-[#edf6f4] px-2.5 py-1 text-[10px] font-semibold text-[#173e48]">
                {filteredRecords.length} records shown
              </span>
            </div>

            {error && (
              <div className="m-4 rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-700">
                {error}
                <button
                  onClick={() => fetchAuditLogs(pagination.page)}
                  className="ml-2 font-bold underline"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left">
                <thead className="bg-[#f8fafc]">
                  <tr className="border-b border-[#edf0f4]">
                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">Date & Time</th>
                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">User</th>
                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">Action</th>
                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">Entity</th>
                    <th className="px-4 py-3 text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">IP Address</th>
                    <th className="px-4 py-3 text-right text-[10px] font-bold uppercase tracking-wider text-[#8993a5]">Details</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#edf0f4]">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-xs text-[#8993a5]">
                        <RefreshCw className="mx-auto mb-2 h-5 w-5 animate-spin" />
                        Loading audit records...
                      </td>
                    </tr>
                  ) : filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-xs text-[#8993a5]">
                        No audit records found.
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((record) => {
                      const failedLoginEmail = record.action === 'LOGIN_FAILED'
                        ? getNewValue(record, 'email')
                        : null;
                      const failedLoginReason = record.action === 'LOGIN_FAILED'
                        ? getNewValue(record, 'reason')
                        : null;

                      return (
                      <tr key={record.id} className="transition hover:bg-[#fafbfd]">
                        <td className="whitespace-nowrap px-4 py-3 text-[10px] font-medium text-[#526078]">
                          {formatDate(record.created_at)}
                        </td>

                        <td className="px-4 py-3">
                          <p className="text-xs font-semibold text-[#17223a]">
                            {record.user?.name || 'Unknown User'}
                          </p>
                          <p className="mt-0.5 text-[10px] text-[#8993a5]">
                            {failedLoginEmail || record.user?.email || 'No user account'}
                          </p>
                          {failedLoginReason && (
                            <p className="mt-1 text-[9px] font-semibold text-red-600">
                              {failedLoginReason}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-md border px-2 py-1 text-[9px] font-bold ${actionStyle(record.action)}`}>
                            {record.action}
                          </span>
                        </td>

                        <td className="px-4 py-3">
                          <p className="text-xs font-semibold text-[#526078]">
                            {record.entity_type}
                          </p>
                          <p className="mt-0.5 max-w-[150px] truncate text-[9px] text-[#8993a5]">
                            {record.entity_id || '—'}
                          </p>
                        </td>

                        <td className="px-4 py-3 text-xs text-[#526078]">
                          {record.ip_address || '—'}
                        </td>

                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => setSelectedRecord(record)}
                            title="View audit details"
                            className="inline-flex items-center gap-1 rounded-md border border-[#dfe5ed] px-2.5 py-1.5 text-[10px] font-semibold text-[#2769d7] hover:bg-blue-50"
                          >
                            <Eye className="h-3 w-3" />
                            View
                          </button>
                        </td>
                      </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex flex-col items-center justify-between gap-3 border-t border-[#edf0f4] px-4 py-3 sm:flex-row">
              <p className="text-[10px] text-[#758195]">
                Page {pagination.page} of {pagination.totalPages || 1}
                {' · '}
                {pagination.total} total records
              </p>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => fetchAuditLogs(pagination.page - 1)}
                  disabled={loading || pagination.page <= 1}
                  className="flex items-center gap-1 rounded-md border border-[#dfe5ed] px-3 py-2 text-[10px] font-semibold text-[#526078] hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3 w-3" />
                  Previous
                </button>

                <button
                  onClick={() => fetchAuditLogs(pagination.page + 1)}
                  disabled={loading || pagination.page >= pagination.totalPages}
                  className="flex items-center gap-1 rounded-md border border-[#dfe5ed] px-3 py-2 text-[10px] font-semibold text-[#526078] hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3 w-3" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Audit Detail Modal */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3 backdrop-blur-sm"
          onClick={() => setSelectedRecord(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="audit-detail-title"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="sticky top-0 flex items-center justify-between border-b border-[#edf0f4] bg-white px-5 py-4">
              <div>
                <h3 id="audit-detail-title" className="text-sm font-bold text-[#17223a]">
                  Audit Record Details
                </h3>
                <p className="mt-1 text-[10px] text-[#8993a5]">
                  Complete event information
                </p>
              </div>

              <button
                onClick={() => setSelectedRecord(null)}
                aria-label="Close details"
                className="rounded-lg p-2 text-[#758195] hover:bg-gray-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              {selectedRecord.action === 'LOGIN_FAILED' && (
                <section className="rounded-lg border border-red-100 bg-red-50 p-4">
                  <h4 className="text-xs font-bold text-red-800">Failed Login Details</h4>
                  <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">Attempted Email</dt>
                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {getNewValue(selectedRecord, 'email') || 'Not recorded'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">Failure Reason</dt>
                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {getNewValue(selectedRecord, 'reason') || 'Not recorded'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">IP Address</dt>
                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {selectedRecord.ip_address || 'Not recorded'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[9px] font-bold uppercase text-red-600">Date & Time</dt>
                      <dd className="mt-1 text-xs font-semibold text-red-900">
                        {formatDate(selectedRecord.created_at)}
                      </dd>
                    </div>
                  </dl>
                </section>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg bg-[#f8fafc] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">Action</p>
                  <p className="mt-1 text-xs font-bold text-[#17223a]">
                    {selectedRecord.action}
                  </p>
                </div>

                <div className="rounded-lg bg-[#f8fafc] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">Entity Type</p>
                  <p className="mt-1 text-xs font-bold text-[#17223a]">
                    {selectedRecord.entity_type}
                  </p>
                </div>

                <div className="rounded-lg bg-[#f8fafc] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">User</p>
                  <p className="mt-1 text-xs font-bold text-[#17223a]">
                    {selectedRecord.user?.name || 'Unknown User'}
                  </p>
                  <p className="text-[10px] text-[#758195]">
                    {selectedRecord.user?.email || '—'}
                  </p>
                </div>

                <div className="rounded-lg bg-[#f8fafc] p-3">
                  <p className="text-[9px] font-bold uppercase text-[#8993a5]">IP Address</p>
                  <p className="mt-1 text-xs font-bold text-[#17223a]">
                    {selectedRecord.ip_address || 'Not recorded'}
                  </p>
                </div>
              </div>

              <div>
                <p className="mb-1 text-[10px] font-bold uppercase text-[#8993a5]">Record ID</p>
                <p className="break-all rounded-lg border border-[#edf0f4] p-3 font-mono text-[10px] text-[#526078]">
                  {selectedRecord.id}
                </p>
              </div>

              <div>
                <p className="mb-1 text-[10px] font-bold uppercase text-[#8993a5]">Entity ID</p>
                <p className="break-all rounded-lg border border-[#edf0f4] p-3 font-mono text-[10px] text-[#526078]">
                  {selectedRecord.entity_id || '—'}
                </p>
              </div>

              <div>
                <p className="mb-1 text-[10px] font-bold uppercase text-[#8993a5]">Date & Time</p>
                <p className="rounded-lg border border-[#edf0f4] p-3 text-xs text-[#526078]">
                  {formatDate(selectedRecord.created_at)}
                </p>
              </div>

              {(['old_values', 'new_values'] as const).map((key) => (
                <div key={key}>
                  <p className="mb-1 text-[10px] font-bold uppercase text-[#8993a5]">
                    {key === 'old_values' ? 'Previous Values' : 'New Values'}
                  </p>
                  <pre className="max-h-64 overflow-auto rounded-lg border border-[#edf0f4] bg-[#f8fafc] p-3 text-[10px] leading-5 text-[#526078]">
                    {selectedRecord[key]
                      ? JSON.stringify(selectedRecord[key], null, 2)
                      : 'No data recorded'}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
