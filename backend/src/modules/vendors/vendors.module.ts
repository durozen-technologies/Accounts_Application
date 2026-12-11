
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { VendorsService } from './vendors.service';
import { VendorsController } from './vendors.controller';

import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';

import { Vendor } from './entities/vendor.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { VendorBillItem } from '../vendor-bills/entities/vendor-bill-item.entity';

import { VendorPayment } from '../payables/entities/vendor-payment.entity';
import { VendorPaymentAllocation } from '../payables/entities/vendor-payment-allocation.entity';

import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { VendorDebitNote } from '../vendor-debit-notes/entities/vendor-debit-note.entity';
import { PartiesModule } from '../parties/parties.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Vendor,
      VendorBill,
      VendorBillItem,
      VendorPayment,
      VendorPaymentAllocation,
      JournalEntry,
      VendorDebitNote,
    ]),
    AuditModule,
    NotificationsModule,
    PartiesModule,
  ],
  controllers: [VendorsController],
  providers: [VendorsService],
  exports: [VendorsService],
})
export class VendorsModule {}
