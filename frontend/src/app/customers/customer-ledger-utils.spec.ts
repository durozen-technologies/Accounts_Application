import { describe, expect, it } from 'vitest';
import {
  filterCustomerLedgerRows,
  formatCustomerLedgerBalance,
} from './customer-ledger-utils';

describe('formatCustomerLedgerBalance', () => {
  it.each([
    [23600, '₹23,600.00 Dr'],
    [200, '₹200.00 Dr'],
    [-400, '₹400.00 Cr'],
    [-620, '₹620.00 Cr'],
    [0, '₹0.00'],
  ])('formats %s as %s', (balance, expected) => {
    expect(formatCustomerLedgerBalance(balance)).toBe(expected);
  });
});

describe('filterCustomerLedgerRows', () => {
  const rows = [
    { date: '2026-03-31', type: 'INVOICE' },
    { date: '2026-04-01', type: 'CUSTOMER_ADVANCE' },
    { date: '2026-12-06', type: 'RECEIPT' },
    { date: '2027-04-01', type: 'RECEIPT' },
  ];

  it('applies inclusive date filters to advance transactions', () => {
    const result = filterCustomerLedgerRows(
      rows,
      '2026-04-01',
      '2026-12-06',
    );

    expect(result.map((row) => row.type)).toEqual([
      'CUSTOMER_ADVANCE',
      'RECEIPT',
    ]);
  });

  it('leaves rows unchanged when no filters are selected', () => {
    expect(filterCustomerLedgerRows(rows, '', '')).toEqual(rows);
  });
});
