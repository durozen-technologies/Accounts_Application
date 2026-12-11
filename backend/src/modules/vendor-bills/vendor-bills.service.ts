
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

import { Vendor } from '../vendors/entities/vendor.entity';
import { CreateVendorBillDto } from './dto/create-vendor-bill.dto';
import { VendorBillItem } from './entities/vendor-bill-item.entity';
import { VendorBill } from './entities/vendor-bill.entity';

import { BillStatus } from '../../shared/enums/bill-status.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { Role } from '../../shared/enums/role.enum';
import { TaxRate } from '../gst/entities/tax-rate.entity';
import { TaxType } from '../../shared/enums/tax-type.enum';
import { generateDraftNumber } from '../../shared/utils/draft-number.util';
import {
  getBusinessDateInIndia,
  getDueDateAgeing,
} from '../../shared/utils/ageing.util';

import { VendorPaymentAllocation } from '../payables/entities/vendor-payment-allocation.entity';
import { CompanyPdfHeader } from '../company/company-pdf-header';
import { CompanyPdfFooter } from '../company/company-pdf-footer';
import PDFDocument from 'pdfkit';

@Injectable()
export class VendorBillsService {
  constructor(
    @InjectRepository(VendorBill)
    private readonly billRepository: Repository<VendorBill>,

    @InjectRepository(VendorBillItem)
    private readonly itemRepository: Repository<VendorBillItem>,

    @InjectRepository(Vendor)
    private readonly vendorRepository: Repository<Vendor>,

    @InjectRepository(VendorPaymentAllocation)
    private readonly paymentAllocationRepository: Repository<VendorPaymentAllocation>,

    private readonly dataSource: DataSource,
    private readonly companyService: CompanyService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,

    private readonly accountingService?: AccountingService,

    @InjectRepository(TaxRate)
    private readonly taxRateRepository?: Repository<TaxRate>,
  ) {}

  private round(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private async effectiveRate(
    type: TaxType,
    date: string | Date,
    hsnSac?: string,
  ): Promise<number | null> {
    if (!this.taxRateRepository) return null;

    const when = new Date(date);

    const rates = await this.taxRateRepository.find({
      where: { tax_type: type, is_active: true },
      order: { effective_from: 'DESC' },
    });

    return (
      rates.find(
        (rate) =>
          new Date(rate.effective_from) <= when &&
          (!rate.effective_to || new Date(rate.effective_to) >= when) &&
          (!hsnSac || !rate.hsn_sac || rate.hsn_sac === hsnSac),
      )?.rate ?? null
    );
  }

  /**
   * Creates a safe snapshot for audit history.
   */
  private createAuditSnapshot(bill: VendorBill) {
    return {
      id: bill.id,
      bill_number: bill.bill_number,
      vendor_id: bill.vendor_id,
      vendor_bill_number: bill.vendor_bill_number,
      bill_date: bill.bill_date,
      due_date: bill.due_date,
      subtotal: bill.subtotal,
      taxable_amount: bill.taxable_amount,
      cgst_amount: bill.cgst_amount,
      sgst_amount: bill.sgst_amount,
      igst_amount: bill.igst_amount,
      total_amount: bill.total_amount,
      amount_paid: bill.amount_paid,
      balance_due: bill.balance_due,
      status: bill.status,
      financial_year_id: bill.financial_year_id,
      created_by_id: bill.created_by_id,
      journal_entry_id: bill.journal_entry_id,
      notes: bill.notes,
      items: (bill.items || []).map((item) => ({
        id: item.id,
        account_id: item.account_id,
        description: item.description,
        hsn_sac: item.hsn_sac,
        quantity: item.quantity,
        unit_price: item.unit_price,
        taxable_value: item.taxable_value,
        tax_rate: item.tax_rate,
        cgst_amount: item.cgst_amount,
        sgst_amount: item.sgst_amount,
        igst_amount: item.igst_amount,
        total_amount: item.total_amount,
        eligible_itc: item.eligible_itc,
      })),
    };
  }

  private async activeFinancialYear() {
    const fy = await this.companyService.getActiveFinancialYear();

    if (!fy) {
      throw new BadRequestException('No active financial year found');
    }

    return fy;
  }

  private dateOnly(value: Date | string): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).slice(0, 10);
  }

  private validateActiveFinancialYearDate(
    date: Date,
    label: string,
    financialYear: {
      start_date: Date | string;
      end_date: Date | string;
      name: string;
    },
  ): void {
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid ${label}`);
    }

    const dateValue = this.dateOnly(date);
    const startDate = this.dateOnly(financialYear.start_date);
    const endDate = this.dateOnly(financialYear.end_date);

    if (dateValue < startDate || dateValue > endDate) {
      throw new BadRequestException(
        `${label} must be within active financial year ${financialYear.name} (${startDate} to ${endDate})`,
      );
    }
  }

  /**
   * Lock only the main vendor bill row.
   * Load relations separately to avoid PostgreSQL's
   * FOR UPDATE error on the nullable side of an outer join.
   */
  private async findBillForUpdate(
    manager: EntityManager,
    id: string,
    relations: string[] = [],
  ): Promise<VendorBill | null> {
    const repository = manager.getRepository(VendorBill);

    const bill = await repository
      .createQueryBuilder('bill')
      .setLock('pessimistic_write', undefined, ['bill'])
      .where('bill.id = :id', { id })
      .getOne();

    if (!bill) {
      return null;
    }

    if (relations.length > 0) {
      const loadedBill = await repository.findOne({
        where: { id },
        relations,
      });

      return loadedBill;
    }

    return bill;
  }

  private async generateBillNumber(
    manager: EntityManager,
    fyId: string,
    fyName: string,
  ) {
    await manager.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      [`accounts_software_vendor_bill_sequence:${fyId}`],
    );

    const result = await manager
      .getRepository(VendorBill)
      .createQueryBuilder('bill')
      .select(
        `COALESCE(MAX(CAST(SUBSTRING(bill.bill_number FROM '[0-9]+$') AS INTEGER)), 0)`,
        'sequence',
      )
      .where('bill.financial_year_id = :fyId', { fyId })
      .andWhere(`bill.bill_number ~ '[0-9]+$'`)
      .getRawOne();

    const sequence = Number(result?.sequence || 0) + 1;

    return `DZT/PUR/${fyName}/${String(sequence).padStart(4, '0')}`;
  }

  // CREATE VENDOR BILL
  async create(
    dto: CreateVendorBillDto,
    userId: string,
    userRole: Role,
  ) {
    if (!dto.items?.length) {
      throw new BadRequestException(
        'At least one bill item is required',
      );
    }

    const vendor = await this.vendorRepository.findOne({
      where: { id: dto.vendor_id },
    });

    if (!vendor) {
      throw new NotFoundException(
        `Vendor with ID ${dto.vendor_id} not found`,
      );
    }

    const supplierNumber = dto.vendor_bill_number?.trim();

    if (!supplierNumber) {
      throw new BadRequestException(
        'Vendor bill number is required',
      );
    }

    if (dto.override_duplicate && userRole !== Role.CEO) {
      throw new ForbiddenException(
        'Only CEO can override duplicate vendor bills.',
      );
    }

    if (
      dto.override_duplicate &&
      !dto.override_reason?.trim()
    ) {
      throw new BadRequestException(
        'Override reason is required.',
      );
    }

    const existing = await this.billRepository.findOne({
      where: {
        vendor_id: dto.vendor_id,
        vendor_bill_number: supplierNumber,
      },
    });

    if (existing && !dto.override_duplicate) {
      throw new ConflictException(
        'This supplier bill number already exists for this vendor.',
      );
    }

    const fy = await this.activeFinancialYear();
    const settings = await this.companyService.getSettings();

    const intraState =
      String(vendor.state_code) === String(settings.state_code);

    const billDate = dto.bill_date
      ? new Date(dto.bill_date)
      : new Date();

    const dueDate = dto.due_date
      ? new Date(dto.due_date)
      : billDate;

    if (
      Number.isNaN(billDate.getTime()) ||
      Number.isNaN(dueDate.getTime())
    ) {
      throw new BadRequestException(
        'Invalid bill date or due date',
      );
    }

    this.validateActiveFinancialYearDate(billDate, 'Bill date', fy);
    this.validateActiveFinancialYearDate(dueDate, 'Due date', fy);

    if (dueDate.getTime() < billDate.getTime()) {
      throw new BadRequestException(
        'Due date cannot be before bill date',
      );
    }

    if ((dto as any).is_reverse_charge) {
      throw new BadRequestException(
        'Reverse-charge vendor bills require approved RCM ledger mappings before posting',
      );
    }

    let subtotal = 0;
    let cgst = 0;
    let sgst = 0;
    let igst = 0;

    const items = await Promise.all(
      dto.items.map(async (item) => {
        const taxable = this.round(
          Number(
            item.taxable_value ??
              Number(item.quantity) * Number(item.unit_price),
          ),
        );

        let rawTaxRate = item.tax_rate;

        if (rawTaxRate === undefined || rawTaxRate === null) {
          const fallbackRate = intraState
            ? ((await this.effectiveRate(
                TaxType.CGST,
                billDate,
                item.hsn_sac,
              )) || 0) +
              ((await this.effectiveRate(
                TaxType.SGST,
                billDate,
                item.hsn_sac,
              )) || 0)
            : await this.effectiveRate(
                TaxType.IGST,
                billDate,
                item.hsn_sac,
              );

          rawTaxRate = fallbackRate ?? 0;
        }

        const taxRate = this.round(Number(rawTaxRate) || 0);
        const tax = this.round((taxable * taxRate) / 100);

        let itemCgst = 0;
        let itemSgst = 0;
        let itemIgst = 0;

        if (intraState) {
          itemCgst = this.round(tax / 2);
          itemSgst = this.round(tax - itemCgst);

          cgst = this.round(cgst + itemCgst);
          sgst = this.round(sgst + itemSgst);
        } else {
          itemIgst = tax;
          igst = this.round(igst + itemIgst);
        }

        subtotal = this.round(subtotal + taxable);

        return this.itemRepository.create({
          account_id: item.account_id,
          description: item.description,
          hsn_sac: item.hsn_sac,
          quantity: Number(item.quantity) || 1,
          unit_price: this.round(
            Number(item.unit_price) || taxable,
          ),
          taxable_value: taxable,
          tax_rate: taxRate,
          cgst_amount: itemCgst,
          sgst_amount: itemSgst,
          igst_amount: itemIgst,
          total_amount: this.round(taxable + tax),
          eligible_itc: item.eligible_itc !== false,
        });
      }),
    );

    const totalAmount = this.round(
      subtotal + cgst + sgst + igst,
    );

    const bill = this.billRepository.create({
      bill_number: '',
      vendor_id: vendor.id,
      vendor_bill_number: supplierNumber,
      bill_date: billDate,
      due_date: dueDate,
      subtotal: this.round(subtotal),
      taxable_amount: this.round(subtotal),
      cgst_amount: this.round(cgst),
      sgst_amount: this.round(sgst),
      igst_amount: this.round(igst),
      total_amount: totalAmount,
      amount_paid: 0,
      balance_due: totalAmount,
      status: BillStatus.DRAFT,
      financial_year_id: fy.id,
      created_by_id: userId,
      notes: dto.notes,
      items,
    });

    const saved = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [
          `accounts_software_vendor_supplier_invoice:${dto.vendor_id}:${supplierNumber}`,
        ],
      );

      const duplicateInTransaction = await manager
        .getRepository(VendorBill)
        .findOne({
          where: {
            vendor_id: dto.vendor_id,
            vendor_bill_number: supplierNumber,
          },
        });

      if (duplicateInTransaction && !dto.override_duplicate) {
        throw new ConflictException(
          'This supplier bill number already exists for this vendor.',
        );
      }

      bill.draft_number =
        dto.status === 'POSTED'
          ? null
          : await generateDraftNumber(manager);

      bill.bill_number = await this.generateBillNumber(
        manager,
        fy.id,
        fy.name,
      );

      return manager.getRepository(VendorBill).save(bill);
    });

    await this.auditService.log({
      user_id: userId,
      action: 'CREATE_VENDOR_BILL',
      entity_type: 'VENDOR_BILL',
      entity_id: saved.id,
      old_values: null,
      new_values: this.createAuditSnapshot(saved),
    });

    if (existing && dto.override_duplicate) {
      await this.auditService.log({
        user_id: userId,
        action: 'DUPLICATE_VENDOR_BILL_OVERRIDE',
        entity_type: 'VENDOR_BILL',
        entity_id: saved.id,
        old_values: {
          duplicate_bill_id: existing.id,
          vendor_bill_number: supplierNumber,
        },
        new_values: {
          new_bill_id: saved.id,
          override_reason: dto.override_reason!.trim(),
        },
      });
    }

    if (dto.status === 'POSTED') {
      return this.postBill(saved.id, userId);
    }

    return saved;
  }

  // GET VENDOR BILL SUMMARY
  async getSummary() {
    const counts = await this.billRepository
      .createQueryBuilder('bill')
      .select('COUNT(*)', 'total_bills')
      .addSelect(
        `COUNT(*) FILTER (WHERE bill.status = 'DRAFT')`,
        'draft_bills',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE bill.status = 'POSTED')`,
        'posted_bills',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE bill.status = 'PARTIALLY_PAID')`,
        'partially_paid_bills',
      )
      .addSelect(
        `COALESCE(SUM(bill.total_amount), 0)`,
        'total_amount',
      )
      .addSelect(
        `COALESCE(SUM(CASE WHEN bill.status IN ('POSTED', 'PARTIALLY_PAID') THEN bill.balance_due ELSE 0 END), 0)`,
        'total_outstanding',
      )
      .getRawOne();

    return {
      total_bills: Number(counts?.total_bills || 0),
      draft_bills: Number(counts?.draft_bills || 0),
      posted_bills: Number(counts?.posted_bills || 0),
      partially_paid_bills: Number(counts?.partially_paid_bills || 0),
      total_amount: this.round(Number(counts?.total_amount || 0)),
      total_outstanding: this.round(
        Number(counts?.total_outstanding || 0),
      ),
    };
  }

  // LIST VENDOR BILLS
  async findAll(query?: any) {
    const ageingToday = getBusinessDateInIndia();
    const qb = this.billRepository
      .createQueryBuilder('bill')
      .leftJoinAndSelect('bill.vendor', 'vendor')
      .leftJoinAndSelect('bill.items', 'items');

    if (query?.vendor_id) {
      qb.andWhere('bill.vendor_id = :vendorId', {
        vendorId: query.vendor_id,
      });
    }

    if (query?.forPayment === 'true') {
      qb.andWhere('bill.status IN (:...paymentStatuses)', {
        paymentStatuses: [
          BillStatus.POSTED,
          BillStatus.PARTIALLY_PAID,
        ],
      });

      qb.andWhere(
        '(bill.total_amount - COALESCE(bill.amount_paid, 0)) > 0',
      );
    } else if (query?.forAgeing === 'true') {
      qb.andWhere('bill.status IN (:...ageingStatuses)', {
        ageingStatuses: [
          BillStatus.POSTED,
          BillStatus.PARTIALLY_PAID,
        ],
      });
      qb.andWhere('bill.balance_due > 0');

      const ageingBucket = query.ageingBucket || 'ALL';
      const overdueDays = '(CAST(:ageingToday AS date) - bill.due_date)';

      switch (ageingBucket) {
        case 'ALL':
          break;
        case 'CURRENT':
          qb.andWhere(`${overdueDays} <= 0`, { ageingToday });
          break;
        case 'DAYS_1_30':
          qb.andWhere(
            `${overdueDays} >= 1 AND ${overdueDays} <= 30`,
            { ageingToday },
          );
          break;
        case 'DAYS_31_60':
          qb.andWhere(
            `${overdueDays} >= 31 AND ${overdueDays} <= 60`,
            { ageingToday },
          );
          break;
        case 'DAYS_61_90':
          qb.andWhere(
            `${overdueDays} >= 61 AND ${overdueDays} <= 90`,
            { ageingToday },
          );
          break;
        case 'ABOVE_90':
          qb.andWhere(`${overdueDays} > 90`, { ageingToday });
          break;
        default:
          throw new BadRequestException('Invalid vendor bill ageing bucket.');
      }
    } else if (query?.status) {
      qb.andWhere('bill.status = :status', {
        status: query.status,
      });
    }

    const search =
      typeof query?.search === 'string' ? query.search.trim() : '';
    if (search) {
      qb.andWhere(
        '(vendor.name ILIKE :search OR bill.bill_number ILIKE :search OR bill.vendor_bill_number ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    if (query?.startDate) {
      qb.andWhere('bill.bill_date >= :startDate', {
        startDate: query.startDate,
      });
    }

    if (query?.endDate) {
      qb.andWhere('bill.bill_date <= :endDate', {
        endDate: query.endDate,
      });
    }

    const bills = await qb.orderBy('bill.bill_date', 'DESC').getMany();
    if (query?.forAgeing !== 'true') {
      return bills;
    }

    return bills.map((bill) => ({
      ...bill,
      ...getDueDateAgeing(bill.due_date, ageingToday),
    }));
  }

  // VIEW SINGLE BILL
  async findOne(id: string) {
    const bill = await this.billRepository.findOne({
      where: { id },
      relations: ['vendor', 'items'],
    });

    if (!bill) {
      throw new NotFoundException(
        `Vendor bill with ID ${id} not found`,
      );
    }

    return bill;
  }

  async generatePurchaseBillPdf(
    billId: string,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const bill = await this.findOne(billId);
    const displayNumber =
      bill.status === BillStatus.DRAFT
        ? bill.draft_number || bill.bill_number
        : bill.bill_number;
    const branding =
      await CompanyPdfHeader.loadBranding(this.companyService);

    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 0,
        bufferPages: true,
      });
      const chunks: Buffer[] = [];

      doc.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const colors = {
        teal: '#173e48',
        ink: '#17223a',
        muted: '#758195',
        light: '#f6f8fb',
        panel: '#fbfcfd',
        border: '#e8edf3',
        red: '#d75a67',
      };
      const left = 26;
      const right = doc.page.width - 26;
      const width = right - left;

      const formatINR = (
        value: number | string | null | undefined,
      ): string =>
        `INR ${new Intl.NumberFormat('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(Number(value) || 0)}`;

      const formatDate = (
        value: Date | string | null | undefined,
      ): string => {
        if (!value) return '-';
        const dateValue =
          value instanceof Date
            ? value.toISOString().slice(0, 10)
            : String(value).slice(0, 10);
        const date = new Date(`${dateValue}T12:00:00`);
        return Number.isNaN(date.getTime())
          ? '-'
          : new Intl.DateTimeFormat('en-IN', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            }).format(date);
      };

      const companyGstin = branding.gstin.trim();
      const billBranding = {
        ...branding,
        gstin: companyGstin
          ? `GSTIN: ${companyGstin.replace(/^GSTIN:\s*/i, '')}`
          : '',
      };

      const pageBottom = doc.page.height - 42;
      const drawPageFrame = () => {
        doc
          .lineWidth(0.7)
          .roundedRect(16, 16, doc.page.width - 32, doc.page.height - 32, 4)
          .strokeColor(colors.border)
          .stroke();
      };
      const drawPageHeader = (includeTitle = true) => {
        drawPageFrame();
        CompanyPdfHeader.drawPdfKitHeader(doc, billBranding, {
          left,
          top: 24,
          logoWidth: 48,
          logoHeight: 40,
          textWidth: 360,
          title: includeTitle ? 'PURCHASE BILL' : undefined,
          titleYOffset: includeTitle ? 8 : 0,
        });
      };
      drawPageHeader();

      let y = 100;
      const vendorWidth = 330;
      const billBoxWidth = width - vendorWidth - 10;
      const detailsHeight = 82;

      doc.roundedRect(left, y, vendorWidth, detailsHeight, 5)
        .fillAndStroke(colors.panel, colors.border);
      doc.roundedRect(left + vendorWidth + 10, y, billBoxWidth, detailsHeight, 5)
        .fillAndStroke(colors.panel, colors.border);

      doc.font('Helvetica-Bold').fontSize(7).fillColor(colors.muted)
        .text('VENDOR', left + 12, y + 10);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(colors.ink)
        .text(bill.vendor?.name || '-', left + 12, y + 24, {
          width: vendorWidth - 24,
          height: 12,
          ellipsis: true,
          lineBreak: false,
        });
      doc.font('Helvetica').fontSize(7).fillColor(colors.muted)
        .text(bill.vendor?.address || '-', left + 12, y + 39, {
          width: vendorWidth - 24,
          height: 18,
          ellipsis: true,
          lineBreak: false,
        });
      doc.font('Helvetica').fontSize(7).fillColor(colors.muted)
        .text(bill.vendor?.gstin ? `GSTIN: ${bill.vendor.gstin}` : 'GSTIN: -',
          left + 12, y + 59, {
            width: vendorWidth - 24,
            height: 10,
            ellipsis: true,
            lineBreak: false,
          });

      const billDetailsX = left + vendorWidth + 22;
      doc.font('Helvetica-Bold').fontSize(7).fillColor(colors.muted)
        .text('BILL DETAILS', billDetailsX, y + 10);
      const details = [
        ['Purchase Bill No.', displayNumber],
        ['Vendor Invoice No.', bill.vendor_bill_number || '-'],
        ['Bill Date', formatDate(bill.bill_date)],
        ['Due Date', formatDate(bill.due_date)],
        ['Status', bill.status.replace(/_/g, ' ')],
      ];
      const detailRowSpacing = 10.5;
      const detailBlockStartY = y + 26;
      details.forEach(([label, value], index) => {
        const detailY = detailBlockStartY + index * detailRowSpacing;
        doc.font('Helvetica').fontSize(6.7).fillColor(colors.muted)
          .text(`${label}:`, billDetailsX, detailY, {
            width: 76,
            height: 9,
            lineBreak: false,
            ellipsis: true,
          });
        doc.font('Helvetica-Bold').fontSize(6.7).fillColor(colors.ink)
          .text(value, billDetailsX + 82, detailY, {
            width: billBoxWidth - 106,
            height: 9,
            align: 'right',
            lineBreak: false,
            ellipsis: true,
          });
      });

      y += detailsHeight + 12;
      const itemWidths = [34, 195, 48, 78, 112, 50];
      const itemLabels = [
        '#',
        'PURCHASE ITEM / DESCRIPTION',
        'QTY',
        'RATE',
        'TAXABLE',
        'TAX',
      ];
      const drawItemHeader = () => {
        doc.roundedRect(left, y, width, 22, 3).fill(colors.light);
        let x = left;
        itemLabels.forEach((label, index) => {
          doc.font('Helvetica-Bold').fontSize(6.3).fillColor(colors.muted)
            .text(label, x + 5, y + 7, {
              width: itemWidths[index] - 10,
              align: index >= 2 ? 'right' : 'left',
              lineBreak: false,
              ellipsis: true,
            });
          x += itemWidths[index];
        });
        y += 22;
      };

      drawItemHeader();
      const items = bill.items || [];
      if (items.length === 0) {
        doc.rect(left, y, width, 28).fillAndStroke('#ffffff', colors.border);
        doc.font('Helvetica').fontSize(8).fillColor(colors.muted)
          .text('No purchase item details.', left + 8, y + 9);
        y += 28;
      } else {
        items.forEach((item, index) => {
          const descriptionWidth = itemWidths[1] - 12;
          const descriptionHeight = doc.font('Helvetica').fontSize(7)
            .heightOfString(item.description || '-', {
              width: descriptionWidth,
              lineGap: 1,
            });
          const rowHeight = Math.max(24, descriptionHeight + 12);
          if (y + rowHeight > pageBottom) {
            doc.addPage({ size: 'A4', margin: 0 });
            drawPageHeader(false);
            y = 92;
            drawItemHeader();
          }
          doc.rect(left, y, width, rowHeight).fillAndStroke(
            index % 2 === 0 ? '#ffffff' : colors.panel,
            colors.border,
          );
          const values = [
            String(index + 1),
            item.description || '-',
            Number(item.quantity || 0).toFixed(3),
            formatINR(item.unit_price),
            formatINR(item.taxable_value),
            `${Number(item.tax_rate || 0).toFixed(2)}%`,
          ];
          let x = left;
          values.forEach((value, column) => {
            doc.font(column === 4 ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(6.8)
              .fillColor(column === 4 ? colors.ink : colors.muted)
              .text(value, x + 5, y + 6, {
                width: itemWidths[column] - 10,
                height: rowHeight - 10,
                align: column >= 2 ? 'right' : 'left',
                lineBreak: column === 1,
                ellipsis: column !== 1,
                lineGap: 1,
              });
            x += itemWidths[column];
          });
          y += rowHeight;
        });
      }

      y += 12;
      const taxableAmount = Number(bill.taxable_amount) || 0;
      const cgstAmount = Number(bill.cgst_amount) || 0;
      const sgstAmount = Number(bill.sgst_amount) || 0;
      const igstAmount = Number(bill.igst_amount) || 0;
      const totalGst = cgstAmount + sgstAmount + igstAmount;
      const totals: Array<[string, string, boolean]> = [
        ['Taxable Amount', formatINR(taxableAmount), false],
        ['CGST', formatINR(cgstAmount), false],
        ['SGST', formatINR(sgstAmount), false],
        ['IGST', formatINR(igstAmount), false],
        ['Total GST', formatINR(totalGst), true],
        ['Bill Total', formatINR(bill.total_amount), true],
        ['Amount Paid', formatINR(bill.amount_paid), false],
        ['Balance Due', formatINR(bill.balance_due), true],
      ];
      const summaryHeight = totals.length * 22;
      const notesHeight = bill.notes ? 52 : 0;
      if (y + summaryHeight + notesHeight + 20 > pageBottom) {
        doc.addPage({ size: 'A4', margin: 0 });
        drawPageHeader(false);
        y = 92;
      }

      const totalsWidth = 187;
      const totalsX = right - totalsWidth;
      totals.forEach(([label, value, emphasized], index) => {
        const rowY = y + index * 22;
        doc.rect(totalsX, rowY, totalsWidth, 22).fillAndStroke(
          emphasized ? colors.light : '#ffffff',
          colors.border,
        );
        doc.font(emphasized ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(emphasized ? 8 : 7)
          .fillColor(emphasized ? colors.ink : colors.muted)
          .text(label, totalsX + 8, rowY + 7, {
            width: 85,
            height: 9,
            lineBreak: false,
          });
        doc.font(emphasized ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(emphasized ? 8 : 7)
          .fillColor(emphasized && label === 'Balance Due' ? colors.red : colors.ink)
          .text(value, totalsX + 96, rowY + 7, {
            width: totalsWidth - 104,
            height: 9,
            align: 'right',
            lineBreak: false,
          });
      });

      y += summaryHeight + 12;
      if (bill.notes) {
        doc.font('Helvetica-Bold').fontSize(7).fillColor(colors.muted)
          .text('Notes', left, y);
        doc.font('Helvetica').fontSize(7).fillColor(colors.ink)
          .text(String(bill.notes), left, y + 10, {
            width: width - totalsWidth - 12,
            height: 38,
            ellipsis: true,
            lineBreak: true,
          });
        y += 52;
      }

      CompanyPdfFooter.draw(doc, billBranding.pdfFooterText, y + 10);
      CompanyPdfHeader.addPdfKitPageNumbers(doc, billBranding);
      doc.end();
    });

    const safeNumber = displayNumber.replace(
      /[^a-zA-Z0-9-]/g,
      '-',
    );
    return {
      filename: `Purchase-Bill-${safeNumber || 'bill'}.pdf`,
      buffer,
    };
  }

  // UPDATE DRAFT BILL
  async updateDraft(
    id: string,
    dto: Partial<CreateVendorBillDto>,
    userId: string,
  ) {
    const outcome = await this.dataSource.transaction(async (manager) => {
      const bill = await this.findBillForUpdate(
        manager,
        id,
        ['items'],
      );

      if (!bill) {
        throw new NotFoundException(
          `Vendor bill with ID ${id} not found`,
        );
      }

      if (bill.status !== BillStatus.DRAFT) {
        throw new BadRequestException(
          'Only draft vendor bills can be updated',
        );
      }

      if (
        bill.journal_entry_id ||
        Number(bill.amount_paid) > 0
      ) {
        throw new BadRequestException(
          'This bill has accounting or payment records and cannot be edited',
        );
      }

      const allocationCount = await manager.count(
        VendorPaymentAllocation,
        { where: { bill_id: id } },
      );

      if (allocationCount > 0) {
        throw new BadRequestException(
          'This bill has payment allocations and cannot be edited',
        );
      }

      if (dto.status && dto.status !== 'DRAFT') {
        throw new BadRequestException(
          'Use the post endpoint to post a vendor bill',
        );
      }

      const oldValues = this.createAuditSnapshot(bill);

      const vendorId = dto.vendor_id ?? bill.vendor_id;

      const vendor = await manager.findOne(Vendor, {
        where: { id: vendorId },
      });

      if (!vendor) {
        throw new NotFoundException(
          `Vendor with ID ${vendorId} not found`,
        );
      }

      const supplierNumber =
        dto.vendor_bill_number !== undefined
          ? dto.vendor_bill_number.trim()
          : bill.vendor_bill_number?.trim();

      if (!supplierNumber) {
        throw new BadRequestException(
          'Vendor bill number is required',
        );
      }

      const duplicate = await manager.findOne(VendorBill, {
        where: {
          vendor_id: vendorId,
          vendor_bill_number: supplierNumber,
        },
      });

      if (duplicate && duplicate.id !== bill.id) {
        throw new ConflictException(
          'This supplier bill number already exists for this vendor.',
        );
      }

      const billDate = dto.bill_date
        ? new Date(dto.bill_date)
        : new Date(bill.bill_date);

      const dueDate = dto.due_date
        ? new Date(dto.due_date)
        : new Date(bill.due_date);

      if (
        Number.isNaN(billDate.getTime()) ||
        Number.isNaN(dueDate.getTime())
      ) {
        throw new BadRequestException(
          'Invalid bill date or due date',
        );
      }

      const fy = await this.activeFinancialYear();

      this.validateActiveFinancialYearDate(billDate, 'Bill date', fy);
      this.validateActiveFinancialYearDate(dueDate, 'Due date', fy);

      if (dueDate.getTime() < billDate.getTime()) {
        throw new BadRequestException(
          'Due date cannot be before bill date',
        );
      }

      const sourceItems = dto.items ?? bill.items;

      if (!sourceItems?.length) {
        throw new BadRequestException(
          'At least one bill item is required',
        );
      }

      const settings = await this.companyService.getSettings();

      const intraState =
        String(vendor.state_code) === String(settings.state_code);

      let subtotal = 0;
      let cgst = 0;
      let sgst = 0;
      let igst = 0;

      const items = await Promise.all(
        sourceItems.map(async (item) => {
          const taxable = this.round(
            Number(
              item.taxable_value ??
                Number(item.quantity) * Number(item.unit_price),
            ),
          );

          let rawTaxRate = item.tax_rate;

          if (rawTaxRate === undefined || rawTaxRate === null) {
            const fallbackRate = intraState
              ? ((await this.effectiveRate(
                  TaxType.CGST,
                  billDate,
                  item.hsn_sac,
                )) || 0) +
                ((await this.effectiveRate(
                  TaxType.SGST,
                  billDate,
                  item.hsn_sac,
                )) || 0)
              : await this.effectiveRate(
                  TaxType.IGST,
                  billDate,
                  item.hsn_sac,
                );

            rawTaxRate = fallbackRate ?? 0;
          }

          const taxRate = this.round(Number(rawTaxRate) || 0);
          const tax = this.round((taxable * taxRate) / 100);

          let itemCgst = 0;
          let itemSgst = 0;
          let itemIgst = 0;

          if (intraState) {
            itemCgst = this.round(tax / 2);
            itemSgst = this.round(tax - itemCgst);

            cgst = this.round(cgst + itemCgst);
            sgst = this.round(sgst + itemSgst);
          } else {
            itemIgst = tax;
            igst = this.round(igst + itemIgst);
          }

          subtotal = this.round(subtotal + taxable);

          return manager.create(VendorBillItem, {
            bill_id: bill.id,
            account_id: item.account_id,
            description: item.description,
            hsn_sac: item.hsn_sac,
            quantity: Number(item.quantity) || 1,
            unit_price: this.round(
              Number(item.unit_price) || taxable,
            ),
            taxable_value: taxable,
            tax_rate: taxRate,
            cgst_amount: itemCgst,
            sgst_amount: itemSgst,
            igst_amount: itemIgst,
            total_amount: this.round(taxable + tax),
            eligible_itc: item.eligible_itc !== false,
          });
        }),
      );

      const totalAmount = this.round(
        subtotal + cgst + sgst + igst,
      );

      bill.vendor_id = vendor.id;
      bill.vendor_bill_number = supplierNumber;
      bill.bill_date = billDate;
      bill.due_date = dueDate;
      bill.subtotal = subtotal;
      bill.taxable_amount = subtotal;
      bill.cgst_amount = cgst;
      bill.sgst_amount = sgst;
      bill.igst_amount = igst;
      bill.total_amount = totalAmount;
      bill.balance_due = totalAmount;
      bill.amount_paid = 0;
      bill.status = BillStatus.DRAFT;

      if (dto.notes !== undefined) {
        bill.notes = dto.notes;
      }

      await manager.delete(VendorBillItem, {
        bill_id: bill.id,
      });

      bill.items = [];

      await manager.save(VendorBill, bill);
      await manager.save(VendorBillItem, items);

      const updatedBill = await manager.findOne(VendorBill, {
        where: { id: bill.id },
        relations: ['vendor', 'items'],
      });

      if (!updatedBill) {
        throw new NotFoundException(
          `Updated vendor bill with ID ${id} could not be retrieved`,
        );
      }

      return {
        updatedBill,
        oldValues,
      };
    });

    await this.auditService.log({
      user_id: userId,
      action: 'UPDATE_VENDOR_BILL',
      entity_type: 'VENDOR_BILL',
      entity_id: id,
      old_values: outcome.oldValues,
      new_values: this.createAuditSnapshot(outcome.updatedBill),
    });

    return outcome.updatedBill;
  }

  // DELETE DRAFT BILL
  async deleteDraft(id: string, userId: string) {
    const oldValues = await this.dataSource.transaction(async (manager) => {
      const bill = await this.findBillForUpdate(
        manager,
        id,
        ['items'],
      );

      if (!bill) {
        throw new NotFoundException(
          `Vendor bill with ID ${id} not found`,
        );
      }

      if (bill.status !== BillStatus.DRAFT) {
        throw new BadRequestException(
          'Only draft vendor bills can be deleted',
        );
      }

      if (
        bill.journal_entry_id ||
        Number(bill.amount_paid) > 0
      ) {
        throw new BadRequestException(
          'Cannot delete a bill with accounting or payment records',
        );
      }

      const allocationCount = await manager.count(
        VendorPaymentAllocation,
        { where: { bill_id: id } },
      );

      if (allocationCount > 0) {
        throw new BadRequestException(
          'Cannot delete a bill with payment allocations',
        );
      }

      const snapshot = this.createAuditSnapshot(bill);

      await manager.delete(VendorBillItem, {
        bill_id: id,
      });

      await manager.delete(VendorBill, { id });

      return snapshot;
    });

    await this.auditService.log({
      user_id: userId,
      action: 'DELETE_VENDOR_BILL',
      entity_type: 'VENDOR_BILL',
      entity_id: id,
      old_values: oldValues,
      new_values: null,
    });

    return {
      success: true,
      message: 'Draft vendor bill deleted successfully',
    };
  }

  // POST BILL TO ACCOUNTING
  async postBill(id: string, userId: string) {
    const outcome = await this.dataSource.transaction(async (manager) => {
      const bill = await this.findBillForUpdate(
        manager,
        id,
        ['vendor', 'items'],
      );

      if (!bill) {
        throw new NotFoundException(
          `Vendor bill with ID ${id} not found`,
        );
      }

      if (bill.status === BillStatus.POSTED) {
        throw new BadRequestException(
          'This bill is already posted',
        );
      }

      if (bill.status === BillStatus.CANCELLED) {
        throw new BadRequestException(
          'Cancelled bills cannot be posted',
        );
      }

      if (!bill.items?.length) {
        throw new BadRequestException(
          'At least one bill item is required',
        );
      }

      if (!this.accountingService) {
        throw new BadRequestException(
          'Accounting service is unavailable',
        );
      }

      const oldValues = this.createAuditSnapshot(bill);

      const total = this.round(Number(bill.total_amount));

      const lines: {
        account_id: string;
        debit: number;
        credit: number;
      }[] = bill.items.map((item) => ({
        account_id: item.account_id,
        debit: this.round(Number(item.taxable_value)),
        credit: 0,
      }));

      const taxAccounts = [
        {
          amount: Number(bill.cgst_amount),
          code: '1200',
          label: 'Input CGST',
        },
        {
          amount: Number(bill.sgst_amount),
          code: '1201',
          label: 'Input SGST',
        },
        {
          amount: Number(bill.igst_amount),
          code: '1202',
          label: 'Input IGST',
        },
      ];

      for (const tax of taxAccounts) {
        if (tax.amount > 0) {
          const account =
            await this.accountingService.getAccountByCode(
              tax.code,
            );

          if (!account) {
            throw new BadRequestException(
              `${tax.label} account is not configured`,
            );
          }

          lines.push({
            account_id: account.id,
            debit: this.round(tax.amount),
            credit: 0,
          });
        }
      }

      const ap =
        await this.accountingService.getAccountByCode('2000');

      if (!ap) {
        throw new BadRequestException(
          'Accounts Payable account is not configured',
        );
      }

      lines.push({
        account_id: ap.id,
        debit: 0,
        credit: total,
      });

      const journal =
        await this.accountingService.postJournalEntry(
          {
            narration: `Vendor Bill #${bill.bill_number}`,
            posting_date: bill.bill_date,
            source_type: 'VENDOR_BILL' as any,
            source_id: bill.id,
            financial_year_id: bill.financial_year_id,
            created_by_id: userId,
            idempotency_key: `vendor-bill:${bill.id}`,
            lines,
          },
          manager,
        );

      bill.status = BillStatus.POSTED;
      bill.draft_number = null;
      bill.balance_due = total;
      bill.amount_paid = 0;
      bill.journal_entry_id = journal.id;

      await manager.save(VendorBill, bill);

      const postedBill = await manager.findOne(VendorBill, {
        where: { id: bill.id },
        relations: ['vendor', 'items'],
      });

      if (!postedBill) {
        throw new NotFoundException(
          `Posted vendor bill with ID ${id} could not be retrieved`,
        );
      }

      return {
        postedBill,
        oldValues,
      };
    });

    const auditLog = await this.auditService.log({
      user_id: userId,
      action: 'POST_VENDOR_BILL',
      entity_type: 'VENDOR_BILL',
      entity_id: id,
      old_values: outcome.oldValues,
      new_values: this.createAuditSnapshot(outcome.postedBill),
    });

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Vendor Bill Posted',
      message: `Vendor bill ${outcome.postedBill.bill_number} for ${outcome.postedBill.vendor?.name || 'a vendor'} has been posted successfully.`,
      type: 'VENDOR_BILL_POSTED',
      module: 'vendor-bills',
      related_record_id: outcome.postedBill.id,
      event_key: `audit:${auditLog.id}:notification`,
    });

    return outcome.postedBill;
  }

  // CANCEL BILL AND REVERSE JOURNAL
  async cancelBill(
    id: string,
    reason: string,
    userId: string,
  ) {
    if (!reason?.trim()) {
      throw new BadRequestException(
        'Cancellation reason is required',
      );
    }

    if (!this.accountingService) {
      throw new BadRequestException(
        'Accounting service is unavailable',
      );
    }

    const outcome = await this.dataSource.transaction(async (manager) => {
      const bill = await this.findBillForUpdate(
        manager,
        id,
        ['items'],
      );

      if (!bill) {
        throw new NotFoundException(
          `Vendor bill with ID ${id} not found`,
        );
      }

      if (bill.status === BillStatus.CANCELLED) {
        throw new BadRequestException(
          'Bill is already cancelled',
        );
      }

      const activeAllocations = await manager
        .getRepository(VendorPaymentAllocation)
        .createQueryBuilder('allocation')
        .innerJoin('allocation.payment', 'payment')
        .where('allocation.bill_id = :billId', {
          billId: id,
        })
        .andWhere('payment.status = :status', {
          status: PaymentStatus.POSTED,
        })
        .getCount();

      if (
        activeAllocations > 0 ||
        bill.status === BillStatus.PAID ||
        Number(bill.amount_paid) > 0
      ) {
        throw new BadRequestException(
          'Cannot cancel a bill with active payment allocations. Reverse the payments first.',
        );
      }

      const oldValues = this.createAuditSnapshot(bill);

      if (bill.journal_entry_id) {
        await this.accountingService.reverseJournalEntry(
          bill.journal_entry_id,
          userId,
          reason,
          manager,
        );
      }

      bill.status = BillStatus.CANCELLED;
      bill.notes = `${bill.notes || ''} [Cancelled: ${reason.trim()}]`.trim();

      await manager.save(VendorBill, bill);

      return {
        cancelledBill: bill,
        oldValues,
      };
    });

    await this.auditService.log({
      user_id: userId,
      action: 'CANCEL_VENDOR_BILL',
      entity_type: 'VENDOR_BILL',
      entity_id: id,
      old_values: outcome.oldValues,
      new_values: {
        ...this.createAuditSnapshot(outcome.cancelledBill),
        cancellation_reason: reason.trim(),
      },
    });

    return outcome.cancelledBill;
  }
}
