import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';

import { VendorDebitNotesService } from './vendor-debit-notes.service';
import { CreateVendorDebitNoteDto } from './dto/create-vendor-debit-note.dto';
import { VendorDebitNotesQueryDto } from './dto/vendor-debit-notes-query.dto';
import type { AuditActorContext } from '../audit/audit.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('vendor-debit-notes')
export class VendorDebitNotesController {
  constructor(
    private readonly vendorDebitNotesService: VendorDebitNotesService,
  ) {}

  @Post()
  async create(
    @Body() dto: CreateVendorDebitNoteDto,
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    const data = await this.vendorDebitNotesService.create(dto, user.id, user);

    return {
      success: true,
      message: 'Vendor debit note created successfully',
      data,
    };
  }

  @Get()
  async findAll(@Query() query: VendorDebitNotesQueryDto) {
    const data = await this.vendorDebitNotesService.findAll(query);

    return {
      success: true,
      data,
    };
  }

  @Get(':id')
  async findOne(@Param('id') id: string) {
    const data = await this.vendorDebitNotesService.findOne(id);

    return {
      success: true,
      data,
    };
  }

  @Post(':id/post')
  async post(
    @Param('id') id: string,
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    const data = await this.vendorDebitNotesService.post(id, user.id, user);

    return {
      success: true,
      message: 'Vendor debit note posted successfully',
      data,
    };
  }
}
