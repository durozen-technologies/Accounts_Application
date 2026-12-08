
'use client';

import React, { useCallback, useEffect, useState } from 'react';

import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';

import { formatINR, formatDate } from '../../lib/format';
import api, { getApiErrorMessage } from '../../lib/api';

import { useFinancialYearStore } from '../../store/financial-year.store';
import { useAuthStore } from '../../store/auth.store';

import {
  Scale,
  BookOpen,
  FileCheck2,
  ListTree,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Plus,
  Trash2,
  X,
} from 'lucide-react';

type AccountingTab = 'TRIAL_BALANCE' | 'LEDGER' | 'JOURNALS' | 'COA' | 'OPENING';

interface ChartAccount {
  id: string;
  code: string;
  name: string;
  account_type: string;
  parent_id?: string | null;
  is_active?: boolean;
  is_system_account?: boolean;
  parent?: { code: string; name: string } | null;
}

interface TrialBalanceAccount {
  code: string;
  name: string;
  account_type: string;
  debit: number | string;
  credit: number | string;
}

interface TrialBalanceData {
  accounts: TrialBalanceAccount[];
  is_balanced: boolean;
  total_debit: number;
  total_credit: number;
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
  brought_forward_balance?: number;
  closing_balance: number;
  transactions: LedgerTransaction[];
}

interface JournalLineRecord {
  id: string;
  debit: number | string;
  credit: number | string;
  account?: { code: string; name: string } | null;
}

interface JournalRecord {
  id: string;
  posting_date: string;
  entry_number: string;
  source_type: string;
  narration?: string | null;
  status: string;
  reversal_of_id?: string | null;
  lines?: JournalLineRecord[];
}

interface ActiveFinancialYearRecord {
  id: string;
  name?: string;
  status: string;
  start_date: string;
  end_date: string;
}
export default function AccountingPage() {
  const selectedFinancialYear = useFinancialYearStore(
    (state) => state.selectedFinancialYear,
  );
  const userRole = useAuthStore((state) => state.user?.role);

  const financialYearId = selectedFinancialYear?.id;

  const [activeTab, setActiveTab] = useState<AccountingTab>('TRIAL_BALANCE');

  const [trialBalance, setTrialBalance] = useState<TrialBalanceData | null>(null);
  const [trialBalanceError, setTrialBalanceError] = useState('');

  const [accounts, setAccounts] = useState<ChartAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [ledgerData, setLedgerData] = useState<LedgerData | null>(null);
  const [ledgerStartDate, setLedgerStartDate] = useState('');
  const [ledgerEndDate, setLedgerEndDate] = useState('');
  const [trialBalanceDate, setTrialBalanceDate] = useState('');
  const [journals, setJournals] = useState<JournalRecord[]>([]);
  const [journalPage, setJournalPage] = useState(1);
  const [journalTotal, setJournalTotal] = useState(0);
  const journalPageSize = 50;
  const [journalDate, setJournalDate] = useState('');
  const [journalNarration, setJournalNarration] = useState('');
  const [journalLines, setJournalLines] = useState([
    { account_id: '', debit: '', credit: '' },
    { account_id: '', debit: '', credit: '' },
  ]);
  const [journalSubmitting, setJournalSubmitting] = useState(false);
  const [journalMessage, setJournalMessage] = useState('');
  const [journalIdempotencyKey, setJournalIdempotencyKey] = useState('');
  const [activeFinancialYear, setActiveFinancialYear] =
    useState<ActiveFinancialYearRecord | null>(null);
  const [openingDate, setOpeningDate] = useState('');
  const [openingNarration, setOpeningNarration] = useState('Opening balance');
  const [openingLines, setOpeningLines] = useState([
    { account_id: '', debit: '', credit: '' },
    { account_id: '', debit: '', credit: '' },
  ]);
  const [openingSubmitting, setOpeningSubmitting] = useState(false);
  const [openingMessage, setOpeningMessage] = useState('');
  const [openingConfirmed, setOpeningConfirmed] = useState(false);
  const [coaModalOpen, setCoaModalOpen] = useState(false);
  const [editingCoa, setEditingCoa] = useState<ChartAccount | null>(null);
  const [coaCode, setCoaCode] = useState('');
  const [coaName, setCoaName] = useState('');
  const [coaType, setCoaType] = useState('ASSET');
  const [coaParentId, setCoaParentId] = useState('');
  const [coaSubmitting, setCoaSubmitting] = useState(false);
  const [coaModalError, setCoaModalError] = useState('');
  const [coaNotice, setCoaNotice] = useState('');
  const [coaError, setCoaError] = useState('');
  const [togglingCoaId, setTogglingCoaId] = useState<string | null>(null);
  const [pageError, setPageError] = useState('');
  const [loading, setLoading] = useState(true);

  const loadTrialBalance = useCallback(
    async (asOfDate = trialBalanceDate) => {
      if (!financialYearId) return;

      setTrialBalance(null);
      setTrialBalanceError('');
      try {
        const res = await api.get('/reports/trial-balance', {
          params: {
            financialYearId,
            ...(asOfDate ? { asOfDate } : {}),
          },
        });

        const data = res.data?.data as TrialBalanceData | undefined;
        if (
          !data ||
          !Array.isArray(data.accounts) ||
          typeof data.is_balanced !== 'boolean' ||
          !Number.isFinite(Number(data.total_debit)) ||
          !Number.isFinite(Number(data.total_credit))
        ) {
          throw new Error('Trial balance response has an invalid structure.');
        }
        setTrialBalance(data);
      } catch (err) {
        console.error('Failed to load trial balance:', err);
        setTrialBalanceError('Unable to load the trial balance.');
      }
    },
    [financialYearId, trialBalanceDate],
  );

  const loadAccounts = useCallback(async () => {
    try {
      const res = await api.get('/accounts');
    const data = res.data?.data;
    if (!Array.isArray(data)) {
      throw new Error('Chart of accounts response has an invalid structure.');
    }
      setAccounts(data);

      if (data.length > 0) {
        setSelectedAccountId((currentId) => currentId || data[0].id);
      }
    } catch (err) {
      console.error('Failed to load accounts:', err);
      setPageError('Unable to load the chart of accounts.');
    }
  }, []);

  const loadLedger = useCallback(
    async (
      accId: string,
      startDate = ledgerStartDate,
      endDate = ledgerEndDate,
    ) => {
      if (!accId || !financialYearId) {
        setLedgerData(null);
        return;
      }

      try {
        const res = await api.get(`/ledger/${accId}`, {
          params: {
            financialYearId,
            ...(startDate ? { startDate } : {}),
            ...(endDate ? { endDate } : {}),
          },
        });

        const data = res.data?.data;
        if (
          !data ||
          typeof data !== 'object' ||
          !Array.isArray(data.transactions) ||
          !Number.isFinite(Number(data.closing_balance))
        ) {
          throw new Error('General ledger response has an invalid structure.');
        }
        setLedgerData(data);
      } catch (err) {
        console.error('Failed to load ledger:', err);
        setPageError('Unable to load the general ledger.');
        setLedgerData(null);
      }
    },
    [financialYearId, ledgerStartDate, ledgerEndDate],
  );

  const loadJournals = useCallback(async (page = 1) => {
    if (!financialYearId) return;

    try {
      const res = await api.get('/journals', {
        params: {
          page,
          limit: journalPageSize,
          financialYearId,
        },
      });

      const responseData = res.data?.data;
      let journalItems: JournalRecord[];
      if (Array.isArray(responseData)) {
        journalItems = responseData;
      } else if (
        responseData &&
        typeof responseData === 'object' &&
        Array.isArray(responseData.items)
      ) {
        journalItems = responseData.items;
      } else {
        throw new Error('Journal register response has an invalid structure.');
      }
      const totalCount = Array.isArray(responseData)
        ? responseData.length
        : Number(responseData?.total ?? journalItems.length);

      setJournals(journalItems);
      setJournalTotal(totalCount);
      setJournalPage(page);
    } catch (err) {
      console.error('Failed to load journals:', err);
      setPageError('Unable to load the journal register.');
    }
  }, [financialYearId, journalPageSize]);

  const loadActiveFinancialYear = useCallback(async () => {
    try {
      const res = await api.get('/company/financial-years/active');
      const fy = res.data?.data || null;
      setActiveFinancialYear(fy);
      if (fy) {
        setOpeningDate((prev) => prev || String(fy.start_date).slice(0, 10));
        setJournalDate((prev) => prev || String(fy.start_date).slice(0, 10));
      }
    } catch (err) {
      console.error('Failed to load active financial year:', err);
      setPageError('Unable to load the active financial year.');
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setPageError('');
      void Promise.all([loadAccounts(), loadActiveFinancialYear()]);
    });
  }, [loadAccounts, loadActiveFinancialYear]);

  useEffect(() => {
    if (!financialYearId) return;

    let cancelled = false;

    const loadFinancialYearData = async () => {
      setLoading(true);
      try {
        await Promise.all([loadTrialBalance(), loadJournals()]);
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
  }, [financialYearId, loadTrialBalance, loadJournals]);

  useEffect(() => {
    if (!selectedAccountId || !financialYearId) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadLedger(selectedAccountId);
    });
    return () => {
      active = false;
    };
  }, [selectedAccountId, financialYearId, loadLedger]);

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
      alert(getApiErrorMessage(err, 'Failed to reverse journal'));
    }
  };

  const updateJournalLine = (index: number, field: 'account_id' | 'debit' | 'credit', value: string) => {
    setJournalLines((current) => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      if (field === 'debit' && Number(value) > 0) return { ...line, debit: value, credit: '' };
      if (field === 'credit' && Number(value) > 0) return { ...line, credit: value, debit: '' };
      return { ...line, [field]: value };
    }));
  };

  const submitManualJournal = async () => {
    setJournalMessage('');
    if (!activeFinancialYear || activeFinancialYear.status !== 'ACTIVE') {
      setJournalMessage('No active financial year is available.');
      return;
    }
    if (!journalDate || journalDate < String(activeFinancialYear.start_date).slice(0, 10) || journalDate > String(activeFinancialYear.end_date).slice(0, 10)) {
      setJournalMessage('Posting date must be inside the active financial year.');
      return;
    }
    const lines = journalLines.map((line) => ({ ...line, debit: Number(line.debit) || 0, credit: Number(line.credit) || 0 }));
    if (lines.some((line) => !line.account_id || !Number.isFinite(line.debit) || !Number.isFinite(line.credit) || line.debit < 0 || line.credit < 0 || (line.debit === 0 && line.credit === 0))) {
      setJournalMessage('Each journal line needs an account and either a debit or credit amount.');
      return;
    }
    if (new Set(lines.map((line) => line.account_id)).size !== lines.length) {
      setJournalMessage('An account can appear only once in a journal.');
      return;
    }
    const debitCents = lines.reduce((sum, line) => sum + Math.round(line.debit * 100), 0);
    const creditCents = lines.reduce((sum, line) => sum + Math.round(line.credit * 100), 0);
    if (debitCents !== creditCents) {
      setJournalMessage('Journal debits and credits must balance exactly.');
      return;
    }
    setJournalSubmitting(true);
    const requestKey = journalIdempotencyKey || crypto.randomUUID();
    setJournalIdempotencyKey(requestKey);
    try {
      await api.post('/journals', {
        source_type: 'MANUAL',
        financial_year_id: activeFinancialYear.id,
        posting_date: journalDate,
        narration: journalNarration,
        idempotency_key: requestKey,
        lines,
      });
      setJournalMessage('Journal posted successfully.');
      setJournalIdempotencyKey('');
      setJournalNarration('');
      setJournalLines([
        { account_id: '', debit: '', credit: '' },
        { account_id: '', debit: '', credit: '' },
      ]);
      await Promise.all([loadJournals(), loadTrialBalance(), selectedAccountId ? loadLedger(selectedAccountId) : Promise.resolve()]);
    } catch (err: unknown) {
      setJournalMessage(getApiErrorMessage(err, 'Journal could not be posted.'));
    } finally {
      setJournalSubmitting(false);
    }
  };

  const openingDebit = openingLines.reduce((sum, line) => sum + (Number(line.debit) || 0), 0);
  const openingCredit = openingLines.reduce((sum, line) => sum + (Number(line.credit) || 0), 0);
  const openingDifference = Math.round((openingDebit - openingCredit) * 100) / 100;

  const updateOpeningLine = (index: number, field: 'account_id' | 'debit' | 'credit', value: string) => {
    setOpeningLines((current) => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      if (field === 'debit' && Number(value) > 0) return { ...line, debit: value, credit: '' };
      if (field === 'credit' && Number(value) > 0) return { ...line, credit: value, debit: '' };
      return { ...line, [field]: value };
    }));
  };

  const submitOpeningBalance = async () => {
    setOpeningMessage('');
    if (!activeFinancialYear || activeFinancialYear.status !== 'ACTIVE') {
      setOpeningMessage('No active financial year is available.');
      return;
    }
    if (!openingDate || openingDate < String(activeFinancialYear.start_date).slice(0, 10) || openingDate > String(activeFinancialYear.end_date).slice(0, 10)) {
      setOpeningMessage('Posting date must be inside the active financial year.');
      return;
    }
    const lines = openingLines.map((line) => ({ ...line, debit: Number(line.debit) || 0, credit: Number(line.credit) || 0 }));
    if (lines.some((line) => !line.account_id || !Number.isFinite(line.debit) || !Number.isFinite(line.credit) || line.debit < 0 || line.credit < 0 || (line.debit === 0 && line.credit === 0))) {
      setOpeningMessage('Each line needs an account and either a debit or credit amount.');
      return;
    }
    if (new Set(lines.map((line) => line.account_id)).size !== lines.length) {
      setOpeningMessage('An account can appear only once in an opening journal.');
      return;
    }
    if (Math.abs(openingDifference) >= 0.01) {
      setOpeningMessage('Opening journal debits and credits must balance exactly.');
      return;
    }
    if (!openingConfirmed) {
      setOpeningMessage('Confirm that these amounts match approved source documents before posting.');
      return;
    }
    setOpeningSubmitting(true);
    try {
      await api.post('/opening-balances', {
        financial_year_id: activeFinancialYear.id,
        posting_date: openingDate,
        narration: openingNarration,
        lines,
      });
      setOpeningMessage('Opening balance posted successfully.');
      await Promise.all([loadJournals(), loadTrialBalance(), selectedAccountId ? loadLedger(selectedAccountId) : Promise.resolve()]);
    } catch (err: unknown) {
      setOpeningMessage(getApiErrorMessage(err, 'Opening balance could not be posted.'));
    } finally {
      setOpeningSubmitting(false);
    }
  };

  const openCreateCoaModal = () => {
    setEditingCoa(null);
    setCoaCode('');
    setCoaName('');
    setCoaType('ASSET');
    setCoaParentId('');
    setCoaModalError('');
    setCoaModalOpen(true);
  };

  const openEditCoaModal = (account: ChartAccount) => {
    setEditingCoa(account);
    setCoaCode(account.code);
    setCoaName(account.name);
    setCoaType(account.account_type);
    setCoaParentId(account.parent_id || '');
    setCoaModalError('');
    setCoaModalOpen(true);
  };

  const submitCoaAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (coaSubmitting) return;
    setCoaModalError('');
    const trimmedName = coaName.trim();
    const trimmedCode = coaCode.trim();
    if (!trimmedName || (!editingCoa && !trimmedCode)) {
      setCoaModalError(editingCoa ? 'Account name is required.' : 'Account code and name are required.');
      return;
    }
    setCoaSubmitting(true);
    setCoaNotice('');
    setCoaError('');
    try {
      if (editingCoa) {
        await api.patch(`/accounts/${editingCoa.id}`, {
          name: trimmedName,
          parent_id: coaParentId || null,
        });
        setCoaNotice(`Account ${editingCoa.code} updated successfully.`);
      } else {
        await api.post('/accounts', {
          code: trimmedCode,
          name: trimmedName,
          account_type: coaType,
          parent_id: coaParentId || null,
          is_active: true,
        });
        setCoaNotice(`Account ${trimmedCode} created successfully.`);
      }
      setCoaModalOpen(false);
      await Promise.all([loadAccounts(), loadTrialBalance()]);
    } catch (err: unknown) {
      setCoaModalError(
        getApiErrorMessage(
          err,
          editingCoa ? 'Chart of account could not be updated.' : 'Chart of account could not be created.',
        ),
      );
    } finally {
      setCoaSubmitting(false);
    }
  };

  const handleDeactivateCoa = async (account: ChartAccount) => {
    if (togglingCoaId) return;
    if (!window.confirm(`Deactivate account ${account.code} - ${account.name}? Historical journals and ledger records will be preserved.`)) {
      return;
    }
    setTogglingCoaId(account.id);
    setCoaError('');
    setCoaNotice('');
    try {
      await api.post(`/accounts/${account.id}/deactivate`);
      setCoaNotice(`Account ${account.code} deactivated. Historical ledger records remain intact.`);
      await Promise.all([loadAccounts(), loadTrialBalance()]);
    } catch (err: unknown) {
      setCoaError(getApiErrorMessage(err, `Account ${account.code} could not be deactivated.`));
    } finally {
      setTogglingCoaId(null);
    }
  };

  const handleReactivateCoa = async (account: ChartAccount) => {
    if (togglingCoaId) return;
    setTogglingCoaId(account.id);
    setCoaError('');
    setCoaNotice('');
    try {
      await api.post(`/accounts/${account.id}/reactivate`);
      setCoaNotice(`Account ${account.code} reactivated successfully.`);
      await Promise.all([loadAccounts(), loadTrialBalance()]);
    } catch (err: unknown) {
      setCoaError(getApiErrorMessage(err, `Account ${account.code} could not be reactivated.`));
    } finally {
      setTogglingCoaId(null);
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
          {pageError && (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-[#d75a67]/25 bg-[#feecef] px-4 py-3 text-xs font-semibold text-[#b64552]">
              <AlertCircle className="h-4 w-4" />
              {pageError}
            </div>
          )}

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

          {/* Tab Navigation */}
          <div className="flex items-center gap-2 border-b border-[#e8edf3] pb-2 overflow-x-auto">
            {(
              [
                { id: 'TRIAL_BALANCE', label: 'Trial Balance', icon: Scale },
                { id: 'LEDGER', label: 'General Ledger', icon: BookOpen },
                { id: 'JOURNALS', label: 'Journal Register', icon: FileCheck2 },
                { id: 'COA', label: 'Chart of Accounts', icon: ListTree },
                { id: 'OPENING', label: 'Opening Balance', icon: FileCheck2 },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;

              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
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
                trialBalance ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-[#e8edf3] shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                    <div>
                      <h3 className="text-sm font-bold text-[#17223a]">
                        Trial Balance Reconciliation
                      </h3>

                      <p className="text-xs text-[#758195]">
                        Financial year: {selectedFinancialYear?.name} · Debit balances must equal Credit balances as of the selected date
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="text-xs font-semibold text-[#17223a]" htmlFor="trial-balance-date">As of</label>
                      <input id="trial-balance-date" type="date" value={trialBalanceDate} onChange={(e) => setTrialBalanceDate(e.target.value)} className="px-2 py-1.5 rounded-lg border border-[#e8edf3] text-xs" />
                      <button type="button" onClick={() => loadTrialBalance()} className="px-3 py-1.5 rounded-lg bg-[#173e48] text-white text-xs font-bold">Apply</button>
                    </div>

                    <div className="flex items-center gap-3">
                      {trialBalance.is_balanced ? (
                        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#edf6f4] border border-[#1b9e76]/25 text-[#1b9e76] text-xs font-bold">
                          <CheckCircle2 className="h-4 w-4 text-[#1b9e76]" />
                          <span>Ledgers Balanced</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#feecef] border border-[#d75a67]/25 text-[#d75a67] text-xs font-bold">
                          <AlertCircle className="h-4 w-4 text-[#d75a67]" />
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
                        {trialBalance.accounts?.map((acc) => (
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
                              {Number(acc.debit) > 0
                                ? formatINR(acc.debit)
                                : '-'}
                            </td>

                            <td className="py-3 px-4 text-right font-medium text-[#17223a]">
                              {Number(acc.credit) > 0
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
                ) : (
                  <div className="rounded-xl border border-[#e8edf3] bg-white p-8 text-center">
                    <p role="alert" className="mb-3 text-sm text-[#b64552]">
                      {trialBalanceError || 'Trial balance data is unavailable.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadTrialBalance()}
                      className="rounded-lg bg-[#173e48] px-4 py-2 text-xs font-bold text-white"
                    >
                      Retry
                    </button>
                  </div>
                )
              )}

              {/* ==================================
                  TAB 2: GENERAL LEDGER
              ================================== */}

              {activeTab === 'LEDGER' && (
                <div className="space-y-4">

                  <div className="flex flex-wrap items-center gap-3 bg-white p-4 rounded-xl border border-[#e8edf3] shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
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

                    <label className="text-xs font-semibold text-[#17223a]">
                      From
                      <input
                        type="date"
                        value={ledgerStartDate}
                        onChange={(e) => setLedgerStartDate(e.target.value)}
                        className="ml-1 px-2 py-1.5 rounded-lg border border-[#e8edf3] text-xs"
                      />
                    </label>

                    <label className="text-xs font-semibold text-[#17223a]">
                      To
                      <input
                        type="date"
                        value={ledgerEndDate}
                        onChange={(e) => setLedgerEndDate(e.target.value)}
                        className="ml-1 px-2 py-1.5 rounded-lg border border-[#e8edf3] text-xs"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => selectedAccountId && loadLedger(selectedAccountId)}
                      className="px-3 py-1.5 rounded-lg bg-[#173e48] text-white text-xs font-bold"
                    >
                      Apply
                    </button>

                    {ledgerData && (
                      <div className="ml-auto flex items-center gap-4">
                        {typeof ledgerData.brought_forward_balance === 'number' && ledgerData.brought_forward_balance !== 0 && (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs text-[#758195] font-medium">
                              Brought Forward:
                            </span>
                            <span className="text-xs font-bold text-[#173e48]">
                              {formatINR(ledgerData.brought_forward_balance)}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[#758195] font-medium">
                            Closing Balance:
                          </span>

                          <span className="text-sm font-bold text-[#173e48]">
                            {formatINR(ledgerData.closing_balance)}
                          </span>
                        </div>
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
                <div className="space-y-4">
                  <div className="bg-white rounded-xl border border-[#e8edf3] p-5 space-y-4 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                    <div>
                      <h3 className="text-sm font-bold text-[#17223a]">Create manual journal</h3>
                      <p className="text-xs text-[#758195]">Posts through the existing accounting journal engine and preserves retry idempotency.</p>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <label className="text-xs font-semibold text-[#17223a]">Posting date
                        <input type="date" value={journalDate} onChange={(e) => setJournalDate(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                      </label>
                      <label className="text-xs font-semibold text-[#17223a]">Narration
                        <input value={journalNarration} onChange={(e) => setJournalNarration(e.target.value)} placeholder="Describe this journal" className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                      </label>
                    </div>
                    <div className="space-y-2">
                      {journalLines.map((line, index) => (
                        <div key={index} className="grid grid-cols-1 md:grid-cols-[1fr_180px_180px_auto] gap-2 items-end">
                          <label className="text-xs font-semibold text-[#17223a]">Account
                            <select value={line.account_id} onChange={(e) => updateJournalLine(index, 'account_id', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs">
                              <option value="">Select account</option>
                              {accounts.filter((account) => account.is_active).map((account) => <option key={account.id} value={account.id}>{account.code} - {account.name} ({account.account_type})</option>)}
                            </select>
                          </label>
                          <label className="text-xs font-semibold text-[#17223a]">Debit
                            <input type="number" min="0" step="0.01" value={line.debit} onChange={(e) => updateJournalLine(index, 'debit', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                          </label>
                          <label className="text-xs font-semibold text-[#17223a]">Credit
                            <input type="number" min="0" step="0.01" value={line.credit} onChange={(e) => updateJournalLine(index, 'credit', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                          </label>
                          <button type="button" disabled={journalLines.length <= 2} onClick={() => setJournalLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} className="p-2 rounded-lg text-[#d75a67] disabled:opacity-30" title="Remove line"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center gap-3">
                      <button type="button" onClick={() => setJournalLines((current) => [...current, { account_id: '', debit: '', credit: '' }])} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#edf6f4] text-[#173e48] text-xs font-bold"><Plus className="h-4 w-4" /> Add line</button>
                      <button type="button" onClick={submitManualJournal} disabled={journalSubmitting} className="px-4 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold disabled:opacity-40">{journalSubmitting ? 'Posting...' : 'Post journal'}</button>
                      {journalMessage && <span className="text-xs font-semibold text-[#d75a67]">{journalMessage}</span>}
                    </div>
                  </div>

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
                              {j.status === 'POSTED' && !j.reversal_of_id && (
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
                  {journalTotal > journalPageSize && (
                    <div className="px-4 py-3 border-t border-[#e8edf3] flex items-center justify-between text-xs text-[#758195] bg-[#f6f8fb]/50">
                      <span>
                        Showing {(journalPage - 1) * journalPageSize + 1}–{Math.min(journalPage * journalPageSize, journalTotal)} of {journalTotal} journals
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={journalPage <= 1}
                          onClick={() => void loadJournals(journalPage - 1)}
                          className="px-2.5 py-1 rounded border border-[#e8edf3] bg-white font-semibold disabled:opacity-40"
                        >
                          Previous
                        </button>
                        <button
                          type="button"
                          disabled={journalPage * journalPageSize >= journalTotal}
                          onClick={() => void loadJournals(journalPage + 1)}
                          className="px-2.5 py-1 rounded border border-[#e8edf3] bg-white font-semibold disabled:opacity-40"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                </div>
              )}

              {/* ==================================
                  TAB 4: CHART OF ACCOUNTS
              ================================== */}

              {activeTab === 'COA' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-[#17223a]">Chart of Accounts</h3>
                      <p className="text-xs text-[#758195]">Manage ledger accounts cleanly. Deactivating preserves all posted journal history.</p>
                    </div>
                    {userRole === 'CEO' && (
                      <button
                        type="button"
                        onClick={openCreateCoaModal}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold hover:bg-[#214e58] transition-colors"
                      >
                        <Plus className="h-4 w-4" />
                        Add Account
                      </button>
                    )}
                  </div>
                  {coaNotice && <div role="status" className="rounded-lg border border-[#1b9e76]/25 bg-[#edf6f4] px-4 py-3 text-xs font-semibold text-[#173e48]">{coaNotice}</div>}
                  {coaError && <div role="alert" className="rounded-lg border border-[#d75a67]/25 bg-[#feecef] px-4 py-3 text-xs font-semibold text-[#b64552]">{coaError}</div>}
                  <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                      <tr>
                        <th className="py-3.5 px-4">Code</th>
                        <th className="py-3.5 px-4">Account Name</th>
                        <th className="py-3.5 px-4">Type</th>
                        <th className="py-3.5 px-4">Parent</th>
                        <th className="py-3.5 px-4">System Tag</th>
                        <th className="py-3.5 px-4 text-center">
                          Status
                        </th>
                        {userRole === 'CEO' && (
                          <th className="py-3.5 px-4 text-center">
                            Actions
                          </th>
                        )}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-[#e8edf3]">
                      {accounts.length === 0 ? (
                        <tr>
                          <td colSpan={userRole === 'CEO' ? 7 : 6} className="py-8 text-center text-[#758195]">
                            No chart-of-accounts records available.
                          </td>
                        </tr>
                      ) : accounts.map((a) => {
                        const isActive = a.is_active !== false;
                        return (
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

                          <td className="py-3 px-4 text-[#758195]">
                            {a.parent ? `${a.parent.code} - ${a.parent.name}` : '-'}
                          </td>

                          <td className="py-3 px-4 text-[#758195] font-medium">
                            {a.is_system_account
                              ? 'Core Control Account'
                              : 'Custom'}
                          </td>

                          <td className="py-3 px-4 text-center">
                            <span
                              className={`font-bold text-[10px] px-2 py-0.5 rounded-full border ${
                                isActive
                                  ? 'text-[#1b9e76] bg-[#edf6f4] border-[#1b9e76]/20'
                                  : 'text-[#d75a67] bg-[#feecef] border-[#d75a67]/20'
                              }`}
                            >
                              {isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>

                          {userRole === 'CEO' && (
                            <td className="py-3 px-4 text-center">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={togglingCoaId === a.id}
                                  onClick={() => openEditCoaModal(a)}
                                  className="px-2 py-1 rounded border border-[#e8edf3] bg-white text-[10px] font-bold text-[#173e48] hover:bg-[#edf6f4] disabled:opacity-40"
                                >
                                  Edit
                                </button>
                                {isActive ? (
                                  <button
                                    type="button"
                                    disabled={a.is_system_account || togglingCoaId === a.id}
                                    title={a.is_system_account ? 'System control accounts cannot be deactivated' : 'Deactivate Account'}
                                    onClick={() => void handleDeactivateCoa(a)}
                                    className="px-2 py-1 rounded border border-[#d75a67]/20 bg-[#feecef] text-[10px] font-bold text-[#d75a67] hover:bg-[#fed7db] disabled:opacity-40"
                                  >
                                    {togglingCoaId === a.id ? 'Wait…' : 'Deactivate'}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={togglingCoaId === a.id}
                                    onClick={() => void handleReactivateCoa(a)}
                                    className="px-2 py-1 rounded border border-[#1b9e76]/20 bg-[#edf6f4] text-[10px] font-bold text-[#1b9e76] hover:bg-[#d9efe9] disabled:opacity-40"
                                  >
                                    {togglingCoaId === a.id ? 'Wait…' : 'Reactivate'}
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                      })}
                    </tbody>
                  </table>
                </div>
                </div>
              )}
            </>
          )}

          {/* TAB 5: CONTROLLED OPENING BALANCE */}
          {activeTab === 'OPENING' && (
            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 space-y-5 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
              <div>
                <h3 className="text-sm font-bold text-[#17223a]">Controlled Opening Balance</h3>
                <p className="text-xs text-[#758195]">Posts one balanced opening journal for the active financial year.</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <label className="text-xs font-semibold text-[#17223a]">Financial year
                  <input value={activeFinancialYear?.name || 'Unavailable'} readOnly className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] bg-[#f6f8fb] text-xs" />
                </label>
                <label className="text-xs font-semibold text-[#17223a]">Posting date
                  <input type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                </label>
                <label className="text-xs font-semibold text-[#17223a]">Narration
                  <input value={openingNarration} onChange={(e) => setOpeningNarration(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                </label>
              </div>
              <div className="space-y-3">
                {openingLines.map((line, index) => (
                  <div key={index} className="grid grid-cols-1 md:grid-cols-[1fr_180px_180px_auto] gap-2 items-end">
                    <label className="text-xs font-semibold text-[#17223a]">Account
                      <select value={line.account_id} onChange={(e) => updateOpeningLine(index, 'account_id', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs">
                        <option value="">Select account</option>
                        {accounts.filter((account) => account.is_active).map((account) => <option key={account.id} value={account.id}>{account.code} - {account.name} ({account.account_type})</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-[#17223a]">Debit
                      <input type="number" min="0" step="0.01" value={line.debit} onChange={(e) => updateOpeningLine(index, 'debit', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                    </label>
                    <label className="text-xs font-semibold text-[#17223a]">Credit
                      <input type="number" min="0" step="0.01" value={line.credit} onChange={(e) => updateOpeningLine(index, 'credit', e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-xs" />
                    </label>
                    <button type="button" disabled={openingLines.length <= 2} onClick={() => setOpeningLines((current) => current.filter((_, lineIndex) => lineIndex !== index))} className="p-2 rounded-lg text-[#d75a67] disabled:opacity-30" title="Remove line"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
                <button type="button" onClick={() => setOpeningLines((current) => [...current, { account_id: '', debit: '', credit: '' }])} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-[#edf6f4] text-[#173e48] text-xs font-bold"><Plus className="h-4 w-4" /> Add account line</button>
              </div>
              <div className="flex flex-wrap gap-5 border-t border-[#e8edf3] pt-4 text-xs font-bold">
                <span>Total debit: {formatINR(openingDebit)}</span><span>Total credit: {formatINR(openingCredit)}</span><span className={openingDifference === 0 ? 'text-[#1b9e76]' : 'text-[#d75a67]'}>Difference: {formatINR(Math.abs(openingDifference))}</span>
              </div>
              <label className="flex items-start gap-2 text-xs text-[#52676b]">
                <input type="checkbox" checked={openingConfirmed} onChange={(e) => setOpeningConfirmed(e.target.checked)} className="mt-0.5" />
                <span>I confirm these opening amounts agree with approved source documents and the selected financial year.</span>
              </label>
              {openingMessage && <div className="text-xs font-semibold text-[#d75a67]">{openingMessage}</div>}
              <button type="button" disabled={openingSubmitting || openingDifference !== 0 || !openingConfirmed} onClick={submitOpeningBalance} className="px-4 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold disabled:opacity-40">{openingSubmitting ? 'Posting...' : 'Post opening balance'}</button>
            </div>
          )}
        </div>

        {coaModalOpen && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <h3 className="font-bold text-sm text-[#17223a]">
                  {editingCoa ? `Edit Account — ${editingCoa.code}` : 'Add Chart of Account'}
                </h3>
                <button
                  type="button"
                  disabled={coaSubmitting}
                  onClick={() => setCoaModalOpen(false)}
                  className="text-[#758195] hover:text-[#17223a] disabled:opacity-40"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <form onSubmit={submitCoaAccount} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <label className="font-bold text-[#17223a]">
                    Code *
                    <input
                      required
                      disabled={Boolean(editingCoa) || coaSubmitting}
                      value={coaCode}
                      onChange={(e) => setCoaCode(e.target.value)}
                      placeholder="e.g. 5090"
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] font-mono disabled:bg-[#f6f8fb] disabled:text-[#758195]"
                    />
                  </label>
                  <label className="font-bold text-[#17223a]">
                    Account Type *
                    <select
                      disabled={Boolean(editingCoa) || coaSubmitting}
                      value={coaType}
                      onChange={(e) => setCoaType(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] disabled:bg-[#f6f8fb] disabled:text-[#758195]"
                    >
                      <option value="ASSET">ASSET</option>
                      <option value="LIABILITY">LIABILITY</option>
                      <option value="EQUITY">EQUITY</option>
                      <option value="INCOME">INCOME</option>
                      <option value="EXPENSE">EXPENSE</option>
                    </select>
                  </label>
                </div>
                <label className="block font-bold text-[#17223a]">
                  Account Name *
                  <input
                    required
                    disabled={coaSubmitting}
                    value={coaName}
                    onChange={(e) => setCoaName(e.target.value)}
                    placeholder="Account title"
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"
                  />
                </label>
                <label className="block font-bold text-[#17223a]">
                  Parent Account
                  <select
                    disabled={coaSubmitting}
                    value={coaParentId}
                    onChange={(e) => setCoaParentId(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"
                  >
                    <option value="">None (Top-level)</option>
                    {accounts
                      .filter((account) => account.is_active !== false && account.id !== editingCoa?.id && (!editingCoa || account.account_type === editingCoa.account_type))
                      .map((account) => (
                        <option key={account.id} value={account.id}>
                          {account.code} - {account.name}
                        </option>
                      ))}
                  </select>
                </label>
                {coaModalError && <p role="alert" className="text-xs font-semibold text-[#b64552]">{coaModalError}</p>}
                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={coaSubmitting}
                    onClick={() => setCoaModalOpen(false)}
                    className="px-3 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold disabled:opacity-40"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={coaSubmitting}
                    className="px-4 py-2 rounded-lg bg-[#173e48] text-white font-bold disabled:opacity-50"
                  >
                    {coaSubmitting ? 'Saving…' : editingCoa ? 'Update Account' : 'Create Account'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
