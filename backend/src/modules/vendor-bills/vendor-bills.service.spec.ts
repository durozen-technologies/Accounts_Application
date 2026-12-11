import { afterEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument as EditablePdfDocument } from 'pdf-lib';
import { VendorBillsService } from './vendor-bills.service';

function createService(bills: Record<string, unknown>[] = []) {
  const queryBuilder = {
    leftJoinAndSelect: vi.fn(() => queryBuilder),
    andWhere: vi.fn(() => queryBuilder),
    orderBy: vi.fn(() => queryBuilder),
    getMany: vi.fn().mockResolvedValue(bills),
  };
  const service = new VendorBillsService(
    { createQueryBuilder: vi.fn(() => queryBuilder) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  return { queryBuilder, service };
}

describe('VendorBillsService.findAll ageing filters', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['CURRENT', '(CAST(:ageingToday AS date) - bill.due_date) <= 0'],
    [
      'DAYS_1_30',
      '(CAST(:ageingToday AS date) - bill.due_date) >= 1 AND (CAST(:ageingToday AS date) - bill.due_date) <= 30',
    ],
    [
      'DAYS_31_60',
      '(CAST(:ageingToday AS date) - bill.due_date) >= 31 AND (CAST(:ageingToday AS date) - bill.due_date) <= 60',
    ],
    [
      'DAYS_61_90',
      '(CAST(:ageingToday AS date) - bill.due_date) >= 61 AND (CAST(:ageingToday AS date) - bill.due_date) <= 90',
    ],
    ['ABOVE_90', '(CAST(:ageingToday AS date) - bill.due_date) > 90'],
  ])('applies the exact %s date range', async (bucket, condition) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    const { queryBuilder, service } = createService();

    await service.findAll({ forAgeing: 'true', ageingBucket: bucket });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(condition, {
      ageingToday: '2026-12-10',
    });
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('bill.balance_due > 0');
  });

  it('combines vendor/bill search with the selected ageing range', async () => {
    const { queryBuilder, service } = createService();

    await service.findAll({
      forAgeing: 'true',
      ageingBucket: 'DAYS_1_30',
      search: 'Acme',
    });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      '(vendor.name ILIKE :search OR bill.bill_number ILIKE :search OR bill.vendor_bill_number ILIKE :search)',
      { search: '%Acme%' },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('>= 1 AND'),
      expect.objectContaining({ ageingToday: expect.any(String) }),
    );
  });

  it('returns all eligible outstanding bills for the All bucket', async () => {
    const { queryBuilder, service } = createService();

    await service.findAll({ forAgeing: 'true', ageingBucket: 'ALL' });

    expect(queryBuilder.andWhere).toHaveBeenCalledWith(
      'bill.status IN (:...ageingStatuses)',
      { ageingStatuses: ['POSTED', 'PARTIALLY_PAID'] },
    );
    expect(queryBuilder.andWhere).toHaveBeenCalledWith('bill.balance_due > 0');
    expect(
      queryBuilder.andWhere.mock.calls.some(([condition]) =>
        String(condition).includes('ageingToday'),
      ),
    ).toBe(false);
  });

  it('returns the due-date ageing fields for outstanding-bill rows', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T00:00:00.000Z'));
    const { service } = createService([
      {
        id: 'bill-1',
        due_date: '2026-12-15',
        balance_due: 125,
      },
    ]);

    const bills = await service.findAll({
      forAgeing: 'true',
      ageingBucket: 'ALL',
    });

    expect(bills[0]).toMatchObject({
      id: 'bill-1',
      days_overdue: 0,
      ageing_bucket: 'CURRENT',
      due_date_status: 'DUE_TODAY',
    });
  });

  describe('VendorBillsService purchase bill PDF', () => {
    it('generates a valid A4 PDF with aligned purchase bill content', async () => {
      const { service } = createService();
      Object.assign(service, {
        companyService: {
          getSettings: vi.fn().mockResolvedValue({
            legal_name: 'DUROZEN TECHNOLOGIES PVT. LTD.',
            address: 'Industrial Estate',
            city: 'Chennai',
            state: 'Tamil Nadu',
            pincode: '600001',
            phone: '0440000000',
            email: 'accounts@durozen.example',
            gstin: '33AAFCO1234K1Z2',
            pdf_footer_text:
              'This is a system-generated document by Durozen | www.durozen.in',
          }),
          getCompanyLogo: vi.fn().mockResolvedValue(null),
        },
      });

      vi.spyOn(service, 'findOne').mockResolvedValue({
        id: 'bill-1',
        status: 'POSTED',
        bill_number: 'PB-2026-0001',
        draft_number: null,
        vendor_bill_number: 'VENDOR-INV-001',
        bill_date: '2026-12-10',
        due_date: '2026-12-31',
        taxable_amount: 50000,
        cgst_amount: 4500,
        sgst_amount: 4500,
        igst_amount: 0,
        total_amount: 59000,
        amount_paid: 10000,
        balance_due: 49000,
        notes: 'Payment due by the stated due date.',
        vendor: {
          name: 'Example Vendor Private Limited',
          address: '12 Industrial Estate, Chennai, Tamil Nadu',
          gstin: '33AAFCO1234K1Z2',
        },
        items: [
          {
            description: 'Hardware implementation and extended technical services',
            quantity: 2,
            unit_price: 25000,
            taxable_value: 50000,
            tax_rate: 18,
          },
        ],
      } as never);

      const pdf = await service.generatePurchaseBillPdf('bill-1');
      const document = await EditablePdfDocument.load(pdf.buffer);

      expect(pdf.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(document.getPageCount()).toBeGreaterThanOrEqual(1);
      expect(pdf.filename).toBe('Purchase-Bill-PB-2026-0001.pdf');
    });
  });
});
