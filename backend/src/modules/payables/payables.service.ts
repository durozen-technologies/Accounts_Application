
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';

import { BillStatus } from '../../shared/enums/bill-status.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { PaymentMode } from '../../shared/enums/payment-mode.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';

import { CreateVendorPaymentDto } from './dto/create-vendor-payment.dto';
import { VendorPaymentAllocation } from './entities/vendor-payment-allocation.entity';
import { VendorPayment } from './entities/vendor-payment.entity';
import { getBusinessDateInIndia, getDueDateAgeing } from '../../shared/utils/ageing.util';

@Injectable()
export class PayablesService {
  constructor(
    @InjectRepository(VendorPayment)
    private readonly paymentRepository: Repository<VendorPayment>,

    @InjectRepository(VendorPaymentAllocation)
    private readonly allocationRepository: Repository<VendorPaymentAllocation>,

    @InjectRepository(VendorBill)
    private readonly billRepository: Repository<VendorBill>,

    @InjectRepository(Vendor)
    private readonly vendorRepository: Repository<Vendor>,

    @InjectRepository(CashBankAccount)
    private readonly accountRepository: Repository<CashBankAccount>,

    private readonly dataSource: DataSource,
    private readonly companyService: CompanyService,
    private readonly accountingService: AccountingService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private round(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private dateOnly(value: Date | string): string {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
  }

  private validateActiveFinancialYearDate(
    date: Date,
    fy: { start_date: Date | string; end_date: Date | string; name: string },
  ) {
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid payment date');
    }

    const dateValue = this.dateOnly(date);
    const start = this.dateOnly(fy.start_date);
    const end = this.dateOnly(fy.end_date);

    if (dateValue < start || dateValue > end) {
      throw new BadRequestException(
        `Payment date must be within active financial year ${fy.name} (${start} to ${end})`,
      );
    }
  }

  private advanceApplicationKey(allocationId: string): string {
    return `vendor-advance-application:${allocationId}`;
  }

  private createPaymentAuditSnapshot(payment: VendorPayment) {
    return {
      id: payment.id,
      payment_number: payment.payment_number,
      vendor_id: payment.vendor_id,
      payment_date: payment.payment_date,
      amount: Number(payment.amount),
      payment_mode: payment.payment_mode,
      paying_account_id: payment.paying_account_id,
      status: payment.status,
      journal_entry_id: payment.journal_entry_id,
      financial_year_id: payment.financial_year_id,
      created_by_id: payment.created_by_id,
    };
  }

  // ============================================
  // CREATE VENDOR PAYMENT
  // ============================================

  async createPayment(dto: CreateVendorPaymentDto, userId: string) {
    const amount = this.round(Number(dto.amount));

    if (!(amount > 0)) {
      throw new BadRequestException(
        'Payment amount must be greater than zero',
      );
    }

    const fy = await this.companyService.getActiveFinancialYear();

    if (!fy) {
      throw new BadRequestException('No active financial year found');
    }

    const paymentDate = dto.payment_date
      ? new Date(dto.payment_date)
      : new Date();
    this.validateActiveFinancialYearDate(paymentDate, fy);

    let paymentCreated = false;

    const result = await this.dataSource.transaction(async (manager) => {
      if (dto.idempotency_key) {
        const existing = await manager.findOne(VendorPayment, {
          where: { idempotency_key: dto.idempotency_key },
        });

        if (existing) {
          return existing;
        }
      }

      // Lock only the CashBankAccount row.
      // Do not load ledger_account through a relation in this locking query.
      const paymentAccount = await manager.findOne(CashBankAccount, {
        where: { id: dto.paying_account_id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!paymentAccount) {
        throw new BadRequestException(
          'Valid cash/bank payment account is required',
        );
      }

      if (!paymentAccount.ledger_account_id) {
        throw new BadRequestException(
          'Payment account must have a linked ledger account',
        );
      }

      const balanceResult = await manager
        .getRepository(JournalEntryLine)
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :ledgerAccountId', {
          ledgerAccountId: paymentAccount.ledger_account_id,
        })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        })
        .select('COALESCE(SUM(line.debit), 0)', 'debit')
        .addSelect('COALESCE(SUM(line.credit), 0)', 'credit')
        .getRawOne();

      const postedBalance = this.round(
        Number(balanceResult?.debit || 0) -
          Number(balanceResult?.credit || 0),
      );

      if (postedBalance < amount) {
        throw new BadRequestException('Insufficient funds');
      }

      const vendor = await manager.findOne(Vendor, {
        where: { id: dto.vendor_id },
      });

      if (!vendor) {
        throw new NotFoundException(
          `Vendor with ID ${dto.vendor_id} not found`,
        );
      }

      const paymentMode = dto.payment_mode || PaymentMode.BANK_TRANSFER;

      if (
        paymentMode === PaymentMode.BANK_TRANSFER &&
        vendor.bank_verification_status !== 'VERIFIED'
      ) {
        throw new BadRequestException(
          'Vendor bank details must be verified before creating a bank transfer payment',
        );
      }

      const allocations = dto.allocations || [];
      let allocatedTotal = 0;

      const validated: Array<{ bill: VendorBill; amount: number }> = [];
      const seen = new Set<string>();

      for (const allocation of allocations) {
        if (seen.has(allocation.bill_id)) {
          throw new BadRequestException(
            'Duplicate bill allocation is not allowed',
          );
        }

        seen.add(allocation.bill_id);

        const bill = await manager.findOne(VendorBill, {
          where: { id: allocation.bill_id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!bill) {
          throw new NotFoundException(
            `Vendor bill with ID ${allocation.bill_id} not found`,
          );
        }

        if (bill.vendor_id !== dto.vendor_id) {
          throw new BadRequestException(
            'Bill belongs to another vendor',
          );
        }

        if (
          bill.status === BillStatus.DRAFT ||
          bill.status === BillStatus.CANCELLED
        ) {
          throw new BadRequestException(
            'Only posted vendor bills can receive payment',
          );
        }

        const allocAmount = this.round(
          Number(allocation.allocated_amount),
        );

        if (!(allocAmount > 0)) {
          throw new BadRequestException(
            'Allocation amount must be greater than zero',
          );
        }

        const outstanding = this.round(Number(bill.balance_due));

        if (allocAmount > outstanding + 0.01) {
          throw new BadRequestException(
            `Allocation exceeds outstanding balance for bill ${bill.bill_number}`,
          );
        }

        allocatedTotal = this.round(allocatedTotal + allocAmount);
        validated.push({ bill, amount: allocAmount });
      }

      if (allocatedTotal > amount + 0.01) {
        throw new BadRequestException(
          'Allocated amount cannot exceed payment amount',
        );
      }

      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [`accounts_software_vendor_payment_sequence:${fy.id}`],
      );

      const sequenceResult = await manager
        .getRepository(VendorPayment)
        .createQueryBuilder('payment')
        .select(
          `COALESCE(MAX(CAST(SUBSTRING(payment.payment_number FROM '[0-9]+$') AS INTEGER)), 0)`,
          'sequence',
        )
        .where('payment.financial_year_id = :fyId', { fyId: fy.id })
        .andWhere(`payment.payment_number ~ '[0-9]+$'`)
        .getRawOne();

      const sequence = Number(sequenceResult?.sequence || 0) + 1;
      const paymentNumber = `VPAY/${fy.name}/${String(sequence).padStart(5, '0')}`;

      const duplicate = await manager.findOne(VendorPayment, {
        where: { payment_number: paymentNumber },
      });

      if (duplicate) {
        throw new ConflictException(
          'Vendor payment number already exists',
        );
      }

      const payment = manager.create(VendorPayment, {
        vendor_id: dto.vendor_id,
        payment_number: paymentNumber,
        payment_date: paymentDate,
        amount,
        payment_mode: paymentMode as VendorPayment['payment_mode'],
        paying_account_id: paymentAccount.id,
        reference_number: dto.reference_number,
        idempotency_key: dto.idempotency_key || null,
        remarks: dto.remarks,
        status: PaymentStatus.POSTED,
        financial_year_id: fy.id,
        created_by_id: userId,
      });

      const saved = await manager.save(VendorPayment, payment);

      for (const item of validated) {
        const allocation = manager.create(VendorPaymentAllocation, {
          payment_id: saved.id,
          bill_id: item.bill.id,
          allocated_amount: item.amount,
        });

        await manager.save(VendorPaymentAllocation, allocation);

        item.bill.amount_paid = this.round(
          Number(item.bill.amount_paid || 0) + item.amount,
        );

        item.bill.balance_due = Math.max(
          0,
          this.round(Number(item.bill.balance_due) - item.amount),
        );

        item.bill.status =
          item.bill.balance_due <= 0.01
            ? BillStatus.PAID
            : BillStatus.PARTIALLY_PAID;

        await manager.save(VendorBill, item.bill);
      }

      const ap = await this.accountingService.getAccountByCode('2000');

      if (!ap) {
        throw new BadRequestException(
          'Accounts Payable account is not configured',
        );
      }

      const lines: {
        account_id: string;
        debit: number;
        credit: number;
      }[] = [];

      if (allocatedTotal > 0) {
        lines.push({
          account_id: ap.id,
          debit: allocatedTotal,
          credit: 0,
        });
      }

      const unallocated = this.round(amount - allocatedTotal);

      if (unallocated > 0) {
        const advance = await this.accountingService.getAccountByCode(
          '1400',
        );

        if (!advance) {
          throw new BadRequestException(
            'Vendor advance account is not configured',
          );
        }

        lines.push({
          account_id: advance.id,
          debit: unallocated,
          credit: 0,
        });
      }

      lines.push({
        account_id: paymentAccount.ledger_account_id,
        debit: 0,
        credit: amount,
      });

      const journal = await this.accountingService.postJournalEntry(
        {
          narration: `Vendor Payment #${paymentNumber}`,
          posting_date: saved.payment_date,
          source_type: JournalSourceType.VENDOR_PAYMENT,
          source_id: saved.id,
          financial_year_id: fy.id,
          created_by_id: userId,
          idempotency_key:
            dto.idempotency_key || `vendor-payment:${saved.id}`,
          lines,
        },
        manager,
      );

      saved.journal_entry_id = journal.id;
      await manager.save(VendorPayment, saved);

      paymentAccount.current_balance = this.round(
        postedBalance - amount,
      );

      await manager.save(CashBankAccount, paymentAccount);

      paymentCreated = true;

      return saved;
    });

    if (paymentCreated) {
      const auditLog = await this.auditService.log({
        user_id: userId,
        action: 'CREATE_VENDOR_PAYMENT',
        entity_type: 'VENDOR_PAYMENT',
        entity_id: result.id,
        old_values: null,
        new_values: this.createPaymentAuditSnapshot(result),
      });

      await this.notificationsService.notifyOtherRoleSafely(userId, {
        title: 'Vendor Payment Posted',
        message: `Vendor payment ${result.payment_number} has been posted successfully.`,
        type: 'VENDOR_PAYMENT_POSTED',
        module: 'payables',
        related_record_id: result.id,
        event_key: `audit:${auditLog.id}:notification`,
      });
    }

    return result;
  }

  // ============================================
  // APPLY EXISTING VENDOR ADVANCE TO A BILL
  // ============================================

  async applyVendorAdvance(
    paymentId: string,
    billId: string,
    requestedAmount: number,
    userId: string,
  ) {
    const amount = this.round(Number(requestedAmount));

    if (!(amount > 0)) {
      throw new BadRequestException(
        'Advance application amount must be greater than zero',
      );
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const payment = await manager.findOne(VendorPayment, {
        where: { id: paymentId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!payment) {
        throw new NotFoundException('Vendor payment not found');
      }

      if (payment.status !== PaymentStatus.POSTED) {
        throw new BadRequestException(
          'Only posted vendor payments can be used as advances',
        );
      }

      const bill = await manager.findOne(VendorBill, {
        where: { id: billId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!bill) {
        throw new NotFoundException('Vendor bill not found');
      }

      if (bill.vendor_id !== payment.vendor_id) {
        throw new BadRequestException(
          'Advance and bill must belong to the same vendor',
        );
      }

      if (
        bill.status === BillStatus.DRAFT ||
        bill.status === BillStatus.CANCELLED
      ) {
        throw new BadRequestException(
          'Only posted vendor bills can receive an advance',
        );
      }

      const outstanding = this.round(Number(bill.balance_due));

      if (outstanding <= 0) {
        throw new BadRequestException(
          'Vendor bill has no outstanding balance',
        );
      }

      if (amount > outstanding + 0.01) {
        throw new BadRequestException(
          'Application amount exceeds bill outstanding balance',
        );
      }

      const existingAllocations = await manager.find(
        VendorPaymentAllocation,
        { where: { payment_id: payment.id } },
      );

      const alreadyAllocated = this.round(
        existingAllocations.reduce(
          (total, allocation) =>
            total + Number(allocation.allocated_amount || 0),
          0,
        ),
      );

      const availableAdvance = this.round(
        Number(payment.amount) - alreadyAllocated,
      );

      if (availableAdvance <= 0) {
        throw new BadRequestException(
          'No unallocated vendor advance available',
        );
      }

      if (amount > availableAdvance + 0.01) {
        throw new BadRequestException(
          `Application amount exceeds available advance of ${availableAdvance}`,
        );
      }

      const ap = await this.accountingService.getAccountByCode('2000');
      const advance = await this.accountingService.getAccountByCode('1400');

      if (!ap) {
        throw new BadRequestException(
          'Accounts Payable account is not configured',
        );
      }

      if (!advance) {
        throw new BadRequestException(
          'Vendor advance account is not configured',
        );
      }

      const allocation = manager.create(VendorPaymentAllocation, {
        payment_id: payment.id,
        bill_id: bill.id,
        allocated_amount: amount,
      });

      const savedAllocation = await manager.save(
        VendorPaymentAllocation,
        allocation,
      );

      const applicationDate = new Date();

      const journal = await this.accountingService.postJournalEntry(
        {
          narration: `Apply Vendor Advance from ${payment.payment_number} to Bill ${bill.bill_number}`,
          posting_date: applicationDate,
          source_type: JournalSourceType.VENDOR_PAYMENT,
          source_id: payment.id,
          financial_year_id: payment.financial_year_id,
          created_by_id: userId,
          idempotency_key: this.advanceApplicationKey(savedAllocation.id),
          lines: [
            {
              account_id: ap.id,
              debit: amount,
              credit: 0,
            },
            {
              account_id: advance.id,
              debit: 0,
              credit: amount,
            },
          ],
        },
        manager,
      );

      bill.amount_paid = this.round(
        Number(bill.amount_paid || 0) + amount,
      );

      bill.balance_due = Math.max(
        0,
        this.round(Number(bill.balance_due) - amount),
      );

      bill.status =
        bill.balance_due <= 0.01
          ? BillStatus.PAID
          : BillStatus.PARTIALLY_PAID;

      await manager.save(VendorBill, bill);

      return {
        success: true,
        message: 'Vendor advance applied successfully',
        allocation: savedAllocation,
        journal_entry_id: journal.id,
        available_advance: this.round(availableAdvance - amount),
        bill_outstanding: bill.balance_due,
        payment_number: payment.payment_number,
        bill_number: bill.bill_number,
        vendor_id: payment.vendor_id,
      };
    });

    await this.auditService.log({
      user_id: userId,
      action: 'APPLY_VENDOR_ADVANCE',
      entity_type: 'VENDOR_PAYMENT_ALLOCATION',
      entity_id: result.allocation.id,
      old_values: null,
      new_values: {
        allocation_id: result.allocation.id,
        payment_id: result.allocation.payment_id,
        payment_number: result.payment_number,
        bill_id: result.allocation.bill_id,
        bill_number: result.bill_number,
        vendor_id: result.vendor_id,
        allocated_amount: Number(
          result.allocation.allocated_amount,
        ),
        journal_entry_id: result.journal_entry_id,
      },
    });

    return {
      success: result.success,
      message: result.message,
      allocation: result.allocation,
      journal_entry_id: result.journal_entry_id,
      available_advance: result.available_advance,
      bill_outstanding: result.bill_outstanding,
    };
  }

  async getSummary() {
    const ageing = await this.getPayablesAgeing();
    const advances = await this.getVendorAdvanceBalances();
    const paymentCounts = await this.paymentRepository
      .createQueryBuilder('payment')
      .select('COUNT(*)', 'payment_count')
      .addSelect(
        `COALESCE(SUM(CASE WHEN payment.status = 'POSTED' THEN payment.amount ELSE 0 END), 0)`,
        'posted_payments',
      )
      .getRawOne();

    return {
      total_outstanding: ageing.total_outstanding,
      vendors_with_dues: ageing.vendors_count,
      outstanding_bills: ageing.bills_count,
      payment_count: Number(paymentCounts?.payment_count || 0),
      posted_payments: this.round(
        Number(paymentCounts?.posted_payments || 0),
      ),
      total_vendor_advances: advances.total_vendor_advances,
      vendors_with_advances: advances.vendors_count,
    };
  }

  // ============================================
  // LIST VENDOR PAYMENTS
  // ============================================

  async findAllPayments(query?: any) {
    const qb = this.paymentRepository
      .createQueryBuilder('payment')
      .leftJoinAndSelect('payment.vendor', 'vendor')
      .leftJoinAndSelect('payment.paying_account', 'paying_account')
      .leftJoinAndSelect('payment.allocations', 'allocations')
      .leftJoinAndSelect('allocations.bill', 'bill');

    if (query?.vendor_id) {
      qb.andWhere('payment.vendor_id = :vendorId', {
        vendorId: query.vendor_id,
      });
    }

    if (query?.status) {
      qb.andWhere('payment.status = :status', {
        status: query.status,
      });
    }

    return qb.orderBy('payment.payment_date', 'DESC').getMany();
  }

  // ============================================
  // GET SINGLE PAYMENT
  // ============================================

  async findOnePayment(id: string) {
    const payment = await this.paymentRepository.findOne({
      where: { id },
      relations: [
        'vendor',
        'paying_account',
        'allocations',
        'allocations.bill',
      ],
    });

    if (!payment) {
      throw new NotFoundException(
        `Vendor payment with ID ${id} not found`,
      );
    }

    return payment;
  }

  // ============================================
  // REVERSE VENDOR PAYMENT
  // ============================================

  async reversePayment(id: string, reason: string, userId: string) {
    if (!reason?.trim()) {
      throw new BadRequestException('Reversal reason is required');
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const payment = await manager.findOne(VendorPayment, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!payment) {
        throw new NotFoundException(
          `Vendor payment with ID ${id} not found`,
        );
      }

      if (payment.status === PaymentStatus.REVERSED) {
        throw new BadRequestException(
          'Payment is already reversed',
        );
      }

      if (!payment.journal_entry_id) {
        throw new BadRequestException(
          'Cannot reverse payment without an accounting journal entry',
        );
      }

      const oldSnapshot = this.createPaymentAuditSnapshot(payment);

      const allocations = await manager.find(
        VendorPaymentAllocation,
        { where: { payment_id: payment.id } },
      );

      for (const allocation of allocations) {
        const applicationJournal = await manager.findOne(JournalEntry, {
          where: {
            idempotency_key: this.advanceApplicationKey(allocation.id),
          },
        });

        if (
          applicationJournal &&
          applicationJournal.status !== JournalStatus.REVERSED
        ) {
          await this.accountingService.reverseJournalEntry(
            applicationJournal.id,
            userId,
            `Reversal of vendor payment ${payment.payment_number}: ${reason.trim()}`,
            manager,
          );
        }
      }

      for (const allocation of allocations) {
        const bill = await manager.findOne(VendorBill, {
          where: { id: allocation.bill_id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!bill) continue;

        bill.amount_paid = this.round(
          Math.max(
            0,
            Number(bill.amount_paid || 0) -
              Number(allocation.allocated_amount),
          ),
        );

        bill.balance_due = Math.min(
          this.round(Number(bill.total_amount)),
          this.round(
            Number(bill.balance_due || 0) +
              Number(allocation.allocated_amount),
          ),
        );

        bill.status =
          bill.amount_paid <= 0.01
            ? BillStatus.POSTED
            : BillStatus.PARTIALLY_PAID;

        await manager.save(VendorBill, bill);
      }

      await this.accountingService.reverseJournalEntry(
        payment.journal_entry_id,
        userId,
        reason,
        manager,
      );

      const account = await manager.findOne(CashBankAccount, {
        where: { id: payment.paying_account_id },
        lock: { mode: 'pessimistic_write' },
      });

      if (account) {
        account.current_balance = this.round(
          Number(account.current_balance) + Number(payment.amount),
        );

        await manager.save(CashBankAccount, account);
      }

      payment.status = PaymentStatus.REVERSED;
      payment.remarks =
        `${payment.remarks || ''} [Reversed: ${reason.trim()}]`.trim();

      const savedPayment = await manager.save(
        VendorPayment,
        payment,
      );

      return {
        payment: savedPayment,
        oldSnapshot,
      };
    });

    const auditLog = await this.auditService.log({
      user_id: userId,
      action: 'REVERSE_VENDOR_PAYMENT',
      entity_type: 'VENDOR_PAYMENT',
      entity_id: result.payment.id,
      old_values: result.oldSnapshot,
      new_values: {
        ...this.createPaymentAuditSnapshot(result.payment),
        reversal_reason: reason.trim(),
      },
    });

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Vendor Payment Reversed',
      message: `Vendor payment ${result.payment.payment_number} has been reversed. Reason: ${reason.trim()}`,
      type: 'VENDOR_PAYMENT_REVERSED',
      module: 'payables',
      related_record_id: result.payment.id,
      event_key: `audit:${auditLog.id}:notification`,
    });

    return result.payment;
  }

  // ============================================
  // PAYABLES AGEING
  // ============================================

  async getPayablesAgeing() {
    const bills = await this.billRepository
      .createQueryBuilder('bill')
      .leftJoinAndSelect('bill.vendor', 'vendor')
      .where('bill.status IN (:...statuses)', {
        statuses: [BillStatus.POSTED, BillStatus.PARTIALLY_PAID],
      })
      .getMany();

    const today = getBusinessDateInIndia();

    const result = {
      total_outstanding: 0,
      current: 0,
      days_1_30: 0,
      days_31_60: 0,
      days_61_90: 0,
      above_90: 0,
      vendors_count: 0,
      bills_count: 0,
    };

    const vendors = new Set<string>();

    for (const bill of bills) {
      const outstanding = this.round(Number(bill.balance_due));

      if (outstanding <= 0) continue;

      vendors.add(bill.vendor_id);
      result.bills_count++;
      result.total_outstanding += outstanding;

      const { ageing_bucket: bucket } = getDueDateAgeing(
        bill.due_date,
        today,
      );

      if (bucket === 'CURRENT') {
        result.current += outstanding;
      } else if (bucket === 'DAYS_1_30') {
        result.days_1_30 += outstanding;
      } else if (bucket === 'DAYS_31_60') {
        result.days_31_60 += outstanding;
      } else if (bucket === 'DAYS_61_90') {
        result.days_61_90 += outstanding;
      } else {
        result.above_90 += outstanding;
      }
    }

    result.vendors_count = vendors.size;
    result.total_outstanding = this.round(result.total_outstanding);
    result.current = this.round(result.current);
    result.days_1_30 = this.round(result.days_1_30);
    result.days_31_60 = this.round(result.days_31_60);
    result.days_61_90 = this.round(result.days_61_90);
    result.above_90 = this.round(result.above_90);

    return result;
  }

  // ============================================
  // VENDOR ADVANCE BALANCES
  // ============================================

  async getVendorAdvanceBalances() {
    const payments = await this.findAllPayments({
      status: PaymentStatus.POSTED,
    });

    const balances = new Map<
      string,
      {
        vendor_id: string;
        vendor: any;
        advance_balance: number;
        payment_count: number;
      }
    >();

    for (const payment of payments) {
      const allocated = (payment.allocations || []).reduce(
        (total, allocation) =>
          total + Number(allocation.allocated_amount || 0),
        0,
      );

      const unallocated = this.round(
        Number(payment.amount) - allocated,
      );

      if (unallocated <= 0) continue;

      const existing = balances.get(payment.vendor_id);

      if (existing) {
        existing.advance_balance = this.round(
          existing.advance_balance + unallocated,
        );
        existing.payment_count++;
      } else {
        balances.set(payment.vendor_id, {
          vendor_id: payment.vendor_id,
          vendor: payment.vendor,
          advance_balance: unallocated,
          payment_count: 1,
        });
      }
    }

    return {
      total_vendor_advances: this.round(
        Array.from(balances.values()).reduce(
          (total, item) => total + item.advance_balance,
          0,
        ),
      ),
      vendors_count: balances.size,
      vendors: Array.from(balances.values()),
    };
  }

  // ============================================
  // AGEING REPORT
  // ============================================

  async getAgeingReport() {
    const ageing = await this.getPayablesAgeing();

    return {
      ...ageing,
      total_payable: ageing.total_outstanding,
    };
  }
}
