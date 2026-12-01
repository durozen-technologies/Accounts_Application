import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Vendor } from './entities/vendor.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { VendorPayment } from '../payables/entities/vendor-payment.entity';
import { VendorDebitNote } from '../vendor-debit-notes/entities/vendor-debit-note.entity';
import { VendorsService } from './vendors.service';
import { VendorsController } from './vendors.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Vendor, VendorBill, VendorPayment, VendorDebitNote])],
  controllers: [VendorsController],
  providers: [VendorsService],
  exports: [VendorsService],
})
export class VendorsModule {}
