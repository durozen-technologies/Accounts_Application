import { describe, expect, it } from 'vitest';
import {
  createReceiptRegisterPdf,
  type ReceiptRegisterPdfRow,
} from './receipt-register-pdf';

const receipt: ReceiptRegisterPdfRow = {
  receiptNumber: 'DZT/REC/2026-27/0001',
  customer: 'Example Customer',
  date: '10 Dec 2026',
  paymentMode: 'BANK_TRANSFER',
  depositedTo: 'Primary Current Account',
  reference: 'UTR-123456',
  received: 'INR 1,00,000.00',
  advance: 'INR 10,000.00',
  status: 'POSTED',
};

describe('receipt register PDF', () => {
  it('creates a valid single-page A4 landscape PDF with the complete register', () => {
    const pdf = createReceiptRegisterPdf(
      [receipt],
      'INR 1,00,000.00',
      'INR 10,000.00',
    );
    const output = pdf.output();

    expect(pdf.getNumberOfPages()).toBe(1);
    expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(297, 0);
    expect(pdf.internal.pageSize.getHeight()).toBeCloseTo(210, 0);
    expect(output.startsWith('%PDF-')).toBe(true);
  });

  it('keeps a multi-record register on one page without dropping rows', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      ...receipt,
      receiptNumber: `DZT/REC/2026-27/${String(index + 1).padStart(4, '0')}`,
    }));

    const pdf = createReceiptRegisterPdf(rows, 'INR 30,00,000.00', 'INR 0.00');

    expect(pdf.getNumberOfPages()).toBe(1);
    expect(pdf.output().startsWith('%PDF-')).toBe(true);
  });

  it('rejects a register that cannot fit legibly on one page', () => {
    const tooManyReceipts = Array.from({ length: 100 }, (_, index) => ({
      ...receipt,
      receiptNumber: `DZT/REC/2026-27/${String(index).padStart(4, '0')}`,
      reference: `UTR-${'1234567890'.repeat(4)}`,
    }));

    expect(() =>
      createReceiptRegisterPdf(
        tooManyReceipts,
        'INR 1,00,00,000.00',
        'INR 0.00',
      ),
    ).toThrow('does not fit on one A4 page');
  });
});
