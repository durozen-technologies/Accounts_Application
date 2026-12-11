
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Expense } from './entities/expense.entity';
import { ExpenseCategory } from './entities/expense-category.entity';
import { ExpensePayment } from './entities/expense-payment.entity';
import { FixedAsset } from './entities/fixed-asset.entity';

import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';

import { ExpensesService } from './expenses.service';
import { EmployeeReimbursementService } from './employee-reimbursement.service';
import { RecurringExpenseService } from './recurring-expense.service';
import { ExpensesController } from './expenses.controller';

import { AccountingModule } from '../accounting/accounting.module';
import { CompanyModule } from '../company/company.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AttachmentsModule } from '../attachments/attachments.module';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Expense,
      ExpenseCategory,
      ExpensePayment,
      FixedAsset,
      CashBankAccount,
    ]),
    AccountingModule,
    CompanyModule,
    AuditModule,
    NotificationsModule,
    AttachmentsModule,
  ],
  controllers: [ExpensesController],
  providers: [
    ExpensesService,
    EmployeeReimbursementService,
    RecurringExpenseService,
    ReversalPermissionGuard,
  ],
  exports: [
    ExpensesService,
    EmployeeReimbursementService,
    RecurringExpenseService,
  ],
})
export class ExpensesModule {}
