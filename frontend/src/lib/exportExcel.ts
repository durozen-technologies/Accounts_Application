/**
 * exportExcel.ts – client-side helper.
 * POSTs report data to the /api/export-excel route (which runs ExcelJS on
 * the server) and triggers a browser download of the returned .xlsx file.
 */

export type ExportReport =
  | 'PNL'
  | 'BALANCE_SHEET'
  | 'CASH_FLOW'
  | 'TRIAL_BALANCE'
  | 'CUSTOMER_LEDGER'
  | 'VENDOR_LEDGER'
  | 'RECEIVABLES_AGEING'
  | 'PAYABLES_AGEING'
  | 'PAYROLL_REPORT'
  | 'EXPENSE_REPORT'
  | 'GST_REPORT'
  | 'CASH_BOOK'
  | 'BANK_BOOK'
  | 'SALES_REGISTER'
  | 'PURCHASE_REGISTER';

export async function exportReportExcel(
  report: ExportReport,
  data: unknown,
  filters: Record<string, unknown>,
): Promise<void> {
  if (!data || typeof data !== 'object' || Object.keys(data as object).length === 0) {
    throw new Error('No report data available to export.');
  }

  const response = await fetch('/api/export-excel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ report, data, filters }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Excel export failed (HTTP ${response.status}): ${text}`);
  }

  // Derive filename from Content-Disposition or build a sensible fallback
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filenameMatch = /filename="([^"]+)"/.exec(disposition);
  const filename = filenameMatch
    ? filenameMatch[1]
    : `Financial-Report-${report}-${new Date().toISOString().slice(0, 10)}.xlsx`;

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
