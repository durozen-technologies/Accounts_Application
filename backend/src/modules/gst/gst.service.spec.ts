import { describe, expect, it, vi } from 'vitest';
import { GstService } from './gst.service';
import { ItcStatus } from './entities/itc-status.enum';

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
});
