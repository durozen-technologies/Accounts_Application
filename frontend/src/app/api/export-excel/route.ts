/**
 * POST /api/export-excel
 * Server-side route: accepts JSON report data and streams back a .xlsx file.
 * ExcelJS runs here (Node.js environment) — no browser polyfill required.
 */
import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';

// ---------------------------------------------------------------------------
// Colour palette (matches the UI theme)
// ---------------------------------------------------------------------------
const C = {
  headerBg: '173E48',
  headerFg: 'FFFFFF',
  accentGreen: 'EDF6F4',
  accentGreenFg: '1B9E76',
  accentRed: 'FEECEF',
  accentRedFg: 'D75A67',
  neutralBg: 'F6F8FB',
  netResultBg: '173E48',
  netResultFg: '85E3C8',
  titleText: '17223A',
  subtitleText: '758195',
  sectionBg: '173E48',
  rowFg: '17223A',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function solidFill(hex: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${hex}` } };
}

interface VendorLedgerExportData {
  vendor?: { name?: unknown };
  ledger?: CustomerLedgerRowData[];
  summary?: {
    opening_balance?: unknown;
    total_invoiced?: unknown;
    total_paid?: unknown;
    unallocated_advances?: unknown;
    outstanding_balance?: unknown;
  };
}

interface PayrollExportData {
  summary?: {
    posted_gross?: unknown;
    posted_deductions?: unknown;
    posted_net_pay?: unknown;
    posted_paid?: unknown;
    posted_remaining?: unknown;
    unposted_gross?: unknown;
    reversed_gross?: unknown;
  };
  accounting_reconciliation?: {
    payroll_journal_debits?: unknown;
    difference?: unknown;
    is_reconciled?: boolean;
  };
  rows?: Array<{
    payroll_month?: unknown;
    payroll_year?: unknown;
    employee?: { employee_code?: unknown; name?: unknown } | null;
    run_status?: unknown;
    payment_status?: unknown;
    gross_earnings?: unknown;
    total_deductions?: unknown;
    net_pay?: unknown;
    paid_amount?: unknown;
    remaining_amount?: unknown;
  }>;
}
function fontStyle(
  opts: { bold?: boolean; size?: number; color?: string; italic?: boolean } = {},
): Partial<ExcelJS.Font> {
  return {
    name: 'Calibri',
    bold: opts.bold ?? false,
    italic: opts.italic ?? false,
    size: opts.size ?? 10,
    color: { argb: `FF${opts.color ?? C.rowFg}` },
  };
}

function addBlankRow(ws: ExcelJS.Worksheet, height = 6) {
  ws.addRow([]).height = height;
}

function addTitle(ws: ExcelJS.Worksheet, company: string, report: string, period: string, cols: number) {
  const safeCols = Math.max(1, cols);
  const centerMergedRow = (
    row: ExcelJS.Row,
    font: Partial<ExcelJS.Font>,
    height: number,
  ) => {
    row.height = height;
    if (safeCols > 1) {
      try {
        ws.unMergeCells(row.number, 1, row.number, safeCols);
      } catch {
        // ignore if not merged
      }
      ws.mergeCells(row.number, 1, row.number, safeCols);
    }

    const master = row.getCell(1);
    master.font = font;
    master.alignment = { horizontal: 'center', vertical: 'middle' };
    (row as ExcelJS.Row & { alignment?: Partial<ExcelJS.Alignment> }).alignment = {
      horizontal: 'center',
      vertical: 'middle',
    };

    for (let col = 1; col <= safeCols; col++) {
      const cell = row.getCell(col);
      if (col === 1) cell.font = font;
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }
  };

  const r1 = ws.addRow([company]);
  centerMergedRow(r1, fontStyle({ bold: true, size: 14, color: C.titleText }), 24);

  const r2 = ws.addRow([report]);
  centerMergedRow(r2, fontStyle({ bold: true, size: 11, color: C.sectionBg }), 20);

  const r3 = ws.addRow([period]);
  centerMergedRow(r3, fontStyle({ italic: true, size: 9, color: C.subtitleText }), 18);

  addBlankRow(ws, 8);
}

function addSectionBar(ws: ExcelJS.Worksheet, label: string, cols: number) {
  const row = ws.addRow([label]);
  row.height = 18;
  ws.mergeCells(row.number, 1, row.number, cols);
  const cell = row.getCell(1);
  cell.fill = solidFill(C.sectionBg);
  cell.font = fontStyle({ bold: true, color: C.headerFg });
  cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
}

function addColHeaders(ws: ExcelJS.Worksheet, labels: string[]) {
  const row = ws.addRow(labels);
  row.height = 22;
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    const label = String(labels[colNumber - 1] ?? '');
    const isMoney = /₹|amount|debit|credit|tax|balance|total/i.test(label);
    cell.fill = solidFill(C.headerBg);
    cell.font = fontStyle({ bold: true, color: C.headerFg });
    cell.alignment = { horizontal: isMoney ? 'right' : 'left', vertical: 'middle', wrapText: true };
  });
}

function moneyFmt(cell: ExcelJS.Cell, val: unknown) {
  cell.value = Number.isFinite(Number(val)) ? Number(val) : 0;
  cell.numFmt = '???#,##0.00;[Red]-???#,##0.00';
  cell.alignment = { horizontal: 'right', vertical: 'middle' };
}

function addDataRow(
  ws: ExcelJS.Worksheet,
  cols: unknown[],
  moneyCols: number[],  // 1-based
  style?: { bold?: boolean; bgHex?: string; fgHex?: string; size?: number },
) {
  const row = ws.addRow(cols);
  row.height = 18;
  moneyCols.forEach((c) => moneyFmt(row.getCell(c), row.getCell(c).value));
  if (style) {
    row.eachCell({ includeEmpty: false }, (cell, cn) => {
      if (style.bgHex) cell.fill = solidFill(style.bgHex);
      cell.font = fontStyle({ bold: style.bold, size: style.size, color: style.fgHex });
      if (!moneyCols.includes(cn)) {
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      }
    });
  }
  return row;
}

function addNetRow(ws: ExcelJS.Worksheet, label: string, value: unknown, cols: number, moneyCol: number) {
  const row = ws.addRow([label, ...Array(cols - 1).fill(null)]);
  row.height = 22;
  for (let c = 1; c <= cols; c++) {
    const cell = row.getCell(c);
    cell.fill = solidFill(C.netResultBg);
    cell.font = fontStyle({ bold: true, size: 11, color: C.netResultFg });
    cell.alignment = { horizontal: c === moneyCol ? 'right' : 'left', vertical: 'middle' };
  }
  moneyFmt(row.getCell(moneyCol), value);
  row.getCell(moneyCol).font = fontStyle({ bold: true, size: 12, color: C.netResultFg });
}

function addFooter(ws: ExcelJS.Worksheet) {
  addBlankRow(ws, 8);
  const row = ws.addRow(['Generated at (UTC):', new Date().toISOString()]);
  row.eachCell((c) => { c.font = fontStyle({ size: 8, color: C.subtitleText }); });
}

// ---------------------------------------------------------------------------
// Sheet builders & typed payloads
// ---------------------------------------------------------------------------

type ExportFilters = Record<string, unknown>;

interface ReportAccountLine {
  code?: string;
  name?: string;
  account_type?: string;
  amount?: number | string;
  debit?: number | string;
  credit?: number | string;
}

interface PnlExportData {
  period?: { startDate?: string; endDate?: string };
  income?: { accounts?: ReportAccountLine[]; total_income?: number | string };
  expenses?: { accounts?: ReportAccountLine[]; total_expense?: number | string };
  net_profit?: number | string;
}

interface BalanceSheetExportData {
  as_of_date?: string;
  is_balanced?: boolean;
  assets?: { accounts?: ReportAccountLine[]; total_assets?: number | string };
  liabilities?: { accounts?: ReportAccountLine[] };
  equity?: { accounts?: ReportAccountLine[]; current_year_earnings?: number | string };
  total_liabilities_and_equity?: number | string;
}

interface CashFlowExportData {
  operating_activities?: { net_cash_from_operations?: number | string };
  investing_activities?: { net_cash_from_investing?: number | string };
  financing_activities?: { net_cash_from_financing?: number | string };
  unclassified_activities?: {
    net_cash_from_unclassified?: number | string;
    movements?: Array<{
      journal_entry_id?: string;
      date?: string;
      source_type?: string;
      description?: string | null;
      amount?: number | string;
    }>;
  };
  opening_cash_balance?: number | string;
  closing_cash_balance?: number | string;
  net_change_in_cash?: number | string;
  reconciliation_difference?: number | string;
  is_reconciled?: boolean;
}

interface TrialBalanceExportData {
  as_of_date?: string;
  is_balanced?: boolean;
  total_debit?: number | string;
  total_credit?: number | string;
  accounts?: ReportAccountLine[];
}

interface CustomerLedgerRowData {
  date?: unknown;
  type?: unknown;
  ref_number?: unknown;
  description?: unknown;
  debit?: unknown;
  credit?: unknown;
  running_balance?: unknown;
  status?: unknown;
}

interface CustomerLedgerExportData {
  customer?: { name?: unknown };
  ledger?: CustomerLedgerRowData[];
  summary?: {
    opening_balance?: unknown;
    total_invoiced?: unknown;
    total_paid?: unknown;
    unallocated_advances?: unknown;
    outstanding_balance?: unknown;
  };
}

interface AgeingExportData {
  current?: unknown;
  days1_30?: unknown;
  days31_60?: unknown;
  days61_90?: unknown;
  above90?: unknown;
  [key: string]: unknown;
}

interface ExpenseExportRow {
  expense_number?: unknown;
  expense_date?: unknown;
  category?: { name?: unknown };
  vendor?: { name?: unknown };
  description?: unknown;
  taxable_amount?: unknown;
  cgst_amount?: unknown;
  sgst_amount?: unknown;
  igst_amount?: unknown;
  total_amount?: unknown;
  payment_mode?: unknown;
  status?: unknown;
}

interface GstInvoiceExportRow {
  invoice_number?: unknown;
  invoice_date?: unknown;
  customer_name?: unknown;
  customer_gstin?: unknown;
  taxable_value?: unknown;
  cgst?: unknown;
  sgst?: unknown;
  igst?: unknown;
  total_value?: unknown;
}

interface GstTaxSummarySection {
  taxable_value?: unknown;
  cgst?: unknown;
  sgst?: unknown;
  igst?: unknown;
  total_output_tax?: unknown;
  total_itc?: unknown;
  cgst_payable?: unknown;
  sgst_payable?: unknown;
  igst_payable?: unknown;
  total_net_payable?: unknown;
}

interface GstExportData {
  gstr1?: {
    b2b_invoices?: GstInvoiceExportRow[];
    b2c_invoices?: GstInvoiceExportRow[];
    credit_notes?: Array<{
      credit_note_number?: unknown;
      credit_note_date?: unknown;
      taxable_value?: unknown;
      cgst?: unknown;
      sgst?: unknown;
      igst?: unknown;
      cess?: unknown;
      total_value?: unknown;
    }>;
  };
  gstr3b?: {
    output_tax?: GstTaxSummarySection;
    eligible_itc?: GstTaxSummarySection;
    net_tax_position?: GstTaxSummarySection;
  };
}

interface CashBankBookExportData {
  account?: { account_name?: unknown; account_type?: unknown };
  opening_balance?: unknown;
  closing_balance?: unknown;
  transactions?: Array<{
    transaction_date?: unknown;
    transaction_type?: unknown;
    reference_type?: unknown;
    reference_id?: unknown;
    description?: unknown;
    amount?: unknown;
    running_balance?: unknown;
  }>;
}

interface SalesRegisterRow {
  invoice_number?: unknown;
  invoice_date?: unknown;
  customer?: { name?: unknown; gstin?: unknown };
  status?: unknown;
  taxable_amount?: unknown;
  cgst_amount?: unknown;
  sgst_amount?: unknown;
  igst_amount?: unknown;
  total_amount?: unknown;
  balance_due?: unknown;
}

interface PurchaseRegisterRow {
  bill_number?: unknown;
  vendor_bill_number?: unknown;
  bill_date?: unknown;
  vendor?: { name?: unknown; gstin?: unknown };
  status?: unknown;
  taxable_amount?: unknown;
  cgst_amount?: unknown;
  sgst_amount?: unknown;
  igst_amount?: unknown;
  total_amount?: unknown;
  balance_due?: unknown;
}

function buildPnl(wb: ExcelJS.Workbook, pnl: PnlExportData, startDate: string, endDate: string) {
  const ws = wb.addWorksheet('Profit & Loss');
  ws.columns = [{ width: 12 }, { width: 52 }, { width: 22 }];

  const sd = pnl.period?.startDate ?? startDate;
  const ed = pnl.period?.endDate ?? endDate;
  const period = sd && ed
    ? `For the period: ${sd} to ${ed}  |  Amounts in INR (₹)`
    : 'All available dates  |  Amounts in INR (₹)';

  addTitle(ws, 'Durozen Technologies Pvt. Ltd.', 'Statement of Profit and Loss', period, 3);

  // Income
  addSectionBar(ws, 'REVENUE / OPERATING INCOME', 3);
  addColHeaders(ws, ['Code', 'Account Name', 'Amount (₹)']);
  for (const acc of pnl.income?.accounts ?? []) {
    addDataRow(ws, [acc.code ?? '', acc.name ?? '', acc.amount], [3]);
  }
  addDataRow(ws, ['', 'Total Income  (A)', pnl.income?.total_income], [3], {
    bold: true, bgHex: C.accentGreen, fgHex: C.accentGreenFg,
  });

  addBlankRow(ws);

  // Expenses
  addSectionBar(ws, 'OPERATING EXPENSES', 3);
  addColHeaders(ws, ['Code', 'Account Name', 'Amount (₹)']);
  for (const acc of pnl.expenses?.accounts ?? []) {
    addDataRow(ws, [acc.code ?? '', acc.name ?? '', acc.amount], [3]);
  }
  addDataRow(ws, ['', 'Total Expenses  (B)', pnl.expenses?.total_expense], [3], {
    bold: true, bgHex: C.accentRed, fgHex: C.accentRedFg,
  });

  addBlankRow(ws);

  addNetRow(ws, 'Net Profit / (Loss) for the Period  (A − B)', pnl.net_profit, 3, 3);
  ws.getColumn(3).alignment = { horizontal: 'right', vertical: 'middle' };
  addFooter(ws);
}

function buildBalanceSheet(wb: ExcelJS.Workbook, bs: BalanceSheetExportData) {
  const ws = wb.addWorksheet('Balance Sheet');
  ws.columns = [{ width: 12 }, { width: 52 }, { width: 22 }];

  const period = bs.as_of_date
    ? `As of ${bs.as_of_date}  |  Double-entry reconciled  |  Amounts in INR (₹)`
    : 'As of latest available date  |  Amounts in INR (₹)';

  addTitle(ws, 'Durozen Technologies Pvt. Ltd.', 'Balance Sheet', period, 3);

  // Assets
  addSectionBar(ws, 'I. ASSETS', 3);
  addColHeaders(ws, ['Code', 'Account Name', 'Amount (₹)']);
  for (const acc of bs.assets?.accounts ?? []) {
    addDataRow(ws, [acc.code ?? '', acc.name ?? '', acc.amount], [3]);
  }
  addDataRow(ws, ['', 'Total Assets', bs.assets?.total_assets], [3], {
    bold: true, bgHex: C.accentGreen, fgHex: C.accentGreenFg,
  });

  addBlankRow(ws);

  // Liabilities
  addSectionBar(ws, 'II. LIABILITIES', 3);
  addColHeaders(ws, ['Code', 'Account Name', 'Amount (₹)']);
  for (const acc of bs.liabilities?.accounts ?? []) {
    addDataRow(ws, [acc.code ?? '', acc.name ?? '', acc.amount], [3]);
  }

  addBlankRow(ws);

  // Equity
  addSectionBar(ws, 'III. EQUITY', 3);
  addColHeaders(ws, ['Code', 'Account Name', 'Amount (₹)']);
  for (const acc of bs.equity?.accounts ?? []) {
    addDataRow(ws, [acc.code ?? '', acc.name ?? '', acc.amount], [3]);
  }
  addDataRow(ws, ['', 'Current Year Earnings (P&L)', bs.equity?.current_year_earnings], [3], {
    bold: true, bgHex: C.neutralBg, fgHex: C.sectionBg,
  });

  addBlankRow(ws);

  addNetRow(ws, 'Total Liabilities & Equity', bs.total_liabilities_and_equity, 3, 3);

  addBlankRow(ws, 8);

  // Accounting equation
  const isBalanced = bs.is_balanced === true;
  const banner = ws.addRow([
    isBalanced
      ? '✔  Accounting Equation Verified: Assets = Liabilities + Equity'
      : '✘  Warning: Balance Sheet is NOT balanced',
  ]);
  ws.mergeCells(banner.number, 1, banner.number, 3);
  banner.height = 18;
  banner.getCell(1).font = fontStyle({
    bold: true,
    size: 10,
    color: isBalanced ? C.accentGreenFg : C.accentRedFg,
  });

  ws.getColumn(3).alignment = { horizontal: 'right', vertical: 'middle' };
  addFooter(ws);
}

function buildCashFlow(wb: ExcelJS.Workbook, cf: CashFlowExportData, startDate: string, endDate: string) {
  const ws = wb.addWorksheet('Cash Flow');
  ws.columns = [{ width: 65 }, { width: 22 }];

  const period = startDate && endDate
    ? `For the period: ${startDate} to ${endDate}  |  Amounts in INR (₹)`
    : 'All available dates  |  Amounts in INR (₹)';

  addTitle(ws, 'Durozen Technologies Pvt. Ltd.', 'Cash Flow Statement', period, 2);

  const addCfSection = (sectionLabel: string, lineLabel: string, value: unknown) => {
    addSectionBar(ws, sectionLabel, 2);
    addDataRow(ws, [lineLabel, value], [2], {
      bold: true, bgHex: C.neutralBg, fgHex: C.sectionBg,
    });
    addBlankRow(ws);
  };

  addCfSection('OPERATING ACTIVITIES', 'Net Cash from Operating Activities', cf.operating_activities?.net_cash_from_operations);
  addCfSection('INVESTING ACTIVITIES', 'Net Cash from Investing Activities', cf.investing_activities?.net_cash_from_investing);
  addCfSection('FINANCING ACTIVITIES', 'Net Cash from Financing Activities', cf.financing_activities?.net_cash_from_financing);
  addCfSection('UNCLASSIFIED MOVEMENTS', 'Net Cash from Unclassified Movements', cf.unclassified_activities?.net_cash_from_unclassified);
  addNetRow(ws, 'Net Change in Cash & Cash Equivalents', cf.net_change_in_cash, 2, 2);
  addDataRow(ws, ['Opening Cash & Cash Equivalents', cf.opening_cash_balance], [2]);
  addDataRow(ws, ['Closing Cash & Cash Equivalents', cf.closing_cash_balance], [2]);
  addDataRow(ws, ['Reconciliation Difference', cf.reconciliation_difference], [2], {
    bold: true,
    bgHex: cf.is_reconciled ? C.accentGreen : C.accentRed,
    fgHex: cf.is_reconciled ? C.accentGreenFg : C.accentRedFg,
  });
  if (cf.unclassified_activities?.movements?.length) {
    addBlankRow(ws);
    addSectionBar(ws, 'UNCLASSIFIED CASH MOVEMENTS', 4);
    addColHeaders(ws, ['Date', 'Source Type', 'Description', 'Cash Movement (₹)']);
    for (const movement of cf.unclassified_activities.movements) {
      addDataRow(
        ws,
        [
          asDateText(movement.date),
          asText(movement.source_type),
          asText(movement.description || movement.journal_entry_id),
          num(movement.amount),
        ],
        [4],
      );
    }
  }
  ws.getColumn(2).alignment = { horizontal: 'right', vertical: 'middle' };
  addFooter(ws);
}

const asText = (v: unknown) => (v == null ? '' : String(v));
const asDateText = (v: unknown) => {
  const s = asText(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
};
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function buildSimpleTable(
  wb: ExcelJS.Workbook,
  sheetName: string,
  title: string,
  period: string,
  headers: string[],
  widths: number[],
  rows: unknown[][],
  moneyCols: number[],
  totalsRow?: unknown[],
) {
  const ws = wb.addWorksheet(sheetName);
  ws.columns = widths.map((w) => ({ width: w }));
  addTitle(ws, 'Durozen Technologies Pvt. Ltd.', title, period, headers.length);
  addColHeaders(ws, headers);
  for (const row of rows) addDataRow(ws, row, moneyCols);
  if (totalsRow) addDataRow(ws, totalsRow, moneyCols, { bold: true, bgHex: C.neutralBg, fgHex: C.sectionBg });
  addFooter(ws);
}

function buildTrialBalance(wb: ExcelJS.Workbook, data: TrialBalanceExportData, filters: ExportFilters) {
  const period = filters.asOfDate ? `As of ${filters.asOfDate}  |  Amounts in INR (₹)` : `As of ${data.as_of_date || 'latest'}  |  Amounts in INR (₹)`;
  const rows = (data.accounts || []).map((a) => [a.code, a.name, a.account_type, num(a.debit), num(a.credit)]);
  buildSimpleTable(wb, 'Trial Balance', 'Trial Balance', period, ['Code', 'Account Name', 'Type', 'Debit (₹)', 'Credit (₹)'], [12, 40, 18, 18, 18], rows, [4, 5], ['TOTAL', '', '', num(data.total_debit), num(data.total_credit)]);
  const ws = wb.getWorksheet('Trial Balance');
  if (ws) {
    const r = ws.addRow([`Balanced: ${data.is_balanced ? 'Yes' : 'No'}`]);
    ws.mergeCells(r.number, 1, r.number, 5);
  }
}

function buildCustomerLedger(wb: ExcelJS.Workbook, data: CustomerLedgerExportData, filters: ExportFilters) {
  const customer = data.customer || {};
  const period = filters.startDate || filters.endDate ? `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}  |  Amounts in INR (₹)` : 'All available dates  |  Amounts in INR (₹)';
  const rows = (data.ledger || []).map((r) => [asDateText(r.date), asText(r.type), asText(r.ref_number), asText(r.description), num(r.debit), num(r.credit), num(r.running_balance), asText(r.status)]);
  buildSimpleTable(wb, 'Customer Ledger', `Customer Ledger - ${asText(customer.name)}`, period, ['Date', 'Type', 'Reference', 'Description', 'Debit (₹)', 'Credit (₹)', 'Running Balance (₹)', 'Status'], [14, 12, 18, 36, 16, 16, 18, 14], rows, [5, 6, 7]);
  const ws = wb.getWorksheet('Customer Ledger');
  if (ws) {
    addBlankRow(ws, 6);
    addSectionBar(ws, 'SUMMARY', 8);
    addDataRow(ws, ['Opening Balance', num(data.summary?.opening_balance), '', '', '', '', '', ''], [2]);
    addDataRow(ws, ['Total Invoiced', num(data.summary?.total_invoiced), '', '', '', '', '', ''], [2]);
    addDataRow(ws, ['Total Paid', num(data.summary?.total_paid), '', '', '', '', '', ''], [2]);
    addDataRow(ws, ['Unallocated Advances', num(data.summary?.unallocated_advances), '', '', '', '', '', ''], [2]);
    addDataRow(ws, ['Outstanding Balance', num(data.summary?.outstanding_balance), '', '', '', '', '', ''], [2], { bold: true, bgHex: C.neutralBg, fgHex: C.sectionBg });
  }
}

function buildAgeing(
  wb: ExcelJS.Workbook,
  data: AgeingExportData,
  title: string,
  totalKey: string,
  asOfDate?: string,
) {
  const rows = [
    ['Current', num(data.current)],
    ['1-30 Days', num(data.days1_30)],
    ['31-60 Days', num(data.days31_60)],
    ['61-90 Days', num(data.days61_90)],
    ['Above 90 Days', num(data.above90)],
  ];
  buildSimpleTable(wb, title.slice(0, 31), title, `As of ${asOfDate || asText(data.as_of_date) || 'today'}  |  Amounts in INR (₹)`, ['Bucket', 'Amount (₹)'], [30, 22], rows, [2], ['Total', num(data[totalKey])]);
}

function buildVendorLedger(wb: ExcelJS.Workbook, data: VendorLedgerExportData, filters: ExportFilters) {
  const period = filters.startDate || filters.endDate
    ? `For ${asText(filters.startDate) || 'Not specified'} to ${asText(filters.endDate) || 'Not specified'}  |  Amounts in INR (₹)`
    : 'All available dates  |  Amounts in INR (₹)';
  const rows = (data.ledger || []).map((r) => [
    asDateText(r.date),
    asText(r.type),
    asText(r.ref_number),
    asText(r.description),
    num(r.debit),
    num(r.credit),
    num(r.running_balance),
    asText(r.status),
  ]);
  buildSimpleTable(
    wb,
    'Vendor Ledger',
    `Vendor Ledger - ${asText(data.vendor?.name)}`,
    period,
    ['Date', 'Type', 'Reference', 'Description', 'Debit (₹)', 'Credit (₹)', 'Running Balance (₹)', 'Status'],
    [14, 14, 18, 36, 16, 16, 18, 14],
    rows,
    [5, 6, 7],
  );
  const ws = wb.getWorksheet('Vendor Ledger');
  if (ws) {
    addBlankRow(ws, 6);
    addSectionBar(ws, 'SUMMARY', 8);
    addDataRow(ws, ['Opening Balance', num(data.summary?.opening_balance), '', '', '', '', '', ''], [2]);
    addDataRow(ws, ['Total Billed', num(data.summary?.total_invoiced), '', '', '', '', '', ''], [2]);
    addDataRow(ws, ['Total Paid', num(data.summary?.total_paid), '', '', '', '', '', ''], [2]);
    addDataRow(ws, ['Closing Balance', num(data.summary?.outstanding_balance), '', '', '', '', '', ''], [2], { bold: true, bgHex: C.neutralBg, fgHex: C.sectionBg });
  }
}

function buildPayrollReport(wb: ExcelJS.Workbook, data: PayrollExportData, filters: ExportFilters) {
  const period = filters.startDate || filters.endDate
    ? `For ${asText(filters.startDate) || 'Not specified'} to ${asText(filters.endDate) || 'Not specified'}  |  Amounts in INR (₹)`
    : 'All available payroll periods  |  Amounts in INR (₹)';
  const rows = (data.rows || []).map((r) => [
    `${asText(r.payroll_year)}-${String(num(r.payroll_month)).padStart(2, '0')}`,
    asText(r.employee?.employee_code),
    asText(r.employee?.name),
    asText(r.run_status),
    asText(r.payment_status),
    num(r.gross_earnings),
    num(r.total_deductions),
    num(r.net_pay),
    num(r.paid_amount),
    num(r.remaining_amount),
  ]);
  buildSimpleTable(
    wb,
    'Payroll Report',
    'Payroll Report',
    period,
    ['Payroll Period', 'Employee Code', 'Employee', 'Run Status', 'Payment Status', 'Gross (₹)', 'Deductions (₹)', 'Net Pay (₹)', 'Paid (₹)', 'Remaining (₹)'],
    [16, 16, 24, 16, 18, 16, 16, 16, 16, 16],
    rows,
    [6, 7, 8, 9, 10],
  );
  const ws = wb.getWorksheet('Payroll Report');
  if (ws) {
    addBlankRow(ws);
    addSectionBar(ws, 'POSTED / UNPOSTED SUMMARY', 2);
    addDataRow(ws, ['Posted Gross', num(data.summary?.posted_gross)], [2]);
    addDataRow(ws, ['Posted Deductions', num(data.summary?.posted_deductions)], [2]);
    addDataRow(ws, ['Posted Net Pay', num(data.summary?.posted_net_pay)], [2]);
    addDataRow(ws, ['Posted Paid', num(data.summary?.posted_paid)], [2]);
    addDataRow(ws, ['Posted Remaining', num(data.summary?.posted_remaining)], [2]);
    addDataRow(ws, ['Unposted Gross', num(data.summary?.unposted_gross)], [2]);
    addDataRow(ws, ['Reversed Gross (excluded)', num(data.summary?.reversed_gross)], [2]);
    addDataRow(ws, ['Posted Payroll Journal Debits', num(data.accounting_reconciliation?.payroll_journal_debits)], [2]);
    addDataRow(ws, ['Reconciliation Difference', num(data.accounting_reconciliation?.difference)], [2], {
      bold: true,
      bgHex: data.accounting_reconciliation?.is_reconciled ? C.accentGreen : C.accentRed,
      fgHex: data.accounting_reconciliation?.is_reconciled ? C.accentGreenFg : C.accentRedFg,
    });
  }
}

function buildExpenseReport(wb: ExcelJS.Workbook, data: { rows?: ExpenseExportRow[] }, filters: ExportFilters) {
  const period = filters.startDate || filters.endDate ? `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}  |  Amounts in INR (₹)` : 'All available dates  |  Amounts in INR (₹)';
  const rows = (data.rows || []).map((r) => [asText(r.expense_number), asDateText(r.expense_date), asText(r.category?.name), asText(r.vendor?.name), asText(r.description), num(r.taxable_amount), num(r.cgst_amount), num(r.sgst_amount), num(r.igst_amount), num(r.total_amount), asText(r.payment_mode), asText(r.status)]);
  const totals = [
    'TOTAL', '', '', '', '',
    rows.reduce((s: number, r: unknown[]) => s + num(r[5]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[6]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[7]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[8]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[9]), 0),
    '', '',
  ];
  buildSimpleTable(wb, 'Expense Report', 'Expense Report', period, ['Expense No', 'Date', 'Category', 'Vendor', 'Description', 'Taxable (₹)', 'CGST (₹)', 'SGST (₹)', 'IGST (₹)', 'Total (₹)', 'Mode', 'Status'], [16, 14, 18, 18, 30, 14, 12, 12, 12, 14, 12, 12], rows, [6, 7, 8, 9, 10], totals);
}

function buildGstReport(wb: ExcelJS.Workbook, data: GstExportData, filters: ExportFilters) {
  const period = filters.startDate || filters.endDate ? `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}  |  Amounts in INR (₹)` : 'All available dates  |  Amounts in INR (₹)';
  const g1 = data.gstr1 || {};
  const g3 = data.gstr3b || {};
  const invRows = [...(g1.b2b_invoices || []).map((i) => ['B2B', ...invoiceGstRow(i)]), ...(g1.b2c_invoices || []).map((i) => ['B2C', ...invoiceGstRow(i)])];
  buildSimpleTable(wb, 'GST Report', 'GST Report (GSTR-1 / GSTR-3B)', period, ['Type', 'Invoice No', 'Date', 'Customer', 'GSTIN', 'Taxable (₹)', 'CGST (₹)', 'SGST (₹)', 'IGST (₹)', 'Total (₹)'], [8, 18, 14, 22, 18, 14, 12, 12, 12, 14], invRows, [6, 7, 8, 9, 10]);
  const ws = wb.getWorksheet('GST Report');
  if (ws) {
    addBlankRow(ws);
    addSectionBar(ws, 'GSTR-1 CREDIT NOTES', 10);
    addColHeaders(ws, ['Credit Note No', 'Date', 'Taxable (₹)', 'CGST (₹)', 'SGST (₹)', 'IGST (₹)', 'Cess (₹)', 'Total (₹)', '', '']);
    for (const note of g1.credit_notes || []) {
      addDataRow(ws, [
        asText(note.credit_note_number),
        asDateText(note.credit_note_date),
        num(note.taxable_value),
        num(note.cgst),
        num(note.sgst),
        num(note.igst),
        num(note.cess),
        num(note.total_value),
        '',
        '',
      ], [3, 4, 5, 6, 7, 8]);
    }
    addBlankRow(ws);
    addSectionBar(ws, 'GSTR-3B SUMMARY', 10);
    addColHeaders(ws, ['Section', 'Taxable (₹)', 'CGST (₹)', 'SGST (₹)', 'IGST (₹)', 'Total (₹)', '', '', '', '']);
    addDataRow(ws, ['Output Tax', num(g3.output_tax?.taxable_value), num(g3.output_tax?.cgst), num(g3.output_tax?.sgst), num(g3.output_tax?.igst), num(g3.output_tax?.total_output_tax), '', '', '', ''], [2,3,4,5,6]);
    addDataRow(ws, ['Eligible ITC', num(g3.eligible_itc?.taxable_value), num(g3.eligible_itc?.cgst), num(g3.eligible_itc?.sgst), num(g3.eligible_itc?.igst), num(g3.eligible_itc?.total_itc), '', '', '', ''], [2,3,4,5,6]);
    addDataRow(ws, ['Net Payable', '', num(g3.net_tax_position?.cgst_payable), num(g3.net_tax_position?.sgst_payable), num(g3.net_tax_position?.igst_payable), num(g3.net_tax_position?.total_net_payable), '', '', '', ''], [3,4,5,6], { bold: true, bgHex: C.neutralBg, fgHex: C.sectionBg });
  }
}

function invoiceGstRow(i: GstInvoiceExportRow) {
  return [asText(i.invoice_number), asDateText(i.invoice_date), asText(i.customer_name), asText(i.customer_gstin), num(i.taxable_value), num(i.cgst), num(i.sgst), num(i.igst), num(i.total_value)];
}

function buildCashBankBook(wb: ExcelJS.Workbook, data: CashBankBookExportData, filters: ExportFilters, title: string) {
  const account = data.account || {};
  const period = filters.startDate || filters.endDate ? `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}  |  Amounts in INR (₹)` : 'All available dates  |  Amounts in INR (₹)';
  const rows = (data.transactions || []).map((t) => [asDateText(t.transaction_date), asText(t.transaction_type), asText(t.reference_type), asText(t.reference_id), asText(t.description), num(t.amount), num(t.running_balance)]);
  buildSimpleTable(wb, title.slice(0, 31), `${title} - ${asText(account.account_name)}`, period, ['Date', 'Type', 'Reference Type', 'Reference ID', 'Description', 'Amount (₹)', 'Running Balance (₹)'], [14, 16, 16, 20, 34, 16, 18], rows, [6, 7]);
  const ws = wb.getWorksheet(title.slice(0, 31));
  if (ws) {
    addBlankRow(ws, 7);
    addSectionBar(ws, 'SUMMARY', 2);
    addDataRow(ws, ['Account Type', asText(account.account_type), '', '', '', '', ''], []);
    addDataRow(ws, ['Opening Balance', num(data.opening_balance), '', '', '', '', ''], [2]);
    addDataRow(ws, ['Closing Balance', num(data.closing_balance), '', '', '', '', ''], [2], { bold: true, bgHex: C.neutralBg, fgHex: C.sectionBg });
  }
}

function buildSalesRegister(wb: ExcelJS.Workbook, data: { rows?: SalesRegisterRow[] }, filters: ExportFilters) {
  const period = filters.startDate || filters.endDate ? `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}  |  Amounts in INR (₹)` : 'All available dates  |  Amounts in INR (₹)';
  const rows = (data.rows || []).map((r) => [asText(r.invoice_number), asDateText(r.invoice_date), asText(r.customer?.name), asText(r.customer?.gstin), asText(r.status), num(r.taxable_amount), num(r.cgst_amount), num(r.sgst_amount), num(r.igst_amount), num(r.total_amount), num(r.balance_due)]);
  const totals = [
    'TOTAL', '', '', '', '',
    rows.reduce((s: number, r: unknown[]) => s + num(r[5]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[6]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[7]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[8]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[9]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[10]), 0),
  ];
  buildSimpleTable(wb, 'Sales Register', 'Sales Register', period, ['Invoice No', 'Date', 'Customer', 'GSTIN', 'Status', 'Taxable (₹)', 'CGST (₹)', 'SGST (₹)', 'IGST (₹)', 'Total (₹)', 'Balance (₹)'], [18, 14, 22, 18, 14, 14, 12, 12, 12, 14, 14], rows, [6,7,8,9,10,11], totals);
}

function buildPurchaseRegister(wb: ExcelJS.Workbook, data: { rows?: PurchaseRegisterRow[] }, filters: ExportFilters) {
  const period = filters.startDate || filters.endDate ? `For ${filters.startDate || 'Not specified'} to ${filters.endDate || 'Not specified'}  |  Amounts in INR (₹)` : 'All available dates  |  Amounts in INR (₹)';
  const rows = (data.rows || []).map((r) => [asText(r.bill_number), asText(r.vendor_bill_number), asDateText(r.bill_date), asText(r.vendor?.name), asText(r.vendor?.gstin), asText(r.status), num(r.taxable_amount), num(r.cgst_amount), num(r.sgst_amount), num(r.igst_amount), num(r.total_amount), num(r.balance_due)]);
  const totals = [
    'TOTAL', '', '', '', '', '',
    rows.reduce((s: number, r: unknown[]) => s + num(r[6]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[7]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[8]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[9]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[10]), 0),
    rows.reduce((s: number, r: unknown[]) => s + num(r[11]), 0),
  ];
  buildSimpleTable(wb, 'Purchase Register', 'Purchase Register', period, ['Bill No', 'Vendor Bill No', 'Date', 'Vendor', 'GSTIN', 'Status', 'Taxable (₹)', 'CGST (₹)', 'SGST (₹)', 'IGST (₹)', 'Total (₹)', 'Balance (₹)'], [18, 18, 14, 22, 18, 14, 14, 12, 12, 12, 14, 14], rows, [7,8,9,10,11,12], totals);
}

// ---------------------------------------------------------------------------
// Safe filename helper
// ---------------------------------------------------------------------------
function safe(s: string) {
  return s.replace(/[/\\?%*:|"<>]/g, '-').replace(/\s+/g, '_');
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest) {
  let body: { report: string; data: Record<string, unknown>; filters: ExportFilters };

  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const { report, data, filters = {} } = body;
  if (!data || typeof data !== 'object') {
    return NextResponse.json({ error: 'No report data provided.' }, { status: 400 });
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Durozen Technologies – Accounts Software';
  wb.created = new Date();
  wb.modified = new Date();

  const today = new Date().toISOString().slice(0, 10);
  let periodSlug = 'report';
  const nameMap: Record<string, string> = {
    PNL: 'Profit-and-Loss',
    BALANCE_SHEET: 'Balance-Sheet',
    CASH_FLOW: 'Cash-Flow',
    TRIAL_BALANCE: 'Trial-Balance',
    CUSTOMER_LEDGER: 'Customer-Ledger',
    VENDOR_LEDGER: 'Vendor-Ledger',
    RECEIVABLES_AGEING: 'Receivables-Ageing',
    PAYABLES_AGEING: 'Payables-Ageing',
    PAYROLL_REPORT: 'Payroll-Report',
    EXPENSE_REPORT: 'Expense-Report',
    GST_REPORT: 'GST-Report',
    CASH_BOOK: 'Cash-Book',
    BANK_BOOK: 'Bank-Book',
    SALES_REGISTER: 'Sales-Register',
    PURCHASE_REGISTER: 'Purchase-Register',
  };

  if (report === 'PNL') {
    const pnl = data as PnlExportData;
    buildPnl(wb, pnl, asText(filters.startDate), asText(filters.endDate));
    const sd = pnl.period?.startDate ?? asText(filters.startDate);
    const ed = pnl.period?.endDate ?? asText(filters.endDate);
    periodSlug = sd && ed ? `${sd}_to_${ed}` : 'all-dates';
  } else if (report === 'BALANCE_SHEET') {
    const bs = data as BalanceSheetExportData;
    buildBalanceSheet(wb, bs);
    periodSlug = bs.as_of_date ?? (asText(filters.asOfDate) || 'latest');
  } else if (report === 'CASH_FLOW') {
    buildCashFlow(wb, data as CashFlowExportData, asText(filters.startDate), asText(filters.endDate));
    periodSlug = filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : 'all-dates';
  } else if (report === 'TRIAL_BALANCE') {
    const tb = data as TrialBalanceExportData;
    buildTrialBalance(wb, tb, filters);
    periodSlug = asText(filters.asOfDate || tb.as_of_date || 'latest');
  } else if (report === 'CUSTOMER_LEDGER') {
    buildCustomerLedger(wb, data as CustomerLedgerExportData, filters);
    periodSlug = asText(filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : today);
  } else if (report === 'VENDOR_LEDGER') {
    buildVendorLedger(wb, data as VendorLedgerExportData, filters);
    periodSlug = asText(filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : today);
  } else if (report === 'RECEIVABLES_AGEING') {
    buildAgeing(wb, data as AgeingExportData, 'Receivables Ageing', 'total_outstanding', asText(filters.asOfDate));
    periodSlug = asText(filters.asOfDate || today);
  } else if (report === 'PAYABLES_AGEING') {
    buildAgeing(wb, data as AgeingExportData, 'Payables Ageing', 'total_payable', asText(filters.asOfDate));
    periodSlug = asText(filters.asOfDate || today);
  } else if (report === 'PAYROLL_REPORT') {
    buildPayrollReport(wb, data as PayrollExportData, filters);
    periodSlug = filters.startDate && filters.endDate
      ? `${filters.startDate}_to_${filters.endDate}`
      : today;
  } else if (report === 'EXPENSE_REPORT') {
    buildExpenseReport(wb, data as { rows?: ExpenseExportRow[] }, filters);
    periodSlug = filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : 'all-dates';
  } else if (report === 'GST_REPORT') {
    buildGstReport(wb, data as GstExportData, filters);
    periodSlug = filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : 'all-dates';
  } else if (report === 'CASH_BOOK') {
    buildCashBankBook(wb, data as CashBankBookExportData, filters, 'Cash Book');
    periodSlug = filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : today;
  } else if (report === 'BANK_BOOK') {
    buildCashBankBook(wb, data as CashBankBookExportData, filters, 'Bank Book');
    periodSlug = filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : today;
  } else if (report === 'SALES_REGISTER') {
    buildSalesRegister(wb, data as { rows?: SalesRegisterRow[] }, filters);
    periodSlug = filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : 'all-dates';
  } else if (report === 'PURCHASE_REGISTER') {
    buildPurchaseRegister(wb, data as { rows?: PurchaseRegisterRow[] }, filters);
    periodSlug = filters.startDate && filters.endDate ? `${filters.startDate}_to_${filters.endDate}` : 'all-dates';
  } else {
    return NextResponse.json({ error: 'Unknown report type.' }, { status: 400 });
  }

  const filename = safe(`${nameMap[report] || 'Report'}_${periodSlug}_${today}.xlsx`);
  const buffer = await wb.xlsx.writeBuffer();

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(buffer.byteLength),
    },
  });
}
