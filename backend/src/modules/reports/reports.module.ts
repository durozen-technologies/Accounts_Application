
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { Expense } from '../expenses/entities/expense.entity';
import { PayrollRun } from '../payroll/entities/payroll-run.entity';
import { SalaryPayment } from '../payroll/entities/salary-payment.entity';

import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';

import { AuditModule } from '../audit/audit.module';
import { DashboardModule } from '../dashboard/dashboard.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ChartOfAccounts,
      JournalEntryLine,
      CashBankAccount,
      FinancialYear,
      Expense,
      PayrollRun,
      SalaryPayment,
    ]),
    AuditModule,
    DashboardModule,
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
