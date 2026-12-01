
'use client';

import React, { useCallback, useEffect, useState } from 'react';

import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';

import { formatINR, formatDate } from '../../lib/format';
import api from '../../lib/api';

import { useFinancialYearStore } from '../../store/financial-year.store';

import {
  Scale,
  BookOpen,
  FileCheck2,
  ListTree,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';

// ==========================================
// TYPES
// ==========================================

type AccountingTab = 'TRIAL_BALANCE' | 'LEDGER' | 'JOURNALS' | 'COA';

interface TrialBalanceAccount {
  code: string;
  name: string;
  account_type: string;
  debit: number;
  credit: number;
}

interface TrialBalanceData {
  accounts: TrialBalanceAccount[];
  is_balanced: boolean;
  total_debit: number;
  total_credit: number;
}

interface Account {
  id: string;
  code: string;
  name: string;
  account_type: string;
  is_system_account?: boolean;
}

interface LedgerTransaction {
  id: string;
  posting_date: string;
  entry_number: string;
  source_type: string;
  narration?: string | null;
  debit: number;
  credit: number;
  running_balance: number;
}

interface LedgerData {
  closing_balance: number;
  transactions: LedgerTransaction[];
}

interface JournalLine {
  id: string;
  debit: number;
  credit: number;
  account?: {
    code: string;
    name: string;
  } | null;
}

interface Journal {
  id: string;
  posting_date: string;
  entry_number: string;
  source_type: string;
  narration?: string | null;
  status: string;
  lines?: JournalLine[];
}

interface ApiError {
  response?: {
    data?: {
      error?: {
        message?: string;
      };
      message?: string;
    };
  };
}

// ==========================================
// DEFAULT DATA
// ==========================================

const EMPTY_TRIAL_BALANCE: TrialBalanceData = {
  accounts: [],
  is_balanced: true,
  total_debit: 0,
  total_credit: 0,
};

export default function AccountingPage() {
  const selectedFinancialYear = useFinancialYearStore(
    (state) => state.selectedFinancialYear,
  );

  const financialYearId = selectedFinancialYear?.id;

  const [activeTab, setActiveTab] = useState<AccountingTab>(
    'TRIAL_BALANCE',
  );

  const [trialBalance, setTrialBalance] =
    useState<TrialBalanceData>(EMPTY_TRIAL_BALANCE);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [ledgerData, setLedgerData] = useState<LedgerData | null>(null);
  const [journals, setJournals] = useState<Journal[]>([]);

  const [loading, setLoading] = useState(true);

  // ==========================================
  // LOAD TRIAL BALANCE
  // ==========================================

  const loadTrialBalance = useCallback(async () => {
    if (!financialYearId) return;

    try {
      const res = await api.get('/reports/trial-balance', {
        params: {
          financialYearId,
        },
      });

      setTrialBalance(
        res.data?.data || EMPTY_TRIAL_BALANCE,
      );
    } catch (err) {
      console.error('Failed to load trial balance:', err);
    }
  }, [financialYearId]);

  // ==========================================
  // LOAD GENERAL LEDGER
  // ==========================================

  const loadLedger = useCallback(
    async (accId: string) => {
      if (!accId || !financialYearId) {
        setLedgerData(null);
        return;
      }

      try {
        const res = await api.get(`/ledger/${accId}`, {
          params: {
            financialYearId,
          },
        });

        setLedgerData(res.data?.data || null);
      } catch (err) {
        console.error('Failed to load ledger:', err);
        setLedgerData(null);
      }
    },
    [financialYearId],
  );

  // ==========================================
  // LOAD JOURNAL REGISTER
  // ==========================================

  const loadJournals = useCallback(async () => {
    if (!financialYearId) return;

    try {
      const res = await api.get('/journals', {
        params: {
          page: 1,
          limit: 100,
          financialYearId,
        },
      });

      const responseData = res.data?.data;

      const journalItems: Journal[] = Array.isArray(responseData)
        ? responseData
        : responseData?.items || [];

      setJournals(journalItems);
    } catch (err) {
      console.error('Failed to load journals:', err);
      setJournals([]);
    }
  }, [financialYearId]);

  // ==========================================
  // LOAD ACCOUNTS ON PAGE MOUNT
  // ==========================================

  useEffect(() => {
    let cancelled = false;

    api.get('/accounts')
      .then((res) => {
        if (cancelled) return;

        const data: Account[] = res.data?.data || [];

        setAccounts(data);

        if (data.length > 0) {
          setSelectedAccountId((currentId) => {
            return currentId || data[0].id;
          });
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.error('Failed to load accounts:', err);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // ==========================================
  // LOAD DATA WHEN FINANCIAL YEAR CHANGES
  // ==========================================

  useEffect(() => {
    if (!financialYearId) return;

    let cancelled = false;

    const loadFinancialYearData = async () => {
      setLoading(true);

      try {
        await Promise.all([
          loadTrialBalance(),
          loadJournals(),
        ]);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadFinancialYearData();

    return () => {
      cancelled = true;
    };
  }, [
    financialYearId,
    loadTrialBalance,
    loadJournals,
  ]);

  // ==========================================
  // LOAD LEDGER WHEN ACCOUNT OR FY CHANGES
  // ==========================================

  useEffect(() => {
    if (!selectedAccountId || !financialYearId) {
      return;
    }

    let cancelled = false;

    api.get(`/ledger/${selectedAccountId}`, {
      params: {
        financialYearId,
      },
    })
      .then((res) => {
        if (!cancelled) {
          setLedgerData(res.data?.data || null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          console.error('Failed to load ledger:', err);
          setLedgerData(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedAccountId, financialYearId]);

  // ==========================================
  // REVERSE JOURNAL ENTRY
  // ==========================================

  const handleReverseJournal = async (id: string) => {
    const reason = prompt('Reason for reversing this journal:');

    if (!reason?.trim()) return;

    try {
      await api.post(`/journals/${id}/reverse`, {
        reason: reason.trim(),
      });

      alert(
        'Journal entry reversed and adjusting entries posted!',
      );

      await Promise.all([
        loadJournals(),
        loadTrialBalance(),
        selectedAccountId
          ? loadLedger(selectedAccountId)
          : Promise.resolve(),
      ]);
    } catch (err: unknown) {
      const error = err as ApiError;

      alert(
        error.response?.data?.error?.message ||
          error.response?.data?.message ||
          'Failed to reverse journal',
      );
    }
  };

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="DOUBLE-ENTRY BOOKKEEPING"
          title="Accounting Engine & General Ledger"
          subtitle="Single source of truth double-entry bookkeeping engine & Chart of Accounts"
          auditTab={activeTab}
        />

        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">

          {/* SELECTED FINANCIAL YEAR */}

          <div className="flex items-center justify-between rounded-xl border border-[#e8edf3] bg-white px-4 py-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8993a5]">
                Selected Financial Year
              </p>

              <p className="mt-1 text-sm font-bold text-[#173e48]">
                {selectedFinancialYear?.name || 'Loading financial year...'}
              </p>
            </div>

            {selectedFinancialYear && (
              <span
                className={`rounded-full px-3 py-1 text-[10px] font-bold ${
                  selectedFinancialYear.status === 'ACTIVE'
                    ? 'bg-[#edf6f4] text-[#1b9e76]'
                    : 'bg-[#f6f8fb] text-[#758195]'
                }`}
              >
                {selectedFinancialYear.status}
              </span>
            )}
          </div>

          {/* TAB NAVIGATION */}

          <div className="flex items-center gap-2 border-b border-[#e8edf3] pb-2 overflow-x-auto">
            {[
              {
                id: 'TRIAL_BALANCE',
                label: 'Trial Balance',
                icon: Scale,
              },
              {
                id: 'LEDGER',
                label: 'General Ledger',
                icon: BookOpen,
              },
              {
                id: 'JOURNALS',
                label: 'Journal Register',
                icon: FileCheck2,
              },
              {
                id: 'COA',
                label: 'Chart of Accounts',
                icon: ListTree,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;

              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as AccountingTab)}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                    isActive
                      ? 'bg-[#173e48] text-white shadow-xs'
                      : 'text-[#758195] hover:text-[#17223a] hover:bg-[#edf6f4]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {!financialYearId ? (
            <div className="rounded-xl border border-[#e8edf3] bg-white p-8 text-center">
              <p className="text-sm font-semibold text-[#173e48]">
                Loading financial year...
              </p>
            </div>
          ) : loading ? (
            <div className="rounded-xl border border-[#e8edf3] bg-white p-8 text-center">
              <p className="text-sm text-[#758195]">
                Loading financial records...
              </p>
            </div>
          ) : (
            <>
              {/* ==================================
                  TAB 1: TRIAL BALANCE
              ================================== */}

              {activeTab === 'TRIAL_BALANCE' && (
                <div className="space-y-4">

                  <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-[#e8edf3] shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                    <div>
                      <h3 className="text-sm font-bold text-[#17223a]">
                        Trial Balance Reconciliation
                      </h3>

                      <p className="text-xs text-[#758195]">
                        Financial year: {selectedFinancialYear?.name}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      {trialBalance.is_balanced ? (
                        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#edf6f4] border border-[#1b9e76]/25 text-[#1b9e76] text-xs font-bold">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>Ledgers Balanced</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#feecef] border border-[#d75a67]/25 text-[#d75a67] text-xs font-bold">
                          <AlertCircle className="h-4 w-4" />
                          <span>Unbalanced Trial Balance</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                        <tr>
                          <th className="py-3 px-4 w-24">Code</th>
                          <th className="py-3 px-4">Account Name</th>
                          <th className="py-3 px-4 w-28">Type</th>
                          <th className="py-3 px-4 text-right w-36">
                            Debit Balance (₹)
                          </th>
                          <th className="py-3 px-4 text-right w-36">
                            Credit Balance (₹)
                          </th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-[#e8edf3]">
                        {trialBalance.accounts.map((acc) => (
                          <tr
                            key={acc.code}
                            className="hover:bg-[#edf6f4]/40 transition-colors"
                          >
                            <td className="py-3 px-4 font-mono font-bold text-[#173e48]">
                              {acc.code}
                            </td>

                            <td className="py-3 px-4 font-semibold text-[#17223a]">
                              {acc.name}
                            </td>

                            <td className="py-3 px-4">
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#f6f8fb] text-[#758195] border border-[#e8edf3]">
                                {acc.account_type}
                              </span>
                            </td>

                            <td className="py-3 px-4 text-right font-medium text-[#17223a]">
                              {acc.debit > 0
                                ? formatINR(acc.debit)
                                : '-'}
                            </td>

                            <td className="py-3 px-4 text-right font-medium text-[#17223a]">
                              {acc.credit > 0
                                ? formatINR(acc.credit)
                                : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>

                      <tfoot className="bg-[#edf6f4] font-bold text-xs border-t border-[#e8edf3]">
                        <tr>
                          <td
                            colSpan={3}
                            className="py-3.5 px-4 text-[#17223a] uppercase font-bold text-[11px]"
                          >
                            Total General Ledger Balance:
                          </td>

                          <td className="py-3.5 px-4 text-right text-[#173e48] font-bold text-sm">
                            {formatINR(trialBalance.total_debit)}
                          </td>

                          <td className="py-3.5 px-4 text-right text-[#173e48] font-bold text-sm">
                            {formatINR(trialBalance.total_credit)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </div>
              )}

              {/* ==================================
                  TAB 2: GENERAL LEDGER
              ================================== */}

              {activeTab === 'LEDGER' && (
                <div className="space-y-4">

                  <div className="flex items-center gap-3 bg-white p-4 rounded-xl border border-[#e8edf3] shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                    <label className="text-xs font-bold text-[#17223a]">
                      Select Account:
                    </label>

                    <select
                      value={selectedAccountId}
                      onChange={(e) => {
                        setSelectedAccountId(e.target.value);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#e8edf3] text-xs font-semibold text-[#17223a] focus:outline-none focus:ring-2 focus:ring-[#367b80]"
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} - {a.name} ({a.account_type})
                        </option>
                      ))}
                    </select>

                    {ledgerData && (
                      <div className="ml-auto flex items-center gap-2">
                        <span className="text-xs text-[#758195] font-medium">
                          Closing Balance:
                        </span>

                        <span className="text-sm font-bold text-[#173e48]">
                          {formatINR(ledgerData.closing_balance)}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                        <tr>
                          <th className="py-3 px-4">Date</th>
                          <th className="py-3 px-4">Entry #</th>
                          <th className="py-3 px-4">Type</th>
                          <th className="py-3 px-4">Narration</th>
                          <th className="py-3 px-4 text-right">Debit</th>
                          <th className="py-3 px-4 text-right">Credit</th>
                          <th className="py-3 px-4 text-right font-bold">
                            Running Balance
                          </th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-[#e8edf3]">
                        {ledgerData?.transactions?.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              className="py-8 text-center text-[#758195]"
                            >
                              No posted transactions for this account yet.
                            </td>
                          </tr>
                        ) : (
                          ledgerData?.transactions?.map((t) => (
                            <tr
                              key={t.id}
                              className="hover:bg-[#edf6f4]/40 transition-colors"
                            >
                              <td className="py-3 px-4 text-[#758195]">
                                {formatDate(t.posting_date)}
                              </td>

                              <td className="py-3 px-4 font-mono font-bold text-[#173e48]">
                                {t.entry_number}
                              </td>

                              <td className="py-3 px-4">
                                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#f6f8fb] text-[#758195] border border-[#e8edf3]">
                                  {t.source_type}
                                </span>
                              </td>

                              <td className="py-3 px-4 text-[#17223a] max-w-xs truncate">
                                {t.narration || '-'}
                              </td>

                              <td className="py-3 px-4 text-right font-medium text-[#17223a]">
                                {t.debit > 0
                                  ? formatINR(t.debit)
                                  : '-'}
                              </td>

                              <td className="py-3 px-4 text-right font-medium text-[#17223a]">
                                {t.credit > 0
                                  ? formatINR(t.credit)
                                  : '-'}
                              </td>

                              <td className="py-3 px-4 text-right font-bold text-[#173e48]">
                                {formatINR(t.running_balance)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ==================================
                  TAB 3: JOURNAL REGISTER
              ================================== */}

              {activeTab === 'JOURNALS' && (
                <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                      <tr>
                        <th className="py-3.5 px-4">Date</th>
                        <th className="py-3.5 px-4">Journal #</th>
                        <th className="py-3.5 px-4">Source</th>
                        <th className="py-3.5 px-4">Narration</th>
                        <th className="py-3.5 px-4">
                          Journal Lines (Debits / Credits)
                        </th>
                        <th className="py-3.5 px-4 text-center">
                          Status
                        </th>
                        <th className="py-3.5 px-4 text-center">
                          Actions
                        </th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-[#e8edf3]">
                      {journals.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="py-10 text-center text-[#758195]"
                          >
                            No journals recorded for this financial year.
                          </td>
                        </tr>
                      ) : (
                        journals.map((j) => (
                          <tr
                            key={j.id}
                            className="hover:bg-[#edf6f4]/40 transition-colors"
                          >
                            <td className="py-3.5 px-4 text-[#758195]">
                              {formatDate(j.posting_date)}
                            </td>

                            <td className="py-3.5 px-4 font-mono font-bold text-[#173e48]">
                              {j.entry_number}
                            </td>

                            <td className="py-3.5 px-4">
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#f6f8fb] text-[#758195] border border-[#e8edf3]">
                                {j.source_type}
                              </span>
                            </td>

                            <td className="py-3.5 px-4 text-[#17223a] max-w-xs">
                              {j.narration || '-'}
                            </td>

                            <td className="py-3.5 px-4">
                              <div className="space-y-1">
                                {j.lines?.map((l) => (
                                  <div
                                    key={l.id}
                                    className="flex items-center justify-between text-[11px] gap-3"
                                  >
                                    <span className="text-[#758195] truncate max-w-[160px]">
                                      {l.account?.code}{' '}
                                      {l.account?.name}
                                    </span>

                                    <span className="font-mono font-bold text-[#17223a]">
                                      {Number(l.debit) > 0
                                        ? `Dr ${formatINR(l.debit)}`
                                        : `Cr ${formatINR(l.credit)}`}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </td>

                            <td className="py-3.5 px-4 text-center">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                  j.status === 'POSTED'
                                    ? 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20'
                                    : 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/20'
                                }`}
                              >
                                {j.status}
                              </span>
                            </td>

                            <td className="py-3.5 px-4 text-center">
                              {j.status === 'POSTED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleReverseJournal(j.id)
                                  }
                                  title="Reverse Journal"
                                  className="px-2 py-1 bg-[#feecef] hover:bg-[#fed7db] text-[#d75a67] border border-[#d75a67]/20 rounded text-[10px] font-bold flex items-center gap-1 mx-auto transition-colors"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Reverse
                                </button>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* ==================================
                  TAB 4: CHART OF ACCOUNTS
              ================================== */}

              {activeTab === 'COA' && (
                <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                      <tr>
                        <th className="py-3.5 px-4">Code</th>
                        <th className="py-3.5 px-4">Account Name</th>
                        <th className="py-3.5 px-4">Type</th>
                        <th className="py-3.5 px-4">System Tag</th>
                        <th className="py-3.5 px-4 text-center">
                          Status
                        </th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-[#e8edf3]">
                      {accounts.map((a) => (
                        <tr
                          key={a.id}
                          className="hover:bg-[#edf6f4]/40 transition-colors"
                        >
                          <td className="py-3 px-4 font-mono font-bold text-[#173e48]">
                            {a.code}
                          </td>

                          <td className="py-3 px-4 font-semibold text-[#17223a]">
                            {a.name}
                          </td>

                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                a.account_type === 'ASSET'
                                  ? 'bg-[#e9f1ff] text-[#2769d7] border border-[#2769d7]/20'
                                  : a.account_type === 'LIABILITY'
                                    ? 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/20'
                                    : a.account_type === 'EQUITY'
                                      ? 'bg-[#fff4df] text-[#c18a2a] border border-[#d49422]/20'
                                      : a.account_type === 'INCOME'
                                        ? 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20'
                                        : 'bg-[#f6f8fb] text-[#758195] border border-[#e8edf3]'
                              }`}
                            >
                              {a.account_type}
                            </span>
                          </td>

                          <td className="py-3 px-4 text-[#758195] font-medium">
                            {a.is_system_account
                              ? 'Core Control Account'
                              : 'Custom'}
                          </td>

                          <td className="py-3 px-4 text-center">
                            <span className="text-[#1b9e76] font-bold text-[10px] bg-[#edf6f4] px-2 py-0.5 rounded-full border border-[#1b9e76]/20">
                              Active
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
