import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { Invoice } from './entities/invoice.entity';
import { InvoiceItem } from './entities/invoice-item.entity';
import { CreditNote } from './entities/credit-note.entity';
import { Customer } from '../customers/entities/customer.entity';
import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { AuditService } from '../audit/audit.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { PaymentAllocation } from '../receivables/entities/payment-allocation.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { CompanyPdfHeader } from '../company/company-pdf-header';
import { CompanyPdfFooter } from '../company/company-pdf-footer';
import { TaxRate } from '../gst/entities/tax-rate.entity';
import { TaxType } from '../../shared/enums/tax-type.enum';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';
import { INDIAN_STATES } from '../customers/constants/indian-states.constant';
import {
  CreateCreditNoteDto,
  CreateInvoiceDto,
  RecordInvoicePaymentDto,
  UpdateInvoiceDto,
} from './dto/invoice.dto';
import PDFDocument from 'pdfkit';

const NEW_INVOICE_NUMBER_PATTERN =
  '^DZT/INV/[0-9]{4}-[0-9]{2}/[0-9]{4,}$';
const hasAtMostTwoDecimalPlaces = (value: number): boolean => {
  const stringValue = String(value);
  return (
    Number.isFinite(value) &&
    !/[eE]/.test(stringValue) &&
    (stringValue.split('.')[1]?.length ?? 0) <= 2
  );
};

@Injectable()
export class InvoicesService {
  constructor(
    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,
    @InjectRepository(InvoiceItem)
    private readonly itemRepository: Repository<InvoiceItem>,
    @InjectRepository(CreditNote)
    private readonly creditNoteRepository: Repository<CreditNote>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly auditService: AuditService,
    @Inject(forwardRef(() => ReceivablesService))
    private readonly receivablesService: ReceivablesService,
    private readonly dataSource: DataSource,
    @InjectRepository(TaxRate)
    private readonly taxRateRepository: Repository<TaxRate>,
    private readonly notificationsService: NotificationsService,
  ) {}

  private async effectiveRate(
    type: TaxType,
    date: string | Date,
    hsnSac?: string,
  ): Promise<number | null> {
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
   * Helper to dynamically calculate and return effective invoice status.
   * Overdue must be calculated from due date and remaining balance.
   */
  private computeEffectiveStatus(invoice: Invoice): Invoice {
    if (
      invoice.status === InvoiceStatus.CANCELLED ||
      invoice.status === InvoiceStatus.DRAFT
    ) {
      return invoice;
    }

    const balance = Number(invoice.balance_due) || 0;

    if (balance <= 0.01) {
      invoice.status = InvoiceStatus.PAID;
      invoice.balance_due = 0;
      return invoice;
    }

    const dueDate = new Date(invoice.due_date);
    const today = new Date();

    today.setHours(0, 0, 0, 0);
    dueDate.setHours(0, 0, 0, 0);

    if (dueDate < today && balance > 0) {
      invoice.status = InvoiceStatus.OVERDUE;
    } else if (Number(invoice.amount_paid) > 0) {
      invoice.status = InvoiceStatus.PARTIALLY_PAID;
    } else {
      invoice.status = InvoiceStatus.POSTED;
    }

    return invoice;
  }

  private isInterStateSupply(
    placeOfSupply: string | undefined,
    customerState: string,
    companyStateCode: string,
  ): boolean {
    const place = (placeOfSupply || customerState).trim().toLowerCase();

    const state = INDIAN_STATES.find(
      (item) =>
        item.name.toLowerCase() === place || item.code === place,
    );

    if (!state) {
      throw new BadRequestException(
        'Place of Supply must be a valid Indian state or territory.',
      );
    }

    if (!companyStateCode) {
      throw new BadRequestException(
        'Company State Code is required to determine GST applicability.',
      );
    }

    return state.code !== companyStateCode;
  }

  private toDateOnly(
    value: string | Date | null | undefined,
  ): string | null {
    if (!value) return null;

    const date = value instanceof Date ? value : new Date(value);

    return Number.isNaN(date.getTime())
      ? null
      : date.toISOString().slice(0, 10);
  }

  private toLocalDate(value: string | Date): Date {
    const dateOnly = this.toDateOnly(value);
    if (!dateOnly) {
      throw new BadRequestException('Invoice Date is invalid.');
    }

    return new Date(`${dateOnly}T00:00:00`);
  }

  private formatFinancialYearDate(value: string | Date): string {
    const dateOnly = this.toDateOnly(value);

    if (!dateOnly) return 'Invalid date';

    const [year, month, day] = dateOnly.split('-');

    const monthName = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ][Number(month) - 1];

    return `${day}-${monthName}-${year}`;
  }

  private validateDateWithinFinancialYear(
    value: string | Date | null | undefined,
    fieldName:
      | 'Invoice Date'
      | 'Due Date'
      | 'Supply Date'
      | 'Credit Note Date',
    financialYear: FinancialYear,
  ): void {
    const date = this.toDateOnly(value);
    const startDate = this.toDateOnly(financialYear.start_date);
    const endDate = this.toDateOnly(financialYear.end_date);

    if (
      !date ||
      !startDate ||
      !endDate ||
      date < startDate ||
      date > endDate
    ) {
      throw new BadRequestException(
        `${fieldName} must be within the active Financial Year (${this.formatFinancialYearDate(financialYear.start_date)} to ${this.formatFinancialYearDate(financialYear.end_date)}).`,
      );
    }
  }

  private normalizeInvoiceNumber(
    value: string | null | undefined,
  ): string | null {
    const normalized = value?.trim();
    return value === undefined || value === null || !normalized
      ? null
      : normalized;
  }

  private normalizePoReferenceNumber(
    value: string | null | undefined,
  ): string {
    const normalized = value?.trim();
    if (!normalized) {
      throw new BadRequestException(
        'PO / Reference Number is required.',
      );
    }
    if (normalized.length > 255) {
      throw new BadRequestException(
        'PO / Reference Number cannot exceed 255 characters.',
      );
    }

    return normalized;
  }

  private async assertInvoiceNumberAvailable(
    manager: EntityManager,
    invoiceNumber: string | null,
    excludeInvoiceId?: string,
  ): Promise<void> {
    if (invoiceNumber === null) return;

    const parameters: (string | null)[] = [invoiceNumber];
    let excludeClause = '';
    if (excludeInvoiceId) {
      parameters.push(excludeInvoiceId);
      excludeClause = 'AND "id" <> $2';
    }
    const existing = (await manager.query(
      `SELECT "id" FROM "invoices"
       WHERE "status" <> 'DRAFT'
         AND LOWER(BTRIM("invoice_number")) = LOWER(BTRIM($1))
       ${excludeClause}
       LIMIT 1`,
      parameters,
    )) as { id: string }[];

    if (existing.length > 0) {
      throw new ConflictException(
        this.invoiceNumberDuplicateMessage(invoiceNumber),
      );
    }
  }

  private async assertPoReferenceNumberAvailable(
    manager: EntityManager,
    poReferenceNumber: string,
    excludeInvoiceId?: string,
  ): Promise<void> {
    const parameters: (string | null)[] = [poReferenceNumber];
    let excludeClause = '';
    if (excludeInvoiceId) {
      parameters.push(excludeInvoiceId);
      excludeClause = 'AND "id" <> $2';
    }
    const existing = (await manager.query(
      `SELECT "id" FROM "invoices"
       WHERE "status" <> 'DRAFT'
         AND LOWER(BTRIM("po_reference_number")) = LOWER(BTRIM($1))
       ${excludeClause}
       LIMIT 1`,
      parameters,
    )) as { id: string }[];

    if (existing.length > 0) {
      throw new ConflictException(
        this.poReferenceNumberDuplicateMessage(poReferenceNumber),
      );
    }
  }

  private invoiceNumberDuplicateMessage(invoiceNumber: string): string {
    return `Invoice Number ${invoiceNumber.trim()} is already posted. Please enter a different invoice number.`;
  }

  private poReferenceNumberDuplicateMessage(
    poReferenceNumber: string,
  ): string {
    return `PO / Reference Number ${poReferenceNumber.trim()} already exists in a posted invoice.`;
  }

  async checkDuplicateNumbers(
    poReferenceNumber?: string,
    invoiceNumber?: string,
  ): Promise<{
    po_reference_number_duplicate: boolean;
    invoice_number_duplicate: boolean;
  }> {
    const normalizedPoReferenceNumber = poReferenceNumber?.trim() || null;
    const normalizedInvoiceNumber = invoiceNumber?.trim() || null;
    if (!normalizedPoReferenceNumber && !normalizedInvoiceNumber) {
      return {
        po_reference_number_duplicate: false,
        invoice_number_duplicate: false,
      };
    }

    const rows = (await this.dataSource.query(
      `SELECT
        EXISTS (
          SELECT 1 FROM "invoices"
          WHERE "status" <> 'DRAFT'
            AND NULLIF(BTRIM($1), '') IS NOT NULL
            AND LOWER(BTRIM("po_reference_number")) = LOWER(BTRIM($1))
        ) AS "po_reference_number_duplicate",
        EXISTS (
          SELECT 1 FROM "invoices"
          WHERE "status" <> 'DRAFT'
            AND NULLIF(BTRIM($2), '') IS NOT NULL
            AND LOWER(BTRIM("invoice_number")) = LOWER(BTRIM($2))
        ) AS "invoice_number_duplicate"`,
      [normalizedPoReferenceNumber, normalizedInvoiceNumber],
    )) as {
      po_reference_number_duplicate: boolean;
      invoice_number_duplicate: boolean;
    }[];

    return {
      po_reference_number_duplicate: Boolean(
        rows[0]?.po_reference_number_duplicate,
      ),
      invoice_number_duplicate: Boolean(
        rows[0]?.invoice_number_duplicate,
      ),
    };
  }

  private getInvoiceUniqueViolationConstraint(
    error: unknown,
  ): string | undefined {
    if (!(error instanceof QueryFailedError)) return undefined;

    const driverError = (
      error as QueryFailedError & {
        driverError?: { code?: string; constraint?: string };
      }
    ).driverError;

    return driverError?.code === '23505'
      ? driverError.constraint
      : undefined;
  }

  private async withInvoiceUniqueConflict<T>(
    operation: () => Promise<T>,
    getDuplicateValues: () => {
      invoiceNumber?: string | null;
      poReferenceNumber?: string | null;
    } = () => ({}),
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      const constraint = this.getInvoiceUniqueViolationConstraint(error);
      const duplicateValues = getDuplicateValues();
      if (constraint === 'UQ_invoices_invoice_number_normalized' ||
        constraint === 'UQ_d8f8d3788694e1b3f96c42c36fb') {
        throw new ConflictException(
          this.invoiceNumberDuplicateMessage(
            duplicateValues.invoiceNumber || '',
          ),
        );
      }
      if (constraint === 'UQ_invoices_po_reference_number_normalized') {
        throw new ConflictException(
          this.poReferenceNumberDuplicateMessage(
            duplicateValues.poReferenceNumber || '',
          ),
        );
      }

      throw error;
    }
  }

  async findAll(): Promise<Invoice[]> {
    const invoices = await this.invoiceRepository.find({
      relations: ['customer', 'items', 'credit_notes'],
      order: { created_at: 'DESC' },
    });

    return invoices.map((inv) => this.computeEffectiveStatus(inv));
  }

  async getCustomerCounts(): Promise<{
    newInvoiceCustomers: number;
    existingInvoiceCustomers: number;
  }> {
    const excludedStatuses = [
      InvoiceStatus.DRAFT,
      InvoiceStatus.CANCELLED,
    ];
    const newCustomers = await this.invoiceRepository
      .createQueryBuilder('invoice')
      .select('COUNT(DISTINCT invoice.customer_id)', 'count')
      .where('invoice.status NOT IN (:...excludedStatuses)', {
        excludedStatuses,
      })
      .andWhere('invoice.invoice_number ~ :newFormatPattern', {
        newFormatPattern: NEW_INVOICE_NUMBER_PATTERN,
      })
      .getRawOne<{ count: string }>();

    const existingCustomers = await this.invoiceRepository
      .createQueryBuilder('invoice')
      .select('COUNT(DISTINCT invoice.customer_id)', 'count')
      .where('invoice.status NOT IN (:...excludedStatuses)', {
        excludedStatuses,
      })
      .andWhere("NULLIF(BTRIM(invoice.invoice_number), '') IS NOT NULL")
      .andWhere('invoice.invoice_number !~ :newFormatPattern', {
        newFormatPattern: NEW_INVOICE_NUMBER_PATTERN,
      })
      .getRawOne<{ count: string }>();

    return {
      newInvoiceCustomers: Number.parseInt(newCustomers?.count ?? '0', 10),
      existingInvoiceCustomers: Number.parseInt(
        existingCustomers?.count ?? '0',
        10,
      ),
    };
  }

  async findById(id: string): Promise<Invoice> {
    const invoice = await this.invoiceRepository.findOne({
      where: { id },
      relations: [
        'customer',
        'items',
        'journal_entry',
        'journal_entry.lines',
        'payment_allocations',
        'payment_allocations.payment',
        'credit_notes',
      ],
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    return this.computeEffectiveStatus(invoice);
  }

  // --------------------------------------------------
  // TAX INVOICE PDF
  // --------------------------------------------------

  async generateTaxInvoicePdf(
    invoiceId: string,
  ): Promise<{ filename: string; buffer: Buffer }> {
    const invoice = await this.findById(invoiceId);
    const invoiceNumber = invoice.invoice_number ?? 'Not assigned';
    const branding = await CompanyPdfHeader.loadBranding(this.companyService);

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
        green: '#1b9e76',
        red: '#d75a67',
        orange: '#c18a2a',
      };

      const left = 26;
      const right = doc.page.width - 26;
      const width = right - left;
      const companyGstin = branding.gstin.trim();
      const invoiceBranding = {
        ...branding,
        gstin: companyGstin
          ? `GSTIN: ${companyGstin.replace(/^GSTIN:\s*/i, '')}`
          : '',
      };
      const drawCompanyHeader = () =>
        CompanyPdfHeader.drawPdfKitHeader(doc, invoiceBranding, {
          left,
          top: 24,
          logoWidth: 48,
          logoHeight: 40,
          textWidth: 360,
        });
      const formatINR = (
        value: number | string | null | undefined,
      ) =>
        `INR ${new Intl.NumberFormat('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(Number(value) || 0)}`;

      const formatDate = (
        value: Date | string | null | undefined,
      ) => {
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

      const amountInWords = (value: number | string) => {
        const number =
          Math.round(Math.abs(Number(value) || 0) * 100) / 100;

        if (number === 0) {
          return 'INR Zero Rupees Only';
        }

        const units = [
          '',
          'One',
          'Two',
          'Three',
          'Four',
          'Five',
          'Six',
          'Seven',
          'Eight',
          'Nine',
          'Ten',
          'Eleven',
          'Twelve',
          'Thirteen',
          'Fourteen',
          'Fifteen',
          'Sixteen',
          'Seventeen',
          'Eighteen',
          'Nineteen',
        ];

        const tens = [
          '',
          '',
          'Twenty',
          'Thirty',
          'Forty',
          'Fifty',
          'Sixty',
          'Seventy',
          'Eighty',
          'Ninety',
        ];

        const inWords = (n: number): string => {
          if (n < 20) return units[n];

          if (n < 100) {
            return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${units[n % 10]}` : ''}`;
          }

          if (n < 1000) {
            return `${units[Math.floor(n / 100)]} Hundred${n % 100 ? ` and ${inWords(n % 100)}` : ''}`;
          }

          if (n < 100000) {
            return `${inWords(Math.floor(n / 1000))} Thousand${n % 1000 ? ` ${inWords(n % 1000)}` : ''}`;
          }

          if (n < 10000000) {
            return `${inWords(Math.floor(n / 100000))} Lakh${n % 100000 ? ` ${inWords(n % 100000)}` : ''}`;
          }

          return `${inWords(Math.floor(n / 10000000))} Crore${n % 10000000 ? ` ${inWords(n % 10000000)}` : ''}`;
        };

        const whole = Math.floor(number);
        const paise = Math.round((number - whole) * 100);

        return `INR ${inWords(whole)} Rupees${paise ? ` and ${inWords(paise)} Paise` : ''} Only`;
      };

      const drawPanel = (
        x: number,
        y: number,
        w: number,
        h: number,
        fill = colors.panel,
      ) =>
        doc
          .roundedRect(x, y, w, h, 6)
          .fillAndStroke(fill, colors.border);

      const items = [...(invoice.items || [])].sort(
        (a, b) => a.sort_order - b.sort_order,
      );
      const compactItemRows = items.length >= 10;

      const isInterState = Boolean(
        invoice.place_of_supply &&
          invoice.place_of_supply !== 'Tamil Nadu',
      );

      const drawInvoiceHeader = () => {
        drawCompanyHeader();
        const badgeWidth = 128;
        doc.roundedRect(right - badgeWidth, 24, badgeWidth, 22, 4)
          .fill(colors.teal);
        doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff')
          .text('TAX INVOICE', right - badgeWidth, 31, {
            width: badgeWidth,
            align: 'center',
          });
        doc.font('Helvetica-Bold').fontSize(9).fillColor(colors.ink)
          .text(invoiceNumber, right - 210, 52, {
            width: 210,
            align: 'right',
          });
        doc.font('Helvetica').fontSize(8).fillColor(colors.muted)
          .text('Status:', right - 108, 68, {
            width: 50,
            align: 'right',
          });
        doc.font('Helvetica-Bold').fontSize(8)
          .fillColor(
            invoice.status === InvoiceStatus.CANCELLED
              ? colors.red
              : colors.green,
          )
          .text(invoice.status, right - 52, 68, {
            width: 52,
            align: 'right',
          });
        doc.moveTo(left, 83).lineTo(right, 83)
          .strokeColor(colors.border).lineWidth(1).stroke();
      };
      const drawPageFrame = () => {
        doc
          .lineWidth(0.7)
          .roundedRect(16, 16, doc.page.width - 32, doc.page.height - 32, 4)
          .strokeColor(colors.border)
          .stroke();
      };
      drawPageFrame();
      drawInvoiceHeader();
      doc.on('pageAdded', () => {
        drawPageFrame();
        drawInvoiceHeader();
      });

      const metaY = 91;
      const metaHeight = 80;
      const gap = 10;
      const billWidth = Math.round((width - gap) / 2);
      const detailsX = left + billWidth + gap;
      const detailsWidth = width - billWidth - gap;

      drawPanel(left, metaY, billWidth, metaHeight);
      drawPanel(detailsX, metaY, detailsWidth, metaHeight);

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(colors.muted)
        .text('BILLED TO (CUSTOMER):', left + 10, metaY + 8);

      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(colors.ink)
        .text(invoice.customer?.name || '-', left + 10, metaY + 21, {
          width: billWidth - 22,
          height: 11,
          lineBreak: false,
          ellipsis: true,
        });

      doc
        .font('Helvetica')
        .fontSize(7.8)
        .fillColor(colors.muted)
        .text(
          invoice.customer?.billing_address || 'Address on file',
          left + 10,
          metaY + 33,
          {
            width: billWidth - 22,
            height: 12,
            ellipsis: true,
          },
        );

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(colors.ink)
        .text(
          `GSTIN: ${invoice.customer?.gstin || 'Unregistered / B2C'}`,
          left + 10,
          metaY + 46,
          {
            width: billWidth - 22,
            ellipsis: true,
          },
        );

      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(colors.muted)
        .text(
          `State: ${invoice.customer?.state || 'Tamil Nadu'} (Code: ${invoice.customer?.state_code || '33'})`,
          left + 10,
          metaY + 58,
          { width: billWidth - 22, ellipsis: true },
        );

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(colors.muted)
        .text('INVOICE DETAILS:', detailsX + 10, metaY + 8);

      const invoiceDetails: [string, string][] = [
        ['Invoice Date:', formatDate(invoice.invoice_date)],
      ];
      if (invoice.po_reference_number?.trim()) {
        invoiceDetails.push([
          'PO / Reference Number:',
          invoice.po_reference_number.trim(),
        ]);
      }
      invoiceDetails.push(
        ['Due Date:', formatDate(invoice.due_date)],
        [
          'Supply Date:',
          formatDate(invoice.supply_date || invoice.invoice_date),
        ],
        ['Place of Supply:', invoice.place_of_supply || 'Tamil Nadu'],
        [
          'Reverse Charge (RCM):',
          invoice.is_reverse_charge ? 'YES' : 'NO',
        ],
      );

      invoiceDetails.forEach(([label, value], index) => {
        const rowY = metaY + 20 + index * 9;

        doc
          .font('Helvetica')
          .fontSize(6.8)
          .fillColor(colors.muted)
          .text(label, detailsX + 11, rowY, { width: 102 });

        doc
          .font('Helvetica-Bold')
          .fontSize(6.8)
          .fillColor(colors.ink)
          .text(value, detailsX + 116, rowY, {
            width: detailsWidth - 127,
            align: 'right',
            ellipsis: true,
          });
      });

      let y = metaY + metaHeight + 9;

      if (invoice.is_reverse_charge) {
        const rcmTax =
          Number(invoice.cgst_amount || 0) +
          Number(invoice.sgst_amount || 0) +
          Number(invoice.igst_amount || 0) +
          Number(invoice.cess_amount || 0);

        doc
          .roundedRect(left, y, width, 30, 5)
          .fillAndStroke('#fff9ed', '#f3e5c9');

        doc
          .font('Helvetica-Bold')
          .fontSize(7.5)
          .fillColor('#694b14')
          .text('REVERSE CHARGE DECLARATION', left + 10, y + 6);

        doc
          .font('Helvetica')
          .fontSize(7)
          .fillColor('#694b14')
          .text(
            `Tax is payable by the recipient under reverse charge. Tax amount: ${formatINR(rcmTax)}.`,
            left + 10,
            y + 17,
            { width: width - 20 },
          );

        y += 36;
      }

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(colors.muted)
        .text('INVOICE ITEMS', left, y);

      y += 9;

      const itemHeaders = [
        'No.',
        'ITEM DESCRIPTION',
        'HSN/SAC',
        'QTY',
        'UNIT',
        'RATE',
        'DISC',
        'TAXABLE',
        'TAX RATE',
        'TOTAL',
      ];

      const itemWidths = [
        28,
        102,
        50,
        38,
        36,
        48,
        42,
        68,
        48,
        79,
      ];

      const drawItemHeader = (headerY: number) => {
        doc
          .roundedRect(left, headerY, width,           19, 3)
          .fill(colors.light);

        let x = left;

        itemHeaders.forEach((header, index) => {
          doc
            .font('Helvetica-Bold')
            .fontSize(6.3)
            .fillColor(colors.muted)
            .text(header, x + 5, headerY + 7, {
              width: itemWidths[index] - 10,
              align:
                index >= 5
                  ? 'right'
                  : index === 3
                    ? 'center'
                    : 'left',
              lineBreak: false,
            });

          x += itemWidths[index];
        });

        return headerY + 19;
      };

      y = drawItemHeader(y);

      if (items.length === 0) {
        doc
          .rect(left, y, width, 27)
          .fillAndStroke('#ffffff', colors.border);

        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(colors.muted)
          .text('No invoice line items.', left + 8, y + 9);

        y += 27;
      }

      for (const [index, item] of items.entries()) {
        const descriptionHeight = doc
          .font('Helvetica')
          .fontSize(compactItemRows ? 5.8 : 7.2)
          .heightOfString(item.description || '-', {
            width: itemWidths[1] - 12,
          });

        const rowHeight = Math.max(
          compactItemRows ? 12 : 20,
          descriptionHeight + (compactItemRows ? 4 : 7),
        );

        doc
          .rect(left, y, width, rowHeight)
          .fillAndStroke(
            index % 2 === 0 ? '#ffffff' : colors.panel,
            colors.border,
          );

        const row = [
          String(index + 1),
          item.description || '-',
          item.hsn_sac || '-',
          Number(item.quantity || 0).toFixed(3),
          item.unit || 'NOS',
          formatINR(item.unit_price),
          Number(item.discount_amount) > 0
            ? formatINR(item.discount_amount)
            : '-',
          formatINR(item.taxable_value),
          `${Number(item.tax_rate || 0).toFixed(2)}%`,
          formatINR(item.total_amount),
        ];

        let x = left;

        row.forEach((value, column) => {
          doc
            .font(column === 9 ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(compactItemRows ? 5.8 : 6.8)
            .fillColor(column === 9 ? colors.ink : colors.muted)
            .text(value, x + 5, y + (compactItemRows ? 3 : 6), {
              width: itemWidths[column] - 10,
              align:
                column >= 5
                  ? 'right'
                  : column === 3
                    ? 'center'
                    : 'left',
              ellipsis: column !== 1,
            });

          x += itemWidths[column];
        });

        y += rowHeight;
      }

      const taxMap = new Map<
        string,
        {
          hsn: string;
          rate: number;
          taxable: number;
          cgst: number;
          sgst: number;
          igst: number;
          cess: number;
          totalTax: number;
        }
      >();

      for (const item of items) {
        const hsn = item.hsn_sac || 'N/A';
        const rate = Number(item.tax_rate) || 0;
        const key = `${hsn}_${rate}`;

        const row = taxMap.get(key) || {
          hsn,
          rate,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          cess: 0,
          totalTax: 0,
        };

        const taxable = Number(item.taxable_value) || 0;
        const tax = (taxable * rate) / 100;
        const cess =
          (taxable * (Number(item.cess_rate) || 0)) / 100;

        row.taxable += taxable;

        if (isInterState) {
          row.igst += tax;
        } else {
          row.cgst += tax / 2;
          row.sgst += tax / 2;
        }

        row.cess += cess;
        row.totalTax += tax + cess;

        taxMap.set(key, row);
      }

      const taxRows = Array.from(taxMap.values());
      const taxHeaderY = y + 8;

      const taxColumnLabels = isInterState
        ? [
            'HSN/SAC',
            'TAXABLE VALUE',
            'IGST AMOUNT',
            'CESS',
            'TOTAL TAX',
          ]
        : [
            'HSN/SAC',
            'TAXABLE VALUE',
            'CGST AMOUNT',
            'SGST AMOUNT',
            'CESS',
            'TOTAL TAX',
          ];

      const taxWidths = isInterState
        ? [100, 110, 110, 109, 110]
        : [78, 100, 100, 100, 72, 93];

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(colors.muted)
        .text('TAX COMPONENT & HSN/SAC SUMMARY', left, y + 7);

      const taxY = y + 17;

      doc
        .roundedRect(left, taxY, width, 18, 3)
        .fill(colors.light);

      let taxX = left;

      taxColumnLabels.forEach((label, index) => {
        doc
          .font('Helvetica-Bold')
          .fontSize(6.2)
          .fillColor(colors.muted)
          .text(label, taxX + 6, taxY + 5, {
            width: taxWidths[index] - 12,
            align: index > 0 ? 'right' : 'left',
            lineBreak: false,
          });

        taxX += taxWidths[index];
      });

      let taxRowY = taxY + 18;

      for (const [index, row] of taxRows.entries()) {
        doc
          .rect(left, taxRowY, width, 18)
          .fillAndStroke(
            index % 2 === 0 ? '#ffffff' : colors.panel,
            colors.border,
          );

        const values = isInterState
          ? [
              `${row.hsn} (${row.rate}%)`,
              formatINR(row.taxable),
              formatINR(row.igst),
              formatINR(row.cess),
              formatINR(row.totalTax),
            ]
          : [
              `${row.hsn} (${row.rate}%)`,
              formatINR(row.taxable),
              formatINR(row.cgst),
              formatINR(row.sgst),
              formatINR(row.cess),
              formatINR(row.totalTax),
            ];

        let x = left;

        values.forEach((value, column) => {
          doc
            .font(
              column === values.length - 1
                ? 'Helvetica-Bold'
                : 'Helvetica',
            )
            .fontSize(column === values.length - 1 ? 6.2 : 6.6)
            .fillColor(
              column === values.length - 1
                ? colors.ink
                : colors.muted,
            )
            .text(value, x + 6, taxRowY + 5, {
              width: taxWidths[column] - 12,
              align: column > 0 ? 'right' : 'left',
              ellipsis: true,
              lineBreak: false,
            });

          x += taxWidths[column];
        });

        taxRowY += 18;
      }

      if (taxRows.length === 0) {
        taxRowY += 18;
      }

      y = taxRowY + 8;

      const discounts = Number(invoice.discount_amount) || 0;
      const invoiceTotal = Math.max(0, Number(invoice.total_amount) || 0);
      const amountPaid = Math.max(0, Number(invoice.amount_paid) || 0);
      const calculatedBalanceDue = Math.max(0, invoiceTotal - amountPaid);
      const storedBalanceDue = Number(invoice.balance_due);
      const balanceDue =
        invoice.balance_due == null || !Number.isFinite(storedBalanceDue)
          ? calculatedBalanceDue
          : Math.max(0, storedBalanceDue);
      const isFullyPaid = invoice.status === InvoiceStatus.PAID;
      const displayedBalanceDue = isFullyPaid ? 0 : balanceDue;

      const totalsRowCount =
        1 +
        Number(discounts > 0) +
        [
          invoice.cgst_amount,
          invoice.sgst_amount,
          invoice.igst_amount,
          invoice.cess_amount,
        ].filter((amount) => Number(amount) > 0).length +
        Number(Number(invoice.rounding_adjustment) !== 0) +
        3;
      const sectionHeight = Math.max(100, 44 + totalsRowCount * 9);

      const wordsText = amountInWords(invoice.total_amount);

      const wordsHeight = doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .heightOfString(wordsText, {
          width: width - 20,
        });

      const wordsBoxHeight = Math.max(30, wordsHeight + 16);

      const noteBlocks: Array<{
        label: string;
        value: string;
        blockHeight: number;
      }> = [];
      for (const [label, value] of [
        ['Customer Notes:', invoice.notes],
        ['Terms & Conditions:', invoice.terms],
      ] as const) {
        if (!value) continue;

        const textHeight = doc
          .font('Helvetica')
          .fontSize(6.8)
          .heightOfString(value, {
            width: width - 110,
          });
        noteBlocks.push({
          label,
          value,
          blockHeight: Math.max(17, textHeight + 7),
        });
      }

      const noteBlocksHeight = noteBlocks.reduce(
        (height, block) => height + block.blockHeight + 3,
        0,
      );
      const contentBottom =
        y + wordsBoxHeight + 8 + sectionHeight + 5 + noteBlocksHeight + 50;
      if (contentBottom + 10 > doc.page.height - 26) {
        doc.addPage();
        y = metaY;
      }

      drawPanel(left, y, width, wordsBoxHeight);

      doc
        .font('Helvetica-Bold')
        .fontSize(7)
        .fillColor(colors.muted)
        .text(
          'AMOUNT CHARGEABLE (IN WORDS):',
          left + 10,
          y + 6,
        );

      doc
        .font('Helvetica-Bold')
        .fontSize(7.8)
        .fillColor(colors.teal)
        .text(wordsText, left + 10, y + 16, {
          width: width - 20,
        });

      y += wordsBoxHeight + 8;

      const totals: [string, string, string?][] = [
        ['Gross Subtotal:', formatINR(invoice.subtotal)],
        ...(discounts > 0
          ? [
              [
                'Total Discounts:',
                `- ${formatINR(discounts)}`,
                colors.red,
              ] as [string, string, string],
            ]
          : []),
        ...(Number(invoice.cgst_amount) > 0
          ? [
              [
                invoice.is_reverse_charge
                  ? 'CGST (recipient payable under RCM):'
                  : 'Central GST (CGST):',
                formatINR(invoice.cgst_amount),
              ] as [string, string],
            ]
          : []),
        ...(Number(invoice.sgst_amount) > 0
          ? [
              [
                invoice.is_reverse_charge
                  ? 'SGST (recipient payable under RCM):'
                  : 'State GST (SGST):',
                formatINR(invoice.sgst_amount),
              ] as [string, string],
            ]
          : []),
        ...(Number(invoice.igst_amount) > 0
          ? [
              [
                invoice.is_reverse_charge
                  ? 'IGST (recipient payable under RCM):'
                  : 'Integrated GST (IGST):',
                formatINR(invoice.igst_amount),
              ] as [string, string],
            ]
          : []),
        ...(Number(invoice.cess_amount) > 0
          ? [
              [
                invoice.is_reverse_charge
                  ? 'Cess (recipient payable under RCM):'
                  : 'GST Cess:',
                formatINR(invoice.cess_amount),
              ] as [string, string],
            ]
          : []),
        ...(Number(invoice.rounding_adjustment) !== 0
          ? [
              [
                'Rounding Adjustment:',
                Number(invoice.rounding_adjustment).toFixed(2),
              ] as [string, string],
            ]
          : []),
      ];

      const bankLines = [
        ['Bank Name:', 'HDFC Bank Ltd.'],
        ['Account Name:', 'Durozen Technologies Pvt. Ltd.'],
        ['Account Number:', '50200012345678'],
        ['IFSC Code:', 'HDFC0001234'],
        ['Branch:', 'Anna Salai, Chennai'],
      ];

      const columnGap = 14;
      const halfWidth = (width - columnGap) / 2;
      const totalsX = left + halfWidth + columnGap;

      drawPanel(left, y, halfWidth, sectionHeight);

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor(colors.teal)
        .text('BANK DETAILS FOR PAYMENT', left + 10, y + 8);

      bankLines.forEach(([label, value], index) => {
        const lineY = y + 21 + index * 10;

        doc
          .font('Helvetica')
          .fontSize(6.8)
          .fillColor(colors.muted)
          .text(label, left + 10, lineY);

        doc
          .font('Helvetica-Bold')
          .fontSize(6.8)
          .fillColor(colors.ink)
          .text(value, left + 100, lineY, {
            width: halfWidth - 110,
            align: 'right',
            ellipsis: true,
          });
      });

      let totalRowY = y + 2;
      totals.forEach(([label, value, color]) => {
        doc
          .font('Helvetica')
          .fontSize(6.8)
          .fillColor(colors.muted)
          .text(label, totalsX + 10, totalRowY, {
            width: halfWidth - 120,
            ellipsis: true,
            lineBreak: false,
          });

        doc
          .font('Helvetica-Bold')
          .fontSize(6.8)
          .fillColor(color || colors.ink)
          .text(value, totalsX + halfWidth - 110, totalRowY, {
            width: 100,
            align: 'right',
            lineBreak: false,
          });

        totalRowY += 9;
      });

      const totalBoxX = totalsX + 5;
      const totalBoxWidth = halfWidth - 10;
      const paidRowY = totalRowY;
      doc
        .font('Helvetica')
        .fontSize(6.8)
        .fillColor(colors.muted)
        .text('Amount Paid / Allocated:', totalsX + 10, paidRowY, {
          width: halfWidth - 120,
          ellipsis: true,
        });
      doc
        .font('Helvetica-Bold')
        .fontSize(7.2)
        .fillColor(colors.green)
        .text(formatINR(amountPaid), totalsX + halfWidth - 110, paidRowY, {
          width: 100,
          align: 'right',
        });

      const invoiceTotalBoxY = paidRowY + 10;
      doc
        .lineWidth(1)
        .roundedRect(totalBoxX, invoiceTotalBoxY, totalBoxWidth, 30, 3)
        .fillAndStroke('#ffffff', colors.teal);
      doc
        .font('Helvetica-Bold')
        .fontSize(7.2)
        .fillColor(colors.teal)
        .text('INVOICE TOTAL', totalBoxX + 7, invoiceTotalBoxY + 5, {
          width: 88,
          lineBreak: false,
        });
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(colors.teal)
        .text(
          formatINR(invoiceTotal),
          totalBoxX + 95,
          invoiceTotalBoxY + 3,
          {
            width: totalBoxWidth - 103,
            align: 'right',
            lineBreak: false,
          },
        );
      doc
        .font('Helvetica')
        .fontSize(5.7)
        .fillColor(colors.muted)
        .text(
          'Total invoice amount including GST',
          totalBoxX + 7,
          invoiceTotalBoxY + 18,
          { width: totalBoxWidth - 14, lineBreak: false },
        );

      const balanceBoxY = invoiceTotalBoxY + 34;
      const balanceBoxHeight = 25;
      doc
        .lineWidth(0.7)
        .roundedRect(
          totalBoxX,
          balanceBoxY,
          totalBoxWidth,
          balanceBoxHeight,
          3,
        )
        .fillAndStroke(colors.panel, colors.border);
      const balanceY = balanceBoxY + 5;
      doc
        .font('Helvetica-Bold')
        .fontSize(7.2)
        .fillColor(colors.teal)
        .text('BALANCE DUE', totalBoxX + 7, balanceY, {
          width: 88,
          lineBreak: false,
        });
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(colors.red)
        .text(
          formatINR(displayedBalanceDue),
          totalBoxX + 95,
          balanceY,
          {
            width: totalBoxWidth - 103,
            align: 'right',
            lineBreak: false,
          },
        );
      doc
        .font('Helvetica')
        .fontSize(5.7)
        .fillColor(colors.muted)
        .text(
          'Outstanding amount to be paid',
          totalBoxX + 7,
          balanceBoxY + 16,
          { width: totalBoxWidth - 14, lineBreak: false },
        );

      y += sectionHeight + 5;

      for (const { label, value, blockHeight } of noteBlocks) {
        doc
          .font('Helvetica-Bold')
          .fontSize(6.8)
          .fillColor(colors.muted)
          .text(label, left, y, { width: 105 });

        doc
          .font('Helvetica')
          .fontSize(6.8)
          .fillColor(colors.ink)
          .text(value, left + 110, y, {
            width: width - 110,
          });

        y += blockHeight + 3;
      }

      doc
        .moveTo(left, y)
        .lineTo(right, y)
        .strokeColor(colors.border)
        .lineWidth(1)
        .stroke();

      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor(colors.teal)
        .text(
          'For DUROZEN TECHNOLOGIES PVT. LTD.',
          right - 230,
          y + 10,
          {
            width: 230,
            align: 'center',
          },
        );

      doc
        .moveTo(right - 150, y + 39)
        .lineTo(right - 55, y + 39)
        .strokeColor(colors.muted)
        .lineWidth(0.6)
        .stroke();

      doc
        .font('Helvetica')
        .fontSize(7)
        .fillColor(colors.muted)
        .text('Authorized Signatory', right - 150, y + 42, {
          width: 95,
          align: 'center',
        });

      const dividerWidth = 180;
      const dividerY = y + 72;
      doc
        .moveTo((left + right - dividerWidth) / 2, dividerY)
        .lineTo((left + right + dividerWidth) / 2, dividerY)
        .strokeColor(colors.border)
        .lineWidth(0.6)
        .stroke();

      doc
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor(colors.muted)
        .text('Thankyou For Your Business..', left, dividerY + 10, {
          width,
          align: 'center',
        });

      CompanyPdfFooter.draw(doc, invoiceBranding.pdfFooterText, dividerY + 28);
      doc.end();
    });

    return {
      filename: `Invoice-${invoiceNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`,
      buffer,
    };
  }

  // --------------------------------------------------
  // CALCULATE INVOICE TOTALS
  // --------------------------------------------------

  private async calculateTotals(
    dto: any,
    isInterState: boolean,
    allowLegacyZeroDiscount = false,
  ) {
    const isReverseCharge = !!dto.is_reverse_charge;

    let subtotal = 0;
    let totalLineDiscount = 0;
    let totalTaxable = 0;

    const itemsToSave: Partial<InvoiceItem>[] = [];
    const rawItems = dto.items || [];

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new BadRequestException(
        'Invoice must contain at least one line item.',
      );
    }

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];

      if (!item.description || !String(item.description).trim()) {
        throw new BadRequestException(
          `Line item #${i + 1} must have a description.`,
        );
      }

      const hsnSac = item.hsn_sac ?? item.hsn_sac_code ?? '';

      if (
        hsnSac !== '' &&
        (typeof hsnSac !== 'string' || !/^\d{6}$/.test(hsnSac))
      ) {
        throw new BadRequestException(
          'HSN/SAC must contain exactly 6 digits.',
        );
      }

      const qty = Number(item.quantity);

      if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
        throw new BadRequestException(
          'Quantity must be between 1 and 100.',
        );
      }

      const rate = Number(item.unit_price);

      if (!Number.isFinite(rate) || rate < 1 || rate > 5_000_000) {
        throw new BadRequestException(
          'Rate must be between ₹1 and ₹50,00,000.',
        );
      }
      if (!hasAtMostTwoDecimalPlaces(rate)) {
        throw new BadRequestException(
          'Rate must have no more than 2 decimal places.',
        );
      }

      const lineSubtotal = Number((qty * rate).toFixed(2));

      const hasDiscountPercent =
        item.discount_percent !== undefined &&
        item.discount_percent !== null &&
        item.discount_percent !== '';
      const discountPct = hasDiscountPercent
        ? Number(item.discount_percent)
        : 0;

      if (!Number.isFinite(discountPct)) {
        throw new BadRequestException(
          `Line item #${i + 1} discount percentage must be a valid number.`,
        );
      }
      if (
        hasDiscountPercent &&
        ((discountPct === 0 && !allowLegacyZeroDiscount) ||
          (discountPct > 0 && discountPct < 1) ||
          discountPct < 0 ||
          discountPct > 100)
      ) {
        throw new BadRequestException(
          'Discount must be between 1% and 100%.',
        );
      }
      if (!hasAtMostTwoDecimalPlaces(discountPct)) {
        throw new BadRequestException(
          'Discount percentage must have no more than 2 decimal places.',
        );
      }

      const fixedDiscount =
        item.discount_amount === undefined
          ? 0
          : Number(item.discount_amount);

      if (!Number.isFinite(fixedDiscount) || fixedDiscount < 0) {
        throw new BadRequestException(
          `Line item #${i + 1} discount amount must be a valid non-negative amount.`,
        );
      }

      let lineDiscount = 0;

      if (discountPct > 0) {
        lineDiscount = Number(
          ((lineSubtotal * discountPct) / 100).toFixed(2),
        );
      } else if (fixedDiscount > 0) {
        lineDiscount = Number(fixedDiscount.toFixed(2));
      }

      if (lineDiscount > lineSubtotal) {
        throw new BadRequestException(
          `Line item #${i + 1} discount (₹${lineDiscount}) cannot exceed line subtotal (₹${lineSubtotal}).`,
        );
      }

      const taxableVal = Math.max(
        0,
        Number((lineSubtotal - lineDiscount).toFixed(2)),
      );

      const isCustomTaxRate = item.tax_rate === 'OTHER';
      const customTaxRateProvided =
        item.custom_tax_rate !== undefined &&
        item.custom_tax_rate !== null &&
        item.custom_tax_rate !== '';
      if (isCustomTaxRate && !customTaxRateProvided) {
        throw new BadRequestException(
          'Custom GST percentage is required when Other is selected.',
        );
      }
      const hasExplicitTaxRate =
        !isCustomTaxRate &&
        item.tax_rate !== undefined &&
        item.tax_rate !== null &&
        item.tax_rate !== '';

      const effectiveTaxRate = isInterState
        ? await this.effectiveRate(
            TaxType.IGST,
            dto.invoice_date || new Date(),
            item.hsn_sac || item.hsn_sac_code,
          )
        : ((await this.effectiveRate(
            TaxType.CGST,
            dto.invoice_date || new Date(),
            item.hsn_sac || item.hsn_sac_code,
          )) || 0) +
          ((await this.effectiveRate(
            TaxType.SGST,
            dto.invoice_date || new Date(),
            item.hsn_sac || item.hsn_sac_code,
          )) || 0);

      const taxRate = isCustomTaxRate
        ? Number(item.custom_tax_rate)
        : hasExplicitTaxRate
          ? Number(item.tax_rate)
          : (effectiveTaxRate ?? 18);

      if (
        !Number.isFinite(taxRate) ||
        taxRate < 0 ||
        taxRate > 100 ||
        !hasAtMostTwoDecimalPlaces(taxRate)
      ) {
        throw new BadRequestException(
          'GST rate must be between 0% and 100% with no more than 2 decimal places.',
        );
      }

      const effectiveCessRate = await this.effectiveRate(
        TaxType.CESS,
        dto.invoice_date || new Date(),
        item.hsn_sac || item.hsn_sac_code,
      );

      const cessRate =
        item.cess_rate !== undefined &&
        item.cess_rate !== null &&
        !isNaN(Number(item.cess_rate))
          ? Number(item.cess_rate)
          : (effectiveCessRate ?? 0);

      if (
        !Number.isFinite(cessRate) ||
        cessRate < 0 ||
        cessRate > 20
      ) {
        throw new BadRequestException(
          'Cess must be between 0% and 20%.',
        );
      }

      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      let cess = 0;

      if (isInterState) {
        igst = Number(
          ((taxableVal * taxRate) / 100).toFixed(2),
        );
      } else {
        const halfRate = taxRate / 2;

        cgst = Number(
          ((taxableVal * halfRate) / 100).toFixed(2),
        );

        sgst = Number(
          ((taxableVal * halfRate) / 100).toFixed(2),
        );
      }

      if (cessRate > 0) {
        cess = Number(
          ((taxableVal * cessRate) / 100).toFixed(2),
        );
      }

      const lineTotal = Number(
        (
          taxableVal +
          (isReverseCharge ? 0 : cgst + sgst + igst + cess)
        ).toFixed(2),
      );

      subtotal += lineSubtotal;
      totalLineDiscount += lineDiscount;
      totalTaxable += taxableVal;

      itemsToSave.push({
        description:
          item.description || item.item_description || 'Item',
        hsn_sac: hsnSac,
        quantity: qty,
        unit: item.unit || 'NOS',
        unit_price: rate,
        discount_percent: discountPct,
        discount_amount: lineDiscount,
        taxable_value: taxableVal,
        tax_rate: taxRate,
        cess_rate: cessRate,
        cgst_amount: cgst,
        sgst_amount: sgst,
        igst_amount: igst,
        cess_amount: cess,
        total_amount: lineTotal,
        sort_order: i + 1,
      });
    }

    const invoiceDiscount =
      dto.discount_amount === undefined
        ? 0
        : Number(dto.discount_amount);

    if (
      !Number.isFinite(invoiceDiscount) ||
      invoiceDiscount < 0 ||
      invoiceDiscount > 20
    ) {
      throw new BadRequestException(
        'Invoice-level additional discount must be between ₹0 and ₹20.',
      );
    }

    if (invoiceDiscount > totalTaxable) {
      throw new BadRequestException(
        'Invoice discount must be non-negative and cannot exceed the taxable value.',
      );
    }

    let remainingDiscount = invoiceDiscount;
    let finalCgst = 0;
    let finalSgst = 0;
    let finalIgst = 0;
    let finalCess = 0;
    let netBeforeRounding = 0;

    const finalItems = itemsToSave.map((item, index) => {
      const lineTaxable = Number(item.taxable_value) || 0;

      const discountShare =
        index === itemsToSave.length - 1
          ? remainingDiscount
          : totalTaxable > 0
            ? Number(
                (
                  (lineTaxable / totalTaxable) *
                  invoiceDiscount
                ).toFixed(2),
              )
            : 0;

      remainingDiscount = Number(
        (remainingDiscount - discountShare).toFixed(2),
      );

      const taxableValue = Number(
        (lineTaxable - discountShare).toFixed(2),
      );

      const taxRate = Number(item.tax_rate) || 0;
      const cessRate = Number(item.cess_rate) || 0;

      const cgst = isInterState
        ? 0
        : Number(
            ((taxableValue * (taxRate / 2)) / 100).toFixed(2),
          );

      const sgst = isInterState
        ? 0
        : Number(
            ((taxableValue * (taxRate / 2)) / 100).toFixed(2),
          );

      const igst = isInterState
        ? Number(
            ((taxableValue * taxRate) / 100).toFixed(2),
          )
        : 0;

      const cess = Number(
        ((taxableValue * cessRate) / 100).toFixed(2),
      );

      const lineTotal = Number(
        (
          taxableValue +
          (isReverseCharge ? 0 : cgst + sgst + igst + cess)
        ).toFixed(2),
      );

      finalCgst += cgst;
      finalSgst += sgst;
      finalIgst += igst;
      finalCess += cess;
      netBeforeRounding += lineTotal;

      return {
        ...item,
        taxable_value: taxableValue,
        discount_amount: Number(
          (Number(item.discount_amount) + discountShare).toFixed(2),
        ),
        cgst_amount: cgst,
        sgst_amount: sgst,
        igst_amount: igst,
        cess_amount: cess,
        total_amount: lineTotal,
      };
    });

    const finalTaxable = Math.max(
      0,
      Number((totalTaxable - invoiceDiscount).toFixed(2)),
    );

    netBeforeRounding = Number(netBeforeRounding.toFixed(2));

    const roundedTotal = Math.round(netBeforeRounding);

    if (roundedTotal <= 0) {
      throw new BadRequestException(
        'Invoice total must be greater than zero.',
      );
    }

    if (roundedTotal > 500000) {
      throw new BadRequestException(
        'Invoice total cannot exceed ₹5,00,000.',
      );
    }

    const roundingAdjustment = Number(
      (roundedTotal - netBeforeRounding).toFixed(2),
    );

    return {
      subtotal: Number(subtotal.toFixed(2)),
      discountAmount: Number(
        (totalLineDiscount + invoiceDiscount).toFixed(2),
      ),
      taxableAmount: finalTaxable,
      cgstAmount: Number(finalCgst.toFixed(2)),
      sgstAmount: Number(finalSgst.toFixed(2)),
      igstAmount: Number(finalIgst.toFixed(2)),
      cessAmount: Number(finalCess.toFixed(2)),
      totalAmount: roundedTotal,
      roundingAdjustment,
      itemsToSave: finalItems,
    };
  }

  // --------------------------------------------------
  // CREATE DRAFT
  // --------------------------------------------------

  async createDraft(
    dto: CreateInvoiceDto,
    userId: string,
  ): Promise<Invoice> {
    if (!dto.customer_id) {
      throw new BadRequestException('Customer is mandatory.');
    }

    if (!dto.invoice_date) {
      throw new BadRequestException('Invoice Date is mandatory.');
    }

    if (!dto.due_date) {
      throw new BadRequestException('Due Date is mandatory.');
    }

    const invoiceDate = new Date(dto.invoice_date);
    const dueDate = new Date(dto.due_date);

    if (
      Number.isNaN(invoiceDate.getTime()) ||
      Number.isNaN(dueDate.getTime())
    ) {
      throw new BadRequestException(
        'Due Date must be later than Invoice Date.',
      );
    }

    if (!dto.place_of_supply) {
      throw new BadRequestException('Place of Supply is mandatory.');
    }

    const poReferenceNumber = this.normalizePoReferenceNumber(
      dto.po_reference_number,
    );
    const invoiceNumber = this.normalizeInvoiceNumber(dto.invoice_number);
    const activeFy = await this.companyService.getActiveFinancialYear();

    if (!activeFy) {
      throw new BadRequestException(
        'No active financial year found',
      );
    }

    this.validateDateWithinFinancialYear(
      dto.invoice_date,
      'Invoice Date',
      activeFy,
    );

    this.validateDateWithinFinancialYear(
      dto.due_date,
      'Due Date',
      activeFy,
    );

    this.validateDateWithinFinancialYear(
      dto.supply_date || dto.invoice_date,
      'Supply Date',
      activeFy,
    );

    if (
      this.toDateOnly(dueDate) <= this.toDateOnly(invoiceDate)
    ) {
      throw new BadRequestException(
        'Due Date must be later than Invoice Date.',
      );
    }

    const customer = await this.customerRepository.findOne({
      where: { id: dto.customer_id },
    });

    if (!customer) {
      throw new BadRequestException('Customer not found');
    }

    const companySettings = await this.companyService.getSettings();

    const isInterState = this.isInterStateSupply(
      dto.place_of_supply,
      customer.state,
      companySettings.state_code,
    );

    const calculated = await this.calculateTotals(
      dto,
      !!isInterState,
    );

    const invoice = this.invoiceRepository.create({
      invoice_number: invoiceNumber,
      po_reference_number: poReferenceNumber,
      customer_id: customer.id,
      invoice_date: dto.invoice_date || new Date(),
      due_date:
        dto.due_date || new Date(Date.now() + 15 * 86400000),
      supply_date: dto.supply_date || dto.invoice_date || new Date(),
      place_of_supply:
        dto.place_of_supply || customer.state || 'Tamil Nadu',
      is_reverse_charge: !!dto.is_reverse_charge,
      subtotal: calculated.subtotal,
      discount_amount: calculated.discountAmount,
      taxable_amount: calculated.taxableAmount,
      cgst_amount: calculated.cgstAmount,
      sgst_amount: calculated.sgstAmount,
      igst_amount: calculated.igstAmount,
      cess_amount: calculated.cessAmount,
      total_amount: calculated.totalAmount,
      rounding_adjustment: calculated.roundingAdjustment,
      amount_paid: 0,
      balance_due: calculated.totalAmount,
      notes: dto.notes,
      terms: dto.terms,
      status: InvoiceStatus.DRAFT,
      financial_year_id: activeFy.id,
      created_by_id: userId,
    });

    const saved = await this.withInvoiceUniqueConflict(
      () => this.dataSource.transaction(async (manager) => {
        await this.assertInvoiceNumberAvailable(
          manager,
          invoiceNumber,
        );
        await this.assertPoReferenceNumberAvailable(
          manager,
          poReferenceNumber,
        );

        const savedInvoice = await manager.save(Invoice, invoice);

        const createdItems = calculated.itemsToSave.map((item) =>
          manager.create(InvoiceItem, {
            ...item,
            invoice_id: savedInvoice.id,
          }),
          () => ({ invoiceNumber, poReferenceNumber }),
        );

        await manager.save(InvoiceItem, createdItems);

        return savedInvoice;
      }),
    );

    await this.auditService.log({
      user_id: userId,
      action: 'INVOICE_DRAFT_CREATED',
      entity_type: 'INVOICE',
      entity_id: saved.id,
      new_values: {
        invoice_number: saved.invoice_number,
        po_reference_number: saved.po_reference_number,
        customer_id: customer.id,
        total_amount: calculated.totalAmount,
      },
    });

    return this.findById(saved.id);
  }

  // --------------------------------------------------
  // UPDATE DRAFT
  // --------------------------------------------------

  async updateDraft(
    id: string,
    dto: UpdateInvoiceDto,
    userId: string,
  ): Promise<Invoice> {
    const invoice = await this.findById(id);

    if (invoice.status !== InvoiceStatus.DRAFT) {
      throw new BadRequestException(
        'Posted or cancelled invoices cannot be edited. Issued invoices are statutory documents.',
      );
    }

    const customer = await this.customerRepository.findOne({
      where: { id: dto.customer_id || invoice.customer_id },
    });

    if (!customer) {
      throw new BadRequestException('Customer not found');
    }

    const poReferenceNumber = this.normalizePoReferenceNumber(
      dto.po_reference_number ?? invoice.po_reference_number,
    );

    const companySettings = await this.companyService.getSettings();

    const placeOfSupply =
      dto.place_of_supply ||
      invoice.place_of_supply ||
      customer.state;

    const isInterState = this.isInterStateSupply(
      placeOfSupply,
      customer.state,
      companySettings.state_code,
    );

    const activeFy =
      await this.companyService.getActiveFinancialYear();

    if (!activeFy) {
      throw new BadRequestException(
        'No active financial year found',
      );
    }

    const invoiceDateValue =
      dto.invoice_date ?? this.toDateOnly(invoice.invoice_date);
    const dueDateValue =
      dto.due_date ?? this.toDateOnly(invoice.due_date);

    if (!invoiceDateValue || !dueDateValue) {
      throw new BadRequestException(
        'Due Date must be later than Invoice Date.',
      );
    }

    const invoiceDate = new Date(invoiceDateValue);
    const dueDate = new Date(dueDateValue);
    if (
      Number.isNaN(invoiceDate.getTime()) ||
      Number.isNaN(dueDate.getTime())
    ) {
      throw new BadRequestException(
        'Due Date must be later than Invoice Date.',
      );
    }

    const supplyDateValue =
      dto.supply_date ??
      this.toDateOnly(invoice.supply_date) ??
      invoiceDateValue;

    this.validateDateWithinFinancialYear(
      invoiceDateValue,
      'Invoice Date',
      activeFy,
    );

    this.validateDateWithinFinancialYear(
      dueDateValue,
      'Due Date',
      activeFy,
    );

    this.validateDateWithinFinancialYear(
      supplyDateValue,
      'Supply Date',
      activeFy,
    );

    if (
      this.toDateOnly(dueDate) <= this.toDateOnly(invoiceDate)
    ) {
      throw new BadRequestException(
        'Due Date must be later than Invoice Date.',
      );
    }

    const existingLineDiscount = (invoice.items || []).reduce(
      (total, item) =>
        total + (Number(item.discount_amount) || 0),
      0,
    );

    const normalizedDto = {
      ...dto,
      invoice_date: invoiceDateValue,
      items:
        dto.items ||
        (invoice.items || []).map((item) => ({
          description: item.description,
          hsn_sac: item.hsn_sac,
          quantity: item.quantity,
          unit: item.unit,
          unit_price: item.unit_price,
          discount_percent: item.discount_percent,
          discount_amount: item.discount_amount,
          tax_rate: item.tax_rate,
          cess_rate: item.cess_rate,
        })),
      discount_amount:
        dto.discount_amount !== undefined
          ? dto.discount_amount
          : Math.max(
              0,
              Number(invoice.discount_amount) -
                existingLineDiscount,
            ),
      is_reverse_charge:
        dto.is_reverse_charge !== undefined
          ? !!dto.is_reverse_charge
          : invoice.is_reverse_charge,
    };

    const calculated = await this.calculateTotals(
      normalizedDto,
      !!isInterState,
      dto.items === undefined,
    );

    if (dto.invoice_number !== undefined) {
      invoice.invoice_number = this.normalizeInvoiceNumber(
        dto.invoice_number,
      );
    }

    invoice.po_reference_number = poReferenceNumber;
    invoice.customer_id = customer.id;
    invoice.invoice_date = invoiceDateValue;
    invoice.due_date = dueDateValue;
    invoice.supply_date = supplyDateValue;
    invoice.financial_year_id = activeFy.id;
    invoice.place_of_supply = placeOfSupply;
    invoice.is_reverse_charge = normalizedDto.is_reverse_charge;
    invoice.subtotal = calculated.subtotal;
    invoice.discount_amount = calculated.discountAmount;
    invoice.taxable_amount = calculated.taxableAmount;
    invoice.cgst_amount = calculated.cgstAmount;
    invoice.sgst_amount = calculated.sgstAmount;
    invoice.igst_amount = calculated.igstAmount;
    invoice.cess_amount = calculated.cessAmount;
    invoice.total_amount = calculated.totalAmount;
    invoice.rounding_adjustment = calculated.roundingAdjustment;
    invoice.balance_due = calculated.totalAmount;
    invoice.notes =
      dto.notes !== undefined ? dto.notes : invoice.notes;
    invoice.terms =
      dto.terms !== undefined ? dto.terms : invoice.terms;

    const saved = await this.withInvoiceUniqueConflict(
      () => this.dataSource.transaction(async (manager) => {
        await this.assertInvoiceNumberAvailable(
          manager,
          invoice.invoice_number,
          invoice.id,
        );
        await this.assertPoReferenceNumberAvailable(
          manager,
          poReferenceNumber,
          invoice.id,
        );

        await manager.delete(InvoiceItem, {
          invoice_id: invoice.id,
        });

        const savedInvoice = await manager.save(
          Invoice,
          invoice,
        );

        const createdItems = calculated.itemsToSave.map(
          (item) =>
            manager.create(InvoiceItem, {
              ...item,
              invoice_id: savedInvoice.id,
            }),
            () => ({
              invoiceNumber: invoice.invoice_number,
              poReferenceNumber,
            }),
        );

        await manager.save(InvoiceItem, createdItems);

        return savedInvoice;
      }),
    );

    await this.auditService.log({
      user_id: userId,
      action: 'INVOICE_DRAFT_UPDATED',
      entity_type: 'INVOICE',
      entity_id: saved.id,
      new_values: {
        po_reference_number: saved.po_reference_number,
        total_amount: calculated.totalAmount,
        item_count: calculated.itemsToSave.length,
      },
    });

    return this.findById(saved.id);
  }

  // --------------------------------------------------
  // DELETE DRAFT
  // --------------------------------------------------

  async deleteDraft(
    id: string,
    userId: string,
  ): Promise<{ success: boolean }> {
    await this.dataSource.transaction(async (manager) => {
      const invoice = await manager.findOne(Invoice, {
        where: { id },
        lock: { mode: 'pessimistic_write', tables: ['invoices'] },
      });

      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }

      if (invoice.status !== InvoiceStatus.DRAFT) {
        throw new BadRequestException(
          'Only DRAFT invoices can be deleted. Posted invoices must be cancelled through the accounting workflow.',
        );
      }

      const paymentAllocations = await manager.find(PaymentAllocation, {
        where: { invoice_id: invoice.id },
        select: ['id'],
      });
      const creditNotes = await manager.find(CreditNote, {
        where: { invoice_id: invoice.id },
        select: ['id'],
      });

      if (
        invoice.journal_entry_id ||
        Number(invoice.amount_paid) > 0 ||
        paymentAllocations.length > 0 ||
        creditNotes.length > 0
      ) {
        throw new BadRequestException(
          'This invoice has linked financial records and cannot be deleted. Use the controlled cancellation workflow instead.',
        );
      }

      await this.auditService.log(
        {
          user_id: userId,
          action: 'INVOICE_DRAFT_DELETED',
          entity_type: 'INVOICE',
          entity_id: invoice.id,
          old_values: {
            invoice_number: invoice.invoice_number,
            total: invoice.total_amount,
          },
        },
        manager,
      );

      await manager.delete(InvoiceItem, { invoice_id: invoice.id });
      await manager.delete(Invoice, { id: invoice.id });
    });

    return { success: true };
  }

  // --------------------------------------------------
  // POST INVOICE + NOTIFICATION
  // --------------------------------------------------

  async postInvoice(
    id: string,
    userId: string,
  ): Promise<Invoice> {
    let invoice = await this.findById(id);

    if (invoice.status !== InvoiceStatus.DRAFT) {
      if (
        invoice.journal_entry_id &&
        invoice.status !== InvoiceStatus.CANCELLED
      ) {
        return invoice;
      }

      throw new BadRequestException(
        'Only DRAFT invoices can be posted',
      );
    }

    let postedAuditLogId: string | null = null;
    let attemptedInvoiceNumber = invoice.invoice_number;
    let attemptedPoReferenceNumber = invoice.po_reference_number;

    const postedInvoice = await this.withInvoiceUniqueConflict(
      () => this.dataSource.transaction(async (manager) => {
        const activeFy = await manager.findOne(FinancialYear, {
          where: { status: FinancialYearStatus.ACTIVE },
          lock: { mode: 'pessimistic_write' },
        });

        if (!activeFy) {
          throw new BadRequestException(
            'No active financial year found',
          );
        }

        const lockedInvoice = await manager.findOne(Invoice, {
          where: { id },
          relations: ['customer'],
          lock: {
            mode: 'pessimistic_write',
            tables: ['invoices'],
          },
        });

        if (!lockedInvoice) {
          throw new NotFoundException('Invoice not found');
        }

        if (lockedInvoice.status !== InvoiceStatus.DRAFT) {
          if (
            lockedInvoice.journal_entry_id &&
            lockedInvoice.status !== InvoiceStatus.CANCELLED
          ) {
            return lockedInvoice;
          }

          throw new BadRequestException(
            'Only DRAFT invoices can be posted',
          );
        }

        this.normalizePoReferenceNumber(
          lockedInvoice.po_reference_number,
        );
        invoice = lockedInvoice;
        attemptedPoReferenceNumber = lockedInvoice.po_reference_number;
        await this.assertPoReferenceNumberAvailable(
          manager,
          lockedInvoice.po_reference_number,
          lockedInvoice.id,
        );

        this.validateDateWithinFinancialYear(
          invoice.invoice_date,
          'Invoice Date',
          activeFy,
        );

        this.validateDateWithinFinancialYear(
          invoice.due_date,
          'Due Date',
          activeFy,
        );

        this.validateDateWithinFinancialYear(
          invoice.supply_date || invoice.invoice_date,
          'Supply Date',
          activeFy,
        );

        let invoiceNumber = this.normalizeInvoiceNumber(
          invoice.invoice_number,
        );
        attemptedInvoiceNumber = invoiceNumber;

        if (invoiceNumber === null) {
          const escapedFinancialYearName = activeFy.name.replace(
            /[.*+?^${}()|[\]\\]/g,
            '\\$&',
          );
          const numberPattern =
            `^DZT/INV/${escapedFinancialYearName}/([0-9]{4,})$`;
          const existingNumbers = await manager
            .createQueryBuilder(Invoice, 'inv')
            .select('inv.invoice_number', 'invoice_number')
            .where('inv.invoice_number ~* :numberPattern', {
              numberPattern,
            })
            .getRawMany<{ invoice_number: string }>();

          let sequence = existingNumbers.reduce((maximum, row) => {
            const match = row.invoice_number.match(
              new RegExp(numberPattern, 'i'),
            );
            return match
              ? Math.max(maximum, Number.parseInt(match[1], 10) || 0)
              : maximum;
          }, 0) + 1;
          while (invoiceNumber === null) {
            const candidate =
              `DZT/INV/${activeFy.name}/${String(sequence).padStart(4, '0')}`;
            const existing = (await manager.query(
              `SELECT "id" FROM "invoices"
               WHERE LOWER(BTRIM("invoice_number")) = LOWER(BTRIM($1))
                 AND "id" <> $2
               LIMIT 1`,
              [candidate, invoice.id],
            )) as { id: string }[];

            if (existing.length === 0) {
              invoiceNumber = candidate;
            } else {
              sequence += 1;
            }
          }
        }

        const finalInvoiceNumber = invoiceNumber;
        if (finalInvoiceNumber === null) {
          throw new BadRequestException(
            'Unable to assign an invoice number.',
          );
        }
        attemptedInvoiceNumber = finalInvoiceNumber;
        await this.assertInvoiceNumberAvailable(
          manager,
          finalInvoiceNumber,
          invoice.id,
        );

        invoice.financial_year_id = activeFy.id;

        // Fetch accounting control accounts.
        const arAccount =
          await this.accountingService.getAccountByCode('1100');

        const revenueAccount =
          await this.accountingService.getAccountByCode('4000');

        const cgstAccount = invoice.is_reverse_charge
          ? null
          : await this.accountingService.getAccountByCode('2100');

        const sgstAccount = invoice.is_reverse_charge
          ? null
          : await this.accountingService.getAccountByCode('2101');

        const igstAccount = invoice.is_reverse_charge
          ? null
          : await this.accountingService.getAccountByCode('2102');

        const cessAccount = invoice.is_reverse_charge
          ? null
          : await this.accountingService.getAccountByCode('2103');

        if (!arAccount || !revenueAccount) {
          throw new BadRequestException(
            'Essential chart of accounts (1100, 4000) not configured',
          );
        }

        const journalLines: {
          account_id: string;
          debit: number;
          credit: number;
        }[] = [];

        // Debit Accounts Receivable.
        journalLines.push({
          account_id: arAccount.id,
          debit: Number(invoice.total_amount),
          credit: 0,
        });

        // Credit Service Revenue.
        journalLines.push({
          account_id: revenueAccount.id,
          debit: 0,
          credit: invoice.is_reverse_charge
            ? Number(invoice.total_amount)
            : Number(invoice.taxable_amount) +
              Number(invoice.rounding_adjustment || 0),
        });

        // Credit Output GST.
        if (Number(invoice.cgst_amount) > 0 && cgstAccount) {
          journalLines.push({
            account_id: cgstAccount.id,
            debit: 0,
            credit: Number(invoice.cgst_amount),
          });
        }

        if (Number(invoice.sgst_amount) > 0 && sgstAccount) {
          journalLines.push({
            account_id: sgstAccount.id,
            debit: 0,
            credit: Number(invoice.sgst_amount),
          });
        }

        if (Number(invoice.igst_amount) > 0 && igstAccount) {
          journalLines.push({
            account_id: igstAccount.id,
            debit: 0,
            credit: Number(invoice.igst_amount),
          });
        }

        if (Number(invoice.cess_amount) > 0) {
          if (!cessAccount) {
            throw new BadRequestException(
              'Output GST Cess account (2103) is not configured.',
            );
          }

          journalLines.push({
            account_id: cessAccount.id,
            debit: 0,
            credit: Number(invoice.cess_amount),
          });
        }

        // Post journal entry through accounting engine.
        const journalEntry =
          await this.accountingService.postJournalEntry(
            {
              narration: `Sales Invoice ${finalInvoiceNumber} to ${invoice.customer?.name || 'Customer'}`,
              posting_date: this.toLocalDate(invoice.invoice_date),
              source_type: JournalSourceType.INVOICE,
              source_id: invoice.id,
              financial_year_id: invoice.financial_year_id,
              created_by_id: userId,
              idempotency_key: `invoice-post:${invoice.id}`,
              lines: journalLines,
            },
            manager,
          );

        // Update invoice to POSTED.
        const oldDraftNumber = invoice.invoice_number;

        invoice.invoice_number = finalInvoiceNumber;
        invoice.status = InvoiceStatus.POSTED;
        invoice.journal_entry_id = journalEntry?.id || null;

        await manager.save(invoice);

        const auditLog = await this.auditService.log({
          user_id: userId,
          action: 'INVOICE_POSTED',
          entity_type: 'INVOICE',
          entity_id: invoice.id,
          old_values: {
            invoice_number: oldDraftNumber,
            status: InvoiceStatus.DRAFT,
          },
          new_values: {
            statutory_invoice_number: finalInvoiceNumber,
            journal_entry_id: journalEntry?.id || null,
            total_amount: invoice.total_amount,
          },
        });

        postedAuditLogId = auditLog.id;

        return invoice;
      }),
      () => ({
        invoiceNumber: attemptedInvoiceNumber,
        poReferenceNumber: attemptedPoReferenceNumber,
      }),
    );

    // Send notification only after successful transaction commit.
    // If the invoice was already posted, postedAuditLogId remains null.
    if (postedAuditLogId) {
      await this.notificationsService.notifyOtherRoleSafely(
        userId,
        {
          title: 'Invoice Posted',
          message: `Invoice ${postedInvoice.invoice_number} for ${postedInvoice.customer?.name || 'a customer'} has been posted successfully.`,
          type: 'INVOICE_POSTED',
          module: 'invoices',
          related_record_id: postedInvoice.id,
          event_key: `audit:${postedAuditLogId}:notification`,
        },
      );
    }

    return postedInvoice;
  }

  // --------------------------------------------------
  // CANCEL INVOICE + NOTIFICATION
  // --------------------------------------------------

  async cancelInvoice(
    id: string,
    reason: string,
    userId: string,
  ): Promise<Invoice> {
    const cancellationReason =
      typeof reason === 'string' ? reason.trim() : '';

    if (!cancellationReason) {
      throw new BadRequestException(
        'A cancellation reason is required.',
      );
    }

    let cancellationAuditLogId: string | null = null;

    const cancelledInvoice = await this.dataSource.transaction(
      async (manager) => {
        const lockedPaymentIds =
          await this.receivablesService.lockInvoicePaymentReceiptsForCancellation(
            id,
            manager,
          );

        const invoice = await manager.findOne(Invoice, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!invoice) {
          throw new NotFoundException('Invoice not found');
        }

        if (invoice.status === InvoiceStatus.CANCELLED) {
          throw new BadRequestException(
            'Invoice is already cancelled',
          );
        }

        const previousStatus = invoice.status;

        if (
          invoice.status !== InvoiceStatus.DRAFT &&
          !invoice.journal_entry_id
        ) {
          throw new BadRequestException(
            'Posted invoice does not have a journal entry to reverse.',
          );
        }

        const cancellationDate = new Date();

        const releasedAllocations =
          await this.receivablesService.releaseInvoiceAllocationsForCancellation(
            invoice,
            userId,
            cancellationDate,
            manager,
            lockedPaymentIds,
          );

        if (invoice.journal_entry_id) {
          await this.accountingService.reverseJournalEntry(
            invoice.journal_entry_id,
            userId,
            `Invoice cancelled: ${cancellationReason}`,
            manager,
          );
        }

        invoice.status = InvoiceStatus.CANCELLED;

        const saved = await manager.save(Invoice, invoice);

        const auditLog = await this.auditService.log(
          {
            user_id: userId,
            action: 'INVOICE_CANCELLED',
            entity_type: 'INVOICE',
            entity_id: invoice.id,
            old_values: {
              status: previousStatus,
              amount_paid: Number(invoice.amount_paid) || 0,
              balance_due: Number(invoice.balance_due) || 0,
            },
            new_values: {
              status: InvoiceStatus.CANCELLED,
              cancellation_reason: cancellationReason,
              cancellation_date: cancellationDate.toISOString(),
              cancelled_by_id: userId,
              released_payment_allocations:
                releasedAllocations.released_allocations,
              released_allocation_total:
                releasedAllocations.released_total,
              allocation_reclassification_journal_entry_id:
                releasedAllocations.reclassification_journal_entry_id,
            },
          },
          manager,
        );

        // Only notify for previously posted invoices.
        // Draft cancellation does not affect the ledger.
        if (previousStatus !== InvoiceStatus.DRAFT) {
          cancellationAuditLogId = auditLog.id;
        }

        return saved;
      },
    );

    // Send notification only after successful transaction commit.
    if (cancellationAuditLogId) {
      await this.notificationsService.notifyOtherRoleSafely(
        userId,
        {
          title: 'Invoice Cancelled',
          message: `Invoice ${cancelledInvoice.invoice_number} has been cancelled.`,
          type: 'INVOICE_CANCELLED',
          module: 'invoices',
          related_record_id: cancelledInvoice.id,
          event_key: `audit:${cancellationAuditLogId}:notification`,
        },
      );
    }

    return cancelledInvoice;
  }

  // --------------------------------------------------
  // CREATE CREDIT NOTE
  // --------------------------------------------------

  
  async createCreditNote(
    invoiceId: string,
    dto: CreateCreditNoteDto,
    userId: string,
  ): Promise<CreditNote> {
    const invoice = await this.findById(invoiceId);

    if (
      invoice.status === InvoiceStatus.DRAFT ||
      invoice.status === InvoiceStatus.CANCELLED
    ) {
      throw new BadRequestException(
        'Credit notes can only be issued against posted invoices',
      );
    }

    if (!dto.reason?.trim() || dto.reason.trim().length < 3) {
      throw new BadRequestException(
        'A credit note reason of at least 3 characters is required.',
      );
    }

    const activeFy =
      await this.companyService.getActiveFinancialYear();

    if (!activeFy) {
      throw new BadRequestException(
        'No active financial year found',
      );
    }

    const fyName = activeFy.name;

    const taxableAmount = Number(dto.taxable_amount);
    const cgstAmount = Number(dto.cgst_amount);
    const sgstAmount = Number(dto.sgst_amount);
    const igstAmount = Number(dto.igst_amount);
    const cessAmount = Number(dto.cess_amount || 0);
    const totalAmount = Number(dto.total_amount);
    const creditNoteDate = new Date(dto.credit_note_date);

    if (Number.isNaN(creditNoteDate.getTime())) {
      throw new BadRequestException(
        'A valid credit note date is required.',
      );
    }

    this.validateDateWithinFinancialYear(
      creditNoteDate,
      'Credit Note Date',
      activeFy,
    );

    if (
      [
        taxableAmount,
        cgstAmount,
        sgstAmount,
        igstAmount,
        cessAmount,
        totalAmount,
      ].some(
        (value) => !Number.isFinite(value) || value < 0,
      ) ||
      totalAmount <= 0
    ) {
      throw new BadRequestException(
        'Credit note amounts must be valid non-negative values and the total must be greater than zero.',
      );
    }

    const calculatedTotal = Number(
      (
        taxableAmount +
        cgstAmount +
        sgstAmount +
        igstAmount +
        cessAmount
      ).toFixed(2),
    );

    if (
      Math.round(calculatedTotal * 100) !==
      Math.round(totalAmount * 100)
    ) {
      throw new BadRequestException(
        'Credit note total must equal taxable value plus applicable taxes.',
      );
    }

    if (totalAmount > Number(invoice.balance_due)) {
      throw new BadRequestException(
        `Credit note total (₹${totalAmount}) cannot exceed invoice balance due (₹${invoice.balance_due}).`,
      );
    }

    let creditNoteAuditLogId: string | null = null;

    const savedCreditNote = await this.dataSource.transaction(
      async (manager) => {
        const cnCount = await manager
          .createQueryBuilder(CreditNote, 'cn')
          .where('cn.financial_year_id = :fyId', {
            fyId: activeFy.id,
          })
          .getCount();

        const creditNoteNumber =
          `DZT/CN/${fyName}/${String(cnCount + 1).padStart(4, '0')}`;

        const arAccount =
          await this.accountingService.getAccountByCode('1100');

        const revenueAccount =
          await this.accountingService.getAccountByCode('4000');

        const cgstAccount =
          await this.accountingService.getAccountByCode('2100');

        const sgstAccount =
          await this.accountingService.getAccountByCode('2101');

        const igstAccount =
          await this.accountingService.getAccountByCode('2102');

        const cessAccount =
          await this.accountingService.getAccountByCode('2103');

        const journalLines: {
          account_id: string;
          debit: number;
          credit: number;
        }[] = [];

        journalLines.push({
          account_id: revenueAccount.id,
          debit: taxableAmount,
          credit: 0,
        });

        if (cgstAmount > 0 && cgstAccount) {
          journalLines.push({
            account_id: cgstAccount.id,
            debit: cgstAmount,
            credit: 0,
          });
        }

        if (sgstAmount > 0 && sgstAccount) {
          journalLines.push({
            account_id: sgstAccount.id,
            debit: sgstAmount,
            credit: 0,
          });
        }

        if (igstAmount > 0 && igstAccount) {
          journalLines.push({
            account_id: igstAccount.id,
            debit: igstAmount,
            credit: 0,
          });
        }

        if (cessAmount > 0) {
          if (!cessAccount) {
            throw new BadRequestException(
              'Output GST Cess account (2103) is not configured.',
            );
          }

          journalLines.push({
            account_id: cessAccount.id,
            debit: cessAmount,
            credit: 0,
          });
        }

        journalLines.push({
          account_id: arAccount.id,
          debit: 0,
          credit: totalAmount,
        });

        const journalEntry =
          await this.accountingService.postJournalEntry(
            {
              narration: `Credit Note ${creditNoteNumber} against ${invoice.invoice_number}: ${dto.reason || 'Sales Adjustment'}`,
              posting_date: creditNoteDate,
              source_type: JournalSourceType.CREDIT_NOTE,
              source_id: invoice.id,
              financial_year_id: activeFy.id,
              created_by_id: userId,
              lines: journalLines,
            },
            manager,
          );

        const creditNote = new CreditNote();

        creditNote.credit_note_number = creditNoteNumber;
        creditNote.invoice_id = invoice.id;
        creditNote.invoice = { id: invoice.id } as any;
        creditNote.customer_id = invoice.customer_id;
        creditNote.customer = { id: invoice.customer_id } as any;
        creditNote.credit_note_date = creditNoteDate;
        creditNote.reason =
          dto.reason || 'Sales Return / Rate Adjustment';
        creditNote.taxable_amount = taxableAmount;
        creditNote.cgst_amount = cgstAmount;
        creditNote.sgst_amount = sgstAmount;
        creditNote.igst_amount = igstAmount;
        creditNote.cess_amount = cessAmount;
        creditNote.total_amount = totalAmount;
        creditNote.status = 'POSTED';
        creditNote.financial_year_id = activeFy.id;
        creditNote.financial_year = { id: activeFy.id } as any;
        creditNote.journal_entry_id = journalEntry?.id || null;

        if (journalEntry) {
          creditNote.journal_entry = {
            id: journalEntry.id,
          } as any;
        }

        creditNote.created_by_id = userId;
        creditNote.created_by = { id: userId } as any;

        const savedCn = await manager.save(
          CreditNote,
          creditNote,
        );

        const newBalance = Math.max(
          0,
          Number(
            (Number(invoice.balance_due) - totalAmount).toFixed(2),
          ),
        );

        const newStatus =
          newBalance <= 0.01
            ? InvoiceStatus.PAID
            : invoice.status;

        await manager.update(Invoice, invoice.id, {
          balance_due: newBalance,
          status: newStatus,
        });

        const auditLog = await this.auditService.log({
          user_id: userId,
          action: 'CREDIT_NOTE_ISSUED',
          entity_type: 'INVOICE',
          entity_id: invoice.id,
          new_values: {
            credit_note_number: creditNoteNumber,
            credit_note_id: savedCn.id,
            amount: totalAmount,
            reason: dto.reason,
          },
        });

        creditNoteAuditLogId = auditLog.id;

        return savedCn;
      },
    );

    // Notify only after the transaction commits successfully.
    if (creditNoteAuditLogId) {
      await this.notificationsService.notifyOtherRoleSafely(
        userId,
        {
          title: 'Credit Note Posted',
          message: `Credit Note ${savedCreditNote.credit_note_number} for ${invoice.customer?.name || 'a customer'} has been posted successfully.`,
          type: 'CREDIT_NOTE_POSTED',
          module: 'invoices',
          related_record_id: savedCreditNote.id,
          event_key: `audit:${creditNoteAuditLogId}:notification`,
        },
      );
    }

    return savedCreditNote;
  }
  async getCreditNotes(invoiceId: string): Promise<CreditNote[]> {
  // Verify that the invoice exists.
  await this.findById(invoiceId);

  return this.dataSource
    .getRepository(CreditNote)
    .find({
      where: {
        invoice_id: invoiceId,
      },
      relations: [
        'customer',
        'financial_year',
        'journal_entry',
        'created_by',
      ],
      order: {
        credit_note_date: 'DESC',
        created_at: 'DESC',
      },
    });
}

  // --------------------------------------------------
  // RECORD PAYMENT
  // --------------------------------------------------

  async recordPayment(
    invoiceId: string,
    dto: RecordInvoicePaymentDto,
    userId: string,
    requestIdempotencyKey?: string,
  ) {
    const invoice = await this.findById(invoiceId);

    if (
      invoice.status === InvoiceStatus.DRAFT ||
      invoice.status === InvoiceStatus.CANCELLED
    ) {
      throw new BadRequestException(
        'Payments can only be recorded on posted invoices',
      );
    }

    const amount = Number(dto.amount);

    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 500000
    ) {
      throw new BadRequestException(
        'Payment amount must be a valid amount between ₹0.01 and ₹5,00,000.',
      );
    }

    if (amount > Number(invoice.balance_due)) {
      throw new BadRequestException(
        `Payment amount (₹${amount}) cannot exceed invoice balance due (₹${invoice.balance_due}).`,
      );
    }

    const idempotencyKey =
      requestIdempotencyKey || dto.idempotency_key;

    if (!idempotencyKey) {
      throw new BadRequestException(
        'An idempotency key is required to record an invoice payment.',
      );
    }

    const receipt = await this.receivablesService.createReceipt(
      {
        customer_id: invoice.customer_id,
        payment_date: dto.payment_date,
        amount,
        payment_mode: dto.payment_mode,
        receiving_account_id: dto.receiving_account_id,
        reference_number: dto.reference_number,
        remarks:
          dto.notes ||
          dto.remarks ||
          `Payment for Invoice ${invoice.invoice_number}`,
        allocations: [
          {
            invoice_id: invoice.id,
            allocated_amount: amount,
          },
        ],
        idempotency_key: idempotencyKey,
      },
      userId,
      idempotencyKey,
    );

    await this.auditService.log({
      user_id: userId,
      action: 'INVOICE_PAYMENT_RECORDED',
      entity_type: 'INVOICE',
      entity_id: invoice.id,
      new_values: {
        receipt_number: receipt.receipt_number,
        amount_paid: amount,
        payment_mode: dto.payment_mode,
      },
    });

    const updated = await this.findById(invoice.id);

    return Object.assign(updated, {
      latest_receipt: receipt,
    });
  }

  // --------------------------------------------------
  // INVOICE HISTORY
  // --------------------------------------------------

  async getInvoiceHistory(id: string) {
    return this.auditService.findByEntity('INVOICE', id);
  }

  // --------------------------------------------------
  // INVOICE PAYMENTS
  // --------------------------------------------------

  async getInvoicePayments(id: string) {
    return this.receivablesService.getPaymentsForInvoice(id);
  }
}