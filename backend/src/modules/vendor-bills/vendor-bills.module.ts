
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { VendorBill } from './entities/vendor-bill.entity';
import { VendorBillItem } from './entities/vendor-bill-item.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { VendorPayment } from '../payables/entities/vendor-payment.entity';
import { VendorPaymentAllocation } from '../payables/entities/vendor-payment-allocation.entity';

import { VendorBillsService } from './vendor-bills.service';
import { VendorBillsController } from './vendor-bills.controller';

import { AccountingModule } from '../accounting/accounting.module';
import { CompanyModule } from '../company/company.module';
import { TaxRate } from '../gst/entities/tax-rate.entity';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      VendorBill,
      VendorBillItem,
      Vendor,
      VendorPayment,
      VendorPaymentAllocation,
      TaxRate,
    ]),
    AccountingModule,
    CompanyModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [VendorBillsController],
  providers: [VendorBillsService],
  exports: [VendorBillsService],
})
export class VendorBillsModule {}
