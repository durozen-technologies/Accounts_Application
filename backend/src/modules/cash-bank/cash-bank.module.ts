import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CashBankAccount } from './entities/cash-bank-account.entity';
import { AccountTransaction } from './entities/account-transaction.entity';
import { CashBankService } from './cash-bank.service';
import { CashBankController } from './cash-bank.controller';
import { AccountingModule } from '../accounting/accounting.module';
import { CompanyModule } from '../company/company.module';
import { BankStatement } from './entities/bank-statement.entity';
import { BankStatementLine } from './entities/bank-statement-line.entity';
import { BankReconciliationService } from './bank-reconciliation.service';
import { BankReconciliationController } from './bank-reconciliation.controller';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([CashBankAccount, AccountTransaction, BankStatement, BankStatementLine]),
    AccountingModule,
    CompanyModule,
    AuditModule,
  ],
  controllers: [CashBankController, BankReconciliationController],
  providers: [CashBankService, BankReconciliationService],
  exports: [CashBankService],
})
export class CashBankModule {}
