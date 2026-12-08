import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, Repository, SelectQueryBuilder } from 'typeorm';
import { Invoice } from '../invoices/entities/invoice.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';

import { GstService } from '../gst/gst.service';

import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { BillStatus } from '../../shared/enums/bill-status.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';
import { Role } from '../../shared/enums/role.enum';
interface AgeingDocument {
  due_date: Date | string;
  balance_due: number;
}
import { AccountType } from '../../shared/enums/account-type.enum';
import { ReceivablesService } from '../receivables/receivables.service';
import { PayablesService } from '../payables/payables.service';
import { Expense } from '../expenses/entities/expense.entity';
import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { AuditLog } from '../audit/entities/audit-log.entity';

type TrendGranularity = 'day' | 'week' | 'month';

type TrendPeriod = {
  key: string;
  period: string;
  label: string;
  month: string;
};

export type VendorPaymentCommitmentStatus =
  | 'OVERDUE'
  | 'DUE_TODAY'
  | 'UPCOMING';

export type VendorPaymentCommitment = {
  id: string;
  vendor_name: string;
  bill_number: string | null;
  bill_date: string;
  due_date: string;
  outstanding_balance: number;
  status: VendorPaymentCommitmentStatus;
};

const TREND_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,

    @InjectRepository(VendorBill)
    private readonly billRepository: Repository<VendorBill>,

    @InjectRepository(CashBankAccount)
    private readonly bankAccountRepository: Repository<CashBankAccount>,

    @InjectRepository(JournalEntry)
    private readonly journalRepository: Repository<JournalEntry>,

    @InjectRepository(JournalEntryLine)
    private readonly lineRepository: Repository<JournalEntryLine>,

    @InjectRepository(ChartOfAccounts)
    private readonly coaRepository: Repository<ChartOfAccounts>,

    private readonly gstService: GstService,
    private readonly receivablesService: ReceivablesService,
    private readonly payablesService: PayablesService,
    @Optional()
    @InjectRepository(FinancialYear)
    private readonly financialYearRepository?: Repository<FinancialYear>,
    @Optional()
    @InjectRepository(Expense)
    private readonly expenseRepository?: Repository<Expense>,
    @Optional()
    @InjectRepository(AuditLog)
    private readonly auditLogRepository?: Repository<AuditLog>,
  ) {}

  private validateSummaryDateRange(startDate?: string, endDate?: string): void {
    if (startDate === undefined && endDate === undefined) return;

    if (startDate === undefined || endDate === undefined) {
      throw new BadRequestException(
        'startDate and endDate must be provided together',
      );
    }

    const isValidCalendarDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.getTime())
        && date.toISOString().slice(0, 10) === value;
    };

    if (!isValidCalendarDate(startDate)) {
      throw new BadRequestException(
        'startDate must be a valid calendar date in YYYY-MM-DD format',
      );
    }
    if (!isValidCalendarDate(endDate)) {
      throw new BadRequestException(
        'endDate must be a valid calendar date in YYYY-MM-DD format',
      );
    }
    if (startDate > endDate) {
      throw new BadRequestException('startDate cannot be after endDate');
    }
  }

  async getSummary(startDate?: string, endDate?: string): Promise<Record<string, unknown>>;
  async getSummary(
    role: Role,
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ): Promise<Record<string, unknown>>;
  async getSummary(
    roleOrStartDate?: Role | string,
    startDateOrEndDate?: string,
    requestedEndDate?: string,
    requestedFinancialYearId?: string,
  ): Promise<Record<string, unknown>> {
    const hasRole = Object.values(Role).some(
      (value) => value === roleOrStartDate,
    );
    const role = hasRole ? (roleOrStartDate as Role) : Role.CEO;
    const startDate = hasRole ? startDateOrEndDate : roleOrStartDate;
    const endDate = hasRole ? requestedEndDate : startDateOrEndDate;
    const financialYearId = hasRole ? requestedFinancialYearId : undefined;

    this.validateSummaryDateRange(startDate, endDate);

    let selectedFinancialYear: FinancialYear | null = null;

    if (financialYearId) {
      if (!this.financialYearRepository) {
        throw new Error('FinancialYear repository is required for FY filtering');
      }

      selectedFinancialYear = await this.financialYearRepository.findOne({
          where: { id: financialYearId },
        });

      if (!selectedFinancialYear) {
        throw new NotFoundException('Financial year not found');
      }
    }

    const financialYearStart = selectedFinancialYear
      ? this.dateOnly(selectedFinancialYear.start_date)
      : undefined;
    const financialYearEnd = selectedFinancialYear
      ? this.dateOnly(selectedFinancialYear.end_date)
      : undefined;
    const effectiveStartDate = financialYearStart
      ? startDate && startDate > financialYearStart
        ? startDate
        : financialYearStart
      : startDate;
    const effectiveEndDate = financialYearEnd
      ? endDate && endDate < financialYearEnd
        ? endDate
        : financialYearEnd
      : endDate;

    // 1. Receivables Ageing

    const receivablesReport =
      typeof this.invoiceRepository?.createQueryBuilder === 'function'
        ? await this.getReceivablesAgeing(
            financialYearId,
            effectiveEndDate,
          )
        : await this.receivablesService.getAgeingReport().then((report) => ({
            current: report.current ?? 0,
            days_1_30: report.days1_30 ?? 0,
            days_31_60: report.days31_60 ?? 0,
            days_61_90: report.days61_90 ?? 0,
            above_90: report.above90 ?? 0,
            total: report.total_outstanding,
          }));

    const receivables = receivablesReport.total;

    // 2. Payables Ageing

    const payablesReport =
      typeof this.billRepository?.createQueryBuilder === 'function'
        ? await this.getPayablesAgeing(
            financialYearId,
            effectiveEndDate,
          )
        : await this.payablesService.getAgeingReport().then((report) => ({
            current: report.current ?? 0,
            days_1_30: report.days_1_30 ?? 0,
            days_31_60: report.days_31_60 ?? 0,
            days_61_90: report.days_61_90 ?? 0,
            above_90: report.above_90 ?? 0,
            total: report.total_payable,
          }));

    const payables = payablesReport.total;

    // 3. Cash and Bank Balances
    // These represent current overall balances.

    const bankAccounts =
      await this.bankAccountRepository.find({
        where: { is_active: true } as never,
      });

    const ledgerBalances = await this.getCashBankBalances(bankAccounts);
    let cashBalance = 0;
    let bankBalance = 0;
    let cashEquivalentBalance = 0;

    for (const account of bankAccounts) {
      const balance = ledgerBalances.get(account.ledger_account_id) || 0;

      if (
        account.account_type === CashBankAccountType.CASH ||
        account.account_type === CashBankAccountType.PETTY_CASH
      ) {
        cashBalance += balance;
      } else if (
        account.account_type === CashBankAccountType.CURRENT_ACCOUNT ||
        account.account_type === CashBankAccountType.SAVINGS_ACCOUNT
      ) {
        bankBalance += balance;
      } else {
        cashEquivalentBalance += balance;
      }
    }

    const availableFunds =
      cashBalance + bankBalance + cashEquivalentBalance;

    // 4. Revenue and Expense Accounts

    const incomeAccounts =
      await this.coaRepository.find({
        where: {
          account_type: 'INCOME' as any,
        },
      });

    const expenseAccounts =
      await this.coaRepository.find({
        where: {
          account_type: 'EXPENSE' as any,
        },
      });

    const incomeIds =
      incomeAccounts.map((account) => account.id);

    const expenseIds =
      expenseAccounts.map((account) => account.id);

    let totalRevenue = 0;
    let totalExpenses = 0;

    // Revenue

    if (incomeIds.length > 0) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .innerJoin('line.journal_entry', 'entry')
        .where('line.account_id IN (:...incomeIds)', {
          incomeIds,
        })
        .andWhere('entry.status = :status', {
          status: JournalStatus.POSTED,
        });

      this.applyJournalFilters(
        query,
        effectiveStartDate,
        effectiveEndDate,
        financialYearId,
      );

      const result = await query
        .select(
          'SUM(line.credit - line.debit)',
          'net_income',
        )
        .getRawOne();

      totalRevenue =
        Number(result?.net_income) || 0;
    }

    // Expenses

    if (expenseIds.length > 0) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .innerJoin('line.journal_entry', 'entry')
        .where('line.account_id IN (:...expenseIds)', {
          expenseIds,
        })
        .andWhere('entry.status = :status', {
          status: JournalStatus.POSTED,
        });

      this.applyJournalFilters(
        query,
        effectiveStartDate,
        effectiveEndDate,
        financialYearId,
      );

      const result = await query
        .select(
          'SUM(line.debit - line.credit)',
          'net_expense',
        )
        .getRawOne();

      totalExpenses =
        Number(result?.net_expense) || 0;
    }

    const netProfit =
      totalRevenue - totalExpenses;

    // 5. GST Position

    let netGstPayable: number | undefined;

    if (role === Role.CEO || role === Role.ACCOUNTANT) {
      const gstReport =
        await this.gstService.getGstr3bReport(
          effectiveStartDate,
          effectiveEndDate,
          financialYearId,
        );

      netGstPayable =
        Number(
          gstReport?.net_tax_position?.total_net_payable,
        ) || 0;
    }

    // 6. Salary Payable Account (2200)

    const salaryAccount =
      await this.coaRepository.findOne({
        where: {
          code: '2200',
        },
      });

    let salaryPayable = 0;

    if (salaryAccount) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .innerJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accountId', {
          accountId: salaryAccount.id,
        })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (financialYearId) {
        query.andWhere(
          'entry.financial_year_id = :financialYearId',
          { financialYearId },
        );
        query.andWhere(
          '(entry.idempotency_key IS NULL OR entry.idempotency_key != :closingKey)',
          { closingKey: `FY_CLOSE_${financialYearId}` },
        );
      }

      // Salary payable is a balance, so the selected
      // period's start date is not used here.
      if (effectiveEndDate) {
        query.andWhere(
          'entry.posting_date <= :endDate',
          { endDate: effectiveEndDate },
        );
      }

      const result = await query
        .select(
          'SUM(line.credit - line.debit)',
          'net',
        )
        .getRawOne();

      salaryPayable =
        Number(result?.net) || 0;
    }

    // 7. Return Dashboard Summary

    return {
      total_revenue: Number(totalRevenue.toFixed(2)),
      total_expenses: Number(totalExpenses.toFixed(2)),
      net_profit: Number(netProfit.toFixed(2)),

      receivables: Number(receivables.toFixed(2)),
      payables: Number(payables.toFixed(2)),

      receivables_ageing: receivablesReport,
      payables_ageing: payablesReport,

      cash_balance: Number(cashBalance.toFixed(2)),
      bank_balance: Number(bankBalance.toFixed(2)),
      available_funds: Number(availableFunds.toFixed(2)),

      salary_payable: Number(salaryPayable.toFixed(2)),

      ...(netGstPayable !== undefined && {
        net_gst_payable: netGstPayable,
      }),

      currency: 'INR',
    };
  }

  // ==========================================
  // APPLY JOURNAL FILTERS
  // ==========================================

  private applyJournalFilters(
    query: SelectQueryBuilder<JournalEntryLine>,
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ) {
    if (financialYearId) {
      query.andWhere(
        'entry.financial_year_id = :financialYearId',
        { financialYearId },
      );
      query.andWhere(
        '(entry.idempotency_key IS NULL OR entry.idempotency_key != :closingKey)',
        { closingKey: `FY_CLOSE_${financialYearId}` },
      );
    }

    if (startDate) {
      query.andWhere(
        'entry.posting_date >= :startDate',
        { startDate },
      );
    }

    if (endDate) {
      query.andWhere(
        'entry.posting_date <= :endDate',
        { endDate },
      );
    }
  }

  private dateOnly(value: Date | string): string {
    if (value instanceof Date) {
      return Number.isNaN(value.getTime())
        ? ''
        : value.toISOString().slice(0, 10);
    }

    const stringValue = String(value);
    if (/^\d{4}-\d{2}-\d{2}$/.test(stringValue)) {
      return stringValue;
    }
    if (/^\d{4}-\d{2}-\d{2}T/.test(stringValue)) {
      const date = new Date(stringValue);
      return Number.isNaN(date.getTime())
        ? ''
        : date.toISOString().slice(0, 10);
    }
    return '';
  }

  private safeObject(value: unknown): Record<string, any> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, any>
      : null;
  }

  private safeArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
  }

  private safePositiveAmount(value: unknown): number {
    const amount = typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : 0;
    return Number.isFinite(amount) && amount > 0
      ? amount
      : 0;
  }

  private parseCancellationDate(
    explicitValue: unknown,
    createdAt: Date | string,
  ): string | null {
    if (typeof explicitValue === 'string') {
      const dateOnly = this.dateOnly(explicitValue);
      if (dateOnly) return dateOnly;
    }
    return this.dateOnly(createdAt) || null;
  }

  private async loadRelevantCancellationAudits(
    entityIds: string[],
    action: string,
    entityType: string,
  ): Promise<Map<string, AuditLog>> {
    const result = new Map<string, AuditLog>();
    if (!this.auditLogRepository || entityIds.length === 0) return result;

    const uniqueIds = Array.from(new Set(entityIds));
    const audits = await this.auditLogRepository.find({
      where: {
        action,
        entity_type: entityType,
        entity_id: In(uniqueIds),
      },
      order: { created_at: 'DESC' },
    });
    for (const audit of audits) {
      if (audit.entity_id && !result.has(audit.entity_id)) {
        result.set(audit.entity_id, audit);
      }
    }

    return result;
  }

  // ==========================================
  // RECEIVABLES AGEING
  // ==========================================

  async getReceivablesAgeing(
    financialYearId?: string,
    endDate?: string,
  ) {
    const query = this.invoiceRepository
      .createQueryBuilder('invoice')
      .leftJoinAndSelect(
        'invoice.payment_allocations',
        'allocation',
      )
      .leftJoinAndSelect(
        'allocation.payment',
        'payment',
      )
      .leftJoinAndSelect(
        'invoice.credit_notes',
        'credit_note',
      )
      .where('invoice.invoice_date <= :asOfDate', {
        asOfDate: endDate || this.dateOnly(new Date()),
      });

    const asOfDate = endDate || this.dateOnly(new Date());
    if (financialYearId) {
      query.andWhere(
        'invoice.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const invoices = await query.getMany();
    const cancellationAudits =
      await this.loadRelevantCancellationAudits(
        invoices.map((invoice) => invoice.id),
        'INVOICE_CANCELLED',
        'INVOICE',
      );
    const ageingDocuments =
      this.calculateHistoricalInvoiceAgeing(
        invoices,
        asOfDate,
        cancellationAudits,
      );

    return this.calculateAgeing(ageingDocuments, asOfDate);
  }

  private calculateHistoricalInvoiceAgeing(
    invoices: Invoice[],
    asOfDate: string,
    cancellationAudits: Map<string, AuditLog> = new Map(),
  ): AgeingDocument[] {
    return invoices
      .filter((invoice) =>
        invoice.status !== InvoiceStatus.DRAFT,
      )
      .map((invoice) => {
        if (invoice.status === InvoiceStatus.CANCELLED) {
          return this.calculateCancelledInvoiceBalance(
            invoice,
            asOfDate,
            cancellationAudits.get(invoice.id),
          );
        }
        return this.calculateHistoricalInvoiceBalance(invoice, asOfDate);
      })
      .filter((document) => document.balance_due > 0);
  }

  private calculateCancelledInvoiceBalance(
    invoice: Invoice & {
      payment_allocations?: Array<{
        allocation_id?: string;
        id?: string;
        allocated_amount: number;
        payment_id?: string;
        payment?: { status: PaymentStatus; payment_date: Date | string };
      }>;
      credit_notes?: Array<{
        status: string;
        credit_note_date: Date | string;
        total_amount: number;
      }>;
    },
    asOfDate: string,
    auditLog?: AuditLog,
  ): AgeingDocument {
    if (!auditLog) {
      return { due_date: invoice.due_date, balance_due: 0 };
    }

    const cancellationDate =
      this.parseCancellationDate(
        this.safeObject(auditLog.new_values)?.cancellation_date,
        auditLog.created_at,
      );
    if (!cancellationDate || cancellationDate <= asOfDate) {
      return { due_date: invoice.due_date, balance_due: 0 };
    }

    const oldValues = this.safeObject(auditLog.old_values);
    const oldBalance = this.safePositiveAmount(oldValues?.balance_due);
    if (oldBalance <= 0) {
      return { due_date: invoice.due_date, balance_due: 0 };
    }

    let balance = oldBalance;
    const releasedAllocations =
      this.safeArray(
        this.safeObject(auditLog.new_values)?.released_payment_allocations,
      );
    const allocationsById = new Map(
      (invoice.payment_allocations || []).map((allocation) => [
        String(allocation.id || ''),
        allocation,
      ]),
    );
    const allocationsByPaymentId = new Map(
      (invoice.payment_allocations || []).map((allocation) => [
        String(allocation.payment_id || ''),
        allocation,
      ]),
    );
    const seenAllocationIds = new Set<string>();

    for (const released of releasedAllocations) {
      const releasedObject = this.safeObject(released);
      if (!releasedObject) continue;

      const allocationId =
        typeof releasedObject.allocation_id === 'string'
          ? releasedObject.allocation_id
          : '';
      if (allocationId && seenAllocationIds.has(allocationId)) continue;
      if (allocationId) seenAllocationIds.add(allocationId);

      const paymentId =
        typeof releasedObject.payment_id === 'string'
          ? releasedObject.payment_id
          : '';
      const allocation =
        allocationsById.get(allocationId) ||
        allocationsByPaymentId.get(paymentId);
      const paymentDate =
        allocation?.payment
          ? this.dateOnly(allocation.payment.payment_date)
          : '';

      if (
        allocation &&
        allocation.payment &&
        allocation.payment.status === PaymentStatus.POSTED &&
        paymentDate &&
        paymentDate > asOfDate
      ) {
        balance += this.safePositiveAmount(releasedObject.allocated_amount);
      }
    }

    for (const creditNote of invoice.credit_notes || []) {
      if (
        creditNote.status === 'POSTED' &&
        this.dateOnly(creditNote.credit_note_date) > asOfDate
      ) {
        balance += this.safePositiveAmount(creditNote.total_amount);
      }
    }

    return {
      due_date: invoice.due_date,
      balance_due: Math.max(0, Number(balance.toFixed(2))),
    };
  }

  private calculateHistoricalInvoiceBalance(
    invoice: Invoice & {
      payment_allocations?: Array<{
        allocated_amount: number;
        payment?: { status: PaymentStatus; payment_date: Date | string };
      }>;
      credit_notes?: Array<{
        status: string;
        credit_note_date: Date | string;
        total_amount: number;
      }>;
    },
    asOfDate: string,
  ): AgeingDocument {
    let balance = Number(invoice.balance_due) || 0;

    for (const allocation of invoice.payment_allocations || []) {
      const payment = allocation.payment;
      if (
        payment &&
        payment.status === PaymentStatus.POSTED &&
        this.dateOnly(payment.payment_date) > asOfDate
      ) {
        balance += Number(allocation.allocated_amount) || 0;
      }
    }

    for (const creditNote of invoice.credit_notes || []) {
      if (
        creditNote.status === 'POSTED' &&
        this.dateOnly(creditNote.credit_note_date) > asOfDate
      ) {
        balance += Number(creditNote.total_amount) || 0;
      }
    }

    return {
      due_date: invoice.due_date,
      balance_due: Math.max(0, Number(balance.toFixed(2))),
    };
  }

  // ==========================================
  // PAYABLES AGEING
  // ==========================================

  async getPayablesAgeing(
    financialYearId?: string,
    endDate?: string,
  ) {
    const query = this.billRepository
      .createQueryBuilder('bill')
      .leftJoinAndSelect(
        'bill.payment_allocations',
        'allocation',
      )
      .leftJoinAndSelect(
        'allocation.payment',
        'payment',
      )
      .where('bill.bill_date <= :asOfDate', {
        asOfDate: endDate || this.dateOnly(new Date()),
      });

    const asOfDate = endDate || this.dateOnly(new Date());
    if (financialYearId) {
      query.andWhere(
        'bill.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const bills = await query.getMany();
    const cancellationAudits =
      await this.loadRelevantCancellationAudits(
        bills.map((bill) => bill.id),
        'CANCEL_VENDOR_BILL',
        'VENDOR_BILL',
      );
    const ageingDocuments =
      this.calculateHistoricalBillAgeing(
        bills,
        asOfDate,
        cancellationAudits,
      );

    return this.calculateAgeing(ageingDocuments, asOfDate);
  }

  private calculateHistoricalBillAgeing(
    bills: VendorBill[],
    asOfDate: string,
    cancellationAudits: Map<string, AuditLog> = new Map(),
  ): AgeingDocument[] {
    return bills
      .filter((bill) =>
        bill.status !== BillStatus.DRAFT,
      )
      .map((bill) => {
        if (bill.status === BillStatus.CANCELLED) {
          return this.calculateCancelledBillBalance(
            bill,
            asOfDate,
            cancellationAudits.get(bill.id),
          );
        }
        return this.calculateHistoricalBillBalance(bill, asOfDate);
      })
      .filter((document) => document.balance_due > 0);
  }

  private calculateCancelledBillBalance(
    bill: VendorBill,
    asOfDate: string,
    auditLog?: AuditLog,
  ): AgeingDocument {
    if (!auditLog) {
      return { due_date: bill.due_date, balance_due: 0 };
    }

    const cancellationDate =
      this.dateOnly(auditLog.created_at);
    if (!cancellationDate || cancellationDate <= asOfDate) {
      return { due_date: bill.due_date, balance_due: 0 };
    }

    const oldValues = this.safeObject(auditLog.old_values);
    const oldBalance = this.safePositiveAmount(oldValues?.balance_due);

    return {
      due_date: bill.due_date,
      balance_due: oldBalance,
    };
  }

  private calculateHistoricalBillBalance(
    bill: VendorBill & {
      payment_allocations?: Array<{
        allocated_amount: number;
        payment?: { status: PaymentStatus; payment_date: Date | string };
      }>;
    },
    asOfDate: string,
  ): AgeingDocument {
    let balance = Number(bill.balance_due) || 0;

    for (const allocation of bill.payment_allocations || []) {
      const payment = allocation.payment;
      if (
        payment &&
        payment.status === PaymentStatus.POSTED &&
        this.dateOnly(payment.payment_date) > asOfDate
      ) {
        balance += Number(allocation.allocated_amount) || 0;
      }
    }

    return {
      due_date: bill.due_date,
      balance_due: Math.max(0, Number(balance.toFixed(2))),
    };
  }

  // ==========================================
  // COMMON AGEING CALCULATION
  // ==========================================

  private calculateAgeing(
    documents: AgeingDocument[],
    asOfDate?: string,
  ) {
    const parsedAsOfDate = asOfDate || this.dateOnly(new Date());
    const [asOfYear, asOfMonth, asOfDay] =
      parsedAsOfDate.split('-').map(Number);
    const asOfUtc = Date.UTC(asOfYear, asOfMonth - 1, asOfDay);

    let current = 0;
    let days1To30 = 0;
    let days31To60 = 0;
    let days61To90 = 0;
    let above90 = 0;

    for (const document of documents) {
      const dueDateString =
        String(document.due_date).slice(0, 10);

      const [year, month, day] =
        dueDateString.split('-').map(Number);

      const dueUtc = Date.UTC(
        year,
        month - 1,
        day,
      );

      const daysPastDue = Math.floor(
        (asOfUtc - dueUtc) /
          (1000 * 60 * 60 * 24),
      );

      const balance =
        Number(document.balance_due) || 0;

      if (daysPastDue <= 0) {
        current += balance;
      } else if (daysPastDue <= 30) {
        days1To30 += balance;
      } else if (daysPastDue <= 60) {
        days31To60 += balance;
      } else if (daysPastDue <= 90) {
        days61To90 += balance;
      } else {
        above90 += balance;
      }
    }

    const total =
      current +
      days1To30 +
      days31To60 +
      days61To90 +
      above90;

    return {
      current: Number(current.toFixed(2)),
      days_1_30: Number(days1To30.toFixed(2)),
      days_31_60: Number(days31To60.toFixed(2)),
      days_61_90: Number(days61To90.toFixed(2)),
      above_90: Number(above90.toFixed(2)),
      total: Number(total.toFixed(2)),
    };
  }

  private validateTrendDateRange(
    startDate?: string,
    endDate?: string,
  ): { startDate: string; endDate: string; isFinancialYear: boolean } {
    const isValidIsoDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const [year, month, day] = value.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      return date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day;
    };

    if (startDate && !isValidIsoDate(startDate)) {
      throw new BadRequestException('Invalid startDate');
    }
    if (endDate && !isValidIsoDate(endDate)) {
      throw new BadRequestException('Invalid endDate');
    }

    if (startDate && endDate && startDate > endDate) {
      throw new BadRequestException('startDate cannot be after endDate');
    }

    if ((startDate && !endDate) || (!startDate && endDate)) {
      throw new BadRequestException('startDate and endDate must be provided together');
    }

    if (!startDate && !endDate) {
      const now = new Date();
      const year = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
      return {
        startDate: `${year}-04-01`,
        endDate: `${year + 1}-03-31`,
        isFinancialYear: true,
      };
    }

    const effectiveStart = startDate ?? endDate as string;
    const effectiveEnd = endDate ?? startDate as string;
    const isFinancialYear = effectiveStart.slice(5) === '04-01'
      && effectiveEnd.slice(5) === '03-31'
      && Number(effectiveEnd.slice(0, 4)) === Number(effectiveStart.slice(0, 4)) + 1;

    return {
      startDate: effectiveStart,
      endDate: effectiveEnd,
      isFinancialYear,
    };
  }

  private getFinancialYearPeriods(startDate: string): string[] {
    const startYear = Number(startDate.slice(0, 4));
    const periods: string[] = [];

    for (let month = 4; month <= 12; month += 1) {
      periods.push(`${startYear}-${String(month).padStart(2, '0')}`);
    }
    for (let month = 1; month <= 3; month += 1) {
      periods.push(`${startYear + 1}-${String(month).padStart(2, '0')}`);
    }

    return periods;
  }

  private getCustomPeriods(startDate: string, endDate: string): string[] {
    const first = new Date(`${startDate.slice(0, 7)}-01T00:00:00Z`);
    const last = new Date(`${endDate.slice(0, 7)}-01T00:00:00Z`);
    const periods: string[] = [];

    for (
      let cursor = new Date(first);
      cursor <= last;
      cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))
    ) {
      periods.push(
        `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`,
      );
    }

    return periods;
  }

  private getTrendGranularity(
    startDate: string,
    endDate: string,
    isFinancialYear: boolean,
  ): TrendGranularity {
    if (isFinancialYear) return 'month';

    const start = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    const rangeDays =
      Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;

    if (rangeDays <= 31) return 'day';
    if (rangeDays <= 90) return 'week';
    return 'month';
  }

  private getTrendPeriods(
    startDate: string,
    endDate: string,
    granularity: TrendGranularity,
    isFinancialYear: boolean,
  ): TrendPeriod[] {
    const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);
    const getMonth = (date: string) =>
      TREND_MONTH_NAMES[Number(date.slice(5, 7)) - 1];
    const getShortDate = (date: string) =>
      `${getMonth(date)} ${Number(date.slice(8, 10))}`;

    if (granularity === 'day') {
      const start = new Date(`${startDate}T00:00:00Z`);
      const end = new Date(`${endDate}T00:00:00Z`);
      const periods: TrendPeriod[] = [];

      for (
        let cursor = new Date(start);
        cursor <= end;
        cursor.setUTCDate(cursor.getUTCDate() + 1)
      ) {
        const period = toIsoDate(cursor);
        periods.push({
          key: period,
          period,
          label: getShortDate(period),
          month: getMonth(period),
        });
      }

      return periods;
    }

    if (granularity === 'week') {
      const start = new Date(`${startDate}T00:00:00Z`);
      const end = new Date(`${endDate}T00:00:00Z`);
      const firstWeek = new Date(start);
      firstWeek.setUTCDate(
        firstWeek.getUTCDate() - ((firstWeek.getUTCDay() + 6) % 7),
      );
      const periods: TrendPeriod[] = [];

      for (
        let cursor = firstWeek;
        cursor <= end;
        cursor = new Date(Date.UTC(
          cursor.getUTCFullYear(),
          cursor.getUTCMonth(),
          cursor.getUTCDate() + 7,
        ))
      ) {
        const period = toIsoDate(cursor);
        const clippedStart = cursor < start ? start : cursor;
        const weekEnd = new Date(Date.UTC(
          cursor.getUTCFullYear(),
          cursor.getUTCMonth(),
          cursor.getUTCDate() + 6,
        ));
        const clippedEnd = weekEnd > end ? end : weekEnd;
        const startLabel = getShortDate(toIsoDate(clippedStart));
        const endLabel = getShortDate(toIsoDate(clippedEnd));
        const sameMonth = clippedStart.getUTCMonth() === clippedEnd.getUTCMonth();
        const label = clippedStart.getTime() === clippedEnd.getTime()
          ? startLabel
          : sameMonth
            ? `${TREND_MONTH_NAMES[clippedStart.getUTCMonth()]} ${clippedStart.getUTCDate()}-${clippedEnd.getUTCDate()}`
            : `${startLabel}-${endLabel}`;

        periods.push({
          key: period,
          period: toIsoDate(clippedStart),
          label,
          month: getMonth(toIsoDate(clippedStart)),
        });
      }

      return periods;
    }

    const monthPeriods = isFinancialYear
      ? this.getFinancialYearPeriods(startDate)
      : this.getCustomPeriods(startDate, endDate);

    return monthPeriods.map((period) => {
      const month = TREND_MONTH_NAMES[Number(period.slice(5, 7)) - 1];
      return {
        key: period,
        period,
        label: `${month} ${period.slice(0, 4)}`,
        month,
      };
    });
  }

  // Income vs expense trend with a period appropriate to the selected range.
  async getIncomeExpensesTrend(
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ) {
    const validated = this.validateTrendDateRange(startDate, endDate);
    const granularity = this.getTrendGranularity(
      validated.startDate,
      validated.endDate,
      validated.isFinancialYear,
    );
    const accounts = await this.coaRepository.find({
      where: [
        { account_type: AccountType.INCOME },
        { account_type: AccountType.EXPENSE },
      ],
    });

    const accountIds = accounts.map((account) => account.id);
    const totalsByPeriod = new Map<string, { revenue: number; expenses: number }>();
    const periodExpression = granularity === 'day'
      ? "TO_CHAR(entry.posting_date, 'YYYY-MM-DD')"
      : granularity === 'week'
        ? "TO_CHAR(DATE_TRUNC('week', entry.posting_date), 'YYYY-MM-DD')"
        : "TO_CHAR(entry.posting_date, 'YYYY-MM')";

    if (accountIds.length > 0) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .leftJoin('line.account', 'account')
        .where('line.account_id IN (:...accountIds)', { accountIds })
        .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
        .andWhere('account.account_type IN (:...accountTypes)', {
          accountTypes: [AccountType.INCOME, AccountType.EXPENSE],
        })
        .select(periodExpression, 'period')
        .addSelect(
          `SUM(CASE WHEN account.account_type = '${AccountType.INCOME}' THEN line.credit - line.debit ELSE 0 END)`,
          'income',
        )
        .addSelect(
          `SUM(CASE WHEN account.account_type = '${AccountType.EXPENSE}' THEN line.debit - line.credit ELSE 0 END)`,
          'expense',
        )
        .groupBy(periodExpression);

      this.applyJournalFilters(
        query,
        validated.startDate,
        validated.endDate,
        financialYearId,
      );

      const rows = await query.getRawMany<{
        period: string;
        income: string | number | null;
        expense: string | number | null;
      }>();

      for (const row of rows) {
        totalsByPeriod.set(row.period, {
          revenue: Number(row.income) || 0,
          expenses: Number(row.expense) || 0,
        });
      }
    }

    const periods = this.getTrendPeriods(
      validated.startDate,
      validated.endDate,
      granularity,
      validated.isFinancialYear,
    );

    return periods.map(({ key, period, label, month }) => {
      const totals = totalsByPeriod.get(key) ?? { revenue: 0, expenses: 0 };
      const revenue = Number(totals.revenue.toFixed(2));
      const expenses = Number(totals.expenses.toFixed(2));
      return {
        month,
        period,
        label,
        revenue,
        expenses,
        profit: Number((revenue - expenses).toFixed(2)),
      };
    });
  }

  private async getCashBankBalances(
    accounts: CashBankAccount[],
  ): Promise<Map<string, number>> {
    const accountIds = accounts
      .map((account) => account.ledger_account_id)
      .filter((id): id is string => Boolean(id));
    if (accountIds.length === 0) return new Map();

    const rows = await this.lineRepository
      .createQueryBuilder('line')
      .innerJoin('line.journal_entry', 'entry')
      .where('line.account_id IN (:...accountIds)', { accountIds })
      .andWhere('entry.status IN (:...statuses)', {
        statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
      })
      .select('line.account_id', 'account_id')
      .addSelect('SUM(line.debit - line.credit)', 'balance')
      .groupBy('line.account_id')
      .getRawMany<{ account_id: string; balance: string | number }>();

    return new Map<string, number>(
      rows.map((row) => [row.account_id, Number(row.balance) || 0]),
    );
  }

  async getCashFlowTrend(
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ) {
    const validated = this.validateTrendDateRange(startDate, endDate);
    const granularity = this.getTrendGranularity(
      validated.startDate,
      validated.endDate,
      validated.isFinancialYear,
    );
    const accounts = await this.bankAccountRepository.find({
      where: { is_active: true } as never,
    });
    const accountTypes = new Map<string, CashBankAccountType>(
      accounts.map((account) => [account.ledger_account_id, account.account_type]),
    );
    const accountIds = Array.from(accountTypes.keys()).filter(Boolean);
    const totalsByPeriod = new Map<string, {
      cash_inflow: number;
      cash_outflow: number;
      bank_inflow: number;
      bank_outflow: number;
      cash_equivalent_inflow: number;
      cash_equivalent_outflow: number;
    }>();
    const periodExpression = granularity === 'day'
      ? "TO_CHAR(entry.posting_date, 'YYYY-MM-DD')"
      : granularity === 'week'
        ? "TO_CHAR(DATE_TRUNC('week', entry.posting_date), 'YYYY-MM-DD')"
        : "TO_CHAR(entry.posting_date, 'YYYY-MM')";

    if (accountIds.length > 0) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .innerJoin('line.journal_entry', 'entry')
        .where('line.account_id IN (:...accountIds)', { accountIds })
        .andWhere('entry.status = :status', {
          status: JournalStatus.POSTED,
        })
        .select(periodExpression, 'period')
        .addSelect('line.account_id', 'account_id')
        .addSelect('SUM(line.debit)', 'inflow')
        .addSelect('SUM(line.credit)', 'outflow')
        .groupBy(`${periodExpression}, line.account_id`);

      this.applyJournalFilters(
        query,
        validated.startDate,
        validated.endDate,
        financialYearId,
      );

      const rows = await query.getRawMany<{
        period: string;
        account_id: string;
        inflow: string | number | null;
        outflow: string | number | null;
      }>();

      for (const row of rows) {
        const totals = totalsByPeriod.get(row.period) ?? {
          cash_inflow: 0,
          cash_outflow: 0,
          bank_inflow: 0,
          bank_outflow: 0,
          cash_equivalent_inflow: 0,
          cash_equivalent_outflow: 0,
        };
        const type = accountTypes.get(row.account_id);
        const amountIn = Number(row.inflow) || 0;
        const amountOut = Number(row.outflow) || 0;

        if (
          type === CashBankAccountType.CASH ||
          type === CashBankAccountType.PETTY_CASH
        ) {
          totals.cash_inflow += amountIn;
          totals.cash_outflow += amountOut;
        } else if (
          type === CashBankAccountType.CURRENT_ACCOUNT ||
          type === CashBankAccountType.SAVINGS_ACCOUNT
        ) {
          totals.bank_inflow += amountIn;
          totals.bank_outflow += amountOut;
        } else {
          totals.cash_equivalent_inflow += amountIn;
          totals.cash_equivalent_outflow += amountOut;
        }
        totalsByPeriod.set(row.period, totals);
      }
    }

    const periods = this.getTrendPeriods(
      validated.startDate,
      validated.endDate,
      granularity,
      validated.isFinancialYear,
    );

    return periods.map(({ key, period, label, month }) => {
      const totals = totalsByPeriod.get(key) ?? {
        cash_inflow: 0,
        cash_outflow: 0,
        bank_inflow: 0,
        bank_outflow: 0,
        cash_equivalent_inflow: 0,
        cash_equivalent_outflow: 0,
      };
      return {
        month,
        period,
        label,
        cash_inflow: Number(totals.cash_inflow.toFixed(2)),
        cash_outflow: Number(totals.cash_outflow.toFixed(2)),
        bank_inflow: Number(totals.bank_inflow.toFixed(2)),
        bank_outflow: Number(totals.bank_outflow.toFixed(2)),
        cash_equivalent_inflow: Number(totals.cash_equivalent_inflow.toFixed(2)),
        cash_equivalent_outflow: Number(totals.cash_equivalent_outflow.toFixed(2)),
      };
    });
  }

  async getExpenseCategoryDistribution(
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ): Promise<Array<{ category_id: string | null; category_name: string; amount: number }>> {
    if (!this.expenseRepository) {
      throw new NotFoundException(
        'Expense repository is not configured for dashboard reporting',
      );
    }

    this.validateSummaryDateRange(startDate, endDate);

    const query = this.expenseRepository
      .createQueryBuilder('expense')
      .leftJoinAndSelect('expense.category', 'category')
      .where('expense.status = :status', {
        status: ExpenseStatus.POSTED,
      })
      .andWhere('expense.expense_type != :capitalPurchase', {
        capitalPurchase: ExpenseType.CAPITAL_PURCHASE,
      });

    if (startDate) {
      query.andWhere('expense.expense_date >= :startDate', { startDate });
    }
    if (endDate) {
      query.andWhere('expense.expense_date <= :endDate', { endDate });
    }
    if (financialYearId) {
      query.andWhere(
        'expense.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const expenses = await query.getMany();
    const totals = new Map<string, { category_id: string | null; category_name: string; amount: number }>();

    for (const expense of expenses) {
      const categoryId = expense.category_id || null;
      const categoryName = expense.category?.name || 'Uncategorized';
      const key = categoryId || 'uncategorized';
      const existing = totals.get(key) || {
        category_id: categoryId,
        category_name: categoryName,
        amount: 0,
      };
      existing.amount += Number(expense.taxable_amount) || 0;
      totals.set(key, existing);
    }

    return Array.from(totals.values())
      .map((item) => ({
        ...item,
        amount: Number(item.amount.toFixed(2)),
      }))
      .sort((a, b) => b.amount - a.amount);
  }

  // Recent 10 transactions
  async getRecentTransactions(financialYearId?: string) {
    return this.journalRepository.find({
      where: {
        status: JournalStatus.POSTED,
        ...(financialYearId ? { financial_year_id: financialYearId } : {}),
      },
      relations: ['lines', 'lines.account'],
      order: { posting_date: 'DESC', created_at: 'DESC' },
      take: 10,
    });
  }

  private toCalendarDate(value: Date | string): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : value.slice(0, 10);
  }

  private parseCalendarDate(value: unknown): string | null {
    let calendarDate: string;

    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return null;
      calendarDate = value.toISOString().slice(0, 10);
    } else if (typeof value === 'string') {
      calendarDate = value;
    } else {
      return null;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(calendarDate)) return null;

    const parsedDate = new Date(`${calendarDate}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== calendarDate
    ) {
      return null;
    }

    return calendarDate;
  }

  async getVendorPaymentCommitments(asOfDate = new Date()): Promise<VendorPaymentCommitment[]> {
    const today = this.parseCalendarDate(asOfDate);
    if (!today) throw new BadRequestException('Invalid commitments date');

    const bills = await this.billRepository.find({
      where: [
        { status: BillStatus.POSTED, balance_due: MoreThan(0) },
        { status: BillStatus.PARTIALLY_PAID, balance_due: MoreThan(0) },
      ],
      relations: ['vendor'],
      order: {
        due_date: 'ASC',
        bill_number: 'ASC',
        id: 'ASC',
      },
    });

    const eligibleBills = bills.filter((bill) =>
      (bill.status === BillStatus.POSTED ||
        bill.status === BillStatus.PARTIALLY_PAID) &&
      Number(bill.balance_due) > 0,
    );

    return eligibleBills.flatMap((bill) => {
      const dueDate = this.parseCalendarDate(bill.due_date);
      // Invalid or missing due dates are excluded because they cannot be classified reliably.
      if (!dueDate) return [];

      const status: VendorPaymentCommitmentStatus = dueDate < today
        ? 'OVERDUE'
        : dueDate === today
          ? 'DUE_TODAY'
          : 'UPCOMING';

      return [{
        id: bill.id,
        vendor_name: bill.vendor?.name?.trim() || 'Vendor unavailable',
        bill_number: bill.bill_number ?? null,
        bill_date: this.toCalendarDate(bill.bill_date),
        due_date: dueDate,
        outstanding_balance: Number(bill.balance_due),
        status,
      }];
    });
  }
}
