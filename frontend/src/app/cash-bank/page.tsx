'use client';

import React, { useEffect, useRef, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR, formatDate } from '../../lib/format';
import api from '../../lib/api';
import { Landmark, ArrowLeftRight, Building, CreditCard, PlusCircle, X } from 'lucide-react';

export default function CashBankPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<any | null>(null);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [bookData, setBookData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [ledgerAccounts, setLedgerAccounts] = useState<any[]>([]);
  const [entryType, setEntryType] = useState('RECEIPT');
  const [entryContraAccountId, setEntryContraAccountId] = useState('');
  const [entryAmount, setEntryAmount] = useState('');
  const [entryDate, setEntryDate] = useState('');
  const [entryDescription, setEntryDescription] = useState('');
  const [entryMessage, setEntryMessage] = useState('');
  const [entryIdempotencyKey, setEntryIdempotencyKey] = useState('');
  const [entryPayloadFingerprint, setEntryPayloadFingerprint] = useState('');
  const [entrySubmitting, setEntrySubmitting] = useState(false);
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] = useState('CURRENT_ACCOUNT');
  const [newBankName, setNewBankName] = useState('');
  const [newAccountNumber, setNewAccountNumber] = useState('');
  const [newIfsc, setNewIfsc] = useState('');
  const [newLedgerAccountId, setNewLedgerAccountId] = useState('');
  const [accountMessage, setAccountMessage] = useState('');

  // Transfer form
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [amount, setAmount] = useState('20000');
  const [description, setDescription] = useState('Transfer for office liquidity');
  const [transferIdempotencyKey, setTransferIdempotencyKey] = useState('');
  const [transferPayloadFingerprint, setTransferPayloadFingerprint] = useState('');
  const [transferSubmitting, setTransferSubmitting] = useState(false);
  const [transferDate, setTransferDate] = useState('');
  const [statementFile, setStatementFile] = useState<File | null>(null);
  const [statementOpening, setStatementOpening] = useState('0');
  const [statementClosing, setStatementClosing] = useState('0');
  const [statementPreview, setStatementPreview] = useState<any[]>([]);
  const [statementCsv, setStatementCsv] = useState('');
  const [statementHeaders, setStatementHeaders] = useState<string[]>([]);
  const [statementSuggestedMapping, setStatementSuggestedMapping] = useState<Record<string, number | null>>({});
  const [statementMapping, setStatementMapping] = useState<Record<string, number | null>>({});
  const [statementPreviewing, setStatementPreviewing] = useState(false);
  const [statementImporting, setStatementImporting] = useState(false);
  const [statements, setStatements] = useState<any[]>([]);
  const [statementsLoadError, setStatementsLoadError] = useState('');
  const [statementMessage, setStatementMessage] = useState('');
  const [selectedStatement, setSelectedStatement] = useState<any | null>(null);
  const [statementCandidates, setStatementCandidates] = useState<Record<string, any[]>>({});
  const [reconciliationResult, setReconciliationResult] = useState<any | null>(null);
  const transactionRequestId = useRef(0);

  const loadAccounts = async () => {
    setLoading(true);
    try {
      const res = await api.get('/cash-bank/accounts');
      const data = res.data?.data || [];
      setAccounts(data);
      if (data.length > 0) {
        const current = data.find((account: any) => account.id === selectedAccount?.id) || data[0];
        setFromAccountId((value) => value || data[0].id);
        setToAccountId((value) => value || (data.find((account: any) => account.id !== data[0].id)?.id || data[0].id));
        setSelectedAccount(current);
        loadTransactions(current.id);
      }
    } catch (err) {
      setError('Cash and bank accounts could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  const loadLedgerAccounts = async () => {
    try {
      const response = await api.get('/accounts');
      setLedgerAccounts((response.data?.data || []).filter((account: any) => account.is_active));
    } catch {
      setEntryMessage('Ledger accounts could not be loaded.');
    }
  };

  const loadTransactions = async (accId: string, from = startDate, to = endDate) => {
    const requestId = ++transactionRequestId.current;
    try {
      const res = await api.get(`/cash-bank/accounts/${accId}/book`, {
        params: {
          ...(from ? { startDate: from } : {}),
          ...(to ? { endDate: to } : {}),
        },
      });
      if (requestId !== transactionRequestId.current) return;
      const book = res.data?.data || null;
      setBookData(book);
      setTransactions(book?.transactions || []);
      try {
        const statementRes = await api.get(`/cash-bank/statements/account/${accId}`);
        if (requestId !== transactionRequestId.current) return;
        setStatements(statementRes.data?.data || []);
        setStatementsLoadError('');
      } catch {
        if (requestId !== transactionRequestId.current) return;
        setStatements([]);
        setStatementsLoadError('Bank statements are unavailable until the reconciliation database migration is deployed.');
      }
    } catch (err) {
      if (requestId !== transactionRequestId.current) return;
      setError('The cash/bank book could not be loaded.');
    }
  };

  const selectAccount = (account: { id: string }) => {
    transactionRequestId.current += 1;
    setSelectedAccount(account);
    setBookData(null);
    setTransactions([]);
    setStatements([]);
    setStatementsLoadError('');
    setStatementFile(null);
    setStatementPreview([]);
    setStatementCsv('');
    setStatementHeaders([]);
    setStatementSuggestedMapping({});
    setStatementMapping({});
    setSelectedStatement(null);
    setStatementCandidates({});
    setReconciliationResult(null);
    loadTransactions(account.id);
  };

  const updateStatementMapping = (field: string, value: string) => {
    const selected = value === '' ? null : Number(value);
    setStatementMapping((current) => {
      const next = { ...current, [field]: selected };
      if (['debit', 'credit'].includes(field) && selected !== null) {
        next.amount = null;
        next.direction = null;
      }
      if (['amount', 'direction'].includes(field) && selected !== null) {
        next.debit = null;
        next.credit = null;
      }
      return next;
    });
    setStatementPreview([]);
    setStatementCsv('');
    setStatementMessage('Mapping changed. Preview the statement again to validate it.');
  };

  const previewStatement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccount || !statementFile) return;
    if (statementFile.size > 5 * 1024 * 1024) {
      setStatementMessage('CSV file must not exceed 5 MB.');
      return;
    }
    const opening = Number(statementOpening);
    const closing = Number(statementClosing);
    if (!Number.isFinite(opening) || !Number.isFinite(closing)) {
      setStatementMessage('Opening and closing balances must be valid numbers.');
      return;
    }
    try {
      setStatementPreviewing(true);
      const csv = await statementFile.text();
      const response = await api.post('/cash-bank/statements/import/preview', {
        csv,
        ...(statementHeaders.length > 0 ? { mapping: statementMapping } : {}),
      });
      const previewResult = response.data?.data || {};
      const preview = previewResult.rows || [];
      if (!preview.length) throw new Error('CSV must contain at least one transaction.');
      const expectedClosing = Number((opening + preview.reduce((sum: number, row: any) => sum + Number(row.credit) - Number(row.debit), 0)).toFixed(2));
      if (expectedClosing !== Number(closing.toFixed(2))) {
        setStatementMessage(`Closing balance does not match the CSV. Expected ${formatINR(expectedClosing)}.`);
        setStatementPreview([]);
        setStatementCsv('');
        return;
      }
      setStatementHeaders(previewResult.headers || []);
      setStatementSuggestedMapping(previewResult.suggested_mapping || {});
      setStatementMapping(previewResult.mapping || {});
      setStatementCsv(csv);
      setStatementPreview(preview);
      setStatementMessage('Preview ready. Confirm the import after reviewing the rows.');
    } catch (err: any) {
      setStatementMessage(err.response?.data?.error?.message || err.message || 'Statement preview failed.');
    } finally {
      setStatementPreviewing(false);
    }
  };

  const importStatement = async () => {
    if (!selectedAccount || !statementCsv || statementImporting) return;
    const accountId = selectedAccount.id;
    try {
      setStatementImporting(true);
      await api.post('/cash-bank/statements/import', {
        bank_account_id: accountId,
        csv: statementCsv,
        opening_balance: Number(statementOpening),
        closing_balance: Number(statementClosing),
        mapping: statementMapping,
      });
      setStatementFile(null);
      setStatementCsv('');
      setStatementPreview([]);
      setStatementMessage('Statement imported. Review unmatched rows before reconciliation.');
      await loadTransactions(accountId);
    } catch (err: any) {
      setStatementMessage(err.response?.data?.error?.message || 'Statement import failed.');
    } finally {
      setStatementImporting(false);
    }
  };

  const reconcileStatement = async (id: string) => {
    try {
      const response = await api.post(`/cash-bank/statements/${id}/reconcile`);
      setReconciliationResult(response.data?.data || null);
      setStatementMessage('Statement reconciled successfully.');
      if (selectedAccount) await loadTransactions(selectedAccount.id);
    } catch (err: any) {
      setStatementMessage(err.response?.data?.error?.message || 'Reconciliation failed.');
    }
  };

  const openStatement = async (id: string) => {
    try {
      const response = await api.get(`/cash-bank/statements/${id}`);
      setSelectedStatement(response.data?.data || null);
      setStatementCandidates({});
      setReconciliationResult(null);
    } catch (err: any) {
      setStatementMessage(err.response?.data?.error?.message || 'Statement could not be loaded.');
    }
  };

  const loadCandidates = async (lineId: string) => {
    try {
      const response = await api.get(`/cash-bank/statements/${lineId}/candidates`);
      setStatementCandidates((current) => ({ ...current, [lineId]: response.data?.data || [] }));
    } catch (err: any) {
      setStatementMessage(err.response?.data?.error?.message || 'Matching candidates could not be loaded.');
    }
  };

  const matchLine = async (lineId: string, journalLineId: string) => {
    try {
      await api.post(`/cash-bank/statements/${lineId}/match`, { journal_line_id: journalLineId });
      if (selectedStatement) await openStatement(selectedStatement.id);
    } catch (err: any) {
      setStatementMessage(err.response?.data?.error?.message || 'Statement line could not be matched.');
    }
  };

  const unmatchLine = async (lineId: string) => {
    try {
      await api.post(`/cash-bank/statements/${lineId}/unmatch`);
      if (selectedStatement) await openStatement(selectedStatement.id);
    } catch (err: any) {
      setStatementMessage(err.response?.data?.error?.message || 'Statement line could not be unmatched.');
    }
  };

  useEffect(() => {
    loadAccounts();
  }, []);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (transferSubmitting) return;
    if (fromAccountId === toAccountId) {
      alert('Cannot transfer to the same account');
      return;
    }
    const payloadFingerprint = JSON.stringify({
      fromAccountId,
      toAccountId,
      amount: Number(amount),
      description: description.trim(),
    });
    const requestKey = transferIdempotencyKey && transferPayloadFingerprint === payloadFingerprint
      ? transferIdempotencyKey
      : crypto.randomUUID();
    const postingDate = transferDate || new Date().toISOString();
    setTransferIdempotencyKey(requestKey);
    setTransferPayloadFingerprint(payloadFingerprint);
    setTransferSubmitting(true);
    try {
      await api.post('/cash-bank/transfer', {
        from_account_id: fromAccountId,
        to_account_id: toAccountId,
        amount: Number(amount),
        date: postingDate,
        description,
        idempotency_key: requestKey,
      });
      alert('Internal funds transfer posted to accounting ledger!');
      setTransferIdempotencyKey('');
      setTransferPayloadFingerprint('');
      setShowTransferModal(false);
      loadAccounts();
    } catch (err: any) {
      alert(err.response?.data?.error?.message || 'Transfer failed');
    } finally {
      setTransferSubmitting(false);
    }
  };

  const openTransferModal = () => {
    setTransferIdempotencyKey('');
    setTransferPayloadFingerprint('');
    setTransferDate(new Date().toISOString());
    setShowTransferModal(true);
  };

  const closeTransferModal = () => {
    if (transferSubmitting) return;
    setTransferIdempotencyKey('');
    setTransferPayloadFingerprint('');
    setTransferDate('');
    setShowTransferModal(false);
  };

  const openEntryModal = async () => {
    setEntryMessage('');
    setEntryIdempotencyKey('');
    setEntryPayloadFingerprint('');
    setEntryDate(new Date().toISOString().slice(0, 10));
    await loadLedgerAccounts();
    setShowEntryModal(true);
  };

  const postCashBankEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entrySubmitting) return;
    if (!selectedAccount) return;
    const numericAmount = Number(entryAmount);
    if (!entryContraAccountId || !Number.isFinite(numericAmount) || numericAmount <= 0 || !entryDate) {
      setEntryMessage('Select a contra account, valid date and amount greater than zero.');
      return;
    }
    const payloadFingerprint = JSON.stringify({
      accountId: selectedAccount.id,
      type: entryType,
      contraAccountId: entryContraAccountId,
      amount: numericAmount,
      date: entryDate,
      description: entryDescription.trim(),
    });
    const requestKey = entryIdempotencyKey && entryPayloadFingerprint === payloadFingerprint
      ? entryIdempotencyKey
      : crypto.randomUUID();
    setEntryIdempotencyKey(requestKey);
    setEntryPayloadFingerprint(payloadFingerprint);
    setEntrySubmitting(true);
    try {
      setEntryMessage('');
      await api.post(`/cash-bank/accounts/${selectedAccount.id}/transactions`, {
        type: entryType,
        contra_account_id: entryContraAccountId,
        amount: numericAmount,
        date: entryDate,
        description: entryDescription,
        idempotency_key: requestKey,
      });
      setShowEntryModal(false);
      setEntryIdempotencyKey('');
      setEntryPayloadFingerprint('');
      setEntryAmount('');
      setEntryDescription('');
      await loadAccounts();
      setStatementMessage('Cash/Bank transaction posted successfully.');
    } catch (err: any) {
      setEntryMessage(err.response?.data?.error?.message || 'Cash/Bank transaction could not be posted.');
    } finally {
      setEntrySubmitting(false);
    }
  };

  const openAccountModal = async () => {
    setAccountMessage('');
    await loadLedgerAccounts();
    setShowAccountModal(true);
  };

  const createCashBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccountName.trim() || !newLedgerAccountId) {
      setAccountMessage('Account name and active asset ledger account are required.');
      return;
    }
    try {
      await api.post('/cash-bank/accounts', {
        account_name: newAccountName.trim(),
        account_type: newAccountType,
        bank_name: newBankName.trim() || null,
        account_number: newAccountNumber.trim() || null,
        ifsc_code: newIfsc.trim() || null,
        ledger_account_id: newLedgerAccountId,
        opening_balance: 0,
        current_balance: 0,
        is_active: true,
      });
      setShowAccountModal(false);
      setNewAccountName('');
      setNewBankName('');
      setNewAccountNumber('');
      setNewIfsc('');
      setNewLedgerAccountId('');
      await loadAccounts();
    } catch (err: any) {
      setAccountMessage(err.response?.data?.error?.message || 'Cash/Bank account could not be created.');
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="TREASURY & LIQUIDITY"
          title="Cash & Bank Accounts Management"
          subtitle="Manage liquid assets, bank-to-bank transfers, cash deposits and withdrawals"
        />

        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">
          {error && <div role="alert" className="rounded-lg border border-[#d75a67]/25 bg-[#feecef] px-4 py-3 text-xs font-semibold text-[#b64552]">{error}</div>}
          {loading && <div role="status" className="rounded-lg border border-[#e8edf3] bg-white px-4 py-3 text-xs font-semibold text-[#758195]">Loading cash and bank accounts…</div>}
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#e8edf3] bg-white p-4">
            <label className="text-xs font-bold text-[#17223a]">From
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="ml-2 px-2 py-1.5 rounded-lg border border-[#e8edf3] text-xs" />
            </label>
            <label className="text-xs font-bold text-[#17223a]">To
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="ml-2 px-2 py-1.5 rounded-lg border border-[#e8edf3] text-xs" />
            </label>
            <button type="button" disabled={!selectedAccount} onClick={() => selectedAccount && loadTransactions(selectedAccount.id)} className="px-3 py-1.5 rounded-lg bg-[#173e48] text-white text-xs font-bold disabled:opacity-40">Apply range</button>
          </div>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#17223a]">Accounts & Liquid Funds</h2>
            <div className="flex flex-wrap gap-2 justify-end">
              <button type="button" onClick={openAccountModal} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-[#173e48] text-[#173e48] text-xs font-semibold">
                <PlusCircle className="h-4 w-4" /> Add Account
              </button>
              <button type="button" onClick={openEntryModal} disabled={!selectedAccount} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#2d8580] text-white text-xs font-semibold disabled:opacity-40">
                <PlusCircle className="h-4 w-4" /> Receipt / Payment
              </button>
              <button type="button" onClick={openTransferModal} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#173e48] text-white text-xs font-semibold hover:bg-[#214e58] transition-colors shadow-xs">
                <ArrowLeftRight className="h-4 w-4" /> Internal Funds Transfer
              </button>
            </div>
          </div>

          {/* Account Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {accounts.map((acc) => {
              const isSelected = selectedAccount?.id === acc.id;
              return (
                <div
                  key={acc.id}
                  onClick={() => selectAccount(acc)}
                  className={`p-5 rounded-xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white border-[#173e48] shadow-md ring-2 ring-[#173e48]/15'
                      : 'bg-white border-[#e8edf3] hover:border-[#173e48]/40 shadow-[0_1px_2px_rgba(220,225,232,0.35)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[#758195] mb-3">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-[#f6f8fb] text-[#17223a] border border-[#e8edf3]">
                      {acc.account_type}
                    </span>
                    <span className="p-2 rounded-lg bg-[#edf6f4] text-[#173e48]">
                      {acc.account_type === 'CASH' ? (
                        <Building className="h-5 w-5" />
                      ) : (
                        <CreditCard className="h-5 w-5" />
                      )}
                    </span>
                  </div>

                  <h3 className="font-bold text-base text-[#17223a]">{acc.account_name}</h3>
                  {acc.bank_name && (
                    <div className="text-xs text-[#758195] mt-0.5">
                      {acc.bank_name} • A/C: {acc.account_number} • IFSC: {acc.ifsc_code}
                    </div>
                  )}

                  <div className="mt-4 pt-3 border-t border-[#e8edf3] flex items-center justify-between">
                    <span className="text-xs text-[#758195] font-medium">Current Balance:</span>
                    <span className="text-lg font-bold text-[#17223a]">
                      {formatINR(acc.current_balance)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedAccount && (
            <div className="bg-white rounded-xl border border-[#e8edf3] p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-[#17223a]">Bank statement reconciliation</h3>
                <p className="text-xs text-[#758195]">Import CSV rows for review. Importing never creates journal entries.</p>
              </div>
              <form onSubmit={previewStatement} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <label className="text-xs font-bold text-[#17223a]">CSV file<input type="file" accept=".csv,text/csv" required onChange={(e) => { setStatementFile(e.target.files?.[0] || null); setStatementHeaders([]); setStatementSuggestedMapping({}); setStatementMapping({}); setStatementPreview([]); setStatementCsv(''); }} className="mt-1 block w-full text-xs" /></label>
                <label className="text-xs font-bold text-[#17223a]">Opening balance<input type="number" step="0.01" value={statementOpening} onChange={(e) => setStatementOpening(e.target.value)} className="mt-1 w-full px-2 py-1.5 border rounded-lg" /></label>
                <label className="text-xs font-bold text-[#17223a]">Closing balance<input type="number" step="0.01" value={statementClosing} onChange={(e) => setStatementClosing(e.target.value)} className="mt-1 w-full px-2 py-1.5 border rounded-lg" /></label>
                <button type="submit" disabled={statementPreviewing || !selectedAccount} className="px-3 py-2 rounded-lg bg-[#173e48] text-white text-xs font-bold disabled:opacity-50">{statementPreviewing ? 'Validating…' : 'Preview statement'}</button>
              </form>
              {statementHeaders.length > 0 && <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3 space-y-3">
                <div>
                  <h4 className="text-xs font-bold text-[#17223a]">CSV column mapping</h4>
                  <p className="text-[11px] text-[#758195]">Suggested columns are selected automatically. Choose Amount + Direction instead of Debit + Credit when your bank provides one amount column.</p>
                  {Object.keys(statementSuggestedMapping).length > 0 && <p className="text-[11px] text-[#173e48]">Automatic suggestions loaded. Review the assignments before previewing.</p>}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  {[
                    ['date', 'Date', true], ['description', 'Description / narration', true],
                    ['debit', 'Debit', false], ['credit', 'Credit', false],
                    ['amount', 'Amount', false], ['direction', 'Debit / Credit indicator', false],
                    ['balance', 'Balance', false], ['reference', 'Reference / transaction ID', false],
                  ].map(([field, label, required]) => <label key={field as string} className="text-[11px] font-bold text-[#17223a]">{label as string}{required ? ' *' : ''}
                    <select value={statementMapping[field as string] ?? ''} onChange={(e) => updateStatementMapping(field as string, e.target.value)} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-[#e8edf3] bg-white text-xs">
                      {!required && <option value="">Not mapped</option>}
                      {statementHeaders.map((header, index) => <option key={`${index}-${header}`} value={index}>{header}</option>)}
                    </select>
                  </label>)}
                </div>
              </div>}
              {statementMessage && <p className="text-xs font-semibold text-[#173e48]">{statementMessage}</p>}
              {statementsLoadError && <p role="alert" className="text-xs font-semibold text-[#b64552]">{statementsLoadError}</p>}
              {statementPreview.length > 0 && <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3 space-y-2"><div className="flex items-center justify-between"><h4 className="text-xs font-bold text-[#17223a]">Import preview ({statementPreview.length} rows)</h4><button type="button" onClick={importStatement} disabled={statementImporting} className="px-3 py-1.5 rounded-lg bg-[#173e48] text-white text-xs font-bold disabled:opacity-50">{statementImporting ? 'Importing…' : 'Confirm import'}</button></div><div className="max-h-48 overflow-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b"><th className="py-1">Date</th><th className="py-1">Description</th><th className="py-1 text-right">Debit</th><th className="py-1 text-right">Credit</th></tr></thead><tbody>{statementPreview.map((row, index) => <tr key={`${row.date}-${index}`} className="border-b"><td className="py-1">{formatDate(row.date)}</td><td className="py-1">{row.description}</td><td className="py-1 text-right">{row.debit ? formatINR(row.debit) : '-'}</td><td className="py-1 text-right">{row.credit ? formatINR(row.credit) : '-'}</td></tr>)}</tbody></table></div></div>}
              {statements.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b"><th className="py-2">Period</th><th className="py-2">Status</th><th className="py-2">Rows</th><th className="py-2">Action</th></tr></thead><tbody>{statements.map((statement) => <tr key={statement.id} className="border-b"><td className="py-2">{formatDate(statement.period_start)} - {formatDate(statement.period_end)}</td><td className="py-2 font-bold">{statement.status}</td><td className="py-2">{statement.lines?.filter((line: any) => line.status !== 'MATCHED').length || 0} unmatched</td><td className="py-2 flex gap-2"><button type="button" onClick={() => openStatement(statement.id)} className="px-2 py-1 rounded bg-[#f6f8fb] text-[#173e48]">Review</button><button type="button" onClick={() => reconcileStatement(statement.id)} disabled={statement.status === 'RECONCILED'} className="px-2 py-1 rounded bg-[#edf6f4] text-[#173e48] disabled:opacity-50">Reconcile</button></td></tr>)}</tbody></table></div>}
              {reconciliationResult && <div className="border-t pt-3 text-xs text-[#526176] grid grid-cols-1 md:grid-cols-3 gap-2"><span>Book closing: <strong>{formatINR(reconciliationResult.book_closing_balance)}</strong></span><span>Adjusted statement: <strong>{formatINR(reconciliationResult.adjusted_statement_balance)}</strong></span><span>Difference: <strong>{formatINR(reconciliationResult.difference)}</strong></span><span>Unmatched statement net: <strong>{formatINR(reconciliationResult.unmatched_statement?.net || 0)}</strong></span><span>Outstanding book net: <strong>{formatINR(reconciliationResult.outstanding_book?.net || 0)}</strong></span><span>Opening difference: <strong>{formatINR(reconciliationResult.opening_difference || 0)}</strong></span></div>}
              {selectedStatement && <div className="border-t pt-4 space-y-2"><h4 className="text-xs font-bold text-[#17223a]">Statement rows</h4>{(selectedStatement.lines || []).map((line: any) => <div key={line.id} className="grid grid-cols-1 md:grid-cols-5 gap-2 items-center border-b py-2 text-xs"><span>{formatDate(line.transaction_date)}</span><span className="truncate">{line.description}</span><span>{line.debit > 0 ? `Debit ${formatINR(line.debit)}` : `Credit ${formatINR(line.credit)}`}</span><span className="font-bold">{line.status}{line.matched_journal_line?.journal_entry?.entry_number ? ` · ${line.matched_journal_line.journal_entry.entry_number}` : ''}</span>{line.status === 'MATCHED' ? <button type="button" onClick={() => unmatchLine(line.id)} className="px-2 py-1 rounded bg-[#feecef] text-[#b64552]">Unmatch</button> : <div className="flex gap-1"><button type="button" onClick={() => loadCandidates(line.id)} className="px-2 py-1 rounded bg-[#f6f8fb] text-[#173e48]">Find match</button>{statementCandidates[line.id]?.map((candidate: any) => <button key={candidate.id} type="button" onClick={() => matchLine(line.id, candidate.id)} className="px-2 py-1 rounded bg-[#edf6f4] text-[#173e48]">{candidate.journal_entry?.entry_number || 'Match'}</button>)}</div>}</div>)}</div>}
            </div>
          )}

          {/* Account Transaction Statement */}
          {selectedAccount && (
            <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
              <div className="p-4 border-b border-[#e8edf3] flex items-center justify-between bg-[#f6f8fb]/50">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#17223a]">
                    Transaction Statement — {selectedAccount.account_name}
                  </h3>
                  <p className="text-[11px] text-[#758195]">
                    Running balance verified against general ledger control account
                  </p>
                  {bookData && <p className="text-[11px] text-[#173e48] mt-1">Brought-forward: {formatINR(bookData.opening_balance)} · Closing: {formatINR(bookData.closing_balance)}</p>}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                    <tr>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Journal / Source</th>
                      <th className="py-3 px-4">Description</th>
                      <th className="py-3 px-4 text-right">Debit</th>
                      <th className="py-3 px-4 text-right">Credit</th>
                      <th className="py-3 px-4 text-right font-bold">Running Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {transactions.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#758195]">
                          Brought-forward GL balance: {formatINR(bookData?.opening_balance || 0)}. No posted transactions in this range.
                        </td>
                      </tr>
                    ) : (
                      transactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          <td className="py-3 px-4 text-[#758195]">{formatDate(tx.transaction_date)}</td>
                          <td className="py-3 px-4 font-mono font-semibold text-[#17223a]">
                            {tx.entry_number} · {tx.source_type}
                          </td>
                          <td className="py-3 px-4 text-[#17223a]">{tx.description || '-'}</td>
                          <td className="py-3 px-4 text-right font-bold text-[#17223a]">
                            {tx.debit > 0 ? formatINR(tx.debit) : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#17223a]">
                            {tx.credit > 0 ? formatINR(tx.credit) : '-'}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-[#173e48]">
                            {formatINR(tx.running_balance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {showAccountModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <h3 className="font-bold text-sm text-[#17223a]">Add Cash / Bank Account</h3>
                <button type="button" onClick={() => setShowAccountModal(false)} className="text-[#758195]"><X className="h-5 w-5" /></button>
              </div>
              <p className="text-[11px] text-[#526176]">Link the account to an active Asset ledger. Opening balances must be posted from Accounting Ledger → Opening Balance.</p>
              <form onSubmit={createCashBankAccount} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <label className="font-bold text-[#17223a]">Account name *<input required value={newAccountName} onChange={(e) => setNewAccountName(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                <label className="font-bold text-[#17223a]">Account type<select value={newAccountType} onChange={(e) => setNewAccountType(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="CASH">Cash in Hand</option><option value="PETTY_CASH">Petty Cash</option><option value="CURRENT_ACCOUNT">Current Account</option><option value="SAVINGS_ACCOUNT">Savings Account</option><option value="UPI_CLEARING">UPI Clearing</option><option value="OTHER_CASH_EQUIVALENT">Other cash equivalent</option></select></label>
                <label className="font-bold text-[#17223a]">Bank name<input value={newBankName} onChange={(e) => setNewBankName(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                <label className="font-bold text-[#17223a]">Account number<input value={newAccountNumber} onChange={(e) => setNewAccountNumber(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                <label className="font-bold text-[#17223a]">IFSC<input value={newIfsc} onChange={(e) => setNewIfsc(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                <label className="font-bold text-[#17223a]">Asset ledger account *<select required value={newLedgerAccountId} onChange={(e) => setNewLedgerAccountId(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="">Select account</option>{ledgerAccounts.filter((account) => account.account_type === 'ASSET').map((account) => <option key={account.id} value={account.id}>{account.code} - {account.name}</option>)}</select></label>
                {accountMessage && <p className="md:col-span-2 text-xs font-semibold text-[#b64552]">{accountMessage}</p>}
                <div className="md:col-span-2 flex justify-end gap-2"><button type="button" onClick={() => setShowAccountModal(false)} className="px-3 py-2 rounded-lg bg-[#f6f8fb] text-[#758195]">Cancel</button><button type="submit" className="px-4 py-2 rounded-lg bg-[#173e48] text-white font-bold">Create account</button></div>
              </form>
            </div>
          </div>
        )}

        {showEntryModal && selectedAccount && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]"><h3 className="font-bold text-sm text-[#17223a]">Cash / Bank Entry — {selectedAccount.account_name}</h3><button type="button" onClick={() => setShowEntryModal(false)} className="text-[#758195]"><X className="h-5 w-5" /></button></div>
              <p className="text-[11px] text-[#526176]">This creates one balanced journal and one account transaction. For transfers between your own cash/bank accounts, use Internal Funds Transfer.</p>
              <form onSubmit={postCashBankEntry} className="space-y-3 text-xs">
                <label className="block font-bold text-[#17223a]">Entry type<select value={entryType} onChange={(e) => setEntryType(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="RECEIPT">Receipt</option><option value="PAYMENT">Payment</option><option value="CHARGE">Bank charge</option><option value="INTEREST">Interest received</option><option value="DEPOSIT">Cash deposit</option><option value="WITHDRAWAL">Cash withdrawal</option></select></label>
                <label className="block font-bold text-[#17223a]">Contra ledger account *<select required value={entryContraAccountId} onChange={(e) => setEntryContraAccountId(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="">Select account</option>{ledgerAccounts.filter((account) => account.id !== selectedAccount.ledger_account_id).map((account) => <option key={account.id} value={account.id}>{account.code} - {account.name} ({account.account_type})</option>)}</select></label>
                <div className="grid grid-cols-2 gap-3"><label className="font-bold text-[#17223a]">Amount *<input required type="number" min="0.01" step="0.01" value={entryAmount} onChange={(e) => setEntryAmount(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label><label className="font-bold text-[#17223a]">Date *<input required type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label></div>
                <label className="block font-bold text-[#17223a]">Description<input value={entryDescription} onChange={(e) => setEntryDescription(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                {entryMessage && <p className="text-xs font-semibold text-[#b64552]">{entryMessage}</p>}
                <div className="flex justify-end gap-2"><button type="button" onClick={() => setShowEntryModal(false)} disabled={entrySubmitting} className="px-3 py-2 rounded-lg bg-[#f6f8fb] text-[#758195]">Cancel</button><button type="submit" disabled={entrySubmitting} className="px-4 py-2 rounded-lg bg-[#173e48] text-white font-bold">{entrySubmitting ? 'Posting…' : 'Post entry'}</button></div>
              </form>
            </div>
          </div>
        )}

        {/* Transfer Modal */}
        {showTransferModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <h3 className="font-bold text-sm text-[#17223a] flex items-center gap-2">
                  <ArrowLeftRight className="h-4 w-4 text-[#173e48]" />
                  Internal Funds Transfer
                </h3>
                <button
                  onClick={closeTransferModal}
                  className="text-[#758195] hover:text-[#17223a] transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="p-3 rounded-lg bg-[#edf6f4] border border-[#1b9e76]/20 text-[11px] text-[#173e48] font-medium">
                Note: An internal company transfer is strictly neither income nor expense. It creates a balanced journal between liquid asset accounts.
              </div>

              <form onSubmit={handleTransfer} className="space-y-3 text-xs">
                <div>
                  <label className="block font-bold text-[#17223a] mb-1">Transfer From *</label>
                  <select
                    value={fromAccountId}
                    onChange={(e) => setFromAccountId(e.target.value)}
                    disabled={transferSubmitting}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.account_name} ({formatINR(a.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">Transfer To *</label>
                  <select
                    value={toAccountId}
                    onChange={(e) => setToAccountId(e.target.value)}
                    disabled={transferSubmitting}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.account_name} ({formatINR(a.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">Amount (₹) *</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    disabled={transferSubmitting}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden font-bold text-[#173e48]"
                  />
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">Narration / Purpose</label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={transferSubmitting}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                  />
                </div>

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeTransferModal}
                    className="px-3.5 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={transferSubmitting}
                    className="px-4 py-2 rounded-lg bg-[#173e48] hover:bg-[#214e58] text-white font-bold transition-colors shadow-xs"
                  >
                    {transferSubmitting ? 'Posting…' : 'Post Transfer'}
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
