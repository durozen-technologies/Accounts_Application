import { describe, expect, it, vi } from 'vitest';
import { GstService } from './gst.service';
import { ItcStatus } from './entities/itc-status.enum';
import { TaxType } from '../../shared/enums/tax-type.enum';

describe('GstService ITC classification reporting', () => {
  it('includes only explicitly eligible bills in eligible ITC', async () => {
    const query = {
      leftJoinAndSelect: () => query,
      where: () => query,
      andWhere: () => query,
      getMany: async () => [
          { id: 'eligible', taxable_amount: 100, cgst_amount: 9, sgst_amount: 9, igst_amount: 0, cess_amount: 0 },
          { id: 'ineligible', taxable_amount: 200, cgst_amount: 18, sgst_amount: 18, igst_amount: 0, cess_amount: 0 },
          { id: 'unreviewed', taxable_amount: 300, cgst_amount: 27, sgst_amount: 27, igst_amount: 0, cess_amount: 0 },
      ],
    };
    const bills = { createQueryBuilder: () => query };
    const service = new GstService({} as any, {} as any, bills as any, {} as any, {} as any, {} as any, {
      find: vi.fn().mockResolvedValue([
        { vendor_bill_id: 'eligible', status: ItcStatus.ELIGIBLE },
        { vendor_bill_id: 'ineligible', status: ItcStatus.INELIGIBLE },
      ]),
    } as any);
    service.getGstr1Report = vi.fn().mockResolvedValue({ summary: { total_taxable: 0, total_cgst: 0, total_sgst: 0, total_igst: 0, total_cess: 0, total_tax: 0, recipient_reverse_charge: {} } }) as any;
    const report = await service.getGstr3bReport();
    expect(report.eligible_itc.total_itc).toBe(18);
    expect(report.ineligible_itc.total_itc).toBe(36);
    expect(report.unreviewed_itc.total_itc).toBe(54);
  });

  const reportFor = async (items: any[], cess = 0) => {
    const query = {
      leftJoinAndSelect: () => query,
      where: () => query,
      andWhere: () => query,
      getMany: async () => [{
        id: 'bill-1',
        taxable_amount: items.reduce((sum, item) => sum + item.taxable_value, 0),
        cgst_amount: 0,
        sgst_amount: 0,
        igst_amount: 0,
        cess_amount: cess,
        items,
      }],
    };
    const service = new GstService({} as any, {} as any, { createQueryBuilder: () => query } as any, {} as any, {} as any, {} as any, {
      find: vi.fn().mockResolvedValue([{ vendor_bill_id: 'bill-1', status: ItcStatus.ELIGIBLE }]),
    } as any);
    service.getGstr1Report = vi.fn().mockResolvedValue({ summary: { total_taxable: 0, total_cgst: 0, total_sgst: 0, total_igst: 0, total_cess: 0, total_tax: 0, recipient_reverse_charge: {} } }) as any;
    return service.getGstr3bReport();
  };

  it('allocates cess fully to eligible items when all items are eligible', async () => {
    const report = await reportFor([
      { taxable_value: 100, cess_amount: 2, eligible_itc: true },
      { taxable_value: 50, cess_amount: 1, eligible_itc: true },
    ], 3);
    expect(report.eligible_itc.cess).toBe(3);
    expect(report.ineligible_itc.cess).toBe(0);
  });

  it('allocates cess fully to ineligible items when all items are ineligible', async () => {
    const report = await reportFor([
      { taxable_value: 100, cess_amount: 2, eligible_itc: false },
      { taxable_value: 50, cess_amount: 1, eligible_itc: false },
    ], 3);
    expect(report.eligible_itc.cess).toBe(0);
    expect(report.ineligible_itc.cess).toBe(3);
  });

  it('allocates mixed-item cess proportionally and reconciles after rounding', async () => {
    const report = await reportFor([
      { taxable_value: 100, cess_amount: 0.33, eligible_itc: true },
      { taxable_value: 100, cess_amount: 0.67, eligible_itc: false },
    ], 1);
    expect(report.eligible_itc.cess).toBe(0.33);
    expect(report.ineligible_itc.cess).toBe(0.67);
    expect(report.unreviewed_itc.cess).toBe(0);
  });

  it.each([
    ['missing', [{ taxable_value: 100, cess_amount: 1, eligible_itc: true }, { taxable_value: 100, eligible_itc: false }]],
    ['null', [{ taxable_value: 100, cess_amount: 1, eligible_itc: true }, { taxable_value: 100, cess_amount: null, eligible_itc: false }]],
    ['mismatch', [{ taxable_value: 100, cess_amount: 0.25, eligible_itc: true }, { taxable_value: 100, cess_amount: 0.25, eligible_itc: false }]],
    ['invalid', [{ taxable_value: 100, cess_amount: 'not-a-number', eligible_itc: true }, { taxable_value: 100, cess_amount: 2, eligible_itc: false }]],
    ['negative', [{ taxable_value: 100, cess_amount: -1, eligible_itc: true }, { taxable_value: 100, cess_amount: 2, eligible_itc: false }]],
  ])('keeps %s item cess in review-required output', async (_label, items) => {
    const report = await reportFor(items, 2);
    expect(report.eligible_itc.cess).toBe(0);
    expect(report.ineligible_itc.cess).toBe(0);
    expect(report.unreviewed_itc.cess).toBe(2);
    expect(report.itc_warning).toContain('excluded from eligible ITC');
  });

  it('keeps zero cess at zero for mixed eligibility', async () => {
    const report = await reportFor([
      { taxable_value: 100, cess_amount: 0, eligible_itc: true },
      { taxable_value: 100, cess_amount: 0, eligible_itc: false },
    ], 0);
    expect(report.eligible_itc.cess).toBe(0);
    expect(report.ineligible_itc.cess).toBe(0);
    expect(report.unreviewed_itc.cess).toBe(0);
  });
});

describe('GstService ITC review list', () => {
  it('returns real vendor bills with classification status and pending count', async () => {
    const query = {
      leftJoinAndSelect: () => query,
      where: () => query,
      andWhere: () => query,
      orderBy: () => query,
      getMany: async () => [{
        id: 'bill-1',
        bill_number: 'VB-001',
        vendor_bill_number: 'SUP-001',
        bill_date: '2026-06-10',
        taxable_amount: 1000,
        cgst_amount: 90,
        sgst_amount: 90,
        igst_amount: 0,
        cess_amount: 0,
        vendor: { name: 'Test Vendor', gstin: '29ABCDE1234F1Z5' },
        financial_year: { name: 'FY 2026-27' },
      }],
    };
    const itcRepository = {
      find: vi.fn().mockResolvedValue([{
        vendor_bill_id: 'bill-1',
        status: ItcStatus.UNREVIEWED,
        notes: null,
        reviewed_at: null,
        reviewed_by: null,
      }]),
    };
    const service = new GstService(
      {} as any,
      {} as any,
      { createQueryBuilder: () => query } as any,
      {} as any,
      {} as any,
      {} as any,
      itcRepository as any,
    );

    const result = await service.getItcReviews('2026-06-01', '2026-06-30');
    expect(result.pending_count).toBe(1);
    expect(result.items[0].vendor_name).toBe('Test Vendor');
    expect(result.items[0].status).toBe(ItcStatus.UNREVIEWED);
  });
});

describe('GstService effective tax rate selection', () => {
  const sampleRates = [
    { id: 'r1', tax_name: 'GST 5%', tax_type: TaxType.IGST, rate: 5, hsn_sac: null, effective_from: '2026-04-01', effective_to: '2026-09-30', is_active: true },
    { id: 'r2', tax_name: 'GST 18%', tax_type: TaxType.IGST, rate: 18, hsn_sac: null, effective_from: '2026-04-01', effective_to: null, is_active: true },
    { id: 'r3', tax_name: 'GST 12% HSN', tax_type: TaxType.IGST, rate: 12, hsn_sac: '998314', effective_from: '2026-04-01', effective_to: null, is_active: true },
    { id: 'r4', tax_name: 'GST 28% Future', tax_type: TaxType.IGST, rate: 28, hsn_sac: null, effective_from: '2026-10-01', effective_to: null, is_active: true },
  ];

  const makeService = () =>
    new GstService(
      { find: vi.fn().mockResolvedValue(sampleRates) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

  it('selects requested slab when multiple generic slabs share effective window', async () => {
    const service = makeService();
    const rate = await service.getEffectiveTaxRate(TaxType.IGST, '2026-06-15', undefined, 18);
    expect(rate.id).toBe('r2');
    expect(rate.tax_name).toBe('GST 18%');
  });

  it('prioritizes exact HSN/SAC match over generic null HSN rates', async () => {
    const service = makeService();
    const rate = await service.getEffectiveTaxRate(TaxType.IGST, '2026-06-15', '998314');
    expect(rate.id).toBe('r3');
    expect(rate.rate).toBe(12);
  });

  it('respects effective_from and effective_to date boundaries and throws when unmatched', async () => {
    const service = makeService();
    const octRate = await service.getEffectiveTaxRate(TaxType.IGST, '2026-10-01', undefined, 28);
    expect(octRate.id).toBe('r4');

    await expect(service.getEffectiveTaxRate(TaxType.IGST, '2026-10-01', undefined, 5)).rejects.toThrow(
      'No active tax rate found',
    );
    await expect(service.getEffectiveTaxRate('INVALID' as any, '2026-06-15')).rejects.toThrow(
      'Invalid tax type',
    );
  });
});

describe('GstService tax rate management, GSTR-1/3B, ITC, and GST summary', () => {
  it('allows distinct generic tax slabs in overlapping windows while blocking duplicate slab/name or invalid rate > 100', async () => {
    const existingRates = [
      {
        id: 'rate-5',
        tax_name: 'GST 5%',
        tax_type: TaxType.IGST,
        rate: 5,
        hsn_sac: null,
        effective_from: '2026-04-01',
        effective_to: null,
        is_active: true,
      },
    ];
    const taxRateRepo = {
      find: vi.fn(async () => existingRates),
      create: vi.fn((payload: any) => ({ id: 'rate-new', ...payload })),
      save: vi.fn(async (entity: any) => entity),
    };
    const service = new GstService(taxRateRepo as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);

    const created18 = await service.createTaxRate({
      tax_name: 'GST 18%',
      tax_type: TaxType.IGST,
      rate: 18,
      effective_from: new Date('2026-04-01'),
    });
    expect(created18.rate).toBe(18);

    await expect(
      service.createTaxRate({
        tax_name: 'Standard 5%',
        tax_type: TaxType.IGST,
        rate: 5,
        effective_from: new Date('2026-05-01'),
      }),
    ).rejects.toThrow('An active tax rate already covers this effective period');

    await expect(
      service.createTaxRate({
        tax_name: 'Invalid 150%',
        tax_type: TaxType.IGST,
        rate: 150,
        effective_from: new Date('2026-05-01'),
      }),
    ).rejects.toThrow('Tax rate must be between 0 and 100');
  });

  it('updates and deactivates an existing tax rate via updateTaxRate', async () => {
    const existing = {
      id: 'rate-1',
      tax_name: 'GST 18%',
      tax_type: TaxType.IGST,
      rate: 18,
      hsn_sac: null,
      effective_from: '2026-04-01',
      effective_to: null,
      is_active: true,
    };
    const taxRateRepo = {
      findOne: vi.fn(async () => existing),
      find: vi.fn(async () => [existing]),
      save: vi.fn(async (entity: any) => entity),
    };
    const service = new GstService(taxRateRepo as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);

    const updated = await service.updateTaxRate('rate-1', { is_active: false });
    expect(updated.is_active).toBe(false);
  });

  it('separates blocked_itc from unreviewed_itc, nets credit notes, and excludes sales RCM from output tax', async () => {
    const invoices = [
      {
        invoice_number: 'INV-1',
        invoice_date: '2026-06-10',
        customer: { name: 'B2B Client', gstin: '29ABCDE1234F1Z5' },
        place_of_supply: '29-Karnataka',
        is_reverse_charge: false,
        taxable_amount: 2000,
        cgst_amount: 180,
        sgst_amount: 180,
        igst_amount: 0,
        cess_amount: 0,
        total_amount: 2360,
      },
      {
        invoice_number: 'INV-RCM',
        invoice_date: '2026-06-12',
        customer: { name: 'RCM Client', gstin: '29ABCDE1234F1Z6' },
        place_of_supply: '29-Karnataka',
        is_reverse_charge: true,
        taxable_amount: 1000,
        cgst_amount: 90,
        sgst_amount: 90,
        igst_amount: 0,
        cess_amount: 0,
        total_amount: 1000,
      },
    ];
    const creditNotes = [
      {
        credit_note_number: 'CN-1',
        credit_note_date: '2026-06-15',
        taxable_amount: 500,
        cgst_amount: 45,
        sgst_amount: 45,
        igst_amount: 0,
        cess_amount: 0,
        total_amount: 590,
      },
    ];
    const bills = [
      {
        id: 'bill-eligible',
        taxable_amount: 1000,
        cgst_amount: 90,
        sgst_amount: 90,
        igst_amount: 0,
        cess_amount: 0,
        is_reverse_charge: false,
        items: [{ taxable_value: 1000, cgst_amount: 90, sgst_amount: 90, igst_amount: 0, cess_amount: 0, eligible_itc: true }],
      },
      {
        id: 'bill-blocked',
        taxable_amount: 500,
        cgst_amount: 45,
        sgst_amount: 45,
        igst_amount: 0,
        cess_amount: 0,
        is_reverse_charge: false,
        items: [],
      },
      {
        id: 'bill-unreviewed',
        taxable_amount: 300,
        cgst_amount: 27,
        sgst_amount: 27,
        igst_amount: 0,
        cess_amount: 0,
        is_reverse_charge: false,
        items: [],
      },
    ];
    const makeQb = (rows: any[]) => {
      const qb: any = {
        leftJoinAndSelect: () => qb,
        where: () => qb,
        andWhere: () => qb,
        getMany: async () => rows,
      };
      return qb;
    };
    const service = new GstService(
      {} as any,
      { createQueryBuilder: () => makeQb(invoices) } as any,
      { createQueryBuilder: () => makeQb(bills) } as any,
      { createQueryBuilder: () => makeQb(creditNotes) } as any,
      {} as any,
      {} as any,
      {
        find: vi.fn(async () => [
          { vendor_bill_id: 'bill-eligible', status: ItcStatus.ELIGIBLE },
          { vendor_bill_id: 'bill-blocked', status: ItcStatus.BLOCKED },
        ]),
      } as any,
    );

    const gstr1 = await service.getGstr1Report('2026-06-01', '2026-06-30');
    expect(gstr1.summary.total_cgst).toBe(135);
    expect(gstr1.summary.recipient_reverse_charge.total_tax).toBe(180);

    const gstr3b = await service.getGstr3bReport('2026-06-01', '2026-06-30');
    expect(gstr3b.eligible_itc.total_itc).toBe(180);
    expect(gstr3b.blocked_itc.total_itc).toBe(90);
    expect(gstr3b.unreviewed_itc.total_itc).toBe(54);
    expect(gstr3b.net_tax_position.cgst_payable).toBe(45);
    expect(gstr3b.net_tax_position.sgst_payable).toBe(45);
    expect(gstr3b.net_tax_position.total_net_payable).toBe(90);
  });

  it('rejects reversed date range and logs ITC classification audit trail', async () => {
    const auditService = { log: vi.fn(async () => undefined) };
    const service = new GstService(
      {} as any,
      {} as any,
      { findOne: vi.fn(async () => ({ id: 'bill-1' })) } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        findOne: vi.fn(async () => null),
        create: vi.fn((p: any) => p),
        save: vi.fn(async (p: any) => ({ id: 'itc-1', ...p })),
      } as any,
      undefined,
      auditService as any,
    );

    await expect(service.getGstr1Report('2026-06-30', '2026-06-01')).rejects.toThrow(
      'Start date cannot be later than end date',
    );
    await expect(
      service.classifyVendorBill('bill-1', ItcStatus.UNREVIEWED, 'user-1'),
    ).rejects.toThrow('A reviewed vendor bill must be ELIGIBLE, INELIGIBLE, or BLOCKED');

    const saved = await service.classifyVendorBill('bill-1', ItcStatus.BLOCKED, 'user-1', 'Section 17(5)');
    expect(saved.status).toBe(ItcStatus.BLOCKED);
    expect(auditService.log).toHaveBeenCalledTimes(1);
  });
});
