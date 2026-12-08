import { formatINR } from '../../lib/format';

export interface CustomerLedgerFilterRow {
  date: string;
}

export function formatCustomerLedgerBalance(
  balance: number | string | null | undefined,
): string {
  const amount = Number(balance);
  if (!Number.isFinite(amount) || amount === 0) {
    return formatINR(0);
  }
  return `${formatINR(Math.abs(amount))} ${amount > 0 ? 'Dr' : 'Cr'}`;
}

export function filterCustomerLedgerRows<T extends CustomerLedgerFilterRow>(
  rows: T[],
  startDate: string,
  endDate: string,
): T[] {
  return rows.filter((row) => {
    const rowDate = new Date(row.date).getTime();
    if (startDate && rowDate < new Date(startDate).getTime()) {
      return false;
    }
    if (endDate && rowDate > new Date(endDate).getTime() + 86400000) {
      return false;
    }
    return true;
  });
}
