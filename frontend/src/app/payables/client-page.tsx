'use client';

import React, { useEffect, useRef, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatINR, formatDate } from '../../lib/format';
import api from '../../lib/api';
import { useAuthStore } from '../../store/auth.store';
import {
  PlusCircle,
  ArrowUpRight,
  X,
  Wallet,
  Clock,
  FileText,
  Users,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';

interface Vendor {
  id: string;
  name: string;
}

interface BankAccount {
  id: string;
  account_name: string;
  current_balance: number;
}

interface VendorPayment {
  id: string;
  payment_number?: string;
  vendor?: Vendor;
  payment_date?: string | Date;
  payment_mode?: string;
  paying_account?: BankAccount;
  reference_number?: string;
  amount: number;
  status?: string;
  allocations?: {
    allocated_amount: number;
    bill_id: string;
  }[];
}

interface VendorBill {
  id: string;
  vendor_id: string;
  vendor?: Vendor;
  bill_number?: string;
  vendor_bill_number?: string;
  due_date: string | Date;
  days_overdue?: number;
  ageing_bucket?: Exclude<AgeingBucket, 'ALL'>;
  due_date_status?: 'WITHIN_TERM' | 'DUE_TODAY' | 'OVERDUE';
  balance_due: number;
  status?: string;
}

type AgeingBucket =
  | 'ALL'
  | 'CURRENT'
  | 'DAYS_1_30'
  | 'DAYS_31_60'
  | 'DAYS_61_90'
  | 'ABOVE_90';

const ageingBucketLabels: Record<Exclude<AgeingBucket, 'ALL'>, string> = {
  CURRENT: 'Current',
  DAYS_1_30: '1–30 Days',
  DAYS_31_60: '31–60 Days',
  DAYS_61_90: '61–90 Days',
  ABOVE_90: '90+ Days',
};

const ageingBucketClasses: Record<Exclude<AgeingBucket, 'ALL'>, string> = {
  CURRENT: 'bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20',
  DAYS_1_30: 'bg-[#fff9ed] text-[#c18a2a] border border-[#c18a2a]/20',
  DAYS_31_60: 'bg-[#fff4df] text-[#d49422] border border-[#d49422]/20',
  DAYS_61_90: 'bg-[#feecef] text-[#d75a67] border border-[#d75a67]/20',
  ABOVE_90: 'bg-[#f8d7da] text-[#842029] border border-[#f5c6cb] font-extrabold',
};

interface AgeingSummary {
  total_outstanding: number;
  current: number;
  days_1_30: number;
  days_31_60: number;
  days_61_90: number;
  above_90: number;
  vendors_count: number;
  bills_count: number;
}

interface VendorAdvance {
  vendor_id: string;
  vendor?: Vendor;
  advance_balance: number;
  payment_count: number;
}

interface VendorAdvanceSummary {
  total_vendor_advances: number;
  vendors_count: number;
  vendors: VendorAdvance[];
}

const emptyAgeing: AgeingSummary = {
  total_outstanding: 0,
  current: 0,
  days_1_30: 0,
  days_31_60: 0,
  days_61_90: 0,
  above_90: 0,
  vendors_count: 0,
  bills_count: 0,
};

const emptyAdvanceSummary: VendorAdvanceSummary = {
  total_vendor_advances: 0,
  vendors_count: 0,
  vendors: [],
};

const extractArray = <T,>(response: unknown): T[] => {
  let data: unknown = response;

  for (let i = 0; i < 5; i++) {
    if (Array.isArray(data)) return data as T[];

    if (data !== null && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      data = obj.data ?? obj.items ?? obj.results ?? obj.records;
    } else {
      break;
    }
  }

  throw new Error('List response has an invalid structure.');
};

const extractAgeing = (response: unknown): AgeingSummary => {
  let data: unknown = response;

  for (let i = 0; i < 5; i++) {
    if (data !== null && typeof data === 'object') {
      const obj = data as Record<string, unknown>;

      if ('total_outstanding' in obj) {
        const amountFields = [
          'total_outstanding',
          'current',
          'days_1_30',
          'days_31_60',
          'days_61_90',
          'above_90',
        ] as const;
        if (
          !amountFields.every(
            (field) =>
              (typeof obj[field] === 'number' || typeof obj[field] === 'string') &&
              String(obj[field]).trim() !== '' &&
              Number.isFinite(Number(obj[field])),
          )
        ) {
          throw new Error('Payables ageing response has an invalid structure.');
        }
        return {
          total_outstanding: Number(obj.total_outstanding),
          current: Number(obj.current),
          days_1_30: Number(obj.days_1_30),
          days_31_60: Number(obj.days_31_60),
          days_61_90: Number(obj.days_61_90),
          above_90: Number(obj.above_90),
          vendors_count: Number(obj.vendors_count),
          bills_count: Number(obj.bills_count),
        };
      }

      data = obj.data ?? obj.result;
    } else {
      break;
    }
  }

  throw new Error('Payables ageing response has an invalid structure.');
};

const extractAdvanceSummary = (
  response: unknown,
): VendorAdvanceSummary => {
  let data: unknown = response;

  for (let i = 0; i < 5; i++) {
    if (data !== null && typeof data === 'object') {
      const obj = data as Record<string, unknown>;

      if ('total_vendor_advances' in obj) {
        if (
          !Array.isArray(obj.vendors) ||
          ![obj.total_vendor_advances, obj.vendors_count].every(
            (value) =>
              (typeof value === 'number' || typeof value === 'string') &&
              String(value).trim() !== '' &&
              Number.isFinite(Number(value)),
          )
        ) {
          throw new Error('Vendor advances response has an invalid structure.');
        }
        return {
          total_vendor_advances: Number(obj.total_vendor_advances),
          vendors_count: Number(obj.vendors_count),
          vendors: obj.vendors as VendorAdvance[],
        };
      }

      data = obj.data ?? obj.result;
    } else {
      break;
    }
  }

  throw new Error('Vendor advances response has an invalid structure.');
};

const getErrorMessage = (err: unknown): string => {
  if (err !== null && typeof err === 'object' && 'response' in err) {
    const response = err.response;

    if (response && typeof response === 'object' && 'data' in response) {
      const responseData = response.data;

      if (responseData && typeof responseData === 'object' && 'error' in responseData) {
        const errorData = responseData.error;

        if (
          errorData &&
          typeof errorData === 'object' &&
          'message' in errorData &&
          typeof errorData.message === 'string'
        ) {
          return errorData.message;
        }
      }
    }
  }

  return 'Something went wrong. Please try again.';
};

export default function PayablesPage() {
  const user = useAuthStore((state) => state.user);
  const canReversePayables =
    user?.role === 'CEO' ||
    (user?.role === 'ACCOUNTANT' &&
      user.reversal_page_permissions?.PAYABLES === true);
  const [payments, setPayments] = useState<VendorPayment[]>([]);
  const [bills, setBills] = useState<VendorBill[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [ageing, setAgeing] = useState<AgeingSummary>(emptyAgeing);
  const [ageingBucket, setAgeingBucket] =
    useState<AgeingBucket>('ALL');
  const [ageingSearch, setAgeingSearch] = useState('');
  const [ageingBills, setAgeingBills] = useState<VendorBill[]>([]);
  const [ageingBillsLoading, setAgeingBillsLoading] = useState(true);
  const [ageingBillsError, setAgeingBillsError] = useState('');
  const [ageingReloadVersion, setAgeingReloadVersion] = useState(0);
  const [ageingBillPage, setAgeingBillPage] = useState(1);
  const [ageingBillPageSize, setAgeingBillPageSize] = useState(10);
  const [advanceSummary, setAdvanceSummary] =
    useState<VendorAdvanceSummary>(emptyAdvanceSummary);

  const [loading, setLoading] = useState(true);
  const [dataLoadError, setDataLoadError] = useState('');
  const [showModal, setShowModal] = useState(false);

  // Active payments pagination
  const [activeCurrentPage, setActiveCurrentPage] = useState(1);
  const [activeItemsPerPage, setActiveItemsPerPage] = useState(10);

  // Reversed payments pagination
  const [reversedCurrentPage, setReversedCurrentPage] = useState(1);
  const [reversedItemsPerPage, setReversedItemsPerPage] = useState(10);

  const [vendorId, setVendorId] = useState('');
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [paymentMode, setPaymentMode] = useState('BANK_TRANSFER');
  const [selectedBillId, setSelectedBillId] = useState('');
  const [refNumber, setRefNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [showApplyModal, setShowApplyModal] = useState(false);
  const [applyVendorId, setApplyVendorId] = useState('');
  const [applyPaymentId, setApplyPaymentId] = useState('');
  const [applyBillId, setApplyBillId] = useState('');
  const [applyAmount, setApplyAmount] = useState('');
  const [applySubmitting, setApplySubmitting] = useState(false);
  const [applyError, setApplyError] = useState('');

  const [reversingId, setReversingId] = useState('');
  const [reverseError, setReverseError] = useState('');
  const ageingBillRequest = useRef(0);

  const loadData = async () => {
    setLoading(true);
    setDataLoadError('');
    try {
      const [
        payRes,
        billRes,
        vendRes,
        bankRes,
        ageingRes,
        advanceRes,
      ] = await Promise.all([
        api.get('/vendor-payments'),
        api.get('/vendor-bills', {
          params: { forPayment: 'true' },
        }),
        api.get('/vendors'),
        api.get('/cash-bank/accounts'),
        api.get('/vendor-payments/ageing'),
        api.get('/vendor-payments/advances'),
      ]);

      const paymentList = extractArray<VendorPayment>(payRes.data);
      const billList = extractArray<VendorBill>(billRes.data);
      const vendorList = extractArray<Vendor>(vendRes.data);
      const bankList = extractArray<BankAccount>(bankRes.data);

      const vendorAdvanceSummary = extractAdvanceSummary(advanceRes.data);
      setPayments(paymentList);
      setBills(billList);
      setVendors(vendorList);
      setBankAccounts(bankList);
      setAgeing(extractAgeing(ageingRes.data));
      setAdvanceSummary(vendorAdvanceSummary);
      setAgeingReloadVersion((version) => version + 1);

      // Reset both pagination sections after refreshing data
      setActiveCurrentPage(1);
      setReversedCurrentPage(1);

      if (bankList.length > 0) {
        setAccountId((prev) => prev || bankList[0].id);
      }

      if (vendorList.length > 0) {
        setVendorId((prev) => prev || vendorList[0].id);
      }

      setDataLoadError('');
    } catch (err: unknown) {
      console.error('Payables load error:', err);
      setDataLoadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (loading) {
      return;
    }

    let active = true;
    const timer = window.setTimeout(() => {
      const requestId = ++ageingBillRequest.current;
      setAgeingBillsLoading(true);
      setAgeingBillsError('');

      void api
        .get('/vendor-bills', {
          params: {
            forAgeing: 'true',
            ageingBucket,
            search: ageingSearch.trim(),
          },
        })
        .then((response) => {
          if (!active || requestId !== ageingBillRequest.current) {
            return;
          }

          setAgeingBills(extractArray<VendorBill>(response.data));
          setAgeingBillPage(1);
        })
        .catch((error: unknown) => {
          if (!active || requestId !== ageingBillRequest.current) {
            return;
          }

          console.error('Payables ageing bills load error:', error);
          setAgeingBillsError(getErrorMessage(error));
        })
        .finally(() => {
          if (active && requestId === ageingBillRequest.current) {
            setAgeingBillsLoading(false);
          }
        });
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [ageingBucket, ageingReloadVersion, ageingSearch, loading]);

  if (dataLoadError || loading) {
    return (
      <div className="flex min-h-screen bg-[#f6f8fb]">
        <Sidebar />
        <main className="flex-1">
          <Header
            eyebrow="ACCOUNTS PAYABLE MANAGEMENT"
            title="Payables & Vendor Payments"
            subtitle="Manage vendor bills, payments, advances and ageing."
          />
          <div className="mx-auto mt-8 max-w-3xl rounded-xl border border-[#e8edf3] bg-white p-8 text-center">
            {dataLoadError ? (
              <>
                <p role="alert" className="mb-4 text-sm text-[#b64552]">{dataLoadError}</p>
                <button
                  type="button"
                  onClick={() => void loadData()}
                  disabled={loading}
                  className="rounded-lg bg-[#173e48] px-4 py-2 text-xs font-bold text-white disabled:opacity-60"
                >
                  Retry
                </button>
              </>
            ) : (
              <p className="text-sm text-[#758195]">Loading payables data...</p>
            )}
          </div>
        </main>
      </div>
    );
  }

  const activePayments = payments.filter((p) => p.status !== 'REVERSED');
  const reversedPayments = payments.filter((p) => p.status === 'REVERSED');

  // Active payments pagination calculation
  const activeTotalPages = Math.max(
    1,
    Math.ceil(activePayments.length / activeItemsPerPage),
  );

  const activeStartIndex =
    (activeCurrentPage - 1) * activeItemsPerPage;

  const paginatedActivePayments = activePayments.slice(
    activeStartIndex,
    activeStartIndex + activeItemsPerPage,
  );

  // Reversed payments pagination calculation
  const reversedTotalPages = Math.max(
    1,
    Math.ceil(reversedPayments.length / reversedItemsPerPage),
  );

  const reversedStartIndex =
    (reversedCurrentPage - 1) * reversedItemsPerPage;

  const paginatedReversedPayments = reversedPayments.slice(
    reversedStartIndex,
    reversedStartIndex + reversedItemsPerPage,
  );

  const ageingBillTotalPages = Math.max(
    1,
    Math.ceil(ageingBills.length / ageingBillPageSize),
  );
  const ageingBillStartIndex =
    (ageingBillPage - 1) * ageingBillPageSize;
  const paginatedAgeingBills = ageingBills.slice(
    ageingBillStartIndex,
    ageingBillStartIndex + ageingBillPageSize,
  );
  const filteredAgeingOutstanding = ageingBills.reduce(
    (total, bill) => total + Number(bill.balance_due || 0),
    0,
  );

  const vendorUnpaidBills = bills.filter(
    (b) => b.vendor_id === vendorId && Number(b.balance_due) > 0,
  );

  const getAvailableAdvance = (payment: VendorPayment) => {
    const allocated = (payment.allocations || []).reduce(
      (sum, allocation) =>
        sum + Number(allocation.allocated_amount || 0),
      0,
    );

    return Math.max(0, Number(payment.amount || 0) - allocated);
  };

  const applyVendorPayments = payments.filter(
    (payment) =>
      payment.status === 'POSTED' &&
      payment.vendor?.id === applyVendorId &&
      getAvailableAdvance(payment) > 0,
  );

  const selectedAdvancePayment = applyVendorPayments.find(
    (payment) => payment.id === applyPaymentId,
  );

  const availableAdvance = selectedAdvancePayment
    ? getAvailableAdvance(selectedAdvancePayment)
    : 0;

  const applyVendorBills = bills.filter(
    (bill) =>
      bill.vendor_id === applyVendorId &&
      Number(bill.balance_due) > 0 &&
      bill.status !== 'DRAFT' &&
      bill.status !== 'CANCELLED',
  );

  const selectedApplyBill = applyVendorBills.find(
    (bill) => bill.id === applyBillId,
  );

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!amount || Number(amount) <= 0) {
      setError('Enter a valid amount');
      return;
    }

    if (!vendorId || !accountId) {
      setError('Vendor and paying account are required');
      return;
    }

    setSubmitting(true);

    try {
      const allocations = selectedBillId
        ? [{
            bill_id: selectedBillId,
            allocated_amount: Number(amount),
          }]
        : [];

      await api.post('/vendor-payments', {
        vendor_id: vendorId,
        payment_date: new Date(),
        amount: Number(amount),
        payment_mode: paymentMode,
        paying_account_id: accountId,
        reference_number: refNumber,
        allocations,
      });

      alert('Vendor payment recorded & posted to ledger!');

      setShowModal(false);
      setAmount('');
      setRefNumber('');
      setSelectedBillId('');

      await loadData();
    } catch (err: unknown) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleApplyAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    setApplyError('');

    const amountValue = Number(applyAmount);

    if (!applyPaymentId || !applyBillId) {
      setApplyError('Select advance payment and vendor bill');
      return;
    }

    if (!amountValue || amountValue <= 0) {
      setApplyError('Enter a valid amount');
      return;
    }

    if (amountValue > availableAdvance) {
      setApplyError('Amount exceeds available vendor advance');
      return;
    }

    if (
      !selectedApplyBill ||
      amountValue > Number(selectedApplyBill.balance_due)
    ) {
      setApplyError('Amount exceeds bill outstanding balance');
      return;
    }

    setApplySubmitting(true);

    try {
      await api.post(
        `/vendor-payments/${applyPaymentId}/apply-advance`,
        {
          bill_id: applyBillId,
          amount: amountValue,
        },
      );

      alert('Vendor advance successfully applied to bill!');

      setShowApplyModal(false);
      setApplyPaymentId('');
      setApplyBillId('');
      setApplyAmount('');
      setApplyVendorId('');

      await loadData();
    } catch (err: unknown) {
      setApplyError(getErrorMessage(err));
    } finally {
      setApplySubmitting(false);
    }
  };

  const handleReversePayment = async (payment: VendorPayment) => {
    if (payment.status !== 'POSTED') return;

    const reason = window.prompt(
      `Reverse payment ${payment.payment_number || ''}\nEnter reversal reason:`,
    );

    if (!reason?.trim()) return;

    const confirmed = window.confirm(
      `Confirm reversal of ${payment.payment_number || 'this payment'} for ${formatINR(Number(payment.amount || 0))}?\n\nThis will reverse the posted accounting transaction.`,
    );

    if (!confirmed) return;

    setReversingId(payment.id);
    setReverseError('');

    try {
      await api.post(
        `/vendor-payments/${payment.id}/reverse`,
        { reason: reason.trim() },
      );

      alert('Payment successfully reversed.');
      await loadData();
    } catch (err: unknown) {
      setReverseError(getErrorMessage(err));
    } finally {
      setReversingId('');
    }
  };

  const renderPaymentRows = (
    list: VendorPayment[],
    reversed = false,
  ) => (
    list.map((p) => (
      <tr
        key={p.id}
        className="hover:bg-[#edf6f4]/40 transition-colors"
      >
        <td className="py-3.5 px-4 font-mono font-bold text-[#173e48]">
          {p.payment_number || '-'}
        </td>

        <td className="py-3.5 px-4 font-semibold text-[#17223a]">
          {p.vendor?.name || '-'}
        </td>

        <td className="py-3.5 px-4 text-[#758195]">
          {p.payment_date ? formatDate(p.payment_date) : '-'}
        </td>

        {!reversed && (
          <>
            <td className="py-3.5 px-4">
              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#f6f8fb] text-[#17223a] border border-[#e8edf3]">
                {p.payment_mode || '-'}
              </span>
            </td>

            <td className="py-3.5 px-4 text-[#17223a] font-medium">
              {p.paying_account?.account_name || '-'}
            </td>

            <td className="py-3.5 px-4 text-[#758195] font-mono">
              {p.reference_number || '-'}
            </td>
          </>
        )}

        <td className="py-3.5 px-4 text-right font-bold text-[#17223a]">
          {formatINR(Number(p.amount || 0))}
        </td>

        <td className="py-3.5 px-4 text-center">
          {reversed ? (
            <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-red-50 text-red-600 border border-red-200">
              REVERSED
            </span>
          ) : (
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-[#edf6f4] text-[#1b9e76] border border-[#1b9e76]/20">
                {p.status || '-'}
              </span>

              {p.status === 'POSTED' && canReversePayables && (
                <button
                  type="button"
                  disabled={reversingId === p.id}
                  onClick={() => void handleReversePayment(p)}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-[#b44b57] underline disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  {reversingId === p.id ? 'Reversing...' : 'Reverse'}
                </button>
              )}
            </div>
          )}
        </td>
      </tr>
    ))
  );

  const ageingCards = [
    {
      bucket: 'CURRENT' as const,
      label: 'Current',
      value: ageing.current,
      description: 'Not yet overdue',
      color: 'text-[#16866a]',
      background: 'bg-[#edf8f4]',
    },
    {
      bucket: 'DAYS_1_30' as const,
      label: '1–30 Days',
      value: ageing.days_1_30,
      description: 'Overdue up to 30 days',
      color: 'text-[#b7791f]',
      background: 'bg-[#fff8e8]',
    },
    {
      bucket: 'DAYS_31_60' as const,
      label: '31–60 Days',
      value: ageing.days_31_60,
      description: 'Overdue 31 to 60 days',
      color: 'text-[#c07832]',
      background: 'bg-[#fff3e8]',
    },
    {
      bucket: 'DAYS_61_90' as const,
      label: '61–90 Days',
      value: ageing.days_61_90,
      description: 'Overdue 61 to 90 days',
      color: 'text-[#c45b48]',
      background: 'bg-[#fff0ed]',
    },
    {
      bucket: 'ABOVE_90' as const,
      label: 'Above 90 Days',
      value: ageing.above_90,
      description: 'Overdue more than 90 days',
      color: 'text-[#b44b57]',
      background: 'bg-[#fff0f1]',
    },
  ];

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="VENDOR DISBURSEMENTS"
          title="Vendor Payables & Disbursements"
          subtitle="Manage vendor payments, outstanding bills and payable ageing"
        />

        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#17223a]">
                  Payables & Ageing Summary
                </h2>
                <p className="text-xs text-[#8993a5] mt-1">
                  Outstanding vendor bills grouped by overdue days
                </p>
              </div>

              <button
                type="button"
                onClick={() => void loadData()}
                className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#e8edf3] bg-white text-xs font-semibold text-[#173e48] hover:bg-[#edf6f4] transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-[#173e48] rounded-xl p-5 text-white shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-white/75">
                    TOTAL OUTSTANDING
                  </p>
                  <Wallet className="h-5 w-5 text-white/70" />
                </div>
                <p className="text-2xl font-bold mt-3">
                  {formatINR(ageing.total_outstanding)}
                </p>
                <p className="text-[11px] text-white/65 mt-2">
                  Total amount payable to vendors
                </p>
              </div>

              <div className="bg-white rounded-xl p-5 border border-[#e8edf3] shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#8993a5]">
                    VENDORS WITH DUES
                  </p>
                  <Users className="h-5 w-5 text-[#173e48]" />
                </div>
                <p className="text-2xl font-bold text-[#17223a] mt-3">
                  {ageing.vendors_count}
                </p>
                <p className="text-[11px] text-[#8993a5] mt-2">
                  Vendors with outstanding bills
                </p>
              </div>

              <div className="bg-white rounded-xl p-5 border border-[#e8edf3] shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[#8993a5]">
                    OUTSTANDING BILLS
                  </p>
                  <FileText className="h-5 w-5 text-[#173e48]" />
                </div>
                <p className="text-2xl font-bold text-[#17223a] mt-3">
                  {ageing.bills_count}
                </p>
                <p className="text-[11px] text-[#8993a5] mt-2">
                  Posted and partially paid bills
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {ageingCards.map((item) => (
                <button
                  type="button"
                  key={item.label}
                  aria-pressed={ageingBucket === item.bucket}
                  onClick={() => {
                    setAgeingBucket(item.bucket);
                    setAgeingBillPage(1);
                  }}
                  className={`w-full rounded-xl border p-4 text-left shadow-sm ${
                    ageingBucket === item.bucket
                      ? 'border-[#173e48] ring-2 ring-[#173e48]/20'
                      : 'border-[#e8edf3]'
                  } bg-white`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#17223a]">
                      {item.label}
                    </p>
                    <Clock className={`h-4 w-4 ${item.color}`} />
                  </div>
                  <p className={`text-lg font-bold mt-3 ${item.color}`}>
                    {formatINR(item.value)}
                  </p>
                  <p className="text-[10px] text-[#8993a5] mt-2">
                    {item.description}
                  </p>
                  <div className="h-1.5 bg-[#f0f2f5] rounded-full mt-3 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${item.background}`}
                      style={{
                        width: ageing.total_outstanding > 0
                          ? `${Math.min(100, (item.value / ageing.total_outstanding) * 100)}%`
                          : '0%',
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>

            <section className="overflow-hidden rounded-xl border border-[#e8edf3] bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8edf3] p-4">
                <div>
                  <h3 className="text-sm font-bold text-[#17223a]">
                    Outstanding Vendor Bills
                  </h3>
                  <p className="mt-1 text-xs text-[#8993a5]">
                    Filtered outstanding: {formatINR(filteredAgeingOutstanding)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="relative">
                    <span className="sr-only">Search vendor bills</span>
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8993a5]" />
                    <input
                      type="search"
                      value={ageingSearch}
                      onChange={(event) => {
                        setAgeingSearch(event.target.value);
                        setAgeingBillPage(1);
                      }}
                      placeholder="Search vendor or bill"
                      className="w-48 rounded-lg border border-[#e8edf3] bg-white py-2 pl-8 pr-3 text-xs text-[#17223a] outline-none focus:border-[#173e48]"
                    />
                  </label>

                  <label>
                    <span className="sr-only">Filter ageing bucket</span>
                    <select
                      value={ageingBucket}
                      onChange={(event) => {
                        setAgeingBucket(event.target.value as AgeingBucket);
                        setAgeingBillPage(1);
                      }}
                      className="rounded-lg border border-[#e8edf3] bg-white px-3 py-2 text-xs text-[#17223a]"
                    >
                      <option value="ALL">All Ageing Buckets</option>
                      <option value="CURRENT">Current</option>
                      <option value="DAYS_1_30">1–30 Days</option>
                      <option value="DAYS_31_60">31–60 Days</option>
                      <option value="DAYS_61_90">61–90 Days</option>
                      <option value="ABOVE_90">Above 90 Days</option>
                    </select>
                  </label>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#e8edf3] bg-[#f6f8fb] text-[11px] font-semibold uppercase tracking-wider text-[#8993a5]">
                    <tr>
                      <th className="px-4 py-3">Bill Number</th>
                      <th className="px-4 py-3">Vendor</th>
                      <th className="px-4 py-3">Due Date</th>
                      <th className="px-4 py-3">Age / Overdue</th>
                      <th className="px-4 py-3">Ageing Bucket</th>
                      <th className="px-4 py-3 text-right">Outstanding</th>
                      <th className="px-4 py-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {ageingBillsLoading ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-[#758195]">
                          Loading outstanding vendor bills...
                        </td>
                      </tr>
                    ) : ageingBillsError ? (
                      <tr>
                        <td colSpan={7} role="alert" className="py-8 text-center text-[#b64552]">
                          {ageingBillsError}
                        </td>
                      </tr>
                    ) : paginatedAgeingBills.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-[#758195]">
                          No outstanding vendor bills match this filter.
                        </td>
                      </tr>
                    ) : (
                      paginatedAgeingBills.map((bill) => {
                        const bucket = bill.ageing_bucket ?? 'CURRENT';
                        return (
                          <tr key={bill.id} className="hover:bg-[#edf6f4]/40">
                            <td className="px-4 py-3 font-mono font-bold text-[#173e48]">
                              {bill.bill_number || bill.vendor_bill_number || '-'}
                            </td>
                            <td className="px-4 py-3 font-semibold text-[#17223a]">
                              {bill.vendor?.name || '-'}
                            </td>
                            <td className="px-4 py-3 text-[#758195]">
                              {formatDate(bill.due_date)}
                            </td>
                            <td className="px-4 py-3">
                              {bill.due_date_status === 'OVERDUE' &&
                              Number(bill.days_overdue) > 0 ? (
                                <span className="font-bold text-[#d75a67]">
                                  {bill.days_overdue} days overdue
                                </span>
                              ) : bill.due_date_status === 'DUE_TODAY' ? (
                                <span className="font-medium text-[#d49422]">
                                  Due today
                                </span>
                              ) : (
                                <span className="font-medium text-[#1b9e76]">
                                  Within term
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${ageingBucketClasses[bucket]}`}
                              >
                                {ageingBucketLabels[bucket]}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-[#17223a]">
                              {formatINR(Number(bill.balance_due || 0))}
                            </td>
                            <td className="px-4 py-3 text-center text-[#758195]">
                              {bill.status || '-'}
                            </td>
                          </tr>
                          );
                        })
                    )}
                  </tbody>
                </table>
              </div>

              {!ageingBillsLoading && !ageingBillsError && ageingBills.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8edf3] px-4 py-3 text-xs">
                  <span className="text-[#758195]">
                    Showing {ageingBillStartIndex + 1}–
                    {Math.min(
                      ageingBillStartIndex + ageingBillPageSize,
                      ageingBills.length,
                    )}{' '}
                    of {ageingBills.length}
                  </span>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-2 text-[#758195]">
                      Rows per page:
                      <select
                        value={ageingBillPageSize}
                        onChange={(event) => {
                          setAgeingBillPageSize(Number(event.target.value));
                          setAgeingBillPage(1);
                        }}
                        className="rounded-lg border border-[#e8edf3] bg-white px-2 py-1.5 text-[#17223a]"
                      >
                        <option value={10}>10</option>
                        <option value={25}>25</option>
                        <option value={50}>50</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={ageingBillPage === 1}
                      onClick={() =>
                        setAgeingBillPage((page) => Math.max(1, page - 1))
                      }
                      className="rounded-lg border border-[#e8edf3] px-3 py-1.5 text-[#17223a] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <span className="whitespace-nowrap text-[#17223a]">
                      Page {ageingBillPage} of {ageingBillTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={ageingBillPage >= ageingBillTotalPages}
                      onClick={() =>
                        setAgeingBillPage((page) =>
                          Math.min(ageingBillTotalPages, page + 1),
                        )
                      }
                      className="rounded-lg border border-[#e8edf3] px-3 py-1.5 text-[#17223a] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </section>
          </section>

          <section className="bg-white rounded-xl border border-[#e8edf3] p-5 shadow-sm space-y-4">
            <div>
              <h2 className="text-sm font-bold text-[#17223a]">
                Vendor Advance Balances
              </h2>
              <p className="text-xs text-[#8993a5] mt-1">
                Unallocated advances paid to vendors
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-lg bg-[#edf8f4] p-4">
                <p className="text-xs text-[#16866a]">
                  Total Vendor Advances
                </p>
                <p className="text-2xl font-bold text-[#173e48] mt-2">
                  {formatINR(advanceSummary.total_vendor_advances)}
                </p>
              </div>
              <div className="rounded-lg bg-[#f6f8fb] p-4">
                <p className="text-xs text-[#8993a5]">
                  Vendors with Advances
                </p>
                <p className="text-2xl font-bold text-[#17223a] mt-2">
                  {advanceSummary.vendors_count}
                </p>
              </div>
            </div>

            {advanceSummary.vendors.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-[#8993a5] border-b">
                      <th className="py-3">Vendor</th>
                      <th className="py-3">Payments</th>
                      <th className="py-3 text-right">Advance Balance</th>
                      <th className="py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {advanceSummary.vendors.map((item) => (
                      <tr key={item.vendor_id} className="border-b last:border-0">
                        <td className="py-3 font-semibold text-[#17223a]">
                          {item.vendor?.name || 'Unknown Vendor'}
                        </td>
                        <td className="py-3">{item.payment_count}</td>
                        <td className="py-3 text-right font-bold text-[#173e48]">
                          {formatINR(item.advance_balance)}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            disabled={
                              Number(item.advance_balance) <= 0 ||
                              !payments.some(
                                (p) =>
                                  p.status === 'POSTED' &&
                                  p.vendor?.id === item.vendor_id &&
                                  getAvailableAdvance(p) > 0,
                              )
                            }
                            onClick={() => {
                              setApplyVendorId(item.vendor_id);
                              setApplyPaymentId('');
                              setApplyBillId('');
                              setApplyAmount('');
                              setApplyError('');
                              setShowApplyModal(true);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#173e48] text-white text-[10px] font-bold disabled:opacity-40"
                          >
                            Apply Advance
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-[#8993a5] py-3">
                No vendor advances recorded yet.
              </p>
            )}
          </section>

          {/* Vendor Payment Register heading and its own rows selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-[#17223a]">
              Vendor Payment Register
            </h2>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-xs text-[#758195]">
                <span>Rows per page:</span>
                <select
                  value={activeItemsPerPage}
                  onChange={(e) => {
                    setActiveItemsPerPage(Number(e.target.value));
                    setActiveCurrentPage(1);
                  }}
                  className="rounded-lg border border-[#e8edf3] bg-white px-2 py-2 text-xs text-[#17223a]"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>

              <button
                onClick={() => {
                  setError('');
                  setShowModal(true);
                }}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#173e48] text-white text-xs font-semibold hover:bg-[#214e58] transition-colors shadow-xs"
              >
                <PlusCircle className="h-4 w-4" />
                <span>Record Vendor Payment</span>
              </button>
            </div>
          </div>

          {(error || reverseError) && !showModal && (
            <div className="p-3 rounded-lg bg-red-50 text-red-600 text-xs">
              {error || reverseError}
              <button
                onClick={() => {
                  setError('');
                  setReverseError('');
                  void loadData();
                }}
                className="ml-2 underline font-bold"
              >
                Retry
              </button>
            </div>
          )}

          {/* Active Vendor Payments table */}
          <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                  <tr>
                    <th className="py-3.5 px-4">Payment #</th>
                    <th className="py-3.5 px-4">Vendor</th>
                    <th className="py-3.5 px-4">Payment Date</th>
                    <th className="py-3.5 px-4">Mode</th>
                    <th className="py-3.5 px-4">Paid From</th>
                    <th className="py-3.5 px-4">Ref #</th>
                    <th className="py-3.5 px-4 text-right">Amount Paid</th>
                    <th className="py-3.5 px-4 text-center">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf3]">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#758195]">
                        Loading vendor payments...
                      </td>
                    </tr>
                  ) : activePayments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#758195]">
                        No active vendor payments recorded.
                      </td>
                    </tr>
                  ) : (
                    renderPaymentRows(paginatedActivePayments)
                  )}
                </tbody>
              </table>
            </div>

            {!loading && activePayments.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8edf3] px-4 py-3 text-xs">
                <span className="text-[#758195]">
                  Showing {activeStartIndex + 1}–
                  {Math.min(
                    activeStartIndex + activeItemsPerPage,
                    activePayments.length,
                  )}{' '}
                  of {activePayments.length}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={activeCurrentPage === 1}
                    onClick={() =>
                      setActiveCurrentPage((page) => Math.max(1, page - 1))
                    }
                    className="rounded-lg border border-[#e8edf3] px-3 py-1.5 text-[#17223a] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Previous
                  </button>

                  <span className="whitespace-nowrap text-[#17223a]">
                    Page {activeCurrentPage} of {activeTotalPages}
                  </span>

                  <button
                    type="button"
                    disabled={activeCurrentPage >= activeTotalPages}
                    onClick={() =>
                      setActiveCurrentPage((page) =>
                        Math.min(activeTotalPages, page + 1),
                      )
                    }
                    className="rounded-lg border border-[#e8edf3] px-3 py-1.5 text-[#17223a] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Reversed Payments History with separate pagination */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-[#17223a]">
                Reversed Payments History
              </h2>

              <div className="flex items-center gap-2 text-xs text-[#758195]">
                <span>Rows per page:</span>
                <select
                  value={reversedItemsPerPage}
                  onChange={(e) => {
                    setReversedItemsPerPage(Number(e.target.value));
                    setReversedCurrentPage(1);
                  }}
                  className="rounded-lg border border-[#e8edf3] bg-white px-2 py-2 text-xs text-[#17223a]"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                    <tr>
                      <th className="py-3.5 px-4">Payment #</th>
                      <th className="py-3.5 px-4">Vendor</th>
                      <th className="py-3.5 px-4">Payment Date</th>
                      <th className="py-3.5 px-4 text-right">Amount</th>
                      <th className="py-3.5 px-4 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {loading ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-[#758195]">
                          Loading reversed payments...
                        </td>
                      </tr>
                    ) : reversedPayments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-[#758195]">
                          No reversed payments.
                        </td>
                      </tr>
                    ) : (
                      renderPaymentRows(paginatedReversedPayments, true)
                    )}
                  </tbody>
                </table>
              </div>

              {!loading && reversedPayments.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e8edf3] px-4 py-3 text-xs">
                  <span className="text-[#758195]">
                    Showing {reversedStartIndex + 1}–
                    {Math.min(
                      reversedStartIndex + reversedItemsPerPage,
                      reversedPayments.length,
                    )}{' '}
                    of {reversedPayments.length}
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={reversedCurrentPage === 1}
                      onClick={() =>
                        setReversedCurrentPage((page) =>
                          Math.max(1, page - 1),
                        )
                      }
                      className="rounded-lg border border-[#e8edf3] px-3 py-1.5 text-[#17223a] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Previous
                    </button>

                    <span className="whitespace-nowrap text-[#17223a]">
                      Page {reversedCurrentPage} of {reversedTotalPages}
                    </span>

                    <button
                      type="button"
                      disabled={reversedCurrentPage >= reversedTotalPages}
                      onClick={() =>
                        setReversedCurrentPage((page) =>
                          Math.min(reversedTotalPages, page + 1),
                        )
                      }
                      className="rounded-lg border border-[#e8edf3] px-3 py-1.5 text-[#17223a] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {showApplyModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <h3 className="text-sm font-bold text-[#17223a]">
                  Apply Vendor Advance
                </h3>
                <button
                  type="button"
                  onClick={() => setShowApplyModal(false)}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleApplyAdvance} className="space-y-4 text-xs">
                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Advance Payment *
                  </label>
                  <select
                    value={applyPaymentId}
                    onChange={(e) => {
                      setApplyPaymentId(e.target.value);
                      setApplyAmount('');
                    }}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-[#17223a]"
                  >
                    <option value="">Select Advance Payment</option>
                    {applyVendorPayments.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.payment_number || p.id.slice(0, 8)}
                        {' - Available: '}
                        {formatINR(getAvailableAdvance(p))}
                      </option>
                    ))}
                  </select>
                </div>

                {applyPaymentId && (
                  <div className="rounded-lg bg-[#edf8f4] p-3">
                    <p className="text-[#16866a]">Available Advance</p>
                    <p className="text-lg font-bold text-[#173e48] mt-1">
                      {formatINR(availableAdvance)}
                    </p>
                  </div>
                )}

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Outstanding Vendor Bill *
                  </label>
                  <select
                    value={applyBillId}
                    onChange={(e) => {
                      setApplyBillId(e.target.value);
                      const bill = applyVendorBills.find(
                        (b) => b.id === e.target.value,
                      );
                      if (bill && applyPaymentId) {
                        setApplyAmount(
                          String(
                            Math.min(
                              availableAdvance,
                              Number(bill.balance_due),
                            ),
                          ),
                        );
                      } else {
                        setApplyAmount('');
                      }
                    }}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-[#17223a]"
                  >
                    <option value="">Select Outstanding Bill</option>
                    {applyVendorBills.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bill_number || b.vendor_bill_number || b.id}
                        {' - Due: '}
                        {formatINR(Number(b.balance_due || 0))}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Apply Amount (₹) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    max={
                      selectedApplyBill
                        ? Math.min(
                            availableAdvance,
                            Number(selectedApplyBill.balance_due),
                          )
                        : availableAdvance
                    }
                    value={applyAmount}
                    onChange={(e) => setApplyAmount(e.target.value)}
                    placeholder="Enter amount"
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-[#17223a]"
                  />
                </div>

                {applyError && (
                  <p className="text-red-600 font-semibold">{applyError}</p>
                )}

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowApplyModal(false)}
                    className="px-3.5 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={applySubmitting || !applyPaymentId || !applyBillId}
                    className="px-4 py-2 rounded-lg bg-[#173e48] hover:bg-[#214e58] disabled:opacity-60 text-white font-bold"
                  >
                    {applySubmitting ? 'Applying...' : 'Apply Advance'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {showModal && (
          <div className="fixed inset-0 z-50 bg-[#0a2025]/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-[#e8edf3]">
              <div className="flex items-center justify-between pb-3 border-b border-[#e8edf3]">
                <h3 className="text-sm font-bold text-[#17223a] flex items-center gap-2">
                  <ArrowUpRight className="h-5 w-5 text-[#173e48]" />
                  Record Vendor Payment
                </h3>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="p-1 text-[#758195] hover:text-[#17223a] rounded-lg transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleRecordPayment} className="space-y-3.5 text-xs">
                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Vendor *
                  </label>
                  <select
                    value={vendorId}
                    onChange={(e) => {
                      setVendorId(e.target.value);
                      setSelectedBillId('');
                    }}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] focus:border-[#173e48] outline-hidden text-[#17223a]"
                  >
                    <option value="">Select Vendor</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Amount (₹) *
                    </label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="0.01"
                      placeholder="e.g. 5000"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] font-bold text-[#173e48]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#17223a] mb-1">
                      Payment Mode *
                    </label>
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-[#17223a]"
                    >
                      <option value="BANK_TRANSFER">Bank Transfer / NEFT</option>
                      <option value="UPI">UPI</option>
                      <option value="CHEQUE">Cheque</option>
                      <option value="CASH">Cash in Hand</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Paid From Account *
                  </label>
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-[#17223a]"
                  >
                    <option value="">Select Account</option>
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.account_name} (Current: {formatINR(Number(b.current_balance || 0))})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Allocate to Outstanding Vendor Bill
                  </label>
                  <select
                    value={selectedBillId}
                    onChange={(e) => {
                      setSelectedBillId(e.target.value);
                      const bill = bills.find((b) => b.id === e.target.value);
                      if (bill && !amount) setAmount(String(bill.balance_due));
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-[#17223a]"
                  >
                    <option value="">-- Unallocated / Advance to Vendor --</option>
                    {vendorUnpaidBills.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bill_number} - {b.vendor_bill_number}
                        {' (Due: '}
                        {formatINR(Number(b.balance_due || 0))}
                        {')'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-[#17223a] mb-1">
                    Reference Number
                  </label>
                  <input
                    type="text"
                    value={refNumber}
                    onChange={(e) => setRefNumber(e.target.value)}
                    placeholder="Optional reference number"
                    className="w-full px-3 py-2 rounded-lg border border-[#e8edf3] text-[#17223a]"
                  />
                </div>

                <div className="pt-3 border-t border-[#e8edf3] flex justify-end gap-2">
                  {error && (
                    <p className="mr-auto self-center text-[11px] font-semibold text-red-600">
                      {error}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    className="px-3.5 py-2 rounded-lg bg-[#f6f8fb] border border-[#e8edf3] text-[#758195] font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 rounded-lg bg-[#173e48] hover:bg-[#214e58] disabled:opacity-60 text-white font-bold"
                  >
                    {submitting ? 'Posting...' : 'Confirm & Post Payment'}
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