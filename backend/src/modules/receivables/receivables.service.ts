import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository, DataSource, EntityManager } from 'typeorm';
import { CustomerPayment } from './entities/customer-payment.entity';
import { PaymentAllocation } from './entities/payment-allocation.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { AccountingService } from '../accounting/accounting.service';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { CompanyService } from '../company/company.service';
import { CompanyPdfHeader } from '../company/company-pdf-header';
import { CompanyPdfFooter } from '../company/company-pdf-footer';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { getBusinessDateInIndia, getDueDateAgeing } from '../../shared/utils/ageing.util';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { AccountType } from '../../shared/enums/account-type.enum';
import { Customer } from '../customers/entities/customer.entity';
import { AuditService } from '../audit/audit.service';
import {
  AllocateAdvanceDto,
  CreateReceiptDto,
  MAX_RECEIPT_AMOUNT,
  ReverseReceiptDto,
} from './dto/receipt.dto';
import { PaymentMode } from '../../shared/enums/payment-mode.enum';
import { NotificationsService } from '../notifications/notifications.service';
import PDFDocument from 'pdfkit';

const RECEIPT_NUMBER_UNIQUE_CONSTRAINT =
  'UQ_97d7755106d3aad226830593662';
const NEW_INVOICE_NUMBER_PATTERN =
  /^DZT\/INV\/[0-9]{4}-[0-9]{2}\/[0-9]{4,}$/;

const hasAtMostTwoDecimalPlaces = (value: number): boolean => {
  const stringValue = String(value);
  return (
    Number.isFinite(value) &&
    !/[eE]/.test(stringValue) &&
    (stringValue.split('.')[1]?.length ?? 0) <= 2
  );
};

@Injectable()
export class ReceivablesService {
  constructor(
    @InjectRepository(CustomerPayment)
    private readonly paymentRepository: Repository<CustomerPayment>,
    @InjectRepository(PaymentAllocation)
    private readonly allocationRepository: Repository<PaymentAllocation>,
    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,
    @InjectRepository(CashBankAccount)
    private readonly bankAccountRepository: Repository<CashBankAccount>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly auditService: AuditService,
    private readonly dataSource: DataSource,
    private readonly notificationsService: NotificationsService,
  ) {}

  private normalizeReceiptNumber(value: string | null | undefined): string | null {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  }

  private duplicateReceiptNumberMessage(receiptNumber: string): string {
    return `Receipt ID ${receiptNumber.trim()} is already registered. Please enter a different Receipt ID.`;
  }

  async checkDuplicateReceiptNumber(
    receiptNumber?: string,
  ): Promise<{ duplicate: boolean }> {
    const normalized = this.normalizeReceiptNumber(receiptNumber);
    if (!normalized) return { duplicate: false };

    const rows = (await this.dataSource.query(
      `SELECT EXISTS (
        SELECT 1
        FROM "customer_payments"
        WHERE LOWER(BTRIM("receipt_number")) = LOWER(BTRIM($1))
      ) AS "duplicate"`,
      [normalized],
    )) as { duplicate: boolean }[];

    return { duplicate: Boolean(rows[0]?.duplicate) };
  }

  private async assertReceiptNumberAvailable(
    manager: EntityManager,
    receiptNumber: string,
    excludeReceiptId?: string,
  ): Promise<void> {
    const normalized = this.normalizeReceiptNumber(receiptNumber);
    if (!normalized) return;

    const parameters: (string | null)[] = [normalized];
    let excludeClause = '';
    if (excludeReceiptId) {
      parameters.push(excludeReceiptId);
      excludeClause = 'AND "id" <> $2';
    }

    const existing = (await manager.query(
      `SELECT "id"
       FROM "customer_payments"
       WHERE LOWER(BTRIM("receipt_number")) = LOWER(BTRIM($1))
       ${excludeClause}
       LIMIT 1`,
      parameters,
    )) as { id: string }[];

    if (existing.length > 0) {
      throw new ConflictException(
        this.duplicateReceiptNumberMessage(normalized),
      );
    }
  }

  private toDateOnly(value: string | Date | null | undefined): string | null {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }

  private formatFinancialYearDate(value: string | Date): string {
    const dateOnly = this.toDateOnly(value);
    if (!dateOnly) return 'Invalid date';
    const [year, month, day] = dateOnly.split('-');
    const monthName = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month) - 1];
    return `${day}-${monthName}-${year}`;
  }

  private validateReceiptDate(paymentDate: string | Date, financialYear: FinancialYear): void {
    const date = this.toDateOnly(paymentDate);
    const startDate = this.toDateOnly(financialYear.start_date);
    const endDate = this.toDateOnly(financialYear.end_date);
    if (!date || !startDate || !endDate || date < startDate || date > endDate) {
      throw new BadRequestException(
        `Receipt Date must be within the active Financial Year (${this.formatFinancialYearDate(financialYear.start_date)} to ${this.formatFinancialYearDate(financialYear.end_date)}).`,
      );
    }
  }

  async findAll(customerId?: string): Promise<CustomerPayment[]> {
    const where: any = {};
    if (customerId) where.customer_id = customerId;

    return this.paymentRepository.find({
      where,
      relations: ['customer', 'receiving_account', 'allocations', 'allocations.invoice', 'created_by'],
      order: { payment_date: 'DESC' },
    });
  }

  async findById(id: string): Promise<CustomerPayment> {
    const payment = await this.paymentRepository.findOne({
      where: { id },
      relations: [
        'customer',
        'receiving_account',
        'allocations',
        'allocations.invoice',
        'journal_entry',
        'journal_entry.lines',
        'journal_entry.lines.account',
        'created_by',
      ],
    });
    if (!payment) throw new NotFoundException('Payment receipt not found');
    return payment;
  }

  async getOutstandingInvoices(customerId?: string): Promise<Invoice[]> {
    const qb = this.invoiceRepository
      .createQueryBuilder('invoice')
      .leftJoinAndSelect('invoice.customer', 'customer')
      .where('invoice.status IN (:...statuses)', {
        statuses: [InvoiceStatus.POSTED, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.OVERDUE],
      })
      .andWhere('invoice.balance_due > 0');

    if (customerId) {
      qb.andWhere('invoice.customer_id = :customerId', { customerId });
    }

    qb.orderBy('invoice.due_date', 'ASC');
    return qb.getMany();
  }

  async createReceipt(dto: CreateReceiptDto, userId: string, idempotencyKey?: string): Promise<CustomerPayment> {
    const key = idempotencyKey || dto.idempotency_key;
    if (!key || key.length < 8 || key.length > 128) {
      throw new BadRequestException('A valid idempotency key is required to create a receipt.');
    }

    const amount = Number(dto.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Amount must be a valid number greater than zero.');
    }
    if (!hasAtMostTwoDecimalPlaces(amount)) {
      throw new BadRequestException('Receipt amount must have no more than 2 decimal places.');
    }
    if (amount > MAX_RECEIPT_AMOUNT) {
      throw new BadRequestException(
        'Maximum receipt amount allowed is ₹50,00,000.',
      );
    }
    if (
      dto.receipt_number !== undefined &&
      dto.receipt_number !== null &&
      (dto.receipt_number.trim().length === 0 ||
        dto.receipt_number.length > 100)
    ) {
      throw new BadRequestException(
        'Receipt ID must contain 1 to 100 non-whitespace characters.',
      );
    }
    if (!Object.values(PaymentMode).includes(dto.payment_mode)) {
      throw new BadRequestException('A valid payment mode is required.');
    }
    const paymentDateOnly = dto.payment_date ?? '';
    const paymentDate = new Date(`${paymentDateOnly}T00:00:00.000Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(paymentDateOnly) ||
      Number.isNaN(paymentDate.getTime()) ||
      paymentDate.toISOString().slice(0, 10) !== paymentDateOnly
    ) {
      throw new BadRequestException('A valid payment date is required.');
    }
    if (dto.reference_number && dto.reference_number.trim().length > 100) {
      throw new BadRequestException('Reference / UTR number must not exceed 100 characters');
    }

    const requestedReceiptNumber =
      this.normalizeReceiptNumber(dto.receipt_number);

    const matchesIdempotentRequest = (existing: CustomerPayment) => {
      const requestDate = paymentDateOnly;
      const existingDate = this.toDateOnly(existing.payment_date);
      const allocationsMatch =
        !dto.allocations?.length ||
        ((existing.allocations || []).length === dto.allocations.length &&
          dto.allocations.every((allocation) =>
            (existing.allocations || []).some(
              (existingAllocation) =>
                existingAllocation.invoice_id === allocation.invoice_id &&
                Number(existingAllocation.allocated_amount) === Number(allocation.allocated_amount),
            ),
          ));
      return (
        existing.customer_id === dto.customer_id &&
        Number(existing.amount) === amount &&
        existing.payment_mode === dto.payment_mode &&
        existing.receiving_account_id === dto.receiving_account_id &&
        existingDate === requestDate &&
        existing.reference_number === (dto.reference_number || null) &&
        (!requestedReceiptNumber ||
          this.normalizeReceiptNumber(existing.receipt_number)?.toLowerCase() ===
            requestedReceiptNumber.toLowerCase()) &&
        allocationsMatch
      );
    };

    const existing = key
      ? await this.paymentRepository.findOne({
          where: { idempotency_key: key },
          relations: ['customer', 'receiving_account', 'allocations', 'allocations.invoice', 'journal_entry'],
        })
      : null;
    if (existing) {
      if (!matchesIdempotentRequest(existing)) {
        throw new ConflictException('Idempotency key was already used for a different receipt.');
      }
      return existing;
    }

    if (!dto.customer_id) throw new BadRequestException('Customer is required');
    const customer = await this.customerRepository.findOne({ where: { id: dto.customer_id } });
    if (!customer) throw new BadRequestException('Selected customer not found');

    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) throw new BadRequestException('No active financial year found');
    this.validateReceiptDate(paymentDate, activeFy);

    const receivingAccount = await this.bankAccountRepository.findOne({
      where: { id: dto.receiving_account_id },
      relations: ['ledger_account'],
    });
    if (!receivingAccount) throw new BadRequestException('Receiving cash/bank account not found');

    const arAccount = await this.accountingService.getAccountByCode('1100'); // Accounts Receivable
    if (!arAccount) throw new BadRequestException('Accounts Receivable account (1100) not found');

        let advanceAccount = await this.accountingService.getAccountByCode('2500'); // Customer Advances

    if (!advanceAccount) {
      advanceAccount = await this.accountingService.createAccount(
        {
          code: '2500',
          name: 'Customer Advances',
          account_type: AccountType.LIABILITY,
          is_system_account: true,
        },
        userId,
      );
    }

    const totalAmount = Number(amount.toFixed(2));

    // Validate allocations
    let allocatedTotal = 0;
    const validatedAllocations: { invoice: Invoice; amount: number }[] = [];

    let requestedAllocations = dto.allocations || [];
    if (requestedAllocations.length === 0) {
      const outstanding = await this.getOutstandingInvoices(dto.customer_id);
      let remaining = totalAmount;
      requestedAllocations = [];
      for (const inv of outstanding) {
        if (remaining <= 0) break;
        const allocatedAmount = Number(Math.min(remaining, Number(inv.balance_due)).toFixed(2));
        if (allocatedAmount > 0) {
          requestedAllocations.push({ invoice_id: inv.id, allocated_amount: allocatedAmount });
          remaining = Number((remaining - allocatedAmount).toFixed(2));
        }
      }
    }

    if (requestedAllocations.length > 0) {
      const allocationByInvoice = new Map<string, number>();
      for (const alloc of requestedAllocations) {
        const rawAllocation = Number(alloc.allocated_amount);
        if (
          !Number.isFinite(rawAllocation) ||
          rawAllocation <= 0 ||
          !hasAtMostTwoDecimalPlaces(rawAllocation)
        ) {
          throw new BadRequestException(
            'Allocation amounts must be valid positive amounts with no more than 2 decimal places.',
          );
        }
        if (rawAllocation > MAX_RECEIPT_AMOUNT) {
          throw new BadRequestException(
            'Maximum allocation amount allowed is ₹50,00,000.',
          );
        }
        const allocAmount = rawAllocation;
        const nextAmount = Number(
          ((allocationByInvoice.get(alloc.invoice_id) || 0) + allocAmount).toFixed(2),
        );
        if (nextAmount > MAX_RECEIPT_AMOUNT) {
          throw new BadRequestException(
            'Maximum allocation amount allowed is ₹50,00,000.',
          );
        }
        allocationByInvoice.set(
          alloc.invoice_id,
          nextAmount,
        );
      }

      for (const [invoiceId, allocAmount] of allocationByInvoice.entries()) {
        const inv = await this.invoiceRepository.findOne({ where: { id: invoiceId } });
        if (!inv) throw new BadRequestException(`Invoice not found: ${invoiceId}`);
        if (inv.customer_id !== dto.customer_id) {
          throw new BadRequestException(`Invoice ${inv.invoice_number} does not belong to selected customer`);
        }
        if (inv.status === InvoiceStatus.DRAFT || inv.status === InvoiceStatus.CANCELLED) {
          throw new BadRequestException(`Cannot allocate to invoice in ${inv.status} status`);
        }
        if (allocAmount > Number(inv.balance_due)) {
          throw new BadRequestException(
            `Allocated amount ₹${allocAmount} exceeds invoice ${inv.invoice_number} remaining balance due ₹${inv.balance_due}`,
          );
        }

        allocatedTotal += allocAmount;
        validatedAllocations.push({ invoice: inv, amount: allocAmount });
      }
    }

    allocatedTotal = Number(allocatedTotal.toFixed(2));
    if (allocatedTotal > totalAmount) {
      throw new BadRequestException(
        `Total allocated amount (₹${allocatedTotal}) cannot exceed total payment amount (₹${totalAmount})`,
      );
    }

    const unallocatedAmount = Number((totalAmount - allocatedTotal).toFixed(2));

    let paymentId: string;
    try {
      paymentId = await this.dataSource.transaction(async (manager) => {
      const lockedFinancialYear = await manager.findOne(FinancialYear, {
        where: { status: FinancialYearStatus.ACTIVE },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedFinancialYear) {
        throw new BadRequestException('Active financial year not found');
      }
      this.validateReceiptDate(paymentDate, lockedFinancialYear);

      const lockedReceivingAccount = await manager.findOne(CashBankAccount, {
        where: { id: receivingAccount.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedReceivingAccount) {
        throw new BadRequestException('Receiving cash/bank account not found');
      }

      let receiptNumber = requestedReceiptNumber;
      if (receiptNumber) {
        await this.assertReceiptNumberAvailable(
          manager,
          receiptNumber,
        );
      } else {
        const escapedFinancialYearName = lockedFinancialYear.name.replace(
          /[.*+?^${}()|[\]\\]/g,
          '\\$&',
        );
        const numberPattern =
          `^DZT/REC/${escapedFinancialYearName}/([0-9]{4,})$`;
        const existingNumbers = await manager
          .createQueryBuilder(CustomerPayment, 'receipt')
          .select('receipt.receipt_number', 'receipt_number')
          .where('receipt.receipt_number ~ :numberPattern', {
            numberPattern,
          })
          .getRawMany<{ receipt_number: string }>();
        let sequence = existingNumbers.reduce((maximum, row) => {
          const match = row.receipt_number.match(new RegExp(numberPattern));
          return match
            ? Math.max(maximum, Number.parseInt(match[1], 10) || 0)
            : maximum;
        }, 0) + 1;

        while (!receiptNumber) {
          const candidate =
            `DZT/REC/${lockedFinancialYear.name}/${String(sequence).padStart(4, '0')}`;
          const duplicate = await manager.findOne(CustomerPayment, {
            where: { receipt_number: candidate },
          });
          if (!duplicate) {
            receiptNumber = candidate;
          } else {
            sequence += 1;
          }
        }
      }

      // 1. Create CustomerPayment record
      const payment = manager.create(CustomerPayment, {
        receipt_number: receiptNumber,
        customer_id: dto.customer_id,
        payment_date: paymentDate,
        amount: totalAmount,
        unallocated_amount: unallocatedAmount,
        payment_mode: dto.payment_mode,
        receiving_account_id: receivingAccount.id,
        reference_number: dto.reference_number,
        remarks: dto.remarks,
        status: PaymentStatus.POSTED,
        financial_year_id: lockedFinancialYear.id,
        created_by_id: userId,
        idempotency_key: key || null,
      });
      const savedPayment = await manager.save(payment);

      // 2. Process Allocations & update invoices
      for (const item of [...validatedAllocations].sort((a, b) =>
        a.invoice.id.localeCompare(b.invoice.id),
      )) {
        const inv = await manager.findOne(Invoice, {
          where: { id: item.invoice.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!inv) throw new BadRequestException(`Invoice not found: ${item.invoice.id}`);
        if (inv.customer_id !== dto.customer_id) {
          throw new BadRequestException(`Invoice ${inv.invoice_number} does not belong to selected customer`);
        }
        if (inv.status === InvoiceStatus.DRAFT || inv.status === InvoiceStatus.CANCELLED) {
          throw new BadRequestException(`Cannot allocate to invoice in ${inv.status} status`);
        }
        if (item.amount > Number(inv.balance_due)) {
          throw new BadRequestException(
            `Allocated amount ₹${item.amount} exceeds invoice ${inv.invoice_number} remaining balance due ₹${inv.balance_due}`,
          );
        }
        const allocAmount = item.amount;

        const allocation = manager.create(PaymentAllocation, {
          payment_id: savedPayment.id,
          invoice_id: inv.id,
          allocated_amount: allocAmount,
        });
        await manager.save(allocation);

        inv.amount_paid = Number((Number(inv.amount_paid) + allocAmount).toFixed(2));
        inv.balance_due = Number((Number(inv.balance_due) - allocAmount).toFixed(2));
        if (inv.balance_due <= 0.01) {
          inv.status = InvoiceStatus.PAID;
          inv.balance_due = 0;
        } else {
          const dueDate = new Date(inv.due_date).toISOString().slice(0, 10);
          const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
          }).format(new Date());
          inv.status =
            dueDate < today ? InvoiceStatus.OVERDUE : InvoiceStatus.PARTIALLY_PAID;
        }
        await manager.save(inv);
      }

      // 3. Post Double-entry Journal:
      // Debit: Receiving Cash/Bank Ledger Account = totalAmount
      // Credit: Accounts Receivable = allocatedTotal (if allocatedTotal > 0)
      // Credit: Customer Advances = unallocatedAmount (if unallocatedAmount > 0)
      const lines: { account_id: string; debit: number; credit: number }[] = [
        {
          account_id: lockedReceivingAccount.ledger_account_id,
          debit: totalAmount,
          credit: 0,
        },
      ];

      if (allocatedTotal > 0) {
        lines.push({
          account_id: arAccount.id,
          debit: 0,
          credit: allocatedTotal,
        });
      }

      if (unallocatedAmount > 0) {
        lines.push({
          account_id: advanceAccount.id,
          debit: 0,
          credit: unallocatedAmount,
        });
      }

      const journalEntry = await this.accountingService.postJournalEntry({
        narration: `Receipt ${receiptNumber} from customer${unallocatedAmount > 0 ? ` (includes ₹${unallocatedAmount} advance)` : ''}`,
        posting_date: paymentDate,
        source_type: JournalSourceType.RECEIPT,
        source_id: savedPayment.id,
        financial_year_id: lockedFinancialYear.id,
        created_by_id: userId,
        idempotency_key: key ? `receipt-journal:${key}` : undefined,
        lines,
      }, manager);

      savedPayment.journal_entry_id = journalEntry.id;
      await manager.save(savedPayment);

      // 4. Update bank account balance
      lockedReceivingAccount.current_balance = Number(
        (Number(lockedReceivingAccount.current_balance) + totalAmount).toFixed(2),
      );
      await manager.save(lockedReceivingAccount);

        return savedPayment.id;
      });
    } catch (error: unknown) {
      const databaseError =
        error instanceof QueryFailedError
          ? (error.driverError as {
              code?: string;
              constraint?: string;
              detail?: string;
            })
          : (error as {
              code?: string;
              constraint?: string;
              detail?: string;
            });
      if (key && databaseError?.code === '23505') {
        const concurrentReceipt = await this.paymentRepository.findOne({
          where: { idempotency_key: key },
          relations: ['customer', 'receiving_account', 'allocations', 'allocations.invoice', 'journal_entry'],
        });
        if (concurrentReceipt) {
          if (matchesIdempotentRequest(concurrentReceipt)) {
            return concurrentReceipt;
          }
          throw new ConflictException(
            'Idempotency key was already used for a different receipt.',
          );
        }
      }

      if (
        databaseError?.code === '23505' &&
        (databaseError.constraint === RECEIPT_NUMBER_UNIQUE_CONSTRAINT ||
          databaseError.constraint === 'UQ_customer_payments_receipt_number_normalized' ||
          databaseError.detail?.includes('(receipt_number)'))
      ) {
        const duplicateMessage = this.duplicateReceiptNumberMessage(
          requestedReceiptNumber || '',
        );
        throw new ConflictException(
          requestedReceiptNumber
            ? duplicateMessage
            : 'Receipt ID already exists. Enter a different receipt ID.',
        );
      }

      throw error;
    }

const createdPayment = await this.findById(paymentId);

const auditLog = await this.auditService.log({
  user_id: userId,
  action: 'CREATE_RECEIPT',
  entity_type: 'RECEIPT',
  entity_id: paymentId,
  new_values: {
    customer_id: dto.customer_id,
    receipt_number: createdPayment.receipt_number,
    payment_date: this.toDateOnly(createdPayment.payment_date),
    amount: totalAmount,
    unallocated_amount: unallocatedAmount,
    payment_mode: dto.payment_mode,
    reference_number: dto.reference_number,
  },
});

await this.notificationsService.notifyOtherRoleSafely(userId, {
  title: 'Customer Payment Received',
  message: `Receipt ${createdPayment.receipt_number} for customer ${customer.name} has been posted successfully.`,
  type: 'CUSTOMER_PAYMENT_POSTED',
  module: 'receivables',
  related_record_id: paymentId,
  event_key: `audit:${auditLog.id}:notification`,
});

return createdPayment;

  }

  async allocateAdvance(
    paymentId: string,
    dto: AllocateAdvanceDto,
    userId: string,
  ): Promise<CustomerPayment> {
    const payment = await this.findById(paymentId);
    if (payment.status !== PaymentStatus.POSTED) {
      throw new BadRequestException('Only posted receipts can be allocated');
    }

    const availableAdvance = Number(payment.unallocated_amount) || 0;
    if (availableAdvance <= 0) {
      throw new BadRequestException('No unallocated advance amount available on this receipt');
    }

    if (!dto.allocations || dto.allocations.length === 0) {
      throw new BadRequestException('At least one allocation must be provided');
    }

    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) throw new BadRequestException('No active financial year found');

    const arAccount = await this.accountingService.getAccountByCode('1100');
    if (!arAccount) throw new BadRequestException('Accounts Receivable account (1100) not found');

    const advanceAccount = await this.accountingService.getAccountByCode('2500');
    if (!advanceAccount) throw new BadRequestException('Customer Advances account (2500) not found');

    const allocationByInvoice = new Map<string, number>();
    for (const alloc of dto.allocations) {
      const rawAmount = Number(alloc.allocated_amount);
      if (
        !Number.isFinite(rawAmount) ||
        rawAmount <= 0 ||
        !hasAtMostTwoDecimalPlaces(rawAmount)
      ) {
        throw new BadRequestException(
          'Allocation amounts must be valid positive amounts with no more than 2 decimal places.',
        );
      }
      if (rawAmount > MAX_RECEIPT_AMOUNT) {
        throw new BadRequestException(
          'Maximum allocation amount allowed is ₹50,00,000.',
        );
      }
      const combinedAmount = Number(
        ((allocationByInvoice.get(alloc.invoice_id) || 0) + rawAmount).toFixed(2),
      );
      if (combinedAmount > MAX_RECEIPT_AMOUNT) {
        throw new BadRequestException(
          'Maximum allocation amount allowed is ₹50,00,000.',
        );
      }
      allocationByInvoice.set(
        alloc.invoice_id,
        combinedAmount,
      );
    }

    const requestedTotal = Number(
      Array.from(allocationByInvoice.values()).reduce((sum, amount) => sum + amount, 0).toFixed(2),
    );
    if (requestedTotal > availableAdvance) {
      throw new BadRequestException(
        `Total allocation (₹${requestedTotal}) exceeds available advance (₹${availableAdvance})`,
      );
    }

    let totalAllocating = 0;
    await this.dataSource.transaction(async (manager) => {
      const lockedPayment = await manager.findOne(CustomerPayment, {
        where: { id: payment.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedPayment || lockedPayment.status !== PaymentStatus.POSTED) {
        throw new BadRequestException('Only posted receipts can be allocated');
      }

      const currentAvailableAdvance = Number(lockedPayment.unallocated_amount) || 0;
      if (requestedTotal > currentAvailableAdvance) {
        throw new BadRequestException(
          `Total allocation (₹${requestedTotal}) exceeds available advance (₹${currentAvailableAdvance})`,
        );
      }

      for (const [invoiceId, allocAmount] of Array.from(allocationByInvoice.entries()).sort(
        ([left], [right]) => left.localeCompare(right),
      )) {
        const inv = await manager.findOne(Invoice, {
          where: { id: invoiceId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!inv) throw new BadRequestException(`Invoice not found: ${invoiceId}`);
        if (inv.customer_id !== lockedPayment.customer_id) {
          throw new BadRequestException(`Invoice ${inv.invoice_number} does not belong to receipt customer`);
        }
        if (inv.status === InvoiceStatus.DRAFT || inv.status === InvoiceStatus.CANCELLED) {
          throw new BadRequestException(`Cannot allocate to invoice in ${inv.status} status`);
        }
        if (allocAmount > Number(inv.balance_due)) {
          throw new BadRequestException(
            `Allocated amount ₹${allocAmount} exceeds invoice ${inv.invoice_number} balance due ₹${inv.balance_due}`,
          );
        }

        const allocation = manager.create(PaymentAllocation, {
          payment_id: lockedPayment.id,
          invoice_id: inv.id,
          allocated_amount: allocAmount,
        });
        await manager.save(allocation);

        inv.amount_paid = Number((Number(inv.amount_paid) + allocAmount).toFixed(2));
        inv.balance_due = Number((Number(inv.balance_due) - allocAmount).toFixed(2));
        if (inv.balance_due <= 0.01) {
          inv.status = InvoiceStatus.PAID;
          inv.balance_due = 0;
        } else {
          const dueDate = new Date(inv.due_date).toISOString().slice(0, 10);
          const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
          }).format(new Date());
          inv.status =
            dueDate < today ? InvoiceStatus.OVERDUE : InvoiceStatus.PARTIALLY_PAID;
        }
        await manager.save(inv);
        totalAllocating += allocAmount;
      }

      totalAllocating = Number(totalAllocating.toFixed(2));
      lockedPayment.unallocated_amount = Number(
        (currentAvailableAdvance - totalAllocating).toFixed(2),
      );
      await manager.save(lockedPayment);

      // Post Journal Entry: Debit Customer Advance, Credit Accounts Receivable
      await this.accountingService.postJournalEntry({
        narration: `Allocation of advance receipt ${lockedPayment.receipt_number} to invoice(s)`,
        posting_date: new Date(),
        source_type: JournalSourceType.RECEIPT,
        source_id: lockedPayment.id,
        financial_year_id: activeFy.id,
        created_by_id: userId,
          lines: [
          {
            account_id: advanceAccount.id,
            debit: totalAllocating,
            credit: 0,
          },
          {
            account_id: arAccount.id,
            debit: 0,
            credit: totalAllocating,
          },
        ],
      }, manager);
    });

    await this.auditService.log({
      user_id: userId,
      action: 'ALLOCATE_ADVANCE',
      entity_type: 'RECEIPT',
      entity_id: payment.id,
      new_values: {
        allocated_total: totalAllocating,
        remaining_advance: Number((availableAdvance - totalAllocating).toFixed(2)),
      },
    });

    return this.findById(payment.id);
  }

  async lockInvoicePaymentReceiptsForCancellation(
    invoiceId: string,
    manager: EntityManager,
  ): Promise<Set<string>> {
    const allocations = await manager.find(PaymentAllocation, {
      where: { invoice_id: invoiceId },
      order: { payment_id: 'ASC', id: 'ASC' },
    });
    const paymentIds = Array.from(
      new Set(
        allocations
          .filter((allocation) => Number(allocation.allocated_amount) > 0)
          .map((allocation) => allocation.payment_id),
      ),
    ).sort();

    for (const paymentId of paymentIds) {
      await manager.findOne(CustomerPayment, {
        where: { id: paymentId },
        lock: { mode: 'pessimistic_write' },
      });
    }

    return new Set(paymentIds);
  }

  async releaseInvoiceAllocationsForCancellation(
    invoice: Invoice,
    userId: string,
    cancellationDate: Date,
    manager: EntityManager,
    lockedPaymentIds: ReadonlySet<string>,
  ): Promise<{
    released_total: number;
    released_allocations: {
      allocation_id: string;
      payment_id: string;
      allocated_amount: number;
    }[];
    reclassification_journal_entry_id: string | null;
  }> {
    const allocations = await manager.find(PaymentAllocation, {
      where: { invoice_id: invoice.id },
      order: { payment_id: 'ASC', id: 'ASC' },
    });
    const paymentGroups = new Map<
      string,
      {
        payment: CustomerPayment;
        allocations: PaymentAllocation[];
        total: number;
      }
    >();

    for (const allocation of allocations) {
      const amount = Number(allocation.allocated_amount) || 0;
      if (amount <= 0) continue;

      if (!lockedPaymentIds.has(allocation.payment_id)) {
        throw new ConflictException(
          'Invoice payment allocations changed during cancellation. Please retry.',
        );
      }

      let group = paymentGroups.get(allocation.payment_id);
      if (!group) {
        const payment = await manager.findOne(CustomerPayment, {
          where: { id: allocation.payment_id },
        });
        if (!payment) {
          throw new BadRequestException(
            'A payment receipt linked to this invoice could not be found.',
          );
        }
        if (payment.status !== PaymentStatus.POSTED) continue;

        group = { payment, allocations: [], total: 0 };
        paymentGroups.set(allocation.payment_id, group);
      }

      group.allocations.push(allocation);
      group.total = Number((group.total + amount).toFixed(2));
    }

    const releasedTotal = Number(
      Array.from(paymentGroups.values())
        .reduce((sum, group) => sum + group.total, 0)
        .toFixed(2),
    );
    const recordedAmountPaid = Number(invoice.amount_paid) || 0;
    if (Math.abs(releasedTotal - recordedAmountPaid) > 0.01) {
      throw new BadRequestException(
        'Posted receipt allocations do not match the invoice amount paid. Reconcile the allocations before cancelling this invoice.',
      );
    }

    const releasedAllocations: {
      allocation_id: string;
      payment_id: string;
      allocated_amount: number;
    }[] = [];

    for (const [paymentId, group] of paymentGroups) {
      const nextUnallocatedAmount = Number(
        (Number(group.payment.unallocated_amount || 0) + group.total).toFixed(2),
      );
      if (nextUnallocatedAmount > Number(group.payment.amount) + 0.01) {
        throw new BadRequestException(
          `Released allocations exceed the receipt amount for payment ${paymentId}.`,
        );
      }

      group.payment.unallocated_amount = nextUnallocatedAmount;
      await manager.save(CustomerPayment, group.payment);

      for (const allocation of group.allocations) {
        const amount = Number(allocation.allocated_amount);
        allocation.allocated_amount = 0;
        await manager.save(PaymentAllocation, allocation);
        releasedAllocations.push({
          allocation_id: allocation.id,
          payment_id: paymentId,
          allocated_amount: amount,
        });
      }
    }

    let reclassificationJournalEntryId: string | null = null;
    if (releasedTotal > 0) {
      const arAccount = await manager.findOne(ChartOfAccounts, {
        where: { code: '1100' },
      });
      const advanceAccount = await manager.findOne(ChartOfAccounts, {
        where: { code: '2500' },
      });
      if (!arAccount || !advanceAccount) {
        throw new BadRequestException(
          'Accounts Receivable (1100) and Customer Advances (2500) accounts must be configured to release invoice payments.',
        );
      }

      const reclassification = await this.accountingService.postJournalEntry(
        {
          narration: `Reclassification of released allocations for cancelled invoice ${invoice.invoice_number}`,
          posting_date: cancellationDate,
          source_type: JournalSourceType.INVOICE,
          source_id: invoice.id,
          financial_year_id: invoice.financial_year_id,
          created_by_id: userId,
          idempotency_key: `invoice-cancel-reclass:${invoice.id}`,
          lines: [
            {
              account_id: arAccount.id,
              debit: releasedTotal,
              credit: 0,
            },
            {
              account_id: advanceAccount.id,
              debit: 0,
              credit: releasedTotal,
            },
          ],
        },
        manager,
      );
      reclassificationJournalEntryId = reclassification.id;
    }

    return {
      released_total: releasedTotal,
      released_allocations: releasedAllocations,
      reclassification_journal_entry_id: reclassificationJournalEntryId,
    };
  }

  async reverseReceipt(
    paymentId: string,
    dto: ReverseReceiptDto,
    userId: string,
  ): Promise<CustomerPayment> {
    if (!dto.reason || dto.reason.trim().length < 3) {
      throw new BadRequestException('A reversal reason of at least 3 characters is required');
    }
    const payment = await this.findById(paymentId);
    if (payment.status === PaymentStatus.REVERSED) {
      throw new BadRequestException('This receipt is already reversed');
    }

    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) throw new BadRequestException('No active financial year found');

    const receivingAccount = await this.bankAccountRepository.findOne({
      where: { id: payment.receiving_account_id },
      relations: ['ledger_account'],
    });
    if (!receivingAccount) throw new BadRequestException('Receiving account not found');

    const arAccount = await this.accountingService.getAccountByCode('1100');
    if (!arAccount) throw new BadRequestException('Accounts Receivable account (1100) not found');

    const advanceAccount = await this.accountingService.getAccountByCode('2500');
    if (!advanceAccount) throw new BadRequestException('Customer Advances account (2500) not found');

    await this.dataSource.transaction(async (manager) => {
      const lockedPayment = await manager.findOne(CustomerPayment, {
        where: { id: payment.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedPayment || lockedPayment.status === PaymentStatus.REVERSED) {
        throw new BadRequestException('This receipt is already reversed');
      }

      const lockedReceivingAccount = await manager.findOne(CashBankAccount, {
        where: { id: lockedPayment.receiving_account_id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedReceivingAccount) throw new BadRequestException('Receiving account not found');

      const now = new Date();
      now.setHours(0, 0, 0, 0);

      let allocatedTotal = 0;
      const allocations = await manager.find(PaymentAllocation, {
        where: { payment_id: lockedPayment.id },
        order: { invoice_id: 'ASC' },
      });
      for (const alloc of allocations) {
        const allocAmount = Number(alloc.allocated_amount) || 0;
        allocatedTotal += allocAmount;

        const inv = await manager.findOne(Invoice, {
          where: { id: alloc.invoice_id },
          lock: { mode: 'pessimistic_write' },
        });
        if (inv) {
          inv.amount_paid = Math.max(0, Number((Number(inv.amount_paid) - allocAmount).toFixed(2)));
          inv.balance_due = Number((Number(inv.balance_due) + allocAmount).toFixed(2));

          const dueDate = new Date(inv.due_date);
          dueDate.setHours(0, 0, 0, 0);

          if (dueDate.getTime() < now.getTime()) {
            inv.status = InvoiceStatus.OVERDUE;
          } else if (inv.balance_due >= Number(inv.total_amount) - 0.01) {
            inv.status = InvoiceStatus.POSTED;
          } else {
            inv.status = InvoiceStatus.PARTIALLY_PAID;
          }
          await manager.save(inv);
        }
      }

      allocatedTotal = Number(allocatedTotal.toFixed(2));
      const unallocatedAmount = Number(lockedPayment.unallocated_amount) || 0;
      const totalAmount = Number(lockedPayment.amount);

      // Reverse bank account balance
      lockedReceivingAccount.current_balance = Number(
        (Number(lockedReceivingAccount.current_balance) - totalAmount).toFixed(2),
      );
      await manager.save(lockedReceivingAccount);

      // Post Reversal Journal: Debit AR, Debit Customer Advance, Credit Bank
      const lines: { account_id: string; debit: number; credit: number }[] = [];

      if (allocatedTotal > 0) {
        lines.push({
          account_id: arAccount.id,
          debit: allocatedTotal,
          credit: 0,
        });
      }

      if (unallocatedAmount > 0) {
        lines.push({
          account_id: advanceAccount.id,
          debit: unallocatedAmount,
          credit: 0,
        });
      }

      lines.push({
        account_id: lockedReceivingAccount.ledger_account_id,
        debit: 0,
        credit: totalAmount,
      });

      await this.accountingService.postJournalEntry({
        narration: `Reversal of Receipt ${lockedPayment.receipt_number}: ${dto.reason}`,
        posting_date: new Date(),
        source_type: JournalSourceType.RECEIPT,
        source_id: lockedPayment.id,
        financial_year_id: activeFy.id,
        created_by_id: userId,
        lines,
      }, manager);

      lockedPayment.status = PaymentStatus.REVERSED;
      lockedPayment.remarks = lockedPayment.remarks
        ? `${lockedPayment.remarks} | REVERSED: ${dto.reason}`
        : `REVERSED: ${dto.reason || 'User requested reversal'}`;
      lockedPayment.unallocated_amount = 0;
      await manager.save(lockedPayment);
    });

 const auditLog = await this.auditService.log({
  user_id: userId,
  action: 'REVERSE_RECEIPT',
  entity_type: 'RECEIPT',
  entity_id: payment.id,
  old_values: { status: PaymentStatus.POSTED },
  new_values: {
    status: PaymentStatus.REVERSED,
    reason: dto.reason.trim(),
  },
});

await this.notificationsService.notifyOtherRoleSafely(userId, {
  title: 'Customer Payment Reversed',
  message: `Receipt ${payment.receipt_number} from ${payment.customer?.name || 'a customer'} has been reversed. Reason: ${dto.reason.trim()}`,
  type: 'CUSTOMER_PAYMENT_REVERSED',
  module: 'receivables',
  related_record_id: payment.id,
  event_key: `audit:${auditLog.id}:notification`,
});

return this.findById(payment.id);

  
  }

  async generateReceiptPdf(paymentId: string): Promise<{ filename: string; buffer: Buffer }> {
    const payment = await this.findById(paymentId);
    const branding = await CompanyPdfHeader.loadBranding(this.companyService);
    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true });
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
      };
      const left = 28;
      const right = doc.page.width - 28;
      const width = right - left;
      const bottom = doc.page.height - 28;
      const receiptBranding = {
        ...branding,
        gstin: branding.gstin.trim()
          ? `GSTIN: ${branding.gstin.trim().replace(/^GSTIN:\s*/i, '')}`
          : '',
      };
      const drawPageFrame = () => {
        doc
          .lineWidth(0.7)
          .roundedRect(
            16,
            16,
            doc.page.width - 32,
            doc.page.height - 32,
            4,
          )
          .strokeColor(colors.border)
          .stroke();
      };
      const drawCompanyHeader = () => {
        drawPageFrame();
        CompanyPdfHeader.drawPdfKitHeader(doc, receiptBranding, {
          left,
          top: 22,
          logoWidth: 42,
          logoHeight: 42,
          textWidth: 350,
        });
        doc.moveTo(left, 78).lineTo(right, 78)
          .strokeColor(colors.border).lineWidth(1).stroke();
      };
      const formatINR = (value: number | string | null | undefined) =>
        `INR ${new Intl.NumberFormat('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(Number(value) || 0)}`;
      const formatDate = (value: Date | string | null | undefined) => {
        if (!value) return '-';
        const dateValue = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
        const date = new Date(`${dateValue}T00:00:00.000Z`);
        return Number.isNaN(date.getTime())
          ? '-'
          : new Intl.DateTimeFormat('en-IN', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
              timeZone: 'Asia/Kolkata',
            }).format(date);
      };
      const amountInWords = (value: number | string) => {
        const number = Math.round(Math.abs(Number(value) || 0) * 100) / 100;
        if (number === 0) return 'INR Zero Rupees Only';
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
        const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
        const inWords = (n: number): string => {
          if (n < 20) return units[n];
          if (n < 100) return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${units[n % 10]}` : ''}`;
          if (n < 1000) return `${units[Math.floor(n / 100)]} Hundred${n % 100 ? ` and ${inWords(n % 100)}` : ''}`;
          if (n < 100000) return `${inWords(Math.floor(n / 1000))} Thousand${n % 1000 ? ` ${inWords(n % 1000)}` : ''}`;
          if (n < 10000000) return `${inWords(Math.floor(n / 100000))} Lakh${n % 100000 ? ` ${inWords(n % 100000)}` : ''}`;
          return `${inWords(Math.floor(n / 10000000))} Crore${n % 10000000 ? ` ${inWords(n % 10000000)}` : ''}`;
        };
        const whole = Math.floor(number);
        const paise = Math.round((number - whole) * 100);
        let words = `INR ${inWords(whole)} Rupees`;
        if (paise) words += ` and ${inWords(paise)} Paise`;
        return `${words} Only`;
      };
      const roundedPanel = (x: number, y: number, w: number, h: number, fill = colors.panel) => {
        doc.roundedRect(x, y, w, h, 7).fillAndStroke(fill, colors.border);
      };
      const allocations = payment.allocations || [];
      const tableWidths = [32, 156, 82, 105, width - 375];
      const tableLabels = ['No.', 'INVOICE NUMBER', 'INVOICE DATE', 'INVOICE AMOUNT', 'AMOUNT SETTLED'];
      const drawTableHeader = (y: number) => {
        doc.roundedRect(left, y, width, 22, 4).fill(colors.light);
        let x = left;
        tableLabels.forEach((label, index) => {
          const colWidth = tableWidths[index];
          doc.font('Helvetica-Bold').fontSize(index === 1 ? 6.1 : 6.5).fillColor(colors.muted).text(
            label,
            x + 7,
            y + 8,
            { width: colWidth - 14, align: index > 2 ? 'right' : 'left', lineBreak: false },
          );
          x += colWidth;
        });
        return y + 22;
      };

      const statusColor = payment.status === PaymentStatus.REVERSED ? colors.red : colors.green;
      const drawReceiptHeader = () => {
        drawCompanyHeader();
        const badgeWidth = 142;
        doc.roundedRect(right - badgeWidth, 22, badgeWidth, 21, 4).fill(colors.teal);
        doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff')
          .text('PAYMENT RECEIPT', right - badgeWidth, 28, {
            width: badgeWidth,
            align: 'center',
          });
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(colors.ink)
          .text(payment.receipt_number, right - 165, 49, {
            width: 165,
            align: 'right',
          });
        doc.font('Helvetica').fontSize(8).fillColor(colors.muted)
          .text('Status:', right - 95, 66, { width: 42, align: 'right' });
        doc.font('Helvetica-Bold').fontSize(8).fillColor(statusColor)
          .text(payment.status, right - 48, 66, { width: 48, align: 'right' });
      };
      drawReceiptHeader();
      let unexpectedPageAdded = false;
      doc.on('pageAdded', () => {
        unexpectedPageAdded = true;
      });
      const failPdfLayout = (message: string): never => {
        doc.end();
        throw new BadRequestException(message);
      };
      const panelY = 88;
      const gap = 10;
      const customerWidth = 252;
      const metadataX = left + customerWidth + gap;
      const metadataWidth = width - customerWidth - gap;
      const customerName = payment.customer?.name || '-';
      const customerAddress = payment.customer?.billing_address || 'Address on file';
      const customerGstin = `GSTIN: ${payment.customer?.gstin || 'Unregistered / B2C'}`;
      const customerState =
        `State: ${payment.customer?.state || 'Tamil Nadu'} ` +
        `(Code: ${payment.customer?.state_code || '33'})`;
      const customerTextWidth = customerWidth - 24;
      const customerNameHeight = doc.font('Helvetica-Bold').fontSize(9)
        .heightOfString(customerName, { width: customerTextWidth });
      const customerAddressHeight = doc.font('Helvetica').fontSize(7.5)
        .heightOfString(customerAddress, { width: customerTextWidth });
      const customerGstinHeight = doc.font('Helvetica-Bold').fontSize(7.2)
        .heightOfString(customerGstin, { width: customerTextWidth });
      const customerStateHeight = doc.font('Helvetica').fontSize(7.2)
        .heightOfString(customerState, { width: customerTextWidth });
      const customerContentHeight =
        34 + customerNameHeight + customerAddressHeight +
        customerGstinHeight + customerStateHeight;

      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colors.muted)
        .text('RECEIPT METADATA:', metadataX + 12, panelY + 12);
      const metadata = [
        ['Payment Date:', formatDate(payment.payment_date)],
        ['Payment Mode:', String(payment.payment_mode || '-')],
        ['Deposited Account:', payment.receiving_account?.account_name || 'Bank'],
        ['Reference / UTR #:', payment.reference_number || '-'],
      ];
      const metadataValueWidth = metadataWidth - 121;
      const metadataRows = metadata.map(([label, value]) => {
        const height = doc.font('Helvetica-Bold').fontSize(7.4)
          .heightOfString(value, { width: metadataValueWidth });
        return { label, value, height: Math.max(11, height + 2) };
      });
      const metadataContentHeight =
        36 + metadataRows.reduce((total, row) => total + row.height + 2, 0);
      const panelHeight = Math.max(82, customerContentHeight, metadataContentHeight);
      roundedPanel(left, panelY, customerWidth, panelHeight);
      roundedPanel(metadataX, panelY, metadataWidth, panelHeight);
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colors.muted)
        .text('RECEIVED WITH THANKS FROM:', left + 12, panelY + 9, { lineBreak: false });
      let customerY = panelY + 22;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(colors.ink)
        .text(customerName, left + 12, customerY, { width: customerTextWidth, lineGap: 0 });
      customerY += customerNameHeight + 2;
      doc.font('Helvetica').fontSize(7.5).fillColor(colors.muted)
        .text(customerAddress, left + 12, customerY, { width: customerTextWidth, lineGap: 0 });
      customerY += customerAddressHeight + 2;
      doc.font('Helvetica-Bold').fontSize(7.2).fillColor(colors.ink)
        .text(customerGstin, left + 12, customerY, { width: customerTextWidth, lineGap: 0 });
      customerY += customerGstinHeight + 2;
      doc.font('Helvetica').fontSize(7.2).fillColor(colors.muted)
        .text(customerState, left + 12, customerY, { width: customerTextWidth, lineGap: 0 });
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colors.muted)
        .text('RECEIPT METADATA:', metadataX + 12, panelY + 9, { lineBreak: false });
      let metadataY = panelY + 23;
      metadataRows.forEach(({ label, value, height }) => {
        doc.font('Helvetica').fontSize(7.2).fillColor(colors.muted)
          .text(label, metadataX + 12, metadataY, { width: 96, lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(7.4).fillColor(colors.ink)
          .text(value, metadataX + 109, metadataY, {
            width: metadataValueWidth,
            align: 'right',
            lineGap: 0,
          });
        metadataY += height + 2;
      });

      let y = panelY + panelHeight + 9;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(colors.muted)
        .text('INVOICE SETTLEMENT ALLOCATIONS', left, y, { lineBreak: false });
      y += 11;
      y = drawTableHeader(y);
      if (allocations.length === 0) {
        doc.rect(left, y, width, 28).fillAndStroke('#ffffff', colors.border);
        doc.font('Helvetica').fontSize(7.5).fillColor(colors.muted)
          .text('No invoice allocations. Entire amount is held as Customer Advance (Liability).',
            left + 10, y + 9, { width: width - 20, align: 'center', lineBreak: false });
        y += 28;
      } else {
        const rowBudget = (bottom - y - 158) / allocations.length;
        const allocationFontSize = Math.max(5.2, Math.min(8.2, (rowBudget - 4) / 1.15));
        for (const [index, allocation] of allocations.entries()) {
          const invoiceNumber = allocation.invoice?.invoice_number || allocation.invoice_id;
          const values = [
            String(index + 1),
            invoiceNumber,
            formatDate(allocation.invoice?.invoice_date),
            formatINR(allocation.invoice?.total_amount),
            formatINR(allocation.allocated_amount),
          ];
          const cellHeights = values.map((value, columnIndex) =>
            doc
              .font(columnIndex === 4 ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(allocationFontSize)
              .heightOfString(value, { width: tableWidths[columnIndex] - 10 }),
          );
          const rowHeight = Math.max(16, Math.max(...cellHeights) + 6);
          if (y + rowHeight > bottom - 150) {
            failPdfLayout(
              'The complete receipt voucher cannot fit legibly on one A4 page.',
            );
          }
          doc.rect(left, y, width, rowHeight)
            .fillAndStroke(index % 2 === 0 ? '#ffffff' : '#fbfcfd', colors.border);
          let x = left;
          values.forEach((value, columnIndex) => {
            const cellHeight = cellHeights[columnIndex];
            doc.font(columnIndex === 4 ? 'Helvetica-Bold' : 'Helvetica')
              .fontSize(allocationFontSize)
              .fillColor(columnIndex === 4 ? colors.green : colors.ink)
              .text(value, x + 5, y + (rowHeight - cellHeight) / 2, {
                width: tableWidths[columnIndex] - 10,
                align: columnIndex > 2 ? 'right' : 'left',
                lineGap: 0,
              });
            x += tableWidths[columnIndex];
          });
          y += rowHeight;
        }
      }

      const wordsText = amountInWords(payment.amount);
      const wordsWidth = 255;
      const summaryGap = 10;
      const totalsX = left + wordsWidth + summaryGap;
      const totalsWidth = width - wordsWidth - summaryGap;
      const wordsHeight = doc.font('Helvetica-Bold').fontSize(7.5).heightOfString(wordsText, {
        width: wordsWidth - 24,
      });
      const advanceText = Number(payment.unallocated_amount) > 0
        ? `Unallocated Customer Advance: ${formatINR(payment.unallocated_amount)}`
        : '';
      const advanceHeight = advanceText
        ? doc.font('Helvetica').fontSize(7).heightOfString(advanceText, {
            width: totalsWidth - 24,
          })
        : 0;
      const summaryHeight = Math.max(
        60,
        wordsHeight + 28,
        advanceText ? 43 + advanceHeight : 0,
      );
      const finalSummaryY = y + 8;
      if (finalSummaryY + summaryHeight + 72 > bottom) {
        failPdfLayout(
          'The complete receipt voucher cannot fit legibly on one A4 page.',
        );
      }
      roundedPanel(left, finalSummaryY, wordsWidth, summaryHeight);
      roundedPanel(totalsX, finalSummaryY, totalsWidth, summaryHeight, colors.light);
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colors.muted)
        .text('AMOUNT IN WORDS:', left + 12, finalSummaryY + 8, { lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colors.teal)
        .text(wordsText, left + 12, finalSummaryY + 21, {
          width: wordsWidth - 24,
          lineGap: 0,
        });
      doc.font('Helvetica').fontSize(7.5).fillColor(colors.muted)
        .text('Total Amount Received:', totalsX + 12, finalSummaryY + 8, {
          width: totalsWidth - 24,
          lineBreak: false,
        });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(colors.teal)
        .text(formatINR(payment.amount), totalsX + 12, finalSummaryY + 21, {
          width: totalsWidth - 24,
          align: 'right',
          lineBreak: false,
        });
      if (advanceText) {
        doc.font('Helvetica').fontSize(7).fillColor(colors.muted)
          .text(advanceText, totalsX + 12, finalSummaryY + 37, {
            width: totalsWidth - 24,
            align: 'right',
            lineGap: 0,
          });
      }

      let footerY = finalSummaryY + summaryHeight + 8;
      if (payment.remarks) {
        const remarksText = String(payment.remarks);
        const remarksHeight = doc.font('Helvetica').fontSize(7).heightOfString(remarksText, {
          width: width - 45,
        });
        if (footerY + Math.max(remarksHeight, 10) + 56 > bottom) {
          failPdfLayout(
            'The complete receipt voucher cannot fit legibly on one A4 page.',
          );
        }
        doc.font('Helvetica-Bold').fontSize(7).fillColor(colors.ink)
          .text('Remarks:', left, footerY, { lineBreak: false });
        doc.font('Helvetica').fontSize(7).fillColor(colors.muted)
          .text(remarksText, left + 45, footerY, { width: width - 45, lineGap: 0 });
        footerY += Math.max(remarksHeight, 10) + 7;
      }

      if (footerY + 105 > bottom) {
        failPdfLayout(
          'The complete receipt voucher cannot fit legibly on one A4 page.',
        );
      }
      doc.moveTo(left, footerY).lineTo(right, footerY).strokeColor(colors.border).lineWidth(1).stroke();
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colors.teal)
        .text('For DUROZEN TECHNOLOGIES PVT. LTD.', right - 205, footerY + 9, {
          width: 205,
          align: 'center',
          lineBreak: false,
        });
      doc.moveTo(right - 150, footerY + 35).lineTo(right - 55, footerY + 35)
        .strokeColor(colors.muted).lineWidth(0.6).stroke();
      doc.font('Helvetica').fontSize(6.5).fillColor(colors.muted)
        .text('Authorized Signatory', right - 150, footerY + 38, {
          width: 95,
          align: 'center',
          lineBreak: false,
        });
      const dividerWidth = 180;
      const dividerY = footerY + 68;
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
          lineBreak: false,
        });
      CompanyPdfFooter.draw(doc, receiptBranding.pdfFooterText, dividerY + 28);
      if (unexpectedPageAdded || doc.bufferedPageRange().count !== 1) {
        reject(
          new BadRequestException(
            'The receipt voucher PDF must contain exactly one A4 page.',
          ),
        );
        doc.end();
        return;
      }
      doc.end();
    });

    return {
      filename: `Receipt-${payment.receipt_number.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`,
      buffer,
    };
  }

  // Ageing report for Receivables
  async getAgeingReport() {
    const invoices = await this.invoiceRepository.find({
      where: [
        { status: InvoiceStatus.POSTED },
        { status: InvoiceStatus.PARTIALLY_PAID },
        { status: InvoiceStatus.OVERDUE },
      ],
      relations: ['customer'],
      order: { due_date: 'ASC' },
    });

    const today = getBusinessDateInIndia();

    let current = 0;
    let days1_30 = 0;
    let days31_60 = 0;
    let days61_90 = 0;
    let above90 = 0;
    let outstandingCents = 0;
    let newReceivablesCents = 0;

    const customerMap = new Map<string, any>();
    const invoiceList: any[] = [];

    for (const inv of invoices) {
      const bal = Number(inv.balance_due) || 0;
      if (bal <= 0) continue;
      const balanceCents = Math.round(bal * 100);
      outstandingCents += balanceCents;
      if (NEW_INVOICE_NUMBER_PATTERN.test(inv.invoice_number || '')) {
        newReceivablesCents += balanceCents;
      }

      const { ageing_bucket: bucket, days_overdue: daysPast } =
        getDueDateAgeing(inv.due_date, today);

      if (bucket === 'CURRENT') {
        current += bal;
      } else if (bucket === 'DAYS_1_30') {
        days1_30 += bal;
      } else if (bucket === 'DAYS_31_60') {
        days31_60 += bal;
      } else if (bucket === 'DAYS_61_90') {
        days61_90 += bal;
      } else {
        above90 += bal;
      }

      invoiceList.push({
        id: inv.id,
        invoice_number: inv.invoice_number,
        customer_id: inv.customer_id,
        customer_name: inv.customer?.name || 'Unknown',
        invoice_date: inv.invoice_date,
        due_date: inv.due_date,
        total_amount: Number(inv.total_amount),
        amount_paid: Number(inv.amount_paid),
        balance_due: bal,
        days_overdue: daysPast,
        ageing_bucket: bucket,
        status: inv.status,
      });

      const custId = inv.customer_id;
      if (!customerMap.has(custId)) {
        customerMap.set(custId, {
          customer_id: custId,
          customer_name: inv.customer?.name || 'Unknown',
          gstin: inv.customer?.gstin || '',
          current: 0,
          days1_30: 0,
          days31_60: 0,
          days61_90: 0,
          above90: 0,
          total_receivable: 0,
        });
      }
      const cData = customerMap.get(custId);
      if (bucket === 'CURRENT') cData.current += bal;
      else if (bucket === 'DAYS_1_30') cData.days1_30 += bal;
      else if (bucket === 'DAYS_31_60') cData.days31_60 += bal;
      else if (bucket === 'DAYS_61_90') cData.days61_90 += bal;
      else cData.above90 += bal;
      cData.total_receivable += bal;
    }

    const activePayments = await this.paymentRepository.find({
      where: { status: PaymentStatus.POSTED },
      relations: ['customer'],
    });
    const totalAdvances = activePayments.reduce(
      (sum, p) => sum + Number(p.unallocated_amount || 0),
      0,
    );

    const summary = {
      current: Number(current.toFixed(2)),
      days1_30: Number(days1_30.toFixed(2)),
      days31_60: Number(days31_60.toFixed(2)),
      days61_90: Number(days61_90.toFixed(2)),
      above90: Number(above90.toFixed(2)),
      total_outstanding: Number((outstandingCents / 100).toFixed(2)),
      new_receivables: Number((newReceivablesCents / 100).toFixed(2)),
      existing_receivables: Number(((outstandingCents - newReceivablesCents) / 100).toFixed(2)),
      total_advances: Number(totalAdvances.toFixed(2)),
    };

    return {
      current: summary.current,
      days1_30: summary.days1_30,
      days31_60: summary.days31_60,
      days61_90: summary.days61_90,
      above90: summary.above90,
      total_outstanding: summary.total_outstanding,
      total_advances: summary.total_advances,
      summary,
      customers: Array.from(customerMap.values()).map((c) => ({
        ...c,
        current: Number(c.current.toFixed(2)),
        days1_30: Number(c.days1_30.toFixed(2)),
        days31_60: Number(c.days31_60.toFixed(2)),
        days61_90: Number(c.days61_90.toFixed(2)),
        above90: Number(c.above90.toFixed(2)),
        total_receivable: Number(c.total_receivable.toFixed(2)),
      })),
      invoices: invoiceList,
    };
  }

  async getPaymentsForInvoice(invoiceId: string): Promise<PaymentAllocation[]> {
    return this.allocationRepository.find({
      where: { invoice_id: invoiceId },
      relations: [
        'payment',
        'payment.customer',
        'payment.receiving_account',
        'payment.created_by',
        'invoice',
      ],
      order: { created_at: 'DESC' },
    });
  }

  async getReceiptHistory(receiptId: string) {
    const payment = await this.findById(receiptId);
    const auditLogs = await this.auditService.findByEntity('RECEIPT', receiptId);
    return {
      receipt: payment,
      audit_logs: auditLogs,
    };
  }
}
