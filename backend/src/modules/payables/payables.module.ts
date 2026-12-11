
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { VendorPayment } from './entities/vendor-payment.entity';
import { VendorPaymentAllocation } from './entities/vendor-payment-allocation.entity';

import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';

import { PayablesService } from './payables.service';
import { PayablesController } from './payables.controller';

import { AccountingModule } from '../accounting/accounting.module';
import { CompanyModule } from '../company/company.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      VendorPayment,
      VendorPaymentAllocation,
      VendorBill,
      Vendor,
      CashBankAccount,
    ]),
    AccountingModule,
    CompanyModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [PayablesController],
  providers: [PayablesService, ReversalPermissionGuard],
  exports: [PayablesService],
})
export class PayablesModule {}
