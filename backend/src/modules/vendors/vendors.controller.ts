
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';

import { VendorsService } from './vendors.service';
import { CreateVendorDto } from './dto/create-vendor.dto';
import { UpdateVendorDto } from './dto/update-vendor.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('vendors')
export class VendorsController {
  constructor(private readonly vendorsService: VendorsService) {}

  // CREATE VENDOR
  @Post()
  async create(
    @Body() createVendorDto: CreateVendorDto,
    @CurrentUser() user: any,
  ): Promise<any> {
    if (!user?.id) {
      throw new BadRequestException('Authenticated user is required');
    }

    const data = await this.vendorsService.create(
      createVendorDto,
      user.id,
    );

    return {
      success: true,
      message: 'Vendor created successfully',
      data,
    };
  }

  // GET ALL VENDORS
  @Get()
  async findAll(): Promise<any> {
    const data = await this.vendorsService.findAll();

    return {
      success: true,
      data,
    };
  }

  // GET VENDOR SUMMARY
  // Keep this route before @Get(':id')
  @Get('summary')
  async getSummary(): Promise<any> {
    const data = await this.vendorsService.getSummary();

    return {
      success: true,
      message: 'Vendor summary retrieved successfully',
      data,
    };
  }

  // GET SINGLE VENDOR
  @Get(':id')
  async findOne(@Param('id') id: string): Promise<any> {
    const data = await this.vendorsService.findOne(id);

    return {
      success: true,
      data,
    };
  }

  // UPDATE VENDOR
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() updateVendorDto: UpdateVendorDto,
    @CurrentUser() user: any,
  ): Promise<any> {
    if (!user?.id) {
      throw new BadRequestException('Authenticated user is required');
    }

    const data = await this.vendorsService.update(
      id,
      updateVendorDto,
      user.id,
    );

    return {
      success: true,
      message: 'Vendor updated successfully',
      data,
    };
  }

  // DELETE VENDOR
  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ): Promise<any> {
    if (!user?.id) {
      throw new BadRequestException('Authenticated user is required');
    }

    const data = await this.vendorsService.remove(id, user.id);

    return {
      success: true,
      message: 'Vendor removed successfully',
      data,
    };
  }

  // VERIFY VENDOR BANK DETAILS
  @Post(':id/bank-details/verify')
  async verifyBankDetails(
    @Param('id') id: string,
    @Body() body: { approved?: boolean; notes?: string },
    @CurrentUser() user: any,
  ): Promise<any> {
    if (!user?.id) {
      throw new BadRequestException('Authenticated user is required');
    }

    const data = await this.vendorsService.verifyBankDetails(
      id,
      user.id,
      body?.approved as boolean,
      body?.notes,
    );

    return {
      success: true,
      message:
        data.bank_verification_status === 'VERIFIED'
          ? 'Vendor bank details verified successfully'
          : 'Vendor bank details rejected',
      data,
    };
  }

  // GET VENDOR LEDGER
  @Get(':id/ledger')
  async getLedger(
    @Param('id') id: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ): Promise<any> {
    const data = await this.vendorsService.getLedger(
      id,
      startDate,
      endDate,
    );

    return {
      success: true,
      message: 'Vendor ledger retrieved successfully',
      data,
    };
  }
}
