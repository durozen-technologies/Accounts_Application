
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { TaxRate } from './entities/tax-rate.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';

import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { BillStatus } from '../../shared/enums/bill-status.enum';

@Injectable()
export class GstService {
  constructor(
    @InjectRepository(TaxRate)
    private readonly taxRateRepository: Repository<TaxRate>,

    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,

    @InjectRepository(VendorBill)
    private readonly billRepository: Repository<VendorBill>,
  ) {}

  private round(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  async getTaxRates(): Promise<TaxRate[]> {
    return this.taxRateRepository.find({
      order: { rate: 'ASC' },
    });
  }

  async createTaxRate(data: Partial<TaxRate>): Promise<TaxRate> {
    const rate = this.taxRateRepository.create(data);
    return this.taxRateRepository.save(rate);
  }

  // GSTR-1 SALES REGISTER REPORT
  async getGstr1Report(startDate?: string, endDate?: string) {
    const query = this.invoiceRepository
      .createQueryBuilder('inv')
      .leftJoinAndSelect('inv.customer', 'customer')
      .leftJoinAndSelect('inv.items', 'items')
      .where('inv.status != :status', {
        status: InvoiceStatus.DRAFT,
      })
      .andWhere('inv.status != :cancelled', {
        cancelled: InvoiceStatus.CANCELLED,
      });

    if (startDate) {
      query.andWhere('inv.invoice_date >= :startDate', {
        startDate,
      });
    }

    if (endDate) {
      query.andWhere('inv.invoice_date <= :endDate', {
        endDate,
      });
    }

    const invoices = await query.getMany();

    let totalTaxable = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    let totalIgst = 0;
    let totalInvoiceValue = 0;

    let rcmInvoiceCount = 0;
    let rcmCgst = 0;
    let rcmSgst = 0;
    let rcmIgst = 0;
    let rcmCess = 0;

    const b2b = [];
    const b2c = [];

    for (const inv of invoices) {
      totalTaxable += Number(inv.taxable_amount) || 0;
      totalInvoiceValue += Number(inv.total_amount) || 0;

      if (inv.is_reverse_charge) {
        rcmInvoiceCount += 1;
        rcmCgst += Number(inv.cgst_amount) || 0;
        rcmSgst += Number(inv.sgst_amount) || 0;
        rcmIgst += Number(inv.igst_amount) || 0;
        rcmCess += Number(inv.cess_amount) || 0;
      } else {
        totalCgst += Number(inv.cgst_amount) || 0;
        totalSgst += Number(inv.sgst_amount) || 0;
        totalIgst += Number(inv.igst_amount) || 0;
      }

      const record = {
        invoice_number: inv.invoice_number,
        invoice_date: inv.invoice_date,
        customer_name: inv.customer?.name ?? '',
        customer_gstin: inv.customer?.gstin || 'UNREGISTERED',
        place_of_supply: inv.place_of_supply,
        is_reverse_charge: inv.is_reverse_charge,
        taxable_value: Number(inv.taxable_amount),
        cgst: Number(inv.cgst_amount),
        sgst: Number(inv.sgst_amount),
        igst: Number(inv.igst_amount),
        total_value: Number(inv.total_amount),
      };

      if (inv.customer?.gstin) {
        b2b.push(record);
      } else {
        b2c.push(record);
      }
    }

    return {
      summary: {
        total_invoices: invoices.length,
        total_taxable: this.round(totalTaxable),
        total_cgst: this.round(totalCgst),
        total_sgst: this.round(totalSgst),
        total_igst: this.round(totalIgst),
        total_tax: this.round(totalCgst + totalSgst + totalIgst),
        total_invoice_value: this.round(totalInvoiceValue),

        recipient_reverse_charge: {
          invoice_count: rcmInvoiceCount,
          cgst: this.round(rcmCgst),
          sgst: this.round(rcmSgst),
          igst: this.round(rcmIgst),
          cess: this.round(rcmCess),
          total_tax: this.round(
            rcmCgst + rcmSgst + rcmIgst + rcmCess,
          ),
        },
      },

      b2b_invoices: b2b,
      b2c_invoices: b2c,
    };
  }

  // GSTR-3B SUMMARY REPORT
  // Output Tax vs Eligible Input Tax Credit
  async getGstr3bReport(startDate?: string, endDate?: string) {
    const gstr1 = await this.getGstr1Report(
      startDate,
      endDate,
    );

    // Only posted / partially paid / paid vendor bills
    const billQuery = this.billRepository
      .createQueryBuilder('bill')
      .leftJoinAndSelect('bill.items', 'item')
      .where('bill.status IN (:...statuses)', {
        statuses: [
          BillStatus.POSTED,
          BillStatus.PARTIALLY_PAID,
          BillStatus.PAID,
        ],
      });

    if (startDate) {
      billQuery.andWhere('bill.bill_date >= :startDate', {
        startDate,
      });
    }

    if (endDate) {
      billQuery.andWhere('bill.bill_date <= :endDate', {
        endDate,
      });
    }

    const bills = await billQuery.getMany();

    let itmCgst = 0;
    let itmSgst = 0;
    let itmIgst = 0;
    let itmTaxable = 0;

    let eligibleItemCount = 0;
    let ineligibleItemCount = 0;

    for (const bill of bills) {
      for (const item of bill.items ?? []) {
        // Exclude items explicitly marked as ITC-ineligible
        if (item.eligible_itc === false) {
          ineligibleItemCount += 1;
          continue;
        }

        eligibleItemCount += 1;

        itmTaxable += Number(item.taxable_value) || 0;
        itmCgst += Number(item.cgst_amount) || 0;
        itmSgst += Number(item.sgst_amount) || 0;
        itmIgst += Number(item.igst_amount) || 0;
      }
    }

    itmTaxable = this.round(itmTaxable);
    itmCgst = this.round(itmCgst);
    itmSgst = this.round(itmSgst);
    itmIgst = this.round(itmIgst);

    const outputCgst = gstr1.summary.total_cgst;
    const outputSgst = gstr1.summary.total_sgst;
    const outputIgst = gstr1.summary.total_igst;

    const netCgst = this.round(outputCgst - itmCgst);
    const netSgst = this.round(outputSgst - itmSgst);
    const netIgst = this.round(outputIgst - itmIgst);

    const cgstPayable = netCgst > 0 ? netCgst : 0;
    const sgstPayable = netSgst > 0 ? netSgst : 0;
    const igstPayable = netIgst > 0 ? netIgst : 0;

    return {
      output_tax: {
        taxable_value: gstr1.summary.total_taxable,
        cgst: outputCgst,
        sgst: outputSgst,
        igst: outputIgst,
        total_output_tax: gstr1.summary.total_tax,
      },

      recipient_reverse_charge_liability:
        gstr1.summary.recipient_reverse_charge,

      eligible_itc: {
        taxable_value: itmTaxable,
        cgst: itmCgst,
        sgst: itmSgst,
        igst: itmIgst,
        total_itc: this.round(
          itmCgst + itmSgst + itmIgst,
        ),
        eligible_item_count: eligibleItemCount,
        ineligible_item_count: ineligibleItemCount,
      },

      net_tax_position: {
        cgst_payable: cgstPayable,
        cgst_credit:
          netCgst < 0 ? Math.abs(netCgst) : 0,

        sgst_payable: sgstPayable,
        sgst_credit:
          netSgst < 0 ? Math.abs(netSgst) : 0,

        igst_payable: igstPayable,
        igst_credit:
          netIgst < 0 ? Math.abs(netIgst) : 0,

        total_net_payable: this.round(
          cgstPayable + sgstPayable + igstPayable,
        ),
      },
    };
  }
}
