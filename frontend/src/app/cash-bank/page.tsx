'use client';

import React, { useEffect, useRef, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR, formatDate, getBusinessDateInputValue } from '../../lib/format';
import api, { getApiErrorMessage } from '../../lib/api';
import { PlusCircle, ArrowLeftRight, Building, CreditCard, X } from 'lucide-react';

interface CashBankAccountItem {
  id: string;
  account_name: string;
  account_type: string;
  bank_name?: string | null;
  account_number?: string | null;
  ifsc_code?: string | null;
  ledger_account_id?: string;
  current_balance: number | string;
  is_active: boolean;
}

interface CashBankBookTransaction {
  id: string;
  posting_date?: string;
  transaction_date?: string;
  entry_number: string;
  source_type: string;
  narration?: string | null;
  description?: string | null;
  debit: number;
  credit: number;
  running_balance: number;
}

interface CashBankBookData {
  opening_balance: number;
  closing_balance: number;
  transactions: CashBankBookTransaction[];
}

interface LedgerAccountOption {
  id: string;
  code: string;
  name: string;
  account_type: string;
  is_active?: boolean;
}

interface SalaryPaymentRefundOption {
  salary_payment_id: string;
  payroll_month: number;
  payroll_year: number;
  employee_code: string;
  employee_name: string;
  payment_date: string;
  payment_amount: number | string;
  refunded_amount: number | string;
  remaining_refund_amount: number | string;
}

interface StatementPreviewRow {
  date: string;
  description: string;
  debit: number;
  credit: number;
}

interface StatementCandidateItem {
  id: string;
  debit: number | string;
  credit: number | string;
  date_diff_days?: number;
  match_type?: 'EXACT' | 'TOLERANCE';
  journal_entry?: {
    id?: string;
    entry_number?: string;
    posting_date?: string;
    narration?: string | null;
    source_type?: string;
    reversal_of_id?: string | null;
  };
}

interface BankStatementLineItem {
  id: string;
  transaction_date: string;
  description: string;
  debit: number;
  credit: number;
  status: string;
  matched_journal_line?: {
    journal_entry?: { entry_number?: string };
  } | null;
}

interface BankStatementItem {
  id: string;
  period_start: string;
  period_end: string;
  status: string;
  lines?: BankStatementLineItem[];
}

interface ReconciliationResultData {
  book_closing_balance: number;
  adjusted_statement_balance: number;
  difference: number;
  unmatched_statement?: { net?: number };
  outstanding_book?: { net?: number };
  opening_difference?: number;
}

export default function CashBankPage() {
  const [accounts, setAccounts] = useState<CashBankAccountItem[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<CashBankAccountItem | null>(null);
  const [transactions, setTransactions] = useState<CashBankBookTransaction[]>([]);
  const [bookData, setBookData] = useState<CashBankBookData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [ledgerAccounts, setLedgerAccounts] = useState<LedgerAccountOption[]>([]);
  const [entryType, setEntryType] = useState('RECEIPT');
  const [entryContraAccountId, setEntryContraAccountId] = useState('');
  const [salaryPaymentRefunds, setSalaryPaymentRefunds] = useState<SalaryPaymentRefundOption[]>([]);
  const [salaryPaymentRefundsLoading, setSalaryPaymentRefundsLoading] = useState(false);
  const [salaryPaymentId, setSalaryPaymentId] = useState('');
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
  const [accountSubmitting, setAccountSubmitting] = useState(false);

  // Transfer form
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [transferIdempotencyKey, setTransferIdempotencyKey] = useState('');
  const [transferPayloadFingerprint, setTransferPayloadFingerprint] = useState('');
  const [transferSubmitting, setTransferSubmitting] = useState(false);
  const [transferDate, setTransferDate] = useState('');
  const [transferMessage, setTransferMessage] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [txSearch, setTxSearch] = useState('');
  const [txPage, setTxPage] = useState(1);
  const [statementFile, setStatementFile] = useState<File | null>(null);
  const [statementFileKey, setStatementFileKey] = useState(0);
  const [statementOpening, setStatementOpening] = useState('');
  const [statementClosing, setStatementClosing] = useState('');
  const [statementPreview, setStatementPreview] = useState<StatementPreviewRow[]>([]);
  const [statementCsv, setStatementCsv] = useState('');
  const [statementHeaders, setStatementHeaders] = useState<string[]>([]);
  const [statementSuggestedMapping, setStatementSuggestedMapping] = useState<Record<string, number | null>>({});
  const [statementMapping, setStatementMapping] = useState<Record<string, number | null>>({});
  const [statementPreviewing, setStatementPreviewing] = useState(false);
  const [statementImporting, setStatementImporting] = useState(false);
  const [reconcilingStatementId, setReconcilingStatementId] = useState('');
  const [statements, setStatements] = useState<BankStatementItem[]>([]);
  const [statementsLoadError, setStatementsLoadError] = useState('');
  const [statementMessage, setStatementMessage] = useState('');
  const [selectedStatement, setSelectedStatement] = useState<BankStatementItem | null>(null);
  const [statementCandidates, setStatementCandidates] = useState<Record<string, StatementCandidateItem[]>>({});
  const [statementCandidateLoading, setStatementCandidateLoading] = useState<Record<string, boolean>>({});
  const [statementCandidateMessage, setStatementCandidateMessage] = useState<Record<string, string>>({});
  const [statementCandidateTolerance, setStatementCandidateTolerance] = useState<Record<string, number>>({});
  const [matchingLineId, setMatchingLineId] = useState<string | null>(null);
  const [pendingMatch, setPendingMatch] = useState<{
    line: BankStatementLineItem;
    candidate: StatementCandidateItem;
    allowTolerance: boolean;
  } | null>(null);
  const [reconciliationResult, setReconciliationResult] = useState<ReconciliationResultData | null>(null);
  const transactionRequestId = useRef(0);

  const loadAccounts = async () => {
    setLoading(true);
    try {
      const res = await api.get('/cash-bank/accounts');
      const data: unknown = res.data?.data;
      if (!Array.isArray(data)) {
        throw new Error('Cash and bank accounts response has an invalid structure.');
      }
      setAccounts(data);
      if (data.length > 0) {
        const current = data.find((account) => account.id === selectedAccount?.id) || data[0];
        const activeAccounts = data.filter((account) => account.is_active);
        setFromAccountId((value) => value && activeAccounts.some((account) => account.id === value) ? value : (activeAccounts[0]?.id || ''));
        setToAccountId((value) => value && activeAccounts.some((account) => account.id === value) ? value : (activeAccounts.find((account) => account.id !== activeAccounts[0]?.id)?.id || ''));
        setSelectedAccount(current);
        loadTransactions(current.id);
      } else {
        setSelectedAccount(null);
        setBookData(null);
        setTransactions([]);
      }
    } catch (err) {
      setError(getApiErrorMessage(err, 'Cash and bank accounts could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  const loadLedgerAccounts = async () => {
    try {
      const response = await api.get('/accounts');
      const items: unknown = response.data?.data;
      if (!Array.isArray(items)) {
        throw new Error('Ledger accounts response has an invalid structure.');
      }
      setLedgerAccounts(items.filter((account) => account.is_active));
    } catch (err) {
      setEntryMessage(getApiErrorMessage(err, 'Ledger accounts could not be loaded.'));
    }
  };

  const loadTransactions = async (accId: string, from = startDate, to = endDate) => {
    if (from && to && from > to) {
      setError('Start date cannot be later than end date.');
      return;
    }
    setError('');
    setTxPage(1);
    const requestId = ++transactionRequestId.current;
    try {
      const res = await api.get(`/cash-bank/accounts/${accId}/book`, {
        params: {
          ...(from ? { startDate: from } : {}),
          ...(to ? { endDate: to } : {}),
        },
      });
      if (requestId !== transactionRequestId.current) return;
      const book = res.data?.data;
      if (
        !book ||
        typeof book !== 'object' ||
        !Array.isArray(book.transactions) ||
        !Number.isFinite(Number(book.opening_balance)) ||
        !Number.isFinite(Number(book.closing_balance))
      ) {
        throw new Error('Cash/bank book response has an invalid structure.');
      }
      setBookData(book);
      setTransactions(book.transactions);
      const resolvedAccountType = book?.account?.account_type || selectedAccount?.account_type;
      if (resolvedAccountType && ['CASH', 'PETTY_CASH'].includes(resolvedAccountType)) {
        setStatements([]);
        setStatementsLoadError('');
      } else {
        try {
          const statementRes = await api.get(`/cash-bank/statements/account/${accId}`);
          if (requestId !== transactionRequestId.current) return;
          if (!Array.isArray(statementRes.data?.data)) {
            throw new Error('Bank statements response has an invalid structure.');
          }
          setStatements(statementRes.data.data);
          setStatementsLoadError('');
        } catch (stmtErr: unknown) {
          if (requestId !== transactionRequestId.current) return;
          setStatements([]);
          setStatementsLoadError(getApiErrorMessage(stmtErr, 'Bank statements could not be loaded.'));
        }
      }
    } catch (err) {
      if (requestId !== transactionRequestId.current) return;
      setError(getApiErrorMessage(err, 'The cash/bank book could not be loaded.'));
    }
  };

  const selectAccount = (account: CashBankAccountItem) => {
    transactionRequestId.current += 1;
    setSelectedAccount(account);
    setBookData(null);
    setTransactions([]);
    setTxSearch('');
    setTxPage(1);
    setStatements([]);
    setStatementsLoadError('');
    setStatementFile(null);
    setStatementFileKey((k) => k + 1);
    setStatementPreview([]);
    setStatementCsv('');
    setStatementMessage('');
    setStatementHeaders([]);
    setStatementSuggestedMapping({});
    setStatementMapping({});
    setSelectedStatement(null);
    setStatementCandidates({});
    setStatementCandidateLoading({});
    setStatementCandidateMessage({});
    setStatementCandidateTolerance({});
    setMatchingLineId(null);
    setPendingMatch(null);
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
    if (
      !statementOpening.trim() ||
      !statementClosing.trim() ||
      !Number.isFinite(opening) ||
      !Number.isFinite(closing)
    ) {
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
      const previewResult = response.data?.data;
      if (
        !previewResult ||
        typeof previewResult !== 'object' ||
        !Array.isArray(previewResult.rows) ||
        !Array.isArray(previewResult.headers)
      ) {
        throw new Error('Statement preview response has an invalid structure.');
      }
      const preview: StatementPreviewRow[] = previewResult.rows;
      if (!preview.length) throw new Error('CSV must contain at least one transaction.');
      const expectedClosingCents =
        Math.round(opening * 100) +
        preview.reduce(
          (sum, row) => sum + Math.round(Number(row.credit) * 100) - Math.round(Number(row.debit) * 100),
          0,
        );
      const expectedClosing = Number((expectedClosingCents / 100).toFixed(2));
      if (expectedClosingCents !== Math.round(closing * 100)) {
        setStatementMessage(`Closing balance does not match the CSV. Expected ${formatINR(expectedClosing)}.`);
        setStatementPreview([]);
        setStatementCsv('');
        return;
      }
      setStatementHeaders(previewResult.headers);
      setStatementSuggestedMapping(previewResult.suggested_mapping || {});
      setStatementMapping(previewResult.mapping || {});
      setStatementCsv(csv);
      setStatementPreview(preview);
      setStatementMessage('Preview ready. Confirm the import after reviewing the rows.');
    } catch (err: unknown) {
      setStatementMessage(getApiErrorMessage(err, 'Statement preview failed.'));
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
      setStatementFileKey((k) => k + 1);
      setStatementCsv('');
      setStatementPreview([]);
      setStatementHeaders([]);
      setStatementSuggestedMapping({});
      setStatementMapping({});
      setStatementOpening('');
      setStatementClosing('');
      setStatementMessage('Statement imported. Review unmatched rows before reconciliation.');
      await loadTransactions(accountId);
    } catch (err: unknown) {
      setStatementMessage(getApiErrorMessage(err, 'Statement import failed.'));
    } finally {
      setStatementImporting(false);
    }
  };

  const reconcileStatement = async (id: string) => {
    if (reconcilingStatementId) return;
    if (!window.confirm('Complete reconciliation for this statement? Once reconciled, matched lines cannot be modified.')) {
      return;
    }
    setReconcilingStatementId(id);
    try {
      const response = await api.post(`/cash-bank/statements/${id}/reconcile`);
      const result = response.data?.data;
      if (!result || typeof result !== 'object') {
        throw new Error('Statement reconciliation response has an invalid structure.');
      }
      setReconciliationResult(result);
      setStatementMessage('Statement reconciled successfully.');
      if (selectedStatement?.id === id) {
        await openStatement(id);
      }
      if (selectedAccount) await loadTransactions(selectedAccount.id);
    } catch (err: unknown) {
      setStatementMessage(getApiErrorMessage(err, 'Reconciliation failed.'));
    } finally {
      setReconcilingStatementId('');
    }
  };

  const openStatement = async (id: string) => {
    try {
      const response = await api.get(`/cash-bank/statements/${id}`);
      const statement = response.data?.data;
      if (
        !statement ||
        typeof statement !== 'object' ||
        !Array.isArray(statement.lines)
      ) {
        throw new Error('Bank statement response has an invalid structure.');
      }
      setSelectedStatement(statement);
      setStatementCandidates({});
      setStatementCandidateLoading({});
      setStatementCandidateMessage({});
      setStatementCandidateTolerance({});
      setPendingMatch(null);
      setMatchingLineId(null);
      setReconciliationResult(null);
    } catch (err: unknown) {
      setStatementMessage(getApiErrorMessage(err, 'Statement could not be loaded.'));
    }
  };

  const loadCandidates = async (lineId: string, toleranceDays = 0) => {
    if (statementCandidateLoading[lineId]) return;
    setStatementCandidateLoading((current) => ({ ...current, [lineId]: true }));
    setStatementCandidateMessage((current) => ({ ...current, [lineId]: '' }));
    setStatementCandidateTolerance((current) => ({ ...current, [lineId]: toleranceDays }));
    setPendingMatch(null);
    try {
      const response = await api.get(`/cash-bank/statements/${lineId}/candidates`, {
        params: { toleranceDays },
      });
      if (!Array.isArray(response.data?.data)) {
        throw new Error('Statement candidates response has an invalid structure.');
      }
      setStatementCandidates((current) => ({ ...current, [lineId]: response.data.data }));
    } catch (err: unknown) {
      setStatementCandidateMessage((current) => ({
        ...current,
        [lineId]: getApiErrorMessage(err, 'Matching candidates could not be loaded.'),
      }));
    } finally {
      setStatementCandidateLoading((current) => ({ ...current, [lineId]: false }));
    }
  };

  const confirmPendingMatch = async () => {
    if (!pendingMatch || matchingLineId) return;
    const { line, candidate, allowTolerance } = pendingMatch;
    setMatchingLineId(line.id);
    try {
      await api.post(`/cash-bank/statements/${line.id}/match`, {
        journal_line_id: candidate.id,
        allow_date_tolerance: allowTolerance,
      });
      setPendingMatch(null);
      setStatementMessage(
        `Matched statement line (${formatDate(line.transaction_date)}) with ${candidate.journal_entry?.entry_number || 'journal line'}.`,
      );
      if (selectedStatement) await openStatement(selectedStatement.id);
      if (selectedAccount) await loadTransactions(selectedAccount.id);
    } catch (err: unknown) {
      setStatementMessage(getApiErrorMessage(err, 'Statement line could not be matched.'));
    } finally {
      setMatchingLineId(null);
    }
  };

  const unmatchLine = async (lineId: string) => {
    if (matchingLineId) return;
    setMatchingLineId(lineId);
    try {
      await api.post(`/cash-bank/statements/${lineId}/unmatch`);
      setPendingMatch(null);
      setStatementMessage('Statement line unmatched.');
      if (selectedStatement) await openStatement(selectedStatement.id);
      if (selectedAccount) await loadTransactions(selectedAccount.id);
    } catch (err: unknown) {
      setStatementMessage(getApiErrorMessage(err, 'Statement line could not be unmatched.'));
    } finally {
      setMatchingLineId(null);
    }
  };

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadAccounts();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (transferSubmitting) return;
    setTransferMessage('');
    if (fromAccountId === toAccountId) {
      setTransferMessage('Cannot transfer to the same account.');
      return;
    }
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setTransferMessage('Transfer amount must be greater than zero.');
      return;
    }
    const postingDate = transferDate || getBusinessDateInputValue();
    const payloadFingerprint = JSON.stringify({
      fromAccountId,
      toAccountId,
      amount: numericAmount,
      date: postingDate,
      description: description.trim(),
    });
    const requestKey = transferIdempotencyKey && transferPayloadFingerprint === payloadFingerprint
      ? transferIdempotencyKey
      : crypto.randomUUID();
    setTransferIdempotencyKey(requestKey);
    setTransferPayloadFingerprint(payloadFingerprint);
    setTransferSubmitting(true);
    try {
      await api.post('/cash-bank/transfer', {
        from_account_id: fromAccountId,
        to_account_id: toAccountId,
        amount: numericAmount,
        date: postingDate,
        description,
        idempotency_key: requestKey,
      });
      setTransferIdempotencyKey('');
      setTransferPayloadFingerprint('');
      setTransferMessage('');
      setShowTransferModal(false);
      setActionNotice('Internal funds transfer posted to accounting ledger.');
      await loadAccounts();
    } catch (err: unknown) {
      setTransferMessage(getApiErrorMessage(err, 'Transfer failed'));
    } finally {
      setTransferSubmitting(false);
    }
  };

  const openTransferModal = () => {
    setTransferIdempotencyKey('');
    setTransferPayloadFingerprint('');
    setTransferMessage('');
    setTransferDate(getBusinessDateInputValue());
    setShowTransferModal(true);
  };

  const closeTransferModal = () => {
    if (transferSubmitting) return;
    setTransferIdempotencyKey('');
    setTransferPayloadFingerprint('');
    setTransferMessage('');
    setTransferDate('');
    setShowTransferModal(false);
  };

  const openEntryModal = async () => {
    setEntryMessage('');
    setEntryIdempotencyKey('');
    setEntryPayloadFingerprint('');
    setSalaryPaymentId('');
    setEntryDate(getBusinessDateInputValue());
    await loadLedgerAccounts();
    setShowEntryModal(true);
  };

  const handleEntryContraAccountChange = async (contraAccountId: string) => {
    setEntryContraAccountId(contraAccountId);
    setSalaryPaymentId('');
    setSalaryPaymentRefunds([]);
    const contraAccount = ledgerAccounts.find((account) => account.id === contraAccountId);
    if (entryType !== 'RECEIPT' || contraAccount?.code !== '2200') return;

    setSalaryPaymentRefundsLoading(true);
    setEntryMessage('');
    try {
      const response = await api.get('/cash-bank/salary-refunds/eligible');
      if (!Array.isArray(response.data?.data)) {
        throw new Error('Eligible salary refunds response has an invalid structure.');
      }
      setSalaryPaymentRefunds(response.data.data);
    } catch (err: unknown) {
      setEntryMessage(getApiErrorMessage(err, 'Eligible salary payments could not be loaded.'));
    } finally {
      setSalaryPaymentRefundsLoading(false);
    }
  };

  const postCashBankEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (entrySubmitting) return;
    if (!selectedAccount) return;
    const numericAmount = Number(entryAmount);
    const salaryRefund = entryType === 'RECEIPT' &&
      ledgerAccounts.find((account) => account.id === entryContraAccountId)?.code === '2200';
    if (!entryContraAccountId || !Number.isFinite(numericAmount) || numericAmount <= 0 || !entryDate) {
      setEntryMessage('Select a contra account, valid date and amount greater than zero.');
      return;
    }
    if (salaryRefund && !salaryPaymentId) {
      setEntryMessage('Select the salary payment being refunded.');
      return;
    }
    const salaryRefundPayment = salaryRefund
      ? salaryPaymentRefunds.find(
          (payment) => payment.salary_payment_id === salaryPaymentId,
        )
      : undefined;
    const transactionDescription = salaryRefundPayment
      ? `Salary refund - ${salaryRefundPayment.employee_code} - payroll ${salaryRefundPayment.payroll_month}/${salaryRefundPayment.payroll_year}${entryDescription.trim() ? ` - ${entryDescription.trim()}` : ''}`
      : entryDescription.trim();
    const payloadFingerprint = JSON.stringify({
      accountId: selectedAccount.id,
      type: entryType,
      contraAccountId: entryContraAccountId,
      amount: numericAmount,
      date: entryDate,
      description: transactionDescription,
      salaryPaymentId: salaryRefund ? salaryPaymentId : null,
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
        description: transactionDescription,
        idempotency_key: requestKey,
        ...(salaryRefund ? { salary_payment_id: salaryPaymentId } : {}),
      });
      setShowEntryModal(false);
      setEntryIdempotencyKey('');
      setEntryPayloadFingerprint('');
      setSalaryPaymentId('');
      setEntryAmount('');
      setEntryDescription('');
      await loadAccounts();
      setStatementMessage('Cash/Bank transaction posted successfully.');
    } catch (err: unknown) {
      setEntryMessage(getApiErrorMessage(err, 'Cash/Bank transaction could not be posted.'));
    } finally {
      setEntrySubmitting(false);
    }
  };

  const openAccountModal = async () => {
    setEditingAccountId(null);
    setNewAccountName('');
    setNewAccountType('CURRENT_ACCOUNT');
    setNewBankName('');
    setNewAccountNumber('');
    setNewIfsc('');
    setNewLedgerAccountId('');
    setAccountMessage('');
    await loadLedgerAccounts();
    setShowAccountModal(true);
  };

  const openEditAccountModal = (account: CashBankAccountItem) => {
    setEditingAccountId(account.id);
    setNewAccountName(account.account_name);
    setNewBankName(account.bank_name || '');
    setNewAccountNumber(account.account_number || '');
    setNewIfsc(account.ifsc_code || '');
    setAccountMessage('');
    setShowAccountModal(true);
  };

  const deactivateCashBankAccount = async (account: CashBankAccountItem) => {
    if (!window.confirm(`Deactivate ${account.account_name}? Historical transactions will be preserved.`)) return;
    setError('');
    setActionNotice('');
    try {
      await api.post(`/cash-bank/accounts/${account.id}/deactivate`);
      setActionNotice('Cash/Bank account deactivated. Historical records were preserved.');
      await loadAccounts();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Cash/Bank account could not be deactivated.'));
    }
  };

  const reactivateCashBankAccount = async (account: CashBankAccountItem) => {
    setError('');
    setActionNotice('');
    try {
      await api.post(`/cash-bank/accounts/${account.id}/reactivate`);
      setActionNotice('Cash/Bank account reactivated.');
      await loadAccounts();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, 'Cash/Bank account could not be reactivated.'));
    }
  };

  const createCashBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (accountSubmitting) return;
    if (!newAccountName.trim() || (!editingAccountId && !newLedgerAccountId)) {
      setAccountMessage(editingAccountId ? 'Account name is required.' : 'Account name and active asset ledger account are required.');
      return;
    }
    setAccountSubmitting(true);
    try {
      if (editingAccountId) {
        await api.patch(`/cash-bank/accounts/${editingAccountId}`, {
          account_name: newAccountName.trim(),
          bank_name: newBankName.trim() || null,
          account_number: newAccountNumber.trim() || null,
          ifsc_code: newIfsc.trim() || null,
        });
      } else {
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
      }
      setShowAccountModal(false);
      setEditingAccountId(null);
      setNewAccountName('');
      setNewBankName('');
      setNewAccountNumber('');
      setNewIfsc('');
      setNewLedgerAccountId('');
      setActionNotice(editingAccountId ? 'Cash/Bank account updated successfully.' : 'Cash/Bank account created successfully.');
      await loadAccounts();
    } catch (err: unknown) {
      setAccountMessage(getApiErrorMessage(err, 'Cash/Bank account could not be created.'));
    } finally {
      setAccountSubmitting(false);
    }
  };

  const filteredTransactions = transactions.filter((tx) => {
    const query = txSearch.trim().toLowerCase();
    if (!query) return true;
    return (
      (tx.entry_number || '').toLowerCase().includes(query) ||
      (tx.source_type || '').toLowerCase().includes(query) ||
      (tx.narration || tx.description || '').toLowerCase().includes(query)
    );
  });
  const txPageSize = 25;
  const txTotalPages = Math.max(1, Math.ceil(filteredTransactions.length / txPageSize));
  const safeTxPage = Math.min(txPage, txTotalPages);
  const paginatedTransactions = filteredTransactions.slice(
    (safeTxPage - 1) * txPageSize,
    safeTxPage * txPageSize,
  );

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
          {actionNotice && <div role="status" className="rounded-lg border border-[#1b9e76]/25 bg-[#edf6f4] px-4 py-3 text-xs font-semibold text-[#173e48]">{actionNotice}</div>}
          {loading && <div role="status" className="rounded-lg border border-[#e8edf3] bg-white px-4 py-3 text-xs font-semibold text-[#758195]">Loading cash and bank accounts…</div>}
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#e8edf3] bg-white p-4">
            <label className="text-xs font-bold text-[#17223a]">From
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="ml-2 px-2 py-1.5 rounded-lg border border-[#e8edf3] text-xs" />
            </label>
            <label className="text-xs font-bold text-[#17223a]">To
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="ml-2 px-2 py-1.5 rounded-lg border border-[#e8edf3] text-xs" />
            </label>
            <button type="button" disabled={!selectedAccount} onClick={() => selectedAccount && loadTransactions(selectedAccount.id)} className="px-3 py-1.5 rounded-lg bg-[#173e48] text-white text-xs font-bold disabled:opacity-40">Apply range</button>
            {(startDate || endDate) && (
              <button
                type="button"
                disabled={!selectedAccount}
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  if (selectedAccount) void loadTransactions(selectedAccount.id, '', '');
                }}
                className="px-3 py-1.5 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#526176] text-xs font-semibold disabled:opacity-40"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAccounts()}
              className="ml-auto px-3 py-1.5 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#173e48] text-xs font-semibold disabled:opacity-40"
            >
              Refresh
            </button>
          </div>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#17223a]">Accounts & Liquid Funds</h2>
            <div className="flex flex-wrap gap-2 justify-end">
              <button type="button" onClick={openAccountModal} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white border border-[#173e48] text-[#173e48] text-xs font-semibold">
                <PlusCircle className="h-4 w-4" /> Add Account
              </button>
              <button type="button" onClick={openEntryModal} disabled={!selectedAccount || !selectedAccount.is_active} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#2d8580] text-white text-xs font-semibold disabled:opacity-40">
                <PlusCircle className="h-4 w-4" /> Receipt / Payment
              </button>
              <button type="button" onClick={openTransferModal} disabled={accounts.filter((account) => account.is_active).length < 2} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#173e48] text-white text-xs font-semibold hover:bg-[#214e58] transition-colors shadow-xs disabled:opacity-40">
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

                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-bold text-base text-[#17223a]">{acc.account_name}</h3>
                    {!acc.is_active && <span className="text-[10px] font-bold uppercase text-[#b64552]">Inactive</span>}
                  </div>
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
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={(event) => { event.stopPropagation(); openEditAccountModal(acc); }} className="px-2.5 py-1.5 rounded border border-[#e8edf3] text-[11px] font-semibold text-[#173e48]">Edit</button>
                    {acc.is_active ? (
                      <button type="button" onClick={(event) => { event.stopPropagation(); void deactivateCashBankAccount(acc); }} className="px-2.5 py-1.5 rounded border border-[#f3c7ce] text-[11px] font-semibold text-[#b64552]">Deactivate</button>
                    ) : (
                      <button type="button" onClick={(event) => { event.stopPropagation(); void reactivateCashBankAccount(acc); }} className="px-2.5 py-1.5 rounded border border-[#bde5d6] bg-[#edf6f4] text-[11px] font-semibold text-[#1b9e76]">Reactivate</button>
                    )}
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
              {['CASH', 'PETTY_CASH'].includes(selectedAccount.account_type) ? (
                <div className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] p-3 text-xs text-[#526176]">
                  Bank statement CSV import and reconciliation are only available for bank accounts, not Cash in Hand or Petty Cash.
                </div>
              ) : (
              <>
              <form onSubmit={previewStatement} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <label className="text-xs font-bold text-[#17223a]">CSV file<input key={statementFileKey} type="file" accept=".csv,text/csv" required onChange={(e) => { setStatementFile(e.target.files?.[0] || null); setStatementHeaders([]); setStatementSuggestedMapping({}); setStatementMapping({}); setStatementPreview([]); setStatementCsv(''); setStatementMessage(''); }} className="mt-1 block w-full text-xs" /></label>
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
              {statements.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b"><th className="py-2">Period</th><th className="py-2">Status</th><th className="py-2">Rows</th><th className="py-2">Action</th></tr></thead><tbody>{statements.map((statement) => <tr key={statement.id} className="border-b"><td className="py-2">{formatDate(statement.period_start)} - {formatDate(statement.period_end)}</td><td className="py-2 font-bold">{statement.status}</td><td className="py-2">{statement.lines?.filter((line) => line.status !== 'MATCHED').length || 0} unmatched</td><td className="py-2 flex gap-2"><button type="button" onClick={() => openStatement(statement.id)} className="px-2 py-1 rounded bg-[#f6f8fb] text-[#173e48]">Review</button><button type="button" onClick={() => reconcileStatement(statement.id)} disabled={statement.status === 'RECONCILED' || reconcilingStatementId === statement.id} className="px-2 py-1 rounded bg-[#edf6f4] text-[#173e48] disabled:opacity-50">{reconcilingStatementId === statement.id ? 'Reconciling…' : 'Reconcile'}</button></td></tr>)}</tbody></table></div>}
              {reconciliationResult && <div className="border-t pt-3 text-xs text-[#526176] grid grid-cols-1 md:grid-cols-3 gap-2"><span>Book closing: <strong>{formatINR(reconciliationResult.book_closing_balance)}</strong></span><span>Adjusted statement: <strong>{formatINR(reconciliationResult.adjusted_statement_balance)}</strong></span><span>Difference: <strong>{formatINR(reconciliationResult.difference)}</strong></span><span>Unmatched statement net: <strong>{formatINR(reconciliationResult.unmatched_statement?.net || 0)}</strong></span><span>Outstanding book net: <strong>{formatINR(reconciliationResult.outstanding_book?.net || 0)}</strong></span><span>Opening difference: <strong>{formatINR(reconciliationResult.opening_difference || 0)}</strong></span></div>}
              {selectedStatement && (
                <div className="border-t pt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-[#17223a]">
                      Statement rows ({formatDate(selectedStatement.period_start)} – {formatDate(selectedStatement.period_end)} · {selectedStatement.status})
                    </h4>
                    <button
                      type="button"
                      onClick={() => { setSelectedStatement(null); setPendingMatch(null); }}
                      className="text-[11px] font-semibold text-[#758195] hover:text-[#17223a]"
                    >
                      Close review
                    </button>
                  </div>

                  {pendingMatch && (
                    <div className="rounded-lg border border-[#173e48]/30 bg-[#edf6f4] p-3 space-y-2 text-xs">
                      <div className="font-bold text-[#173e48]">
                        Confirm {pendingMatch.allowTolerance ? 'Manual ±3-Day Tolerance Match' : 'Statement Match'}
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                        <div className="rounded bg-white p-2 border border-[#e8edf3]">
                          <div className="font-bold text-[#758195] uppercase">Bank Statement Row</div>
                          <div>Date: <strong>{formatDate(pendingMatch.line.transaction_date)}</strong></div>
                          <div>Description: <strong>{pendingMatch.line.description}</strong></div>
                          <div>Amount: <strong>{Number(pendingMatch.line.debit) > 0 ? `Debit ${formatINR(pendingMatch.line.debit)}` : `Credit ${formatINR(pendingMatch.line.credit)}`}</strong></div>
                        </div>
                        <div className="rounded bg-white p-2 border border-[#e8edf3]">
                          <div className="font-bold text-[#758195] uppercase">Posted Ledger Entry</div>
                          <div>Journal: <strong>{pendingMatch.candidate.journal_entry?.entry_number || '-'}</strong> · Date: <strong>{formatDate(pendingMatch.candidate.journal_entry?.posting_date)}</strong></div>
                          <div>Narration: <strong>{pendingMatch.candidate.journal_entry?.narration || '-'}</strong></div>
                          <div>Amount: <strong>{Number(pendingMatch.candidate.debit) > 0 ? `Debit ${formatINR(pendingMatch.candidate.debit)}` : `Credit ${formatINR(pendingMatch.candidate.credit)}`}</strong></div>
                        </div>
                      </div>
                      <div className="flex gap-2 justify-end">
                        <button
                          type="button"
                          disabled={matchingLineId !== null}
                          onClick={() => setPendingMatch(null)}
                          className="px-3 py-1.5 rounded bg-white border border-[#e8edf3] text-[#758195] font-semibold"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={matchingLineId !== null}
                          onClick={() => void confirmPendingMatch()}
                          className="px-3 py-1.5 rounded bg-[#173e48] text-white font-bold disabled:opacity-50"
                        >
                          {matchingLineId ? 'Matching…' : 'Confirm Match'}
                        </button>
                      </div>
                    </div>
                  )}

                  {(selectedStatement.lines || []).map((line) => {
                    const isReconciled = selectedStatement.status === 'RECONCILED';
                    const candidates = statementCandidates[line.id] || [];
                    const isLoadingCandidates = statementCandidateLoading[line.id] === true;
                    const candidateMessage = statementCandidateMessage[line.id];
                    const toleranceUsed = statementCandidateTolerance[line.id] ?? 0;
                    return (
                      <div key={line.id} className="border-b py-2 text-xs">
                        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-center">
                          <span>{formatDate(line.transaction_date)}</span>
                          <span className="truncate" title={line.description}>{line.description}</span>
                          <span>{Number(line.debit) > 0 ? `Debit ${formatINR(line.debit)}` : `Credit ${formatINR(line.credit)}`}</span>
                          <span className="font-bold">
                            {line.status}
                            {line.matched_journal_line?.journal_entry?.entry_number ? ` · ${line.matched_journal_line.journal_entry.entry_number}` : ''}
                          </span>
                          {line.status === 'MATCHED' ? (
                            <button
                              type="button"
                              disabled={isReconciled || matchingLineId === line.id}
                              onClick={() => void unmatchLine(line.id)}
                              className="px-2 py-1 rounded bg-[#feecef] text-[#b64552] disabled:opacity-40"
                            >
                              {isReconciled ? 'Locked' : matchingLineId === line.id ? 'Unmatching…' : 'Unmatch'}
                            </button>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => void loadCandidates(line.id, 0)}
                                disabled={isReconciled || isLoadingCandidates || matchingLineId === line.id}
                                className="px-2 py-1 rounded bg-[#f6f8fb] border border-[#e8edf3] text-[#173e48] font-semibold disabled:opacity-50"
                              >
                                {isLoadingCandidates && toleranceUsed === 0 ? 'Searching…' : 'Find match'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void loadCandidates(line.id, 3)}
                                disabled={isReconciled || isLoadingCandidates || matchingLineId === line.id}
                                className="px-2 py-1 rounded bg-[#fff9ed] border border-[#f3e5c9] text-[#694b14] font-semibold disabled:opacity-50"
                              >
                                {isLoadingCandidates && toleranceUsed === 3 ? 'Searching…' : 'Search ±3 days'}
                              </button>
                            </div>
                          )}
                        </div>
                        {line.status !== 'MATCHED' && isLoadingCandidates && (
                          <p className="mt-1 text-[#758195]">
                            {toleranceUsed === 3
                              ? 'Searching posted transactions within ±3 days for this bank account…'
                              : 'Searching exact-date posted transactions for this bank account…'}
                          </p>
                        )}
                        {line.status !== 'MATCHED' && candidateMessage && (
                          <p role="alert" className="mt-1 text-[#b64552]">{candidateMessage}</p>
                        )}
                        {line.status !== 'MATCHED' && !isLoadingCandidates && !candidateMessage && statementCandidates[line.id] && candidates.length === 0 && (
                          <p className="mt-1 text-[#758195]">
                            {toleranceUsed === 0
                              ? 'No exact-date matching transactions found. Try "Search ±3 days" if clearing took additional days.'
                              : 'No matching posted transactions found within ±3 days.'}
                          </p>
                        )}
                        {line.status !== 'MATCHED' && candidates.length > 0 && (
                          <div className="mt-2 space-y-1.5 rounded bg-[#f6f8fb] p-2.5">
                            <p className="font-semibold text-[#526176]">
                              {toleranceUsed > 0
                                ? 'Manual ±3-day candidates (confirm before matching)'
                                : 'Exact-date matching posted transactions'}
                            </p>
                            {candidates.map((candidate) => {
                              const diffDays = candidate.date_diff_days ?? 0;
                              const isTolerance = diffDays !== 0;
                              return (
                                <div key={candidate.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2 py-1.5 border border-[#e8edf3]">
                                  <span className="space-x-1.5">
                                    <strong>{candidate.journal_entry?.entry_number || 'Journal transaction'}</strong>
                                    <span>·</span>
                                    <span>{formatDate(candidate.journal_entry?.posting_date || line.transaction_date)}</span>
                                    <span>·</span>
                                    <span>{candidate.journal_entry?.narration || 'No description'}</span>
                                    <span>·</span>
                                    <strong>{Number(candidate.debit) > 0 ? `Debit ${formatINR(candidate.debit)}` : `Credit ${formatINR(candidate.credit)}`}</strong>
                                    <span className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${isTolerance ? 'bg-[#fff4df] text-[#694b14]' : 'bg-[#edf6f4] text-[#1b9e76]'}`}>
                                      {isTolerance ? `±3d (${diffDays > 0 ? `+${diffDays}` : diffDays}d)` : 'Exact Date'}
                                    </span>
                                    {candidate.journal_entry?.reversal_of_id && (
                                      <span className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#feecef] text-[#b64552]">
                                        Reversal
                                      </span>
                                    )}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingMatch({
                                        line,
                                        candidate,
                                        allowTolerance: isTolerance,
                                      })
                                    }
                                    disabled={matchingLineId !== null}
                                    className="px-2.5 py-1 rounded bg-[#173e48] text-white font-semibold disabled:opacity-50"
                                  >
                                    Review & Match
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              </>
              )}
            </div>
          )}

          {/* Account Transaction Statement */}
          {selectedAccount && (
            <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
              <div className="p-4 border-b border-[#e8edf3] flex flex-wrap items-center justify-between gap-3 bg-[#f6f8fb]/50">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#17223a]">
                    Transaction Statement — {selectedAccount.account_name}
                  </h3>
                  <p className="text-[11px] text-[#758195]">
                    Running balance verified against general ledger control account
                  </p>
                  {bookData && <p className="text-[11px] text-[#173e48] mt-1">Brought-forward: {formatINR(bookData.opening_balance)} · Closing: {formatINR(bookData.closing_balance)}</p>}
                </div>
                <input
                  type="search"
                  value={txSearch}
                  onChange={(e) => { setTxSearch(e.target.value); setTxPage(1); }}
                  placeholder="Search journal # or description…"
                  className="px-3 py-1.5 rounded-lg border border-[#e8edf3] bg-white text-xs text-[#17223a] w-full sm:w-64"
                />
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
                    {paginatedTransactions.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#758195]">
                          {transactions.length === 0
                            ? `Brought-forward GL balance: ${formatINR(bookData?.opening_balance || 0)}. No posted transactions in this range.`
                            : 'No matching transactions found.'}
                        </td>
                      </tr>
                    ) : (
                      paginatedTransactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          <td className="py-3 px-4 text-[#758195]">
                            {formatDate(tx.posting_date || tx.transaction_date)}
                          </td>
                          <td className="py-3 px-4 font-mono font-semibold text-[#17223a]">
                            {tx.entry_number} · {tx.source_type}
                          </td>
                          <td className="py-3 px-4 text-[#17223a]">
                            {tx.narration || tx.description || '-'}
                          </td>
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
              {filteredTransactions.length > txPageSize && (
                <div className="px-4 py-3 border-t border-[#e8edf3] flex items-center justify-between text-xs text-[#758195] bg-[#f6f8fb]/50">
                  <span>
                    Showing {(safeTxPage - 1) * txPageSize + 1}–{Math.min(safeTxPage * txPageSize, filteredTransactions.length)} of {filteredTransactions.length} transactions
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={safeTxPage <= 1}
                      onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded border border-[#e8edf3] bg-white font-semibold disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={safeTxPage >= txTotalPages}
                      onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
                      className="px-2.5 py-1 rounded border border-[#e8edf3] bg-white font-semibold disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {showAccountModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <h3 className="font-bold text-sm text-[#17223a]">{editingAccountId ? 'Edit Cash / Bank Account' : 'Add Cash / Bank Account'}</h3>
                <button type="button" onClick={() => setShowAccountModal(false)} className="text-[#758195]"><X className="h-5 w-5" /></button>
              </div>
              <p className="text-[11px] text-[#526176]">Link the account to an active Asset ledger. Opening balances must be posted from Accounting Ledger → Opening Balance.</p>
              <form onSubmit={createCashBankAccount} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <label className="font-bold text-[#17223a]">Account name *<input required value={newAccountName} onChange={(e) => setNewAccountName(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                {!editingAccountId && <label className="font-bold text-[#17223a]">Account type<select value={newAccountType} onChange={(e) => setNewAccountType(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="CASH">Cash in Hand</option><option value="PETTY_CASH">Petty Cash</option><option value="CURRENT_ACCOUNT">Current Account</option><option value="SAVINGS_ACCOUNT">Savings Account</option><option value="UPI_CLEARING">UPI Clearing</option><option value="OTHER_CASH_EQUIVALENT">Other cash equivalent</option></select></label>}
                <label className="font-bold text-[#17223a]">Bank name<input value={newBankName} onChange={(e) => setNewBankName(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                <label className="font-bold text-[#17223a]">Account number<input value={newAccountNumber} onChange={(e) => setNewAccountNumber(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                <label className="font-bold text-[#17223a]">IFSC<input value={newIfsc} onChange={(e) => setNewIfsc(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]" /></label>
                {!editingAccountId && <label className="font-bold text-[#17223a]">Asset ledger account *<select required value={newLedgerAccountId} onChange={(e) => setNewLedgerAccountId(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="">Select account</option>{ledgerAccounts.filter((account) => account.account_type === 'ASSET').map((account) => <option key={account.id} value={account.id}>{account.code} - {account.name}</option>)}</select></label>}
                {accountMessage && <p className="md:col-span-2 text-xs font-semibold text-[#b64552]">{accountMessage}</p>}
                <div className="md:col-span-2 flex justify-end gap-2"><button type="button" disabled={accountSubmitting} onClick={() => setShowAccountModal(false)} className="px-3 py-2 rounded-lg bg-[#f6f8fb] text-[#758195] disabled:opacity-40">Cancel</button><button type="submit" disabled={accountSubmitting} className="px-4 py-2 rounded-lg bg-[#173e48] text-white font-bold disabled:opacity-50">{accountSubmitting ? 'Saving…' : editingAccountId ? 'Save changes' : 'Create account'}</button></div>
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
                <label className="block font-bold text-[#17223a]">Entry type<select value={entryType} onChange={(e) => { setEntryType(e.target.value); setSalaryPaymentId(''); setSalaryPaymentRefunds([]); if (e.target.value !== 'RECEIPT' && ledgerAccounts.find((account) => account.id === entryContraAccountId)?.code === '2200') setEntryContraAccountId(''); }} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="RECEIPT">Receipt</option><option value="PAYMENT">Payment</option><option value="CHARGE">Bank charge</option><option value="INTEREST">Interest received</option><option value="DEPOSIT">Cash deposit</option><option value="WITHDRAWAL">Cash withdrawal</option></select></label>
                <label className="block font-bold text-[#17223a]">Contra ledger account *<select required value={entryContraAccountId} onChange={(e) => void handleEntryContraAccountChange(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3]"><option value="">Select account</option>{ledgerAccounts.filter((account) => account.id !== selectedAccount.ledger_account_id && (account.code !== '2200' || entryType === 'RECEIPT')).map((account) => <option key={account.id} value={account.id}>{account.code} - {account.name} ({account.account_type})</option>)}</select></label>
                {entryType === 'RECEIPT' && ledgerAccounts.find((account) => account.id === entryContraAccountId)?.code === '2200' && (
                  <label className="block font-bold text-[#17223a]">Salary payment to refund *
                    <select required value={salaryPaymentId} onChange={(e) => setSalaryPaymentId(e.target.value)} disabled={salaryPaymentRefundsLoading} className="mt-1 w-full px-3 py-2 rounded-lg border border-[#e8edf3] disabled:opacity-60">
                      <option value="">{salaryPaymentRefundsLoading ? 'Loading eligible payments…' : 'Select salary payment'}</option>
                      {salaryPaymentRefunds.map((payment) => (
                        <option key={payment.salary_payment_id} value={payment.salary_payment_id}>
                          {payment.employee_code} — {payment.employee_name} — {payment.payroll_month}/{payment.payroll_year} — remaining {formatINR(payment.remaining_refund_amount)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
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
                    {accounts.filter((a) => a.is_active).map((a) => (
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
                    {accounts.filter((a) => a.is_active).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.account_name} ({formatINR(a.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Amount (₹) *</label>
                    <input
                      type="number"
                      required
                      min="0.01"
                      step="0.01"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      disabled={transferSubmitting}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden font-bold text-[#173e48]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">Posting Date *</label>
                    <input
                      type="date"
                      required
                      value={transferDate}
                      onChange={(e) => setTransferDate(e.target.value)}
                      disabled={transferSubmitting}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] focus:ring-1 focus:ring-[#173e48] outline-hidden text-[#17223a]"
                    />
                  </div>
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

                {transferMessage && <p role="alert" className="text-xs font-semibold text-[#b64552]">{transferMessage}</p>}

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={transferSubmitting}
                    onClick={closeTransferModal}
                    className="px-3.5 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold hover:bg-[#edf6f4]/50 transition-colors disabled:opacity-40"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={transferSubmitting}
                    className="px-4 py-2 rounded-lg bg-[#173e48] hover:bg-[#214e58] text-white font-bold transition-colors shadow-xs disabled:opacity-50"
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
