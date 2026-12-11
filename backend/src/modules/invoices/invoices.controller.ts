
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  UseGuards,
  Res,
  Headers,
  Query,
} from '@nestjs/common';
import type { Response } from 'express';
import { InvoicesService } from './invoices.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import {
  CreateCreditNoteDto,
  CreateInvoiceDto,
  RecordInvoicePaymentDto,
  UpdateInvoiceDto,
} from './dto/invoice.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('invoices')
export class InvoicesController {
  constructor(
    private readonly invoicesService: InvoicesService,
  ) {}

  @Get()
  findAll() {
    return this.invoicesService.findAll();
  }

  @Get('customer-counts')
  getCustomerCounts() {
    return this.invoicesService.getCustomerCounts();
  }

  @Get('validate-duplicates')
  checkDuplicateNumbers(
    @Query('po_reference_number') poReferenceNumber?: string,
    @Query('invoice_number') invoiceNumber?: string,
  ) {
    return this.invoicesService.checkDuplicateNumbers(
      poReferenceNumber,
      invoiceNumber,
    );
  }

  @Post()
  createDraft(@Body() data: CreateInvoiceDto, @CurrentUser() user: any) {
    return this.invoicesService.createDraft(data, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.invoicesService.findById(id);
  }

  @Get(':id/pdf')
  async downloadPdf(@Param('id') id: string, @Res() res: Response) {
    const pdf = await this.invoicesService.generateTaxInvoicePdf(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${pdf.filename}"`,
      'Content-Length': pdf.buffer.length,
    });
    res.end(pdf.buffer);
  }

  @Put(':id')
  updateDraft(
    @Param('id') id: string,
    @Body() data: UpdateInvoiceDto,
    @CurrentUser() user: any,
  ) {
    return this.invoicesService.updateDraft(id, data, user.id);
  }

  @Delete(':id')
  deleteDraft(@Param('id') id: string, @CurrentUser() user: any) {
    return this.invoicesService.deleteDraft(id, user.id);
  }

  @Post(':id/post')
  postInvoice(@Param('id') id: string, @CurrentUser() user: any) {
    return this.invoicesService.postInvoice(id, user.id);
  }

  @Post(':id/cancel')
  async cancelInvoice(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    const invoice = await this.invoicesService.cancelInvoice(
      id,
      reason,
      user.id,
    );

    return {
      ...invoice,
      message: `Sales Invoice ${invoice.invoice_number} cancelled successfully.`,
    };
  }

  @Get(':id/payments')
  getPayments(@Param('id') id: string) {
    return this.invoicesService.getInvoicePayments(id);
  }

  @Post(':id/payments')
  recordPayment(
    @Param('id') id: string,
    @Body() data: RecordInvoicePaymentDto,
    @CurrentUser() user: any,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.invoicesService.recordPayment(
      id,
      data,
      user.id,
      idempotencyKey,
    );
  }

  @Post(':id/credit-notes')
  createCreditNote(
    @Param('id') id: string,
    @Body() data: CreateCreditNoteDto,
    @CurrentUser() user: any,
  ) {
    return this.invoicesService.createCreditNote(id, data, user.id);
  }

  @Get(':id/credit-notes')
  getCreditNotes(@Param('id') id: string) {
    return this.invoicesService.getCreditNotes(id);
  }

  @Get(':id/history')
  getHistory(@Param('id') id: string) {
    return this.invoicesService.getInvoiceHistory(id);
  }
}
