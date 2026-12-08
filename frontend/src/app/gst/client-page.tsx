'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Sidebar from '../../components/Sidebar';
import Header from '../../components/Header';
import { formatDate, formatINR } from '../../lib/format';
import api, { getApiErrorMessage } from '../../lib/api';
import { useFinancialYearStore } from '../../store/financial-year.store';
import { useAuthStore } from '../../store/auth.store';

interface GstTaxBreakup {
  taxable_value?: number | string;
  cgst?: number | string;
  sgst?: number | string;
  igst?: number | string;
  cess?: number | string;
  total_output_tax?: number | string;
  total_itc?: number | string;
}

interface Gstr3bReport {
  net_tax_position?: {
    cgst_payable?: number | string;
    cgst_credit?: number | string;
    sgst_payable?: number | string;
    sgst_credit?: number | string;
    igst_payable?: number | string;
    igst_credit?: number | string;
    total_net_payable?: number | string;
  };
  output_tax?: GstTaxBreakup;
  eligible_itc?: GstTaxBreakup;
  ineligible_itc?: GstTaxBreakup;
  unreviewed_itc?: GstTaxBreakup;
  blocked_itc?: GstTaxBreakup;
  recipient_reverse_charge_liability?: {
    invoice_count?: number;
    cgst?: number | string;
    sgst?: number | string;
    igst?: number | string;
    cess?: number | string;
    total_tax?: number | string;
  };
  purchase_reverse_charge_liability?: {
    invoice_count?: number;
    cgst?: number | string;
    sgst?: number | string;
    igst?: number | string;
    cess?: number | string;
    total_tax?: number | string;
  };
  itc_warning?: string;
}

interface Gstr1InvoiceRow {
  invoice_number: string;
  invoice_date: string;
  customer_name: string;
  customer_gstin: string;
  place_of_supply: string;
  is_reverse_charge?: boolean;
  taxable_value: number | string;
  cgst: number | string;
  sgst: number | string;
  igst: number | string;
  cess?: number | string;
  total_value: number | string;
}

interface Gstr1CreditNoteRow {
  credit_note_number: string;
  credit_note_date: string;
  taxable_value: number | string;
  cgst: number | string;
  sgst: number | string;
  igst: number | string;
  cess?: number | string;
  total_value: number | string;
}

interface Gstr1Report {
  summary?: {
    total_invoices?: number;
    total_taxable?: number | string;
    total_tax?: number | string;
  };
  b2b_invoices?: Gstr1InvoiceRow[];
  b2c_invoices?: Gstr1InvoiceRow[];
  credit_notes?: Gstr1CreditNoteRow[];
}

interface TaxRateItem {
  id: string;
  tax_name: string;
  rate: number | string;
  tax_type: string;
  hsn_sac?: string | null;
  effective_from: string;
  effective_to?: string | null;
  is_active?: boolean;
}

interface GstLedgerRow {
  code: string;
  name: string;
  debit: number | string;
  credit: number | string;
}

interface GstSummaryReport {
  reconciliation?: {
    output_tax_reported?: number | string;
    input_tax_claimed?: number | string;
    ledger_difference?: number | string;
    output_difference?: {
      cgst?: number | string;
      sgst?: number | string;
      igst?: number | string;
    };
    input_difference?: {
      cgst?: number | string;
      sgst?: number | string;
      igst?: number | string;
    };
    status?: string;
    warning?: string;
  };
  gstr3b?: {
    itc_warning?: string;
  };
  gst_ledger?: GstLedgerRow[];
}

interface ItcReviewItem {
  id: string;
  bill_number: string;
  vendor_bill_number?: string | null;
  bill_date: string;
  vendor_name: string;
  vendor_gstin: string;
  financial_year: string;
  taxable_amount: number | string;
  cgst: number | string;
  sgst: number | string;
  igst: number | string;
  cess: number | string;
  status: 'UNREVIEWED' | 'ELIGIBLE' | 'INELIGIBLE' | 'BLOCKED';
  review_notes: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
}

interface ItcReviewResponse {
  pending_count: number;
  items: ItcReviewItem[];
}

type GstTab = 'GSTR3B' | 'GSTR1' | 'ITC' | 'RATES' | 'SUMMARY';

export default function GSTPage() {
  const selectedFinancialYear = useFinancialYearStore((s) => s.selectedFinancialYear);
  const financialYearId = selectedFinancialYear?.id;
  const userRole = useAuthStore((s) => s.user?.role);

  const [activeTab, setActiveTab] = useState<GstTab>('GSTR3B');
  const [gstr3b, setGstr3b] = useState<Gstr3bReport | null>(null);
  const [gstr1, setGstr1] = useState<Gstr1Report | null>(null);
  const [rates, setRates] = useState<TaxRateItem[]>([]);
  const [gstSummary, setGstSummary] = useState<GstSummaryReport | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rateName, setRateName] = useState('');
  const [ratePercent, setRatePercent] = useState('');
  const [rateType, setRateType] = useState('IGST');
  const [rateHsnSac, setRateHsnSac] = useState('');
  const [rateEffectiveFrom, setRateEffectiveFrom] = useState('');
  const [rateEffectiveTo, setRateEffectiveTo] = useState('');
  const [rateIsActive, setRateIsActive] = useState(true);
  const [editingRateId, setEditingRateId] = useState<string | null>(null);
  const [rateSubmitting, setRateSubmitting] = useState(false);
  const [togglingRateId, setTogglingRateId] = useState<string | null>(null);
  const [rateMessage, setRateMessage] = useState('');
  const [itcReviews, setItcReviews] = useState<ItcReviewResponse>({ pending_count: 0, items: [] });
  const [itcLoading, setItcLoading] = useState(false);
  const [itcError, setItcError] = useState('');
  const [itcFilter, setItcFilter] = useState<'ALL' | 'UNREVIEWED' | 'ELIGIBLE' | 'INELIGIBLE' | 'BLOCKED'>('ALL');
  const [itcSubmittingId, setItcSubmittingId] = useState<string | null>(null);
  const [itcNotes, setItcNotes] = useState<Record<string, string>>({});

  const loadGstData = useCallback(async (fromDate: string, toDate: string) => {
    if (fromDate && toDate && fromDate > toDate) {
      setError('Start date cannot be later than end date.');
      return;
    }

    setLoading(true);
    setError('');

    const params: Record<string, string> = {};
    if (fromDate) params.startDate = fromDate;
    if (toDate) params.endDate = toDate;
    if (financialYearId) params.financialYearId = financialYearId;

    try {
      const [r3b, r1, rRates, rSummary] = await Promise.all([
        api.get('/reports/gstr3b', { params }),
        api.get('/reports/gstr1', { params }),
        api.get('/gst/rates'),
        api.get('/reports/gst-summary', { params }),
      ]);
      const report3b = r3b.data?.data;
      const report1 = r1.data?.data;
      const taxRates = rRates.data?.data;
      const summary = rSummary.data?.data;
      const report1IsValid =
        report1 &&
        typeof report1 === 'object' &&
        !Array.isArray(report1) &&
        report1.summary &&
        typeof report1.summary === 'object' &&
        Array.isArray(report1.b2b_invoices) &&
        Array.isArray(report1.b2c_invoices) &&
        Array.isArray(report1.credit_notes);
      const report3bIsValid =
        report3b &&
        typeof report3b === 'object' &&
        !Array.isArray(report3b) &&
        report3b.output_tax &&
        typeof report3b.output_tax === 'object' &&
        report3b.eligible_itc &&
        typeof report3b.eligible_itc === 'object' &&
        report3b.net_tax_position &&
        typeof report3b.net_tax_position === 'object';
      if (
        !report3bIsValid ||
        !report1IsValid ||
        !Array.isArray(taxRates) ||
        !summary ||
        typeof summary !== 'object' ||
        Array.isArray(summary) ||
        !Array.isArray(summary.gst_ledger)
      ) {
        throw new Error('GST report response has an invalid structure.');
      }
      setGstr3b(report3b);
      setGstr1(report1);
      setRates(taxRates);
      setGstSummary(summary);
    } catch (err) {
      setError(getApiErrorMessage(err, 'GST reports could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [financialYearId]);

  useEffect(() => {
    void Promise.resolve().then(() => loadGstData('', ''));
  }, [loadGstData]);

  const loadItcReviews = useCallback(async (fromDate: string, toDate: string) => {
    setItcLoading(true);
    setItcError('');
    const params: Record<string, string> = {};
    if (fromDate) params.startDate = fromDate;
    if (toDate) params.endDate = toDate;
    if (financialYearId) params.financialYearId = financialYearId;
    try {
      const response = await api.get('/gst/itc-reviews', { params });
      const data = response.data?.data as ItcReviewResponse | undefined;
      if (
        !data ||
        (typeof data.pending_count !== 'number' && typeof data.pending_count !== 'string') ||
        String(data.pending_count).trim() === '' ||
        !Number.isFinite(Number(data.pending_count)) ||
        !Array.isArray(data.items)
      ) {
        throw new Error('ITC review response has an invalid structure.');
      }
      setItcReviews({
        pending_count: Number(data.pending_count),
        items: data.items,
      });
    } catch (err: unknown) {
      setItcError(getApiErrorMessage(err, 'ITC review data could not be loaded.'));
    } finally {
      setItcLoading(false);
    }
  }, [financialYearId]);

  useEffect(() => {
    if (activeTab === 'ITC') {
      let active = true;
      void Promise.resolve().then(() => {
        if (active) void loadItcReviews(startDate, endDate);
      });
      return () => {
        active = false;
      };
    }
  }, [activeTab, loadItcReviews, startDate, endDate]);

  const handleCreateTaxRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rateSubmitting) return;
    const numericRate = Number(ratePercent);
    if (!rateName.trim() || !rateEffectiveFrom || !Number.isFinite(numericRate) || numericRate < 0 || numericRate > 100) {
      setRateMessage('Enter tax name, valid rate (0-100), and effective-from date.');
      return;
    }
    if (rateEffectiveTo && rateEffectiveTo < rateEffectiveFrom) {
      setRateMessage('Effective-to date cannot be before effective-from date.');
      return;
    }
    setRateSubmitting(true);
    setRateMessage('');
    try {
      const wasEditing = Boolean(editingRateId);
      const payload = {
        tax_name: rateName.trim(),
        rate: numericRate,
        tax_type: rateType,
        hsn_sac: rateHsnSac.trim() || null,
        effective_from: rateEffectiveFrom,
        effective_to: rateEffectiveTo || null,
        is_active: rateIsActive,
      };
      if (editingRateId) {
        await api.patch(`/gst/rates/${editingRateId}`, {
          tax_name: payload.tax_name,
          rate: payload.rate,
          hsn_sac: payload.hsn_sac,
          effective_from: payload.effective_from,
          effective_to: payload.effective_to,
          is_active: payload.is_active,
        });
      } else {
        await api.post('/gst/rates', payload);
      }
      setRateName('');
      setRatePercent('');
      setRateHsnSac('');
      setRateEffectiveTo('');
      setRateIsActive(true);
      setEditingRateId(null);
      setRateMessage(wasEditing ? 'Tax rate updated.' : 'Tax rate created.');
      await loadGstData(startDate, endDate);
    } catch (err: unknown) {
      setRateMessage(getApiErrorMessage(err, 'Tax rate could not be created.'));
    } finally {
      setRateSubmitting(false);
    }
  };

  const handleToggleRateStatus = async (rate: TaxRateItem) => {
    if (togglingRateId) return;
    setTogglingRateId(rate.id);
    setRateMessage('');
    try {
      await api.patch(`/gst/rates/${rate.id}`, {
        is_active: rate.is_active === false,
      });
      setRateMessage(`Tax rate ${rate.tax_name} updated.`);
      await loadGstData(startDate, endDate);
    } catch (err: unknown) {
      setRateMessage(getApiErrorMessage(err, 'Tax rate status could not be updated.'));
    } finally {
      setTogglingRateId(null);
    }
  };

  const handleEditTaxRate = (rate: TaxRateItem) => {
    setEditingRateId(rate.id);
    setRateName(rate.tax_name);
    setRatePercent(String(rate.rate));
    setRateType(rate.tax_type);
    setRateHsnSac(rate.hsn_sac || '');
    setRateEffectiveFrom(String(rate.effective_from).slice(0, 10));
    setRateEffectiveTo(rate.effective_to ? String(rate.effective_to).slice(0, 10) : '');
    setRateIsActive(rate.is_active !== false);
    setRateMessage('Editing tax rate.');
  };

  const handleClassifyItc = async (
    billId: string,
    status: 'ELIGIBLE' | 'INELIGIBLE' | 'BLOCKED',
  ) => {
    if (itcSubmittingId) return;
    setItcSubmittingId(billId);
    setItcError('');
    try {
      await api.post(`/gst/vendor-bills/${billId}/itc-classification`, {
        status,
        notes: itcNotes[billId]?.trim() || undefined,
      });
      await loadItcReviews(startDate, endDate);
      await loadGstData(startDate, endDate);
    } catch (err: unknown) {
      setItcError(getApiErrorMessage(err, 'ITC classification could not be saved.'));
    } finally {
      setItcSubmittingId(null);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="STATUTORY COMPLIANCE"
          title="Indian GST & Tax Management"
          subtitle="Generate GSTR-3B liabilities, GSTR-1 outward supplies, manage GST rate slabs and review Input Tax Credit"
        />

        <div className="p-6 space-y-6 max-w-7xl mx-auto w-full">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#e8edf3] bg-white p-4 shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
            <label className="text-xs font-semibold text-[#17223a]">
              From Date
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 block rounded-lg border border-[#e8edf3] px-3 py-1.5 text-xs font-medium text-[#17223a]"
              />
            </label>
            <label className="text-xs font-semibold text-[#17223a]">
              To Date
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="mt-1 block rounded-lg border border-[#e8edf3] px-3 py-1.5 text-xs font-medium text-[#17223a]"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadGstData(startDate, endDate)}
              className="rounded-lg bg-[#173e48] px-4 py-2 text-xs font-bold text-white hover:bg-[#1e4d59]"
            >
              Apply Period
            </button>
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  void loadGstData('', '');
                }}
                className="rounded-lg border border-[#e8edf3] bg-[#f6f8fb] px-3 py-2 text-xs font-semibold text-[#5a6578] hover:bg-[#edf1f7]"
              >
                Clear
              </button>
            )}
            <div className="ml-auto text-right text-xs text-[#758195]">
              <div className="font-bold text-[#17223a]">{selectedFinancialYear?.name || 'Active financial year'}</div>
              <div>{startDate || 'From start'} — {endDate || 'To end'}</div>
            </div>
          </div>
          {loading && <div className="rounded-lg border border-[#e8edf3] bg-white px-4 py-3 text-xs text-[#758195]">Loading GST reports...</div>}
          {error && <div role="alert" className="rounded-lg border border-[#d75a67]/25 bg-[#feecef] px-4 py-3 text-xs font-semibold text-[#b64552]">{error}</div>}
          {/* Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto border-b border-[#e8edf3] pb-2">
            {(
              [
                { id: 'GSTR3B', label: 'GSTR-3B Summary (Net Tax & ITC)' },
                { id: 'GSTR1', label: 'GSTR-1 Outward Supplies (Sales)' },
                { id: 'ITC', label: `ITC Review (${itcReviews.pending_count} Pending)` },
                { id: 'RATES', label: 'GST Tax Rates Master' },
                { id: 'SUMMARY', label: 'GST Ledger Reconciliation' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all ${
                  activeTab === tab.id
                    ? 'bg-[#173e48] text-white shadow-xs'
                    : 'text-[#758195] hover:text-[#17223a] hover:bg-[#edf6f4]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* TAB 1: GSTR-3B */}
          {activeTab === 'GSTR3B' && gstr3b && (
            <div className="space-y-6">
              {/* Net Position Banner */}
              <div className="bg-[#173e48] text-white p-6 rounded-xl border border-[#42636b] shadow-sm space-y-4">
                <div>
                  <div className="text-[11px] uppercase tracking-wider font-bold text-[#bfd1d1]">
                    Current Net GST Position
                  </div>
                  <div className="text-3xl font-bold mt-1 text-white">
                    {formatINR(gstr3b.net_tax_position?.total_net_payable)}
                  </div>
                  <div className="text-xs text-[#a9bec0] mt-2 flex items-center gap-2">
                    <span>Output Tax Liability less Eligible Input Tax Credit (ITC)</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#42636b] text-xs">
                  <div>
                    <span className="text-[#bfd1d1] block">CGST Payable / Credit</span>
                    <strong>{formatINR(gstr3b.net_tax_position?.cgst_payable)} payable · {formatINR(gstr3b.net_tax_position?.cgst_credit)} credit</strong>
                  </div>
                  <div>
                    <span className="text-[#bfd1d1] block">SGST Payable / Credit</span>
                    <strong>{formatINR(gstr3b.net_tax_position?.sgst_payable)} payable · {formatINR(gstr3b.net_tax_position?.sgst_credit)} credit</strong>
                  </div>
                  <div>
                    <span className="text-[#bfd1d1] block">IGST Payable / Credit</span>
                    <strong>{formatINR(gstr3b.net_tax_position?.igst_payable)} payable · {formatINR(gstr3b.net_tax_position?.igst_credit)} credit</strong>
                  </div>
                </div>
              </div>

              {/* 2 Grid Sections */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* 1. Outward Taxable Supplies */}
                <div className="bg-white p-5 rounded-xl border border-[#e8edf3] shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">
                  <h3 className="font-bold text-sm text-[#17223a] pb-2 border-b border-[#e8edf3]">
                    3.1 Outward Taxable Supplies (Sales)
                  </h3>
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between text-[#758195]">
                      <span>Total Taxable Value:</span>
                      <span className="font-bold text-[#17223a]">
                        {formatINR(gstr3b.output_tax?.taxable_value)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>CGST:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.output_tax?.cgst)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>SGST:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.output_tax?.sgst)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>IGST:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.output_tax?.igst)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>Cess:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.output_tax?.cess)}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-[#e8edf3] flex justify-between font-bold text-[#173e48]">
                      <span>Total Output GST:</span>
                      <span>{formatINR(gstr3b.output_tax?.total_output_tax)}</span>
                    </div>
                  </div>
                </div>

                {/* 2. Eligible Input Tax Credit */}
                <div className="bg-white p-5 rounded-xl border border-[#e8edf3] shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-4">
                  <h3 className="font-bold text-sm text-[#17223a] pb-2 border-b border-[#e8edf3]">
                    4. Eligible Input Tax Credit (ITC) from Purchases
                  </h3>
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between text-[#758195]">
                      <span>Purchase Taxable Value:</span>
                      <span className="font-bold text-[#17223a]">
                        {formatINR(gstr3b.eligible_itc?.taxable_value)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>Input CGST Credit:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.eligible_itc?.cgst)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>Input SGST Credit:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.eligible_itc?.sgst)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>Input IGST Credit:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.eligible_itc?.igst)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#758195]">
                      <span>Input Cess Credit:</span>
                      <span className="font-semibold text-[#17223a]">
                        {formatINR(gstr3b.eligible_itc?.cess)}
                      </span>
                    </div>
                    <div className="pt-2 border-t border-[#e8edf3] flex justify-between font-bold text-[#1b9e76]">
                      <span>Total Eligible ITC:</span>
                      <span>{formatINR(gstr3b.eligible_itc?.total_itc)}</span>
                    </div>
                  </div>
                </div>
              </div>

                <div className="bg-white p-5 rounded-xl border border-[#f3e5c9] shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-2">
                  <h3 className="font-bold text-sm text-[#694b14]">ITC review status</h3>
                  <p className="text-xs text-[#758195]">Only bills explicitly reviewed as eligible are included in the claim.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div><span className="block text-[#8993a5]">Ineligible ITC</span><strong>{formatINR(gstr3b.ineligible_itc?.total_itc)}</strong></div>
                    <div><span className="block text-[#8993a5]">Unreviewed ITC</span><strong>{formatINR(gstr3b.unreviewed_itc?.total_itc)}</strong></div>
                    <div><span className="block text-[#8993a5]">Blocked ITC</span><strong>{formatINR(gstr3b.blocked_itc?.total_itc)}</strong></div>
                  </div>
                </div>

              <div className="bg-white p-5 rounded-xl border border-[#f3e5c9] shadow-[0_1px_2px_rgba(220,225,232,0.35)] space-y-3">
                <div>
                  <h3 className="font-bold text-sm text-[#694b14]">
                    Reverse Charge GST Payable by Recipients & Purchases
                  </h3>
                  <p className="text-[11px] text-[#758195] mt-1">
                    Recipient RCM supplies are tracked separately from outward liability; Purchase RCM liabilities are tracked for inward supplies.
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                  <div><span className="block text-[#8993a5]">Sales RCM Invoices</span><strong>{gstr3b.recipient_reverse_charge_liability?.invoice_count || 0}</strong></div>
                  <div><span className="block text-[#8993a5]">CGST</span><strong>{formatINR(gstr3b.recipient_reverse_charge_liability?.cgst)}</strong></div>
                  <div><span className="block text-[#8993a5]">SGST</span><strong>{formatINR(gstr3b.recipient_reverse_charge_liability?.sgst)}</strong></div>
                  <div><span className="block text-[#8993a5]">IGST</span><strong>{formatINR(gstr3b.recipient_reverse_charge_liability?.igst)}</strong></div>
                  <div><span className="block text-[#8993a5]">Cess</span><strong>{formatINR(gstr3b.recipient_reverse_charge_liability?.cess)}</strong></div>
                  <div><span className="block text-[#8993a5]">Total Recipient Liability</span><strong className="text-[#694b14]">{formatINR(gstr3b.recipient_reverse_charge_liability?.total_tax)}</strong></div>
                </div>
                {Number(gstr3b.purchase_reverse_charge_liability?.invoice_count || 0) > 0 && (
                  <div className="pt-3 border-t border-[#f3e5c9] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                    <div><span className="block text-[#8993a5]">Purchase RCM Bills</span><strong>{gstr3b.purchase_reverse_charge_liability?.invoice_count || 0}</strong></div>
                    <div><span className="block text-[#8993a5]">CGST</span><strong>{formatINR(gstr3b.purchase_reverse_charge_liability?.cgst)}</strong></div>
                    <div><span className="block text-[#8993a5]">SGST</span><strong>{formatINR(gstr3b.purchase_reverse_charge_liability?.sgst)}</strong></div>
                    <div><span className="block text-[#8993a5]">IGST</span><strong>{formatINR(gstr3b.purchase_reverse_charge_liability?.igst)}</strong></div>
                    <div><span className="block text-[#8993a5]">Cess</span><strong>{formatINR(gstr3b.purchase_reverse_charge_liability?.cess)}</strong></div>
                    <div><span className="block text-[#8993a5]">Purchase RCM Tax</span><strong className="text-[#694b14]">{formatINR(gstr3b.purchase_reverse_charge_liability?.total_tax)}</strong></div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: GSTR-1 */}
          {activeTab === 'GSTR1' && gstr1 && (
            <div className="space-y-4">
            <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
              <div className="p-4 border-b border-[#e8edf3] font-bold text-sm text-[#17223a]">
                GSTR-1 Outward Supplies Register (B2B & B2C)
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                  <tr>
                    <th className="p-3">Invoice #</th>
                    <th className="p-3">Date</th>
                    <th className="p-3">Customer Name</th>
                    <th className="p-3">GSTIN</th>
                    <th className="p-3">Place of Supply</th>
                    <th className="p-3">Tax Treatment</th>
                    <th className="p-3 text-right">Taxable (₹)</th>
                    <th className="p-3 text-right">CGST</th>
                    <th className="p-3 text-right">SGST</th>
                    <th className="p-3 text-right">IGST</th>
                    <th className="p-3 text-right">Cess</th>
                    <th className="p-3 text-right font-bold">Total (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8edf3]">
                  {[...(gstr1.b2b_invoices || []), ...(gstr1.b2c_invoices || [])].length === 0 ? (
                    <tr><td colSpan={12} className="p-6 text-center text-[#758195]">No outward supplies in selected period.</td></tr>
                  ) : [...(gstr1.b2b_invoices || []), ...(gstr1.b2c_invoices || [])].map((inv, idx) => (
                    <tr key={idx} className="hover:bg-[#edf6f4]/40 transition-colors">
                      <td className="p-3 font-mono font-bold text-[#173e48]">{inv.invoice_number}</td>
                      <td className="p-3 text-[#758195]">{formatDate(inv.invoice_date)}</td>
                      <td className="p-3 font-semibold text-[#17223a]">{inv.customer_name}</td>
                      <td className="p-3 font-mono text-[#758195]">{inv.customer_gstin}</td>
                      <td className="p-3 text-[#758195]">{inv.place_of_supply}</td>
                      <td className="p-3">
                        {inv.is_reverse_charge ? (
                          <span className="px-2 py-1 rounded bg-[#fff4df] text-[#694b14] font-bold text-[10px]">
                            RCM - Recipient pays
                          </span>
                        ) : (
                          <span className="text-[#758195]">Supplier collects</span>
                        )}
                      </td>
                      <td className="p-3 text-right font-medium text-[#17223a]">{formatINR(inv.taxable_value)}</td>
                      <td className="p-3 text-right text-[#758195]">{formatINR(inv.cgst)}</td>
                      <td className="p-3 text-right text-[#758195]">{formatINR(inv.sgst)}</td>
                      <td className="p-3 text-right text-[#758195]">{formatINR(inv.igst)}</td>
                      <td className="p-3 text-right text-[#758195]">{formatINR(inv.cess || 0)}</td>
                      <td className="p-3 text-right font-bold text-[#17223a]">{formatINR(inv.total_value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(gstr1.credit_notes || []).length > 0 && (
              <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                <div className="p-4 border-b border-[#e8edf3] font-bold text-sm text-[#17223a]">Credit Notes (Netted in GSTR-1)</div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                    <tr>
                      <th className="p-3">Credit Note #</th>
                      <th className="p-3">Date</th>
                      <th className="p-3 text-right">Taxable</th>
                      <th className="p-3 text-right">CGST</th>
                      <th className="p-3 text-right">SGST</th>
                      <th className="p-3 text-right">IGST</th>
                      <th className="p-3 text-right">Cess</th>
                      <th className="p-3 text-right font-bold">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {(gstr1.credit_notes || []).map((cn, idx) => (
                      <tr key={idx}>
                        <td className="p-3 font-mono font-bold text-[#173e48]">{cn.credit_note_number}</td>
                        <td className="p-3 text-[#758195]">{formatDate(cn.credit_note_date)}</td>
                        <td className="p-3 text-right">{formatINR(cn.taxable_value)}</td>
                        <td className="p-3 text-right">{formatINR(cn.cgst)}</td>
                        <td className="p-3 text-right">{formatINR(cn.sgst)}</td>
                        <td className="p-3 text-right">{formatINR(cn.igst)}</td>
                        <td className="p-3 text-right">{formatINR(cn.cess || 0)}</td>
                        <td className="p-3 text-right font-bold">{formatINR(cn.total_value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            </div>
          )}

          {/* TAB 3: ITC REVIEW */}
          {activeTab === 'ITC' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#f3e5c9] bg-[#fffaf0] p-4">
                <h3 className="text-sm font-bold text-[#694b14]">Vendor Bill Input Tax Credit (ITC) Review</h3>
                <p className="mt-1 text-xs text-[#758195]">
                  Unreviewed vendor bills remain UNREVIEWED and are excluded from eligible ITC until an authorized reviewer explicitly classifies them.
                </p>
                <div className="mt-3 text-xs font-bold text-[#694b14]">Pending count: {itcReviews.pending_count}</div>
              </div>

              {itcLoading && <div className="rounded-lg border border-[#e8edf3] bg-white px-4 py-3 text-xs text-[#758195]">Loading ITC reviews...</div>}
              {itcError && <div role="alert" className="rounded-lg border border-[#d75a67]/25 bg-[#feecef] px-4 py-3 text-xs font-semibold text-[#b64552]">{itcError}</div>}

              <div className="flex flex-wrap gap-2">
                {(['ALL', 'UNREVIEWED', 'ELIGIBLE', 'INELIGIBLE', 'BLOCKED'] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setItcFilter(filter)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                      itcFilter === filter
                        ? 'border-[#173e48] bg-[#173e48] text-white'
                        : 'border-[#e8edf3] bg-white text-[#758195]'
                    }`}
                  >
                    {filter}
                  </button>
                ))}
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#e8edf3] bg-white">
                <table className="w-full min-w-[1100px] text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5]">
                    <tr>
                      <th className="p-3">Bill</th>
                      <th className="p-3">Vendor</th>
                      <th className="p-3">Date / FY</th>
                      <th className="p-3 text-right">Taxable</th>
                      <th className="p-3 text-right">CGST</th>
                      <th className="p-3 text-right">SGST</th>
                      <th className="p-3 text-right">IGST</th>
                      <th className="p-3 text-right">CESS</th>
                      <th className="p-3">Status / Review</th>
                      <th className="p-3">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {itcReviews.items.filter((item) => itcFilter === 'ALL' || item.status === itcFilter).length === 0 ? (
                      <tr><td colSpan={10} className="p-6 text-center text-[#758195]">No vendor bills match this ITC filter.</td></tr>
                    ) : itcReviews.items
                      .filter((item) => itcFilter === 'ALL' || item.status === itcFilter)
                      .map((item) => (
                        <tr key={item.id}>
                          <td className="p-3 font-mono font-bold text-[#173e48]">{item.vendor_bill_number || item.bill_number}</td>
                          <td className="p-3"><div className="font-semibold text-[#17223a]">{item.vendor_name}</div><div className="font-mono text-[#758195]">{item.vendor_gstin || '-'}</div></td>
                          <td className="p-3 text-[#758195]"><div>{formatDate(item.bill_date)}</div><div>{item.financial_year}</div></td>
                          <td className="p-3 text-right">{formatINR(item.taxable_amount)}</td>
                          <td className="p-3 text-right">{formatINR(item.cgst)}</td>
                          <td className="p-3 text-right">{formatINR(item.sgst)}</td>
                          <td className="p-3 text-right">{formatINR(item.igst)}</td>
                          <td className="p-3 text-right">{formatINR(item.cess)}</td>
                          <td className="p-3">
                            <div className="mb-1 font-bold text-[#17223a]">{item.status}</div>
                            <textarea
                              value={itcNotes[item.id] ?? item.review_notes ?? ''}
                              onChange={(e) => setItcNotes((current) => ({ ...current, [item.id]: e.target.value }))}
                              className="h-16 w-48 rounded-lg border border-[#e8edf3] px-2 py-1 text-xs"
                              placeholder="Review notes"
                            />
                            {(item.reviewed_by || item.reviewed_at) && (
                              <div className="mt-1 max-w-48 text-[10px] text-[#758195]">
                                {item.reviewed_by && <div>By {item.reviewed_by}</div>}
                                {item.reviewed_at && <div>{formatDate(item.reviewed_at)}</div>}
                              </div>
                            )}
                          </td>
                          <td className="p-3">
                            {(userRole === 'CEO' || userRole === 'ACCOUNTANT') && (
                              <div className="flex min-w-28 flex-col gap-1">
                                {(['ELIGIBLE', 'INELIGIBLE', 'BLOCKED'] as const).map((status) => (
                                  <button
                                    key={status}
                                    type="button"
                                    disabled={itcSubmittingId === item.id}
                                    onClick={() => void handleClassifyItc(item.id, status)}
                                    className="rounded border border-[#e8edf3] bg-[#f6f8fb] px-2 py-1 text-[10px] font-bold text-[#173e48] disabled:opacity-50"
                                  >
                                    Mark {status === 'ELIGIBLE' ? 'Eligible' : status === 'INELIGIBLE' ? 'Ineligible' : 'Blocked'}
                                  </button>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: TAX RATES */}
          {activeTab === 'RATES' && (
            <div className="space-y-4">
              {userRole === 'CEO' && (
                <form onSubmit={handleCreateTaxRate} className="bg-white rounded-xl border border-[#e8edf3] p-4 grid grid-cols-1 md:grid-cols-7 gap-3 items-end text-xs">
                  <div className="md:col-span-7 text-sm font-bold text-[#17223a]">{editingRateId ? 'Edit GST Tax Rate' : 'Add GST Tax Rate'}</div>
                  <label className="font-bold text-[#17223a] md:col-span-2">Tax Name *<input required value={rateName} onChange={(e) => setRateName(e.target.value)} placeholder="e.g. GST 18%" className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="font-bold text-[#17223a]">Rate (%) *<input required type="number" min="0" max="100" step="0.01" value={ratePercent} onChange={(e) => setRatePercent(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="font-bold text-[#17223a]">Tax Type *<select required value={rateType} onChange={(e) => setRateType(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal"><option value="CGST">CGST</option><option value="SGST">SGST</option><option value="IGST">IGST</option><option value="CESS">CESS</option></select></label>
                  <label className="font-bold text-[#17223a]">HSN/SAC<input value={rateHsnSac} onChange={(e) => setRateHsnSac(e.target.value)} placeholder="Optional" className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="font-bold text-[#17223a]">Effective From *<input required type="date" value={rateEffectiveFrom} onChange={(e) => setRateEffectiveFrom(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="font-bold text-[#17223a]">Effective To<input type="date" value={rateEffectiveTo} onChange={(e) => setRateEffectiveTo(e.target.value)} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="flex items-center gap-2 font-bold text-[#17223a] md:col-span-2">
                    <input type="checkbox" checked={rateIsActive} onChange={(e) => setRateIsActive(e.target.checked)} />
                    Active for effective-date lookups
                  </label>
                  <button type="submit" disabled={rateSubmitting} className="rounded-lg bg-[#173e48] px-3 py-2 text-white font-bold disabled:opacity-50">{rateSubmitting ? 'Saving…' : editingRateId ? 'Save Changes' : 'Add Tax Rate'}</button>
                </form>
              )}
              {rateMessage && <p role="status" className="text-xs font-semibold text-[#173e48]">{rateMessage}</p>}
              <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden shadow-[0_1px_2px_rgba(220,225,232,0.35)]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f6f8fb] text-[#8993a5] uppercase tracking-wider text-[11px] font-semibold border-b border-[#e8edf3]">
                    <tr>
                      <th className="p-3.5">Tax Name</th>
                      <th className="p-3.5">Rate (%)</th>
                      <th className="p-3.5">Tax Type</th>
                      <th className="p-3.5">HSN/SAC</th>
                      <th className="p-3.5">Effective From</th>
                      <th className="p-3.5">Effective To</th>
                      <th className="p-3.5 text-center">Status</th>
                      {userRole === 'CEO' && <th className="p-3.5 text-center">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#e8edf3]">
                    {rates.map((r) => {
                      const active = r.is_active !== false;
                      return (
                        <tr key={r.id} className="hover:bg-[#edf6f4]/40 transition-colors">
                          <td className="p-3.5 font-bold text-[#17223a]">{r.tax_name}</td>
                          <td className="p-3.5 font-bold text-[#173e48]">{r.rate}%</td>
                          <td className="p-3.5">
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#f6f8fb] text-[#758195] border border-[#e8edf3]">
                              {r.tax_type}
                            </span>
                          </td>
                          <td className="p-3.5 text-[#758195]">{r.hsn_sac || 'All'}</td>
                          <td className="p-3.5 text-[#758195]">{formatDate(r.effective_from)}</td>
                          <td className="p-3.5 text-[#758195]">{r.effective_to ? formatDate(r.effective_to) : 'Open'}</td>
                          <td className="p-3.5 text-center">
                            <span className={`font-bold text-[10px] px-2 py-0.5 rounded-full border ${active ? 'text-[#1b9e76] bg-[#edf6f4] border-[#1b9e76]/20' : 'text-[#d75a67] bg-[#feecef] border-[#d75a67]/20'}`}>
                              {active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          {userRole === 'CEO' && (
                            <td className="p-3.5 text-center">
                              <div className="flex justify-center gap-1">
                                <button type="button" onClick={() => setRateMessage(`Tax rate ${r.tax_name}: ${r.rate}% ${r.tax_type}, ${r.hsn_sac || 'all HSN/SAC'}, effective ${formatDate(r.effective_from)}${r.effective_to ? ` to ${formatDate(r.effective_to)}` : ' onwards'}, ${active ? 'Active' : 'Inactive'}.`)} className="px-2 py-1 rounded border border-[#e8edf3] bg-white text-[#173e48] font-semibold">View</button>
                                <button type="button" onClick={() => handleEditTaxRate(r)} className="px-2 py-1 rounded border border-[#e8edf3] bg-[#f6f8fb] text-[#173e48] font-semibold">Edit</button>
                                <button
                                  type="button"
                                  disabled={togglingRateId === r.id}
                                  onClick={() => void handleToggleRateStatus(r)}
                                  className="px-2 py-1 rounded border border-[#e8edf3] bg-[#f6f8fb] text-[#d75a67] font-semibold disabled:opacity-50"
                                >
                                  {togglingRateId === r.id ? 'Updating…' : active ? 'Deactivate' : 'Activate'}
                                </button>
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

          {activeTab === 'SUMMARY' && gstSummary && (
            <div className="space-y-4">
              <div className="bg-white rounded-xl border border-[#e8edf3] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-sm text-[#17223a]">GST Ledger Reconciliation</h3>
                    <p className="text-xs text-[#758195] mt-1">Report totals are shown with the actual posted GST journal balances.</p>
                  </div>
                  {gstSummary.reconciliation?.status && (
                    <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${gstSummary.reconciliation.status === 'BALANCED' ? 'bg-[#edf6f4] text-[#1b9e76] border-[#1b9e76]/20' : 'bg-[#fff4df] text-[#694b14] border-[#f3e5c9]'}`}>
                      {gstSummary.reconciliation.status}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#f6f8fb]"><span className="block text-[#8993a5]">Output tax reported</span><strong>{formatINR(gstSummary.reconciliation?.output_tax_reported)}</strong></div>
                  <div className="p-3 rounded-lg bg-[#f6f8fb]"><span className="block text-[#8993a5]">Eligible ITC claimed</span><strong>{formatINR(gstSummary.reconciliation?.input_tax_claimed)}</strong></div>
                  <div className="p-3 rounded-lg bg-[#f6f8fb]"><span className="block text-[#8993a5]">Ledger difference</span><strong>{formatINR(gstSummary.reconciliation?.ledger_difference)}</strong></div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg border border-[#e8edf3]">
                    <span className="block font-bold text-[#17223a] mb-1">Output Tax Difference (Ledger − GSTR-1)</span>
                    <span className="text-[#526176]">
                      CGST {formatINR(gstSummary.reconciliation?.output_difference?.cgst)} · SGST {formatINR(gstSummary.reconciliation?.output_difference?.sgst)} · IGST {formatINR(gstSummary.reconciliation?.output_difference?.igst)}
                    </span>
                  </div>
                  <div className="p-3 rounded-lg border border-[#e8edf3]">
                    <span className="block font-bold text-[#17223a] mb-1">Input Tax Difference (Ledger − Eligible ITC)</span>
                    <span className="text-[#526176]">
                      CGST {formatINR(gstSummary.reconciliation?.input_difference?.cgst)} · SGST {formatINR(gstSummary.reconciliation?.input_difference?.sgst)} · IGST {formatINR(gstSummary.reconciliation?.input_difference?.igst)}
                    </span>
                  </div>
                </div>
                {gstSummary.gstr3b?.itc_warning && <div className="p-3 rounded-lg bg-[#fff4df] text-[#694b14] text-xs font-semibold">{gstSummary.gstr3b.itc_warning}</div>}
                {gstSummary.reconciliation?.warning && <div className="p-3 rounded-lg bg-[#f6f8fb] text-[#526176] text-xs">{gstSummary.reconciliation.warning}</div>}
              </div>
              <div className="bg-white rounded-xl border border-[#e8edf3] overflow-hidden">
                <table className="w-full text-left text-xs"><thead className="bg-[#f6f8fb]"><tr><th className="p-3">Account</th><th className="p-3 text-right">Debit</th><th className="p-3 text-right">Credit</th></tr></thead><tbody className="divide-y divide-[#e8edf3]">{(gstSummary.gst_ledger || []).map((row) => <tr key={row.code}><td className="p-3">{row.code} - {row.name}</td><td className="p-3 text-right">{formatINR(row.debit)}</td><td className="p-3 text-right">{formatINR(row.credit)}</td></tr>)}</tbody></table>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
