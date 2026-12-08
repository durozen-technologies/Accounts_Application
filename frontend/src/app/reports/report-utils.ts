export interface CustomerLedgerEntry {
  date?: string | Date;
  type?: string;
  debit?: number | string;
  credit?: number | string;
  running_balance?: number | string;
}

export interface CustomerLedgerData {
  summary?: {
    opening_balance?: number | string;
    total_invoiced?: number | string;
    total_paid?: number | string;
    unallocated_advances?: number | string;
    outstanding_balance?: number | string;
  };
  ledger?: CustomerLedgerEntry[];
}

const amount = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const dateOnly = (value: unknown) => {
  if (value == null) return '';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toISOString().slice(0, 10);
};

const round = (value: number) => Number(value.toFixed(2));

export function filterCustomerLedger(
  data: CustomerLedgerData,
  startDate?: string,
  endDate?: string,
) {
  const ledger = Array.isArray(data.ledger) ? data.ledger : [];
  const openingAmount = amount(data.summary?.opening_balance);
  const beforePeriod = startDate
    ? ledger.filter((entry) => dateOnly(entry.date) < startDate)
    : [];
  const openingBalance = round(
    openingAmount +
      beforePeriod.reduce(
        (total, entry) =>
          total + amount(entry.debit) - amount(entry.credit),
        0,
      ),
  );
  const entries = ledger.filter((entry) => {
    const date = dateOnly(entry.date);
    if (!date) return !(startDate || endDate);
    return (!startDate || date >= startDate) && (!endDate || date <= endDate);
  });

  let runningBalance = openingBalance;
  const filteredLedger = entries.map((entry) => {
    runningBalance += amount(entry.debit) - amount(entry.credit);
    return { ...entry, running_balance: round(runningBalance) };
  });

  const totalInvoiced = round(
    filteredLedger
      .filter((entry) => entry.type === 'INVOICE')
      .reduce((total, entry) => total + amount(entry.debit), 0),
  );
  const receiptTypes = new Set(['RECEIPT', 'CUSTOMER_ADVANCE']);
  const totalPaid = round(
    filteredLedger
      .filter((entry) => receiptTypes.has(String(entry.type)))
      .reduce((total, entry) => total + amount(entry.credit), 0),
  );
  const unallocatedAdvances = round(
    filteredLedger
      .filter((entry) => entry.type === 'CUSTOMER_ADVANCE')
      .reduce((total, entry) => total + amount(entry.credit), 0),
  );

  return {
    ...data,
    ledger: filteredLedger,
    summary: {
      ...data.summary,
      opening_balance: openingBalance,
      total_invoiced: totalInvoiced,
      total_paid: totalPaid,
      unallocated_advances: unallocatedAdvances,
      outstanding_balance: round(runningBalance),
    },
    __filtered: Boolean(startDate || endDate),
  };
}
