
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  Patch,
  Delete,
  UseGuards,
} from '@nestjs/common';
import { VendorBillsService } from './vendor-bills.service';
import { CreateVendorBillDto } from './dto/create-vendor-bill.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('vendor-bills')
export class VendorBillsController {
  constructor(private readonly vendorBillsService: VendorBillsService) {}

  @Post()
  async create(@Body() createVendorBillDto: CreateVendorBillDto, @CurrentUser() user: any) {
    const data = await this.vendorBillsService.create(createVendorBillDto, user.id, user.role);
    return {
      success: true,
      message: data.status === 'POSTED' ? 'Vendor bill posted successfully' : 'Vendor bill saved as draft',
      data,
    };
  }

  @Get()
  async findAll(@Query() query: any) {
    const data = await this.vendorBillsService.findAll(query);
    return {
      success: true,
      data,
    };
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    const data = await this.vendorBillsService.findOne(id);
    return {
      success: true,
      data,
    };
  }

  @Patch(':id')
  async updateDraft(@Param('id') id: string, @Body() dto: Partial<CreateVendorBillDto>) {
    const data = await this.vendorBillsService.updateDraft(id, dto);
    return {
      success: true,
      message: 'Draft vendor bill updated successfully',
      data,
    };
  }

  @Delete(':id')
  async deleteDraft(@Param('id') id: string) {
    const data = await this.vendorBillsService.deleteDraft(id);
    return {
      success: true,
      message: 'Draft vendor bill deleted successfully',
      data,
    };
  }

  @Post(':id/post')
  async postBill(@Param('id') id: string, @CurrentUser() user: any) {
    const data = await this.vendorBillsService.postBill(id, user.id);
    return {
      success: true,
      message: 'Vendor bill posted to accounting ledger successfully',
      data,
    };
  }

  @Post(':id/cancel')
  async cancelBill(
    @Param('id') id: string,
    @Body('reason') reason?: string,
    @CurrentUser() user?: any,
  ) {
    const data = await this.vendorBillsService.cancelBill(id, reason || '', user?.id);
    return {
      success: true,
      message: 'Vendor bill cancelled successfully',
      data,
    };
  }
}
