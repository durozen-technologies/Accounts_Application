import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CustomerPayment } from './entities/customer-payment.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { PaymentMode } from '../../shared/enums/payment-mode.enum';
import { ReceivablesService } from './receivables.service';
import { inflateSync } from 'node:zlib';

function createService(existingNumbers: string[] = []) {
  const financialYear = {
    id: 'financial-year-1',
    name: '2026-27',
    start_date: '2026-04-01',
    end_date: '2027-03-31',
  };
  const receivingAccount = {
    id: 'bank-account-1',
    ledger_account_id: 'bank-ledger-1',
    current_balance: 0,
  };
  const customer = { id: 'customer-1', name: 'Example Customer' };
  const arAccount = { id: 'ar-account-1' };
  const advanceAccount = { id: 'advance-account-1' };
  const invoice = {
    id: 'invoice-1',
    customer_id: 'customer-1',
    status: InvoiceStatus.POSTED,
    balance_due: 5_000_000,
    amount_paid: 0,
    due_date: '2027-02-01',
  };
  let createdPayment: Record<string, any> | null = null;
  let journalInput: Record<string, any> | null = null;

  const queryBuilder = {
    leftJoinAndSelect: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    getMany: vi.fn().mockResolvedValue([]),
  };
  const manager = {
    query: vi.fn(async (sql: string, parameters: (string | null)[]) => {
      if (sql.includes('FROM "customer_payments"')) {
        const target = parameters[0]?.trim().toLowerCase();
        const match = existingNumbers.find(
          (number) => number.trim().toLowerCase() === target,
        );
        return match ? [{ id: 'registered-receipt' }] : [];
      }
      return [];
    }),
    findOne: vi.fn(async (entity: unknown) => {
      if (entity === FinancialYear) return financialYear;
      if (entity === CashBankAccount) return receivingAccount;
      if (entity === Invoice) return invoice;
      return null;
    }),
    create: vi.fn((entity: unknown, values: Record<string, any>) => {
      if (entity === CustomerPayment) {
        createdPayment = { ...values, id: 'receipt-1' };
        return createdPayment;
      }
      return values;
    }),
    save: vi.fn(async (entity: Record<string, any>) => entity),
    createQueryBuilder: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue(
        existingNumbers.map((receipt_number) => ({ receipt_number })),
      ),
    })),
  };

  const service = new ReceivablesService(
    {
      findOne: vi.fn(async ({ where }: { where: Record<string, string> }) =>
        where.id === 'receipt-1' ? createdPayment : null,
      ),
    } as any,
    {} as any,
    {
      createQueryBuilder: vi.fn(() => queryBuilder),
      findOne: vi.fn().mockResolvedValue(invoice),
    } as any,
    {
      findOne: vi.fn().mockResolvedValue(receivingAccount),
    } as any,
    {
      findOne: vi.fn().mockResolvedValue(customer),
    } as any,
    {
      getAccountByCode: vi.fn(async (code: string) =>
        code === '1100' ? arAccount : advanceAccount,
      ),
      postJournalEntry: vi.fn(async (input: Record<string, any>) => {
        journalInput = input;
        return { id: 'journal-1' };
      }),
    } as any,
    {
      getActiveFinancialYear: vi.fn().mockResolvedValue(financialYear),
    } as any,
    {
      log: vi.fn().mockResolvedValue({ id: 'audit-1' }),
    } as any,
    {
      transaction: vi.fn(async (callback: (transactionManager: typeof manager) => unknown) =>
        callback(manager),
      ),
      query: vi.fn(async (_sql: string, parameters: (string | null)[]) => {
        const target = parameters[0]?.trim().toLowerCase();
        return [
          {
            duplicate: existingNumbers.some(
              (number) => number.trim().toLowerCase() === target,
            ),
          },
        ];
      }),
    } as any,
    {
      notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined),
    } as any,
  );

  return {
    service,
    getCreatedPayment: () => createdPayment,
    getJournalInput: () => journalInput,
  };
}

function createReceiptPdfService(payment: Record<string, any>) {
  const companyService = {
    getSettings: vi.fn().mockResolvedValue({
      legal_name: 'DUROZEN TECHNOLOGIES PVT. LTD.',
      address: 'Industrial Estate',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pincode: '600001',
      phone: '0440000000',
      email: 'accounts@durozen.example',
      gstin: '33AAFCO1234K1Z2',
      pdf_footer_text: 'Receipt footer verification',
    }),
    getCompanyLogo: vi.fn().mockResolvedValue(null),
  };
  const service = new ReceivablesService(
    { findOne: vi.fn().mockResolvedValue(payment) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    companyService as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return service;
}

function receiptDto(
  overrides: Partial<{
    receipt_number: string;
    amount: number;
    allocations: { invoice_id: string; allocated_amount: number }[];
  }> = {},
) {
  return {
    customer_id: 'customer-1',
    payment_date: '2026-12-15',
    amount: 5_000_000,
    payment_mode: PaymentMode.BANK_TRANSFER,
    receiving_account_id: 'bank-account-1',
    allocations: [],
    idempotency_key: 'receipt-request-123',
    ...overrides,
  };
}

describe('ReceivablesService receipt limits and dates', () => {
  it('generates exactly one A4 page for the complete receipt voucher', async () => {
    const service = createReceiptPdfService({
      id: 'receipt-1',
      receipt_number: 'DZT/REC/2026-27/0001',
      status: 'POSTED',
      payment_date: '2026-12-10',
      payment_mode: PaymentMode.BANK_TRANSFER,
      reference_number: 'UTR-123456',
      amount: 125000,
      unallocated_amount: 25000,
      remarks: 'Payment received and partly allocated.',
      customer: {
        name: 'Example Customer',
        billing_address: '12 Industrial Estate, Chennai, Tamil Nadu',
        gstin: '33AAFCO1234K1Z2',
        state: 'Tamil Nadu',
        state_code: '33',
      },
      receiving_account: { account_name: 'Primary Current Account' },
      allocations: Array.from({ length: 20 }, (_, index) => ({
        invoice_id: `invoice-${index + 1}`,
        allocated_amount: 5000,
        invoice: {
          invoice_number: `DZT/INV/2026-27/${String(index + 1).padStart(4, '0')}`,
          invoice_date: '2026-12-01',
          total_amount: 150000,
        },
      })),
    });

    const pdf = await service.generateReceiptPdf('receipt-1');
    const source = pdf.buffer.toString('latin1');
    const pageObjects = source.match(/\/Type\s*\/Page\b/g) || [];
    const mediaBox = source.match(/\/MediaBox\s*\[([^\]]+)\]/);
    const pageContent = Array.from(
      source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g),
      ([, stream]) =>
        inflateSync(Buffer.from(stream, 'latin1')).toString('latin1'),
    ).join('\n');
    const readableContent = Array.from(
      pageContent.matchAll(/\[((?:<[\da-fA-F]+>|\s|-?\d+(?:\.\d+)?)+)\]\s*TJ/g),
      ([, tokens]) =>
        Array.from(
          tokens.matchAll(/<([a-fA-F0-9]+)>/g),
          ([, hex]) => Buffer.from(hex, 'hex').toString('latin1'),
        ).join(''),
    ).join('\n');

    expect(pageObjects).toHaveLength(1);
    expect(mediaBox?.[1]).toMatch(/^0\s+0\s+595\.28\s+841\.89$/);
    expect(source).toMatch(/\/Count\s+1\b/);
    expect(readableContent).not.toContain('Page 1 of 1');
    expect(readableContent).toContain('GSTIN: 33AAFCO1234K1Z2');
    expect(readableContent).toContain('No.');
    expect(readableContent).toContain('DUROZEN TECHNOLOGIES PVT. LTD.');
    expect(readableContent).toContain(
      'Industrial Estate, Chennai, Tamil Nadu, 600001',
    );
    expect(readableContent).toContain('DZT/REC/2026-27/0001');
    expect(readableContent).toContain('Example Customer');
    expect(readableContent).toContain('BANK_TRANSFER');
    expect(readableContent).toContain('UTR-123456');
    expect(readableContent).toContain('INVOICE SETTLEMENT ALLOCATIONS');
    expect(readableContent).toContain('DZT/INV/2026-27/0020');
    expect(readableContent).toContain('AMOUNT IN WORDS:');
    expect(readableContent).toContain('Unallocated Customer Advance:');
    expect(readableContent).toContain('Total Amount Received:');
    expect(readableContent).toContain('INR 1,25,000.00');
    expect(readableContent).toContain('Authorized Signatory');
    expect(readableContent).toContain('Thankyou For Your Business..');
    expect(readableContent).toContain('Receipt footer verification');
    expect(readableContent).not.toContain(
      'This is a computer-generated official payment receipt voucher.',
    );
    expect(readableContent).not.toContain('Subject to Chennai jurisdiction.');
  });

  it('rejects a voucher that cannot fit on one page instead of splitting it', async () => {
    const service = createReceiptPdfService({
      id: 'receipt-large',
      receipt_number: 'DZT/REC/2026-27/0002',
      status: 'POSTED',
      payment_date: '2026-12-10',
      amount: 500000,
      customer: { name: 'Example Customer' },
      allocations: Array.from({ length: 100 }, (_, index) => ({
        invoice_id: `invoice-${index + 1}`,
        allocated_amount: 5000,
        invoice: {
          invoice_number: `DZT/INV/2026-27/${String(index + 1).padStart(4, '0')}`,
          invoice_date: '2026-12-01',
          total_amount: 150000,
        },
      })),
    });

    await expect(service.generateReceiptPdf('receipt-large')).rejects.toThrow(
      'cannot fit legibly on one A4 page',
    );
  });

  it('rejects a receipt above the ₹50 lakh limit', async () => {
    const { service } = createService();

    await expect(
      service.createReceipt(receiptDto({ amount: 5_000_001 }), 'user-1'),
    ).rejects.toThrow('Maximum receipt amount allowed is ₹50,00,000.');
  });

  it('preserves a manually entered receipt ID and the selected calendar date', async () => {
    const { service, getCreatedPayment, getJournalInput } = createService();

    const receipt = await service.createReceipt(
      receiptDto({ receipt_number: 'OLD-REC-0012' }),
      'user-1',
    );

    expect(receipt.receipt_number).toBe('OLD-REC-0012');
    expect(getCreatedPayment()?.payment_date).toEqual(
      new Date('2026-12-15T00:00:00.000Z'),
    );
    expect(getJournalInput()?.posting_date).toEqual(
      new Date('2026-12-15T00:00:00.000Z'),
    );
  });

  it('rejects duplicate receipt IDs case-insensitively and with surrounding spaces', async () => {
    const { service } = createService(['REC-001']);

    await expect(
      service.createReceipt(
        receiptDto({ receipt_number: '  rec-001  ' }),
        'user-1',
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: {
        message:
          'Receipt ID rec-001 is already registered. Please enter a different Receipt ID.',
      },
    });
  });

  it('checks and allows an available receipt ID', async () => {
    const { service } = createService(['REC-001']);

    await expect(
      service.checkDuplicateReceiptNumber(' rec-001 '),
    ).resolves.toEqual({ duplicate: true });
    await expect(
      service.checkDuplicateReceiptNumber('REC-002'),
    ).resolves.toEqual({ duplicate: false });
  });

  it('allows a receipt with an empty optional receipt ID', async () => {
    const { service, getCreatedPayment } = createService([
      'DZT/REC/2026-27/0001',
    ]);

    await service.createReceipt(receiptDto({ receipt_number: undefined }), 'user-1');

    expect(getCreatedPayment()?.receipt_number).toBe(
      'DZT/REC/2026-27/0002',
    );
  });

  it('generates the next receipt number for the active financial year', async () => {
    const { service } = createService([
      'OLD-REC-0012',
      'DZT/REC/2025-26/0099',
      'DZT/REC/2026-27/0007',
    ]);

    const receipt = await service.createReceipt(receiptDto(), 'user-1');

    expect(receipt.receipt_number).toBe('DZT/REC/2026-27/0008');
  });

  it('rejects an individual allocation above the ₹50 lakh limit', async () => {
    const { service } = createService();

    await expect(
      service.createReceipt(
        receiptDto({
          allocations: [
            { invoice_id: 'invoice-1', allocated_amount: 5_000_001 },
          ],
        }),
        'user-1',
      ),
    ).rejects.toThrow(
      new BadRequestException('Maximum allocation amount allowed is ₹50,00,000.'),
    );
  });

  it('accepts a ₹50 lakh allocation when the invoice balance allows it', async () => {
    const { service } = createService();

    await expect(
      service.createReceipt(
        receiptDto({
          allocations: [
            { invoice_id: 'invoice-1', allocated_amount: 5_000_000 },
          ],
        }),
        'user-1',
      ),
    ).resolves.toMatchObject({
      amount: 5_000_000,
      unallocated_amount: 0,
    });
  });

  describe('ReceivablesService receivables classification', () => {
    it('reconciles outstanding new-format and legacy invoice balances', async () => {
      const invoiceRepository = {
        find: vi.fn().mockResolvedValue([
          {
            id: 'invoice-new',
            invoice_number: 'DZT/INV/2026-27/0008',
            customer_id: 'customer-1',
            customer: { name: 'Example Customer', gstin: '33AAFCO1234K1Z2' },
            invoice_date: '2026-12-01',
            due_date: '2099-01-01',
            total_amount: 1000,
            amount_paid: 250,
            balance_due: 750,
          },
          {
            id: 'invoice-legacy',
            invoice_number: 'OLD/2025/001',
            customer_id: 'customer-2',
            customer: { name: 'Legacy Customer', gstin: null },
            invoice_date: '2025-12-01',
            due_date: '2099-01-01',
            total_amount: 500,
            amount_paid: 125,
            balance_due: 375,
          },
          {
            id: 'invoice-paid',
            invoice_number: 'INV-PAID',
            customer_id: 'customer-3',
            customer: { name: 'Paid Customer' },
            invoice_date: '2025-12-01',
            due_date: '2099-01-01',
            total_amount: 100,
            amount_paid: 100,
            balance_due: 0,
          },
        ]),
      };
      const paymentRepository = {
        find: vi.fn().mockResolvedValue([{ unallocated_amount: 80 }]),
      };
      const service = new ReceivablesService(
        paymentRepository as any,
        {} as any,
        invoiceRepository as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const report = await service.getAgeingReport();

      expect(report.summary.new_receivables).toBe(750);
      expect(report.summary.existing_receivables).toBe(375);
      expect(report.summary.new_receivables + report.summary.existing_receivables).toBe(
        report.summary.total_outstanding,
      );
      expect(report.summary.total_advances).toBe(80);
      expect(report.invoices.map((invoice) => invoice.id)).toEqual([
        'invoice-new',
        'invoice-legacy',
      ]);
    });
  });
});
