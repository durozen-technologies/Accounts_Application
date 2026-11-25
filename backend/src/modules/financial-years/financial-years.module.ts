
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { FinancialYearsController } from './financial-years.controller';
import { FinancialYearsService } from './financial-years.service';
import { FinancialYearScheduler } from './financial-year.scheduler';

import { FinancialYear } from '../company/entities/financial-year.entity';
import { User } from '../users/entities/user.entity';

import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';

import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      FinancialYear,
      User,
      ChartOfAccounts,
      JournalEntry,
      JournalEntryLine,
    ]),
    AuditModule,
  ],
  controllers: [FinancialYearsController],
  providers: [
    FinancialYearsService,
    FinancialYearScheduler,
  ],
  exports: [FinancialYearsService],
})
export class FinancialYearsModule {}
