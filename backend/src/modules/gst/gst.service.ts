import { Injectable, BadRequestException, ConflictException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { TaxRate } from './entities/tax-rate.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';

import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { BillStatus } from '../../shared/enums/bill-status.enum';
import { CreditNote } from '../invoices/entities/credit-note.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { VendorBillItcClassification } from './entities/vendor-bill-itc-classification.entity';
import { ItcStatus } from './entities/itc-status.enum';

@Injectable()
export class GstService {
  constructor(
    @InjectRepository(TaxRate)
    private readonly taxRateRepository: Repository<TaxRate>,

    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,

    @InjectRepository(VendorBill)
    private readonly billRepository: Repository<VendorBill>,
    @InjectRepository(CreditNote)
    private readonly creditNoteRepository: Repository<CreditNote>,
    @InjectRepository(JournalEntryLine)
    private readonly journalLineRepository: Repository<JournalEntryLine>,
    @InjectRepository(ChartOfAccounts)
    private readonly accountRepository: Repository<ChartOfAccounts>,
    @InjectRepository(VendorBillItcClassification)
    private readonly itcRepository: Repository<VendorBillItcClassification>,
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
    if (!data.tax_type || !data.effective_from || data.rate === undefined || data.rate === null) {
      throw new BadRequestException('Tax type, rate, and effective-from date are required');
    }
    const effectiveFrom = new Date(data.effective_from);
    const effectiveTo = data.effective_to ? new Date(data.effective_to) : null;
    if (Number.isNaN(effectiveFrom.getTime()) || (effectiveTo && Number.isNaN(effectiveTo.getTime()))) {
      throw new BadRequestException('Invalid tax-rate effective dates');
    }
    if (effectiveTo && effectiveTo < effectiveFrom) {
      throw new BadRequestException('Effective-to date cannot precede effective-from date');
    }
    if (!Number.isFinite(Number(data.rate)) || Number(data.rate) < 0) {
      throw new BadRequestException('Tax rate must be a non-negative number');
    }
    const existing = await this.taxRateRepository.find({
      where: { tax_type: data.tax_type, is_active: true },
    });
    const sameScope = existing.filter((rate) => !data.hsn_sac || !rate.hsn_sac || rate.hsn_sac === data.hsn_sac);
    const overlaps = sameScope.some((rate) => {
      const existingFrom = new Date(rate.effective_from);
      const existingTo = rate.effective_to ? new Date(rate.effective_to) : null;
      return existingFrom <= (effectiveTo || new Date('9999-12-31')) &&
        (!existingTo || existingTo >= effectiveFrom);
    });
    if (overlaps) throw new ConflictException('An active tax rate already covers this effective period');
    const rate = this.taxRateRepository.create(data);
    return this.taxRateRepository.save(rate);
  }

  async getEffectiveTaxRate(taxType: any, date: string, hsnSac?: string) {
    const when = new Date(date);
    if (Number.isNaN(when.getTime())) throw new BadRequestException('Invalid effective date');
    const rates = await this.taxRateRepository.find({
      where: { tax_type: taxType, is_active: true },
      order: { effective_from: 'DESC' },
    });
    return rates.find((rate) => new Date(rate.effective_from) <= when && (!rate.effective_to || new Date(rate.effective_to) >= when) && (!hsnSac || !rate.hsn_sac || rate.hsn_sac === hsnSac)) || null;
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
    let totalCess = 0;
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
        totalCess += Number(inv.cess_amount) || 0;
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
        cess: Number(inv.cess_amount),
        total_value: Number(inv.total_amount),
      };

      if (inv.customer?.gstin) {
        b2b.push(record);
      } else {
        b2c.push(record);
      }
    }

    const creditNoteQuery = this.creditNoteRepository.createQueryBuilder('cn')
      .where('cn.status != :cancelled', { cancelled: 'CANCELLED' });
    if (startDate) creditNoteQuery.andWhere('cn.credit_note_date >= :startDate', { startDate });
    if (endDate) creditNoteQuery.andWhere('cn.credit_note_date <= :endDate', { endDate });
    const creditNotes = await creditNoteQuery.getMany();
    const creditNoteTotals = creditNotes.reduce((totals, note) => ({
      taxable: totals.taxable + Number(note.taxable_amount || 0),
      cgst: totals.cgst + Number(note.cgst_amount || 0),
      sgst: totals.sgst + Number(note.sgst_amount || 0),
      igst: totals.igst + Number(note.igst_amount || 0),
      cess: totals.cess + Number(note.cess_amount || 0),
      total: totals.total + Number(note.total_amount || 0),
    }), { taxable: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total: 0 });

    const netSummary = {
      total_taxable: Number((totalTaxable - creditNoteTotals.taxable).toFixed(2)),
      total_cgst: Number((totalCgst - creditNoteTotals.cgst).toFixed(2)),
      total_sgst: Number((totalSgst - creditNoteTotals.sgst).toFixed(2)),
      total_igst: Number((totalIgst - creditNoteTotals.igst).toFixed(2)),
      total_cess: Number((totalCess - creditNoteTotals.cess).toFixed(2)),
      total_invoice_value: Number((totalInvoiceValue - creditNoteTotals.total).toFixed(2)),
    };

    return {
      summary: {
        total_invoices: invoices.length,
        total_taxable: netSummary.total_taxable,
        total_cgst: netSummary.total_cgst,
        total_sgst: netSummary.total_sgst,
        total_igst: netSummary.total_igst,
        total_tax: Number(
          (
            netSummary.total_cgst +
            netSummary.total_sgst +
            netSummary.total_igst +
            netSummary.total_cess
          ).toFixed(2),
        ),
        total_invoice_value: netSummary.total_invoice_value,
        total_cess: netSummary.total_cess,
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
      credit_notes: creditNotes.map((note) => ({
        credit_note_number: note.credit_note_number,
        credit_note_date: note.credit_note_date,
        taxable_value: Number(note.taxable_amount),
        cgst: Number(note.cgst_amount),
        sgst: Number(note.sgst_amount),
        igst: Number(note.igst_amount),
        cess: Number(note.cess_amount),
        total_value: Number(note.total_amount),
      })),
      credit_note_totals: Object.fromEntries(Object.entries(creditNoteTotals).map(([key, value]) => [key, Number(Number(value).toFixed(2))])),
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
    const classifications = bills.length
      ? await this.itcRepository.find({ where: { vendor_bill_id: In(bills.map((bill) => bill.id)) } })
      : [];
    const classificationByBill = new Map(classifications.map((classification) => [classification.vendor_bill_id, classification.status]));

    let itmCgst = 0;
    let itmSgst = 0;
    let itmIgst = 0;
    let itmCess = 0;
    let itmTaxable = 0;
    let ineligibleTaxable = 0;
    let ineligibleCgst = 0;
    let ineligibleSgst = 0;
    let ineligibleIgst = 0;
    let blockedTaxable = 0;
    let blockedCgst = 0;
    let blockedSgst = 0;
    let blockedIgst = 0;
    let blockedCess = 0;
    let ineligibleCess = 0;
    let rcmPurchaseCount = 0;
    let rcmPurchaseCgst = 0;
    let rcmPurchaseSgst = 0;
    let rcmPurchaseIgst = 0;
    let rcmPurchaseCess = 0;

    let eligibleItemCount = 0;
    let ineligibleItemCount = 0;

    for (const b of bills) {
      const status = classificationByBill.get(b.id) || ItcStatus.UNREVIEWED;
      const taxable = Number(b.taxable_amount) || 0;
      const cgst = Number(b.cgst_amount) || 0;
      const sgst = Number(b.sgst_amount) || 0;
      const igst = Number(b.igst_amount) || 0;
      const cess = Number(b.cess_amount) || 0;

      if (b.is_reverse_charge) {
        rcmPurchaseCount += 1;
        rcmPurchaseCgst += cgst;
        rcmPurchaseSgst += sgst;
        rcmPurchaseIgst += igst;
        rcmPurchaseCess += cess;
      }

      if (status === ItcStatus.ELIGIBLE) {
        if (Array.isArray(b.items) && b.items.length > 0) {
          let billHasEligibleItem = false;
          for (const item of b.items) {
            if (item.eligible_itc === false) {
              ineligibleItemCount += 1;
              ineligibleTaxable += Number(item.taxable_value) || 0;
              ineligibleCgst += Number(item.cgst_amount) || 0;
              ineligibleSgst += Number(item.sgst_amount) || 0;
              ineligibleIgst += Number(item.igst_amount) || 0;
              continue;
            }
            billHasEligibleItem = true;
            eligibleItemCount += 1;
            itmTaxable += Number(item.taxable_value) || 0;
            itmCgst += Number(item.cgst_amount) || 0;
            itmSgst += Number(item.sgst_amount) || 0;
            itmIgst += Number(item.igst_amount) || 0;
          }
          if (billHasEligibleItem) {
            itmCess += cess;
          } else {
            ineligibleCess += cess;
          }
        } else {
          eligibleItemCount += 1;
          itmTaxable += taxable;
          itmCgst += cgst;
          itmSgst += sgst;
          itmIgst += igst;
          itmCess += cess;
        }
      } else if (status === ItcStatus.INELIGIBLE) {
        ineligibleItemCount += Array.isArray(b.items) && b.items.length > 0 ? b.items.length : 1;
        ineligibleTaxable += taxable;
        ineligibleCgst += cgst;
        ineligibleSgst += sgst;
        ineligibleIgst += igst;
        ineligibleCess += cess;
      } else {
        blockedTaxable += taxable;
        blockedCgst += cgst;
        blockedSgst += sgst;
        blockedIgst += igst;
        blockedCess += cess;
      }
    }

    itmTaxable = this.round(itmTaxable);
    itmCgst = this.round(itmCgst);
    itmSgst = this.round(itmSgst);
    itmIgst = this.round(itmIgst);
    itmCess = this.round(itmCess);

    const outputCgst = gstr1.summary.total_cgst;
    const outputSgst = gstr1.summary.total_sgst;
    const outputIgst = gstr1.summary.total_igst;
    const outputCess = gstr1.summary.total_cess || 0;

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
        cess: outputCess,
        total_output_tax: gstr1.summary.total_tax,
      },
      recipient_reverse_charge_liability: gstr1.summary.recipient_reverse_charge,
      eligible_itc: {
        taxable_value: itmTaxable,
        cgst: itmCgst,
        sgst: itmSgst,
        igst: itmIgst,
        cess: itmCess,
        total_itc: this.round(itmCgst + itmSgst + itmIgst + itmCess),
        eligible_item_count: eligibleItemCount,
        ineligible_item_count: ineligibleItemCount,
      },
      ineligible_itc: {
        taxable_value: this.round(ineligibleTaxable),
        cgst: this.round(ineligibleCgst),
        sgst: this.round(ineligibleSgst),
        igst: this.round(ineligibleIgst),
        cess: this.round(ineligibleCess),
        total_itc: this.round(ineligibleCgst + ineligibleSgst + ineligibleIgst + ineligibleCess),
      },
      unreviewed_itc: {
        taxable_value: this.round(blockedTaxable),
        cgst: this.round(blockedCgst),
        sgst: this.round(blockedSgst),
        igst: this.round(blockedIgst),
        cess: this.round(blockedCess),
        total_itc: this.round(blockedCgst + blockedSgst + blockedIgst + blockedCess),
      },
      itc_warning:
        blockedTaxable || blockedCgst || blockedSgst || blockedIgst || blockedCess
          ? 'Unreviewed and blocked vendor bills are excluded from eligible ITC until accountant review.'
          : undefined,
      purchase_reverse_charge_liability: {
        invoice_count: rcmPurchaseCount,
        cgst: this.round(rcmPurchaseCgst),
        sgst: this.round(rcmPurchaseSgst),
        igst: this.round(rcmPurchaseIgst),
        cess: this.round(rcmPurchaseCess),
        total_tax: this.round(rcmPurchaseCgst + rcmPurchaseSgst + rcmPurchaseIgst + rcmPurchaseCess),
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

  async classifyVendorBill(vendorBillId: string, status: ItcStatus, userId: string, notes?: string) {
    if (!Object.values(ItcStatus).includes(status) || status === ItcStatus.UNREVIEWED) {
      throw new BadRequestException('A reviewed vendor bill must be ELIGIBLE, INELIGIBLE, or BLOCKED');
    }
    const bill = await this.billRepository.findOne({ where: { id: vendorBillId } });
    if (!bill) throw new BadRequestException('Vendor bill not found');
    let classification = await this.itcRepository.findOne({ where: { vendor_bill_id: vendorBillId } });
    classification = classification || this.itcRepository.create({ vendor_bill_id: vendorBillId });
    classification.status = status; classification.reviewed_by_id = userId; classification.reviewed_at = new Date(); classification.notes = notes || null;
    return this.itcRepository.save(classification);
  }

  async getGstSummary(startDate?: string, endDate?: string) {
    const [gstr1, gstr3b] = await Promise.all([this.getGstr1Report(startDate, endDate), this.getGstr3bReport(startDate, endDate)]);
    const accountCodes = ['1200', '1201', '1202', '2100', '2101', '2102'];
    const accounts = await this.accountRepository.find({ where: accountCodes.map((code) => ({ code })) });
    const ledger = await Promise.all(accounts.map(async (account) => {
      const query = this.journalLineRepository.createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accountId', { accountId: account.id })
        .andWhere('entry.status IN (:...statuses)', { statuses: [JournalStatus.POSTED, JournalStatus.REVERSED] });
      if (startDate) query.andWhere('entry.posting_date >= :startDate', { startDate });
      if (endDate) query.andWhere('entry.posting_date <= :endDate', { endDate });
      const totals = await query.select('COALESCE(SUM(line.debit), 0)', 'debit').addSelect('COALESCE(SUM(line.credit), 0)', 'credit').getRawOne();
      return { code: account.code, name: account.name, debit: Number(totals.debit), credit: Number(totals.credit) };
    }));
    const ledgerTotals = ledger.reduce((totals, row) => ({ debit: totals.debit + row.debit, credit: totals.credit + row.credit }), { debit: 0, credit: 0 });
    const ledgerByCode = new Map(ledger.map((row) => [row.code, row]));
    const liabilityBalance = (code: string) => {
      const row = ledgerByCode.get(code);
      return Number(((row?.credit || 0) - (row?.debit || 0)).toFixed(2));
    };
    const assetBalance = (code: string) => {
      const row = ledgerByCode.get(code);
      return Number(((row?.debit || 0) - (row?.credit || 0)).toFixed(2));
    };
    const ledgerOutput = {
      cgst: liabilityBalance('2100'),
      sgst: liabilityBalance('2101'),
      igst: liabilityBalance('2102'),
    };
    const ledgerInput = {
      cgst: assetBalance('1200'),
      sgst: assetBalance('1201'),
      igst: assetBalance('1202'),
    };
    const outputDifference = {
      cgst: Number((ledgerOutput.cgst - gstr1.summary.total_cgst).toFixed(2)),
      sgst: Number((ledgerOutput.sgst - gstr1.summary.total_sgst).toFixed(2)),
      igst: Number((ledgerOutput.igst - gstr1.summary.total_igst).toFixed(2)),
    };
    const inputDifference = {
      cgst: Number((ledgerInput.cgst - gstr3b.eligible_itc.cgst).toFixed(2)),
      sgst: Number((ledgerInput.sgst - gstr3b.eligible_itc.sgst).toFixed(2)),
      igst: Number((ledgerInput.igst - gstr3b.eligible_itc.igst).toFixed(2)),
    };
    const hasDifference = Object.values(outputDifference).some((value) => Math.abs(value) >= 0.01) ||
      Object.values(inputDifference).some((value) => Math.abs(value) >= 0.01);
    return {
      gstr1,
      gstr3b,
      gst_ledger: ledger,
      ledger_totals: ledgerTotals,
      reconciliation: {
        output_tax_reported: gstr1.summary.total_tax,
        input_tax_claimed: gstr3b.eligible_itc.total_itc,
        ledger_output: ledgerOutput,
        ledger_input: ledgerInput,
        output_difference: outputDifference,
        input_difference: inputDifference,
        ledger_difference: Number((ledgerTotals.debit - ledgerTotals.credit).toFixed(2)),
        status: hasDifference ? 'DIFFERENCE' : 'BALANCED',
        warning: 'Cess and reverse-charge ledger mappings require configured accounts before they can be reconciled separately.',
      },
    };
  }
}
