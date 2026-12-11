import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Headers,
  ParseEnumPipe,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';

import { ExpensesService } from './expenses.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EmployeeReimbursementService } from './employee-reimbursement.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

import { CreateExpenseDto } from './dto/create-expense.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import { CreateExpenseCategoryDto } from './dto/create-expense-category.dto';
import { CreateExpensePaymentDto } from './dto/create-expense-payment.dto';
import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { ExpenseVoucherType } from './entities/expense.entity';
import { ClassifyExpenseVoucherDto } from './dto/classify-expense-voucher.dto';
import { ExpenseProofFile } from './expenses.service';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';
import { RequireReversalPage } from '../auth/decorators/reversal-page.decorator';
import { ReversalPage } from '../../shared/enums/reversal-page.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('expenses')
export class ExpensesController {
  constructor(
    private readonly expensesService: ExpensesService,
    private readonly reimbursementService: EmployeeReimbursementService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @Get('fixed-assets')
  findFixedAssets() {
    return this.expensesService.findFixedAssets();
  }

  @Get('summary')
  getSummary() {
    return this.expensesService.getSummary();
  }
  @Get('fixed-assets/:assetId')
  findFixedAsset(@Param('assetId') assetId: string) {
    return this.expensesService.findFixedAssetById(assetId);
  }

  @Get('categories')
  getCategories() {
    return this.expensesService.getCategories();
  }

  @Post('categories')
  createCategory(@Body() dto: CreateExpenseCategoryDto) {
    return this.expensesService.createCategory(dto);
  }

  @Get()
  findAll() {
    return this.expensesService.findAll();
  }

  @Post()
  async create(
    @Body() dto: CreateExpenseDto,
    @CurrentUser() user: any,
  ) {
    const expense = await this.expensesService.createExpense(dto, user.id);
    if (expense.status === ExpenseStatus.POSTED) {
      await this.notificationsService.notifyOtherRoleSafely(user.id, {
        type: 'EXPENSE_POSTED',
        deduplicate: true,
        message: `Expense ${expense.expense_number || expense.id} has been posted successfully.`,
      });
    }
    return expense;
  }

  @Post(':id/payments')
  recordPayment(
    @Param('id') id: string,
    @Body() dto: CreateExpensePaymentDto,
    @CurrentUser() user: any,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.expensesService.settleCreditExpense(
      id,
      dto,
      user.id,
      idempotencyKey,
    );
  }

  @Post(':id/reimbursement-payments')
  recordReimbursementPayment(
    @Param('id') id: string,
    @Body() dto: CreateExpensePaymentDto,
    @CurrentUser() user: any,
  ) {
    return this.reimbursementService.recordPayment(id, dto, user.id);
  }

  @Post(':id/reimbursement-payments/:paymentId/reverse')
  @RequireReversalPage(ReversalPage.EXPENSES)
  @UseGuards(ReversalPermissionGuard)
  reverseReimbursementPayment(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    return this.reimbursementService.reversePayment(
      id,
      paymentId,
      reason || '',
      user.id,
    );
  }

  @Get(':id/payments')
  getPaymentHistory(@Param('id') id: string) {
    return this.expensesService.getExpensePaymentHistory(id);
  }

  @Post(':id/payments/:paymentId/reverse')
  @RequireReversalPage(ReversalPage.EXPENSES)
  @UseGuards(ReversalPermissionGuard)
  reversePayment(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    return this.expensesService.reverseExpensePayment(
      id,
      paymentId,
      reason || '',
      user.id,
    );
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateExpenseDto,
    @CurrentUser() user: any,
  ) {
    return this.expensesService.updateDraft(id, dto, user.id);
  }

  @Get(':id/classification-reference/:voucherType')
  getClassificationReference(
    @Param('id') id: string,
    @Param('voucherType', new ParseEnumPipe(ExpenseVoucherType))
    voucherType: ExpenseVoucherType,
  ) {
    return this.expensesService.getExpenseClassificationReference(
      id,
      voucherType,
    );
  }

  @Post(':id/classification')
  @UseInterceptors(
    FilesInterceptor('proofs', 10, {
      limits: { fileSize: 10 * 1024 * 1024, files: 10 },
    }),
  )
  classify(
    @Param('id') id: string,
    @Body() dto: ClassifyExpenseVoucherDto,
    @UploadedFiles() files: ExpenseProofFile[] | undefined,
    @CurrentUser() user: { id: string },
  ) {
    return this.expensesService.classifyExpense(
      id,
      dto,
      files ?? [],
      user.id,
    );
  }

  @Post(':id/post')
  async post(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ) {
    const expense = await this.expensesService.postExpense(id, user.id);
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'EXPENSE_POSTED',
      deduplicate: true,
      message: `Expense ${expense.expense_number || expense.id} has been posted successfully.`,
    });
    return expense;
  }

  @Post(':id/reverse')
  @RequireReversalPage(ReversalPage.EXPENSES)
  @UseGuards(ReversalPermissionGuard)
  async reverse(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    const expense = await this.expensesService.reverseExpense(
      id,
      reason || '',
      user.id,
    );
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'EXPENSE_REVERSED',
      deduplicate: true,
      message: `Expense ${expense.expense_number || expense.id} has been reversed.`,
    });
    return expense;
  }

  @Delete(':id')
  deleteDraft(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ) {
    return this.expensesService.deleteDraft(id, user.id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.expensesService.findById(id);
  }
}
