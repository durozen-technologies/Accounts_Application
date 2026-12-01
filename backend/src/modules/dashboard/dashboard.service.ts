
import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';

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

    @InjectRepository(FinancialYear)
    private readonly financialYearRepository: Repository<FinancialYear>,

    private readonly gstService: GstService,
  ) {}

  // ==========================================
  // DASHBOARD SUMMARY
  // ==========================================

  async getSummary(
    role: Role,
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ) {
    let selectedFinancialYear: FinancialYear | null = null;

    if (financialYearId) {
      selectedFinancialYear =
        await this.financialYearRepository.findOne({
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
      await this.getReceivablesAgeing(financialYearId);

    const receivables = receivablesReport.total;

    // 2. Payables Ageing

    const payablesReport =
      await this.getPayablesAgeing(financialYearId);

    const payables = payablesReport.total;

    // 3. Cash and Bank Balances
    // These represent current overall balances.

    const bankAccounts =
      await this.bankAccountRepository.find();

    let cashBalance = 0;
    let bankBalance = 0;

    for (const account of bankAccounts) {
      const balance =
        Number(account.current_balance) || 0;

      if (
        account.account_type === CashBankAccountType.CASH ||
        account.account_type === CashBankAccountType.PETTY_CASH
      ) {
        cashBalance += balance;
      } else {
        bankBalance += balance;
      }
    }

    const availableFunds =
      cashBalance + bankBalance;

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

    if (role === Role.CEO) {
      const gstReport =
        await this.gstService.getGstr3bReport(
          effectiveStartDate,
          effectiveEndDate,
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
        .andWhere('entry.status = :status', {
          status: JournalStatus.POSTED,
        });

      if (financialYearId) {
        query.andWhere(
          'entry.financial_year_id = :financialYearId',
          { financialYearId },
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

    query.andWhere('entry.reversal_of_id IS NULL');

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
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).slice(0, 10);
  }

  // ==========================================
  // RECEIVABLES AGEING
  // ==========================================

  async getReceivablesAgeing(
    financialYearId?: string,
  ) {
    const query = this.invoiceRepository
      .createQueryBuilder('invoice')
      .where('invoice.status IN (:...statuses)', {
        statuses: [
          InvoiceStatus.POSTED,
          InvoiceStatus.PARTIALLY_PAID,
        ],
      });

    if (financialYearId) {
      query.andWhere(
        'invoice.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const invoices = await query.getMany();

    return this.calculateAgeing(invoices);
  }

  // ==========================================
  // PAYABLES AGEING
  // ==========================================

  async getPayablesAgeing(
    financialYearId?: string,
  ) {
    const query = this.billRepository
      .createQueryBuilder('bill')
      .where('bill.status IN (:...statuses)', {
        statuses: [
          BillStatus.POSTED,
          BillStatus.PARTIALLY_PAID,
        ],
      });

    if (financialYearId) {
      query.andWhere(
        'bill.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const bills = await query.getMany();

    return this.calculateAgeing(bills);
  }

  // ==========================================
  // COMMON AGEING CALCULATION
  // ==========================================

  private calculateAgeing(
    documents: AgeingDocument[],
  ) {
    const today = new Date();

    const todayUtc = Date.UTC(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );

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
        (todayUtc - dueUtc) /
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

  // ==========================================
  // MONTHLY INCOME VS EXPENSE CHART
  // ==========================================

  async getIncomeExpensesTrend() {
    const months = [
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
      'Jan',
      'Feb',
      'Mar',
    ];

    // Existing sample data retained.
    // This chart is not yet connected to financial-year filtering.

    return months.map((month, index) => ({
      month,
      revenue:
        index < 8
          ? Math.round(45000 + index * 8500)
          : 0,
      expenses:
        index < 8
          ? Math.round(28000 + index * 4200)
          : 0,
      profit:
        index < 8
          ? Math.round(
              45000 +
                index * 8500 -
                (28000 + index * 4200),
            )
          : 0,
    }));
  }

  // ==========================================
  // RECENT 10 TRANSACTIONS
  // ==========================================

  async getRecentTransactions(
    financialYearId?: string,
  ) {
    const query = this.journalRepository
      .createQueryBuilder('entry')
      .leftJoinAndSelect('entry.lines', 'lines')
      .leftJoinAndSelect('lines.account', 'account')
      .orderBy('entry.posting_date', 'DESC')
      .addOrderBy('entry.created_at', 'DESC')
      .take(10);

    if (financialYearId) {
      query.where(
        'entry.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    return query.getMany();
  }
}
