import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(ChartOfAccounts)
    private readonly coaRepository: Repository<ChartOfAccounts>,

    @InjectRepository(JournalEntryLine)
    private readonly lineRepository: Repository<JournalEntryLine>,

    private readonly auditService?: AuditService,
  ) {}

  // Record report generation or export without storing financial figures.
  async logReportAction(
    userId: string,
    action: 'GENERATE_REPORT' | 'EXPORT_REPORT',
    reportType: string,
    filters?: Record<string, any>,
  ) {
    if (!this.auditService) {
      throw new Error('AuditService is required to record report actions');
    }

    return this.auditService.log({
      user_id: userId,
      action,
      entity_type: 'FINANCIAL_REPORT',
      entity_id: null,
      old_values: null,
      new_values: {
        report_type: reportType,
        filters: filters || {},
      },
    });
  }

  private validateProfitLossDateRange(
    startDate?: string,
    endDate?: string,
  ): void {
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

  // Profit and Loss Report
  async getProfitLoss(startDate?: string, endDate?: string) {
    this.validateProfitLossDateRange(startDate, endDate);

    const incomeAccounts = await this.coaRepository.find({
      where: { account_type: 'INCOME' as any },
      order: { code: 'ASC' },
    });

    const expenseAccounts = await this.coaRepository.find({
      where: { account_type: 'EXPENSE' as any },
      order: { code: 'ASC' },
    });

    const incomeDetails = [];
    let totalIncome = 0;

    for (const acc of incomeAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (startDate) {
        q.andWhere('entry.posting_date >= :startDate', { startDate });
      }

      if (endDate) {
        q.andWhere('entry.posting_date <= :endDate', { endDate });
      }

      const res = await q
        .select('SUM(line.credit - line.debit)', 'net')
        .getRawOne();

      const amount = Number(res.net) || 0;

      if (amount !== 0) {
        totalIncome += amount;
        incomeDetails.push({
          code: acc.code,
          name: acc.name,
          amount,
        });
      }
    }

    const expenseDetails = [];
    let totalExpense = 0;

    for (const acc of expenseAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (startDate) {
        q.andWhere('entry.posting_date >= :startDate', { startDate });
      }

      if (endDate) {
        q.andWhere('entry.posting_date <= :endDate', { endDate });
      }

      const res = await q
        .select('SUM(line.debit - line.credit)', 'net')
        .getRawOne();

      const amount = Number(res.net) || 0;

      if (amount !== 0) {
        totalExpense += amount;
        expenseDetails.push({
          code: acc.code,
          name: acc.name,
          amount,
        });
      }
    }

    const netProfit = totalIncome - totalExpense;

    return {
      period: {
        startDate: startDate || 'Start of FY',
        endDate: endDate || new Date().toISOString().split('T')[0],
      },
      income: {
        accounts: incomeDetails,
        total_income: Number(totalIncome.toFixed(2)),
      },
      expenses: {
        accounts: expenseDetails,
        total_expense: Number(totalExpense.toFixed(2)),
      },
      net_profit: Number(netProfit.toFixed(2)),
    };
  }

  // Balance Sheet Report
  async getBalanceSheet(asOfDate?: string) {
    const assetAccounts = await this.coaRepository.find({
      where: { account_type: 'ASSET' as any },
      order: { code: 'ASC' },
    });

    const liabilityAccounts = await this.coaRepository.find({
      where: { account_type: 'LIABILITY' as any },
      order: { code: 'ASC' },
    });

    const equityAccounts = await this.coaRepository.find({
      where: { account_type: 'EQUITY' as any },
      order: { code: 'ASC' },
    });

    const assets = [];
    let totalAssets = 0;

    for (const acc of assetAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (asOfDate) {
        q.andWhere('entry.posting_date <= :asOfDate', { asOfDate });
      }

      const res = await q
        .select('SUM(line.debit - line.credit)', 'net')
        .getRawOne();

      const val = Number(res.net) || 0;

      if (val !== 0) {
        totalAssets += val;
        assets.push({
          code: acc.code,
          name: acc.name,
          amount: val,
        });
      }
    }

    const liabilities = [];
    let totalLiabilities = 0;

    for (const acc of liabilityAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (asOfDate) {
        q.andWhere('entry.posting_date <= :asOfDate', { asOfDate });
      }

      const res = await q
        .select('SUM(line.credit - line.debit)', 'net')
        .getRawOne();

      const val = Number(res.net) || 0;

      if (val !== 0) {
        totalLiabilities += val;
        liabilities.push({
          code: acc.code,
          name: acc.name,
          amount: val,
        });
      }
    }

    const equity = [];
    let totalEquity = 0;

    for (const acc of equityAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (asOfDate) {
        q.andWhere('entry.posting_date <= :asOfDate', { asOfDate });
      }

      const res = await q
        .select('SUM(line.credit - line.debit)', 'net')
        .getRawOne();

      const val = Number(res.net) || 0;

      if (val !== 0) {
        totalEquity += val;
        equity.push({
          code: acc.code,
          name: acc.name,
          amount: val,
        });
      }
    }

    // Calculate current-year earnings for retained earnings.
    // Do not pass a user ID here: the controller logs the Balance Sheet once.
    const pnl = await this.getProfitLoss(undefined, asOfDate);

    const currentYearProfit = pnl.net_profit;
    const finalTotalEquity = totalEquity + currentYearProfit;

    const totalLiabilitiesAndEquity =
      totalLiabilities + finalTotalEquity;

    const isBalanced =
      Math.abs(totalAssets - totalLiabilitiesAndEquity) < 0.05;

    return {
      as_of_date:
        asOfDate || new Date().toISOString().split('T')[0],

      assets: {
        accounts: assets,
        total_assets: Number(totalAssets.toFixed(2)),
      },

      liabilities: {
        accounts: liabilities,
        total_liabilities: Number(totalLiabilities.toFixed(2)),
      },

      equity: {
        accounts: equity,
        current_year_earnings: currentYearProfit,
        total_equity: Number(finalTotalEquity.toFixed(2)),
      },

      total_liabilities_and_equity: Number(
        totalLiabilitiesAndEquity.toFixed(2),
      ),

      is_balanced: isBalanced,
    };
  }

  private isCashEquivalentAccount(acc: ChartOfAccounts): boolean {
    if (acc.account_type !== 'ASSET') return false;
    const code = String(acc.code || '').trim();
    if (/^10\d{2}/.test(code)) return true;
    return /\b(cash|bank|upi|petty)\b/i.test(acc.name || '');
  }

  private isNonCurrentAssetAccount(acc: ChartOfAccounts): boolean {
    if (acc.account_type !== 'ASSET' || this.isCashEquivalentAccount(acc)) {
      return false;
    }
    const code = String(acc.code || '').trim();
    if (/^(11|12|13|14)\d*/.test(code)) return false;
    if (/^(15|16|17|18|19)\d*/.test(code)) return true;
    return /\b(fixed|asset|equipment|furniture|machinery|computer|laptop|vehicle|property|building)\b/i.test(
      acc.name || '',
    );
  }

  // Cash Flow Statement derived from posted Cash/Bank journal movements
  async getCashFlow(startDate?: string, endDate?: string) {
    // Internal calculation only. The controller logs Cash Flow once.
    const pnl = await this.getProfitLoss(startDate, endDate);

    const allAccounts = await this.coaRepository.find({
      order: { code: 'ASC' },
    });
    const cashAccountIds = new Set(
      allAccounts
        .filter((acc) => this.isCashEquivalentAccount(acc))
        .map((acc) => acc.id),
    );
    const nonCurrentAssetIds = new Set(
      allAccounts
        .filter((acc) => this.isNonCurrentAssetAccount(acc))
        .map((acc) => acc.id),
    );
    const equityIds = new Set(
      allAccounts
        .filter((acc) => acc.account_type === ('EQUITY' as any))
        .map((acc) => acc.id),
    );

    const q = this.lineRepository
      .createQueryBuilder('line')
      .leftJoinAndSelect('line.journal_entry', 'entry')
      .where('entry.status IN (:...statuses)', {
        statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
      });

    if (startDate) {
      q.andWhere('entry.posting_date >= :startDate', { startDate });
    }

    if (endDate) {
      q.andWhere('entry.posting_date <= :endDate', { endDate });
    }

    const lines = await q.getMany();

    const byJournal = new Map<
      string,
      {
        cashDelta: number;
        contraLines: Array<{ accountId: string; amount: number }>;
      }
    >();

    for (const line of lines) {
      const entryId = line.journal_entry?.id || line.journal_entry_id;
      if (!entryId) continue;
      if (!byJournal.has(entryId)) {
        byJournal.set(entryId, { cashDelta: 0, contraLines: [] });
      }
      const group = byJournal.get(entryId)!;
      const netDebit = (Number(line.debit) || 0) - (Number(line.credit) || 0);
      if (cashAccountIds.has(line.account_id)) {
        group.cashDelta += netDebit;
      } else if (Math.abs(netDebit) > 0.0001) {
        group.contraLines.push({ accountId: line.account_id, amount: netDebit });
      }
    }

    let netOperating = 0;
    let netInvesting = 0;
    let capitalExpenditure = 0;
    let netFinancing = 0;
    let equityIntroduced = 0;

    for (const group of byJournal.values()) {
      if (Math.abs(group.cashDelta) < 0.005) {
        continue;
      }

      const hasEquity = group.contraLines.some((c) => equityIds.has(c.accountId));
      const hasInvesting = group.contraLines.some((c) =>
        nonCurrentAssetIds.has(c.accountId),
      );

      if (hasEquity && !hasInvesting) {
        netFinancing += group.cashDelta;
        if (group.cashDelta > 0) equityIntroduced += group.cashDelta;
      } else if (hasInvesting && !hasEquity) {
        netInvesting += group.cashDelta;
        if (group.cashDelta < 0) capitalExpenditure += Math.abs(group.cashDelta);
      } else {
        netOperating += group.cashDelta;
      }
    }

    const roundedOperating = Number(netOperating.toFixed(2));
    const roundedInvesting = Number(netInvesting.toFixed(2));
    const roundedFinancing = Number(netFinancing.toFixed(2));
    const netChangeInCash = Number(
      (roundedOperating + roundedInvesting + roundedFinancing).toFixed(2),
    );
    const adjustments = Number((roundedOperating - pnl.net_profit).toFixed(2));

    return {
      operating_activities: {
        net_profit: pnl.net_profit,
        adjustments,
        net_cash_from_operations: roundedOperating,
      },

      investing_activities: {
        capital_expenditure: Number(capitalExpenditure.toFixed(2)),
        net_cash_from_investing: roundedInvesting,
      },

      financing_activities: {
        equity_introduced: Number(equityIntroduced.toFixed(2)),
        net_cash_from_financing: roundedFinancing,
      },

      net_change_in_cash: netChangeInCash,
    };
  }
}
