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

type GstTab = 'GSTR3B' | 'GSTR1' | 'RATES' | 'SUMMARY';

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
  const [rateSubmitting, setRateSubmitting] = useState(false);
  const [togglingRateId, setTogglingRateId] = useState<string | null>(null);
  const [rateMessage, setRateMessage] = useState('');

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
      setGstr3b(r3b.data?.data || null);
      setGstr1(r1.data?.data || null);
      setRates(rRates.data?.data || []);
      setGstSummary(rSummary.data?.data || null);
    } catch {
      setError('GST reports could not be loaded. Verify the accounting schema and report configuration.');
    } finally {
      setLoading(false);
    }
  }, [financialYearId]);

  useEffect(() => {
    void Promise.resolve().then(() => loadGstData('', ''));
  }, [loadGstData]);

  const handleCreateTaxRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rateSubmitting) return;
    const numericRate = Number(ratePercent);
    if (!rateName.trim() || !rateEffectiveFrom || !Number.isFinite(numericRate) || numericRate < 0 || numericRate > 100) {
      setRateMessage('Enter tax name, valid rate (0-100), and effective-from date.');
      return;
    }
    setRateSubmitting(true);
    setRateMessage('');
    try {
      await api.post('/gst/rates', {
        tax_name: rateName.trim(),
        rate: numericRate,
        tax_type: rateType,
        hsn_sac: rateHsnSac.trim() || null,
        effective_from: rateEffectiveFrom,
        effective_to: rateEffectiveTo || null,
      });
      setRateName('');
      setRatePercent('');
      setRateHsnSac('');
      setRateEffectiveTo('');
      setRateMessage('Tax rate created.');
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

  return (
    <div className="flex min-h-screen bg-[#f6f8fb]">
      <Sidebar />

      <main className="flex-1 flex flex-col min-w-0">
        <Header
          eyebrow="STATUTORY COMPLIANCE"
          title="Indian GST & Tax Management"
          subtitle="Generate GSTR-3B monthly liabilities, GSTR-1 outward supplies & track input tax credits"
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
          </div>
          {loading && <div className="rounded-lg border border-[#e8edf3] bg-white px-4 py-3 text-xs text-[#758195]">Loading GST reports...</div>}
          {error && <div role="alert" className="rounded-lg border border-[#d75a67]/25 bg-[#feecef] px-4 py-3 text-xs font-semibold text-[#b64552]">{error}</div>}
          {/* Tabs */}
          <div className="flex items-center gap-2 border-b border-[#e8edf3] pb-2">
            {(
              [
                { id: 'GSTR3B', label: 'GSTR-3B Summary (Net Tax & ITC)' },
                { id: 'GSTR1', label: 'GSTR-1 Outward Supplies (Sales)' },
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

          {/* TAB 3: TAX RATES */}
          {activeTab === 'RATES' && (
            <div className="space-y-4">
              {userRole === 'CEO' && (
                <form onSubmit={handleCreateTaxRate} className="bg-white rounded-xl border border-[#e8edf3] p-4 grid grid-cols-1 md:grid-cols-7 gap-3 items-end text-xs">
                  <label className="font-bold text-[#17223a] md:col-span-2">Tax Name *<input required value={rateName} onChange={(e) => setRateName(e.target.value)} placeholder="e.g. GST 18%" className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="font-bold text-[#17223a]">Rate (%) *<input required type="number" min="0" max="100" step="0.01" value={ratePercent} onChange={(e) => setRatePercent(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="font-bold text-[#17223a]">Type<select value={rateType} onChange={(e) => setRateType(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal"><option value="CGST">CGST</option><option value="SGST">SGST</option><option value="IGST">IGST</option><option value="CESS">CESS</option><option value="EXEMPT">EXEMPT</option></select></label>
                  <label className="font-bold text-[#17223a]">HSN/SAC<input value={rateHsnSac} onChange={(e) => setRateHsnSac(e.target.value)} placeholder="Optional" className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <label className="font-bold text-[#17223a]">Effective From *<input required type="date" value={rateEffectiveFrom} onChange={(e) => setRateEffectiveFrom(e.target.value)} className="mt-1 w-full px-2.5 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                  <div className="flex gap-2 items-end">
                    <label className="flex-1 font-bold text-[#17223a]">To<input type="date" value={rateEffectiveTo} onChange={(e) => setRateEffectiveTo(e.target.value)} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-[#e8edf3] font-normal" /></label>
                    <button type="submit" disabled={rateSubmitting} className="px-3 py-2 rounded-lg bg-[#173e48] text-white font-bold disabled:opacity-50">{rateSubmitting ? 'Saving…' : 'Add'}</button>
                  </div>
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
                              <button
                                type="button"
                                disabled={togglingRateId === r.id}
                                onClick={() => void handleToggleRateStatus(r)}
                                className="px-2.5 py-1 rounded border border-[#e8edf3] bg-[#f6f8fb] text-[#173e48] font-semibold disabled:opacity-50"
                              >
                                {togglingRateId === r.id ? 'Updating…' : active ? 'Deactivate' : 'Activate'}
                              </button>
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
