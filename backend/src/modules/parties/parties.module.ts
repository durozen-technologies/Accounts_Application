import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from '../customers/entities/customer.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { Party } from './entities/party.entity';
import { PartiesService } from './parties.service';

@Module({
  imports: [TypeOrmModule.forFeature([Party, Customer, Vendor])],
  providers: [PartiesService],
  exports: [PartiesService],
})
export class PartiesModule {}
