
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  ILike,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { createHash } from 'crypto';
import { extname } from 'node:path';

import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { Attachment } from '../attachments/entities/attachment.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { Employee } from '../employees/entities/employee.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';

import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { AccountType } from '../../shared/enums/account-type.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';

import { ExpenseCategory } from './entities/expense-category.entity';
import {
  Expense,
  ExpenseVoucherType,
  RecurringFrequency,
} from './entities/expense.entity';
import { ExpensePayment } from './entities/expense-payment.entity';
import { FixedAsset } from './entities/fixed-asset.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';

import { CreateExpenseDto } from './dto/create-expense.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';
import { CreateExpenseCategoryDto } from './dto/create-expense-category.dto';
import { CreateExpensePaymentDto } from './dto/create-expense-payment.dto';
import { ClassifyExpenseVoucherDto } from './dto/classify-expense-voucher.dto';
import { generateDraftNumber } from '../../shared/utils/draft-number.util';

export interface ExpenseProofFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

@Injectable()
export class ExpensesService {
  constructor(
    @InjectRepository(Expense)
    private readonly expenseRepository: Repository<Expense>,

    @InjectRepository(ExpenseCategory)
    private readonly categoryRepository: Repository<ExpenseCategory>,

    @InjectRepository(FixedAsset)
    private readonly fixedAssetRepository: Repository<FixedAsset>,

    @InjectRepository(CashBankAccount)
    private readonly bankAccountRepository: Repository<CashBankAccount>,

    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly dataSource: DataSource,
    private readonly attachmentsService: AttachmentsService,

    // Required dependency must come before the optional AuditService.
    private readonly notificationsService: NotificationsService,

    @Optional()
    private readonly auditService?: AuditService,
  ) {}

  private round(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private normalizeIdempotencyKey(value?: string): string | null {
    const key = value?.trim();
    return key ? key : null;
  }

  private createExpensePaymentRequestHash(
    expenseId: string,
    dto: CreateExpensePaymentDto,
    userId: string,
  ): string {
    const payload = JSON.stringify({
      expense_id: expenseId,
      payment_date: dto.payment_date,
      amount: this.round(Number(dto.amount)).toFixed(2),
      payment_account_id: dto.payment_account_id,
      payment_mode: dto.payment_mode || null,
      user_id: userId,
    });

    return createHash('sha256').update(payload).digest('hex');
  }

  private getStoredExpensePaymentResponse(payment: ExpensePayment) {
    if (!payment.response_snapshot) {
      throw new ConflictException(
        'Idempotent payment exists without a response snapshot',
      );
    }

    return typeof payment.response_snapshot === 'string'
      ? JSON.parse(payment.response_snapshot)
      : payment.response_snapshot;
  }

  private isExpensePaymentIdempotencyViolation(error: any): boolean {
    return (
      error?.code === '23505' &&
      error?.constraint === 'UQ_expense_payments_idempotency_key'
    );
  }

  private dateOnly(value: Date | string): string {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
  }

  private validateActiveFinancialYearDate(
    date: Date,
    label: string,
    fy: { start_date: Date | string; end_date: Date | string; name: string },
  ) {
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid ${label}`);
    }

    const dateValue = this.dateOnly(date);
    const start = this.dateOnly(fy.start_date);
    const end = this.dateOnly(fy.end_date);

    if (dateValue < start || dateValue > end) {
      throw new BadRequestException(
        `${label} must be within active financial year ${fy.name} (${start} to ${end})`,
      );
    }
  }

  private validateExpenseDate(
    date: Date,
    fy: { start_date: Date | string; end_date: Date | string; name: string },
  ) {
    this.validateActiveFinancialYearDate(date, 'Expense date', fy);

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    if (this.dateOnly(date) > today) {
      throw new BadRequestException('Expense date cannot be in the future');
    }
  }

  /**
   * Creates a safe snapshot for the audit log.
   * Attachment paths and unnecessary private information are excluded.
   */
  private createExpenseAuditSnapshot(expense: Expense) {
    return {
      id: expense.id,
      expense_number: expense.expense_number,
      category_id: expense.category_id,
      vendor_id: expense.vendor_id,
      employee_id: expense.employee_id,
      description: expense.description,
      expense_date: expense.expense_date,
      taxable_amount: expense.taxable_amount,
      cgst_amount: expense.cgst_amount,
      sgst_amount: expense.sgst_amount,
      igst_amount: expense.igst_amount,
      total_amount: expense.total_amount,
      payment_account_id: expense.payment_account_id,
      payment_mode: expense.payment_mode,
      bill_number: expense.bill_number,
      expense_type: expense.expense_type,
      status: expense.status,
      recurring_frequency: expense.recurring_frequency,
      next_recurring_date: expense.next_recurring_date,
      recurring_end_date: expense.recurring_end_date,
      is_fixed_asset: expense.is_fixed_asset,
      fixed_asset_account_id: expense.fixed_asset_account_id,
      financial_year_id: expense.financial_year_id,
      journal_entry_id: expense.journal_entry_id,
      created_by_id: expense.created_by_id,
      voucher_type: expense.voucher_type,
      voucher_no: expense.voucher_no,
      voucher_id: expense.voucher_id,
      non_voucher_reference: expense.non_voucher_reference,
    };
  }

  private createExpensePaymentAuditSnapshot(payment: ExpensePayment) {
    return {
      id: payment.id,
      payment_number: payment.payment_number,
      expense_id: payment.expense_id,
      payment_date: payment.payment_date,
      amount: payment.amount,
      payment_account_id: payment.payment_account_id,
      payment_mode: payment.payment_mode,
      journal_entry_id: payment.journal_entry_id,
      payment_status: payment.payment_status,
      reversal_reason: payment.reversal_reason,
      reversed_at: payment.reversed_at,
      reversed_by_id: payment.reversed_by_id,
      reversal_journal_entry_id: payment.reversal_journal_entry_id,
      created_by_id: payment.created_by_id,
    };
  }

  private validateAmounts(
    taxable: number,
    cgst: number,
    sgst: number,
    igst: number,
  ): number {
    const values = [taxable, cgst, sgst, igst];

    if (values.some((value) => !Number.isFinite(value) || value < 0)) {
      throw new BadRequestException(
        'Expense amounts must be valid non-negative numbers',
      );
    }

    const total = this.round(taxable + cgst + sgst + igst);

    if (total <= 0) {
      throw new BadRequestException(
        'Expense total must be greater than zero',
      );
    }

    return total;
  }

  private async validateCategory(categoryId: string) {
    const category = await this.categoryRepository.findOne({
      where: { id: categoryId, is_active: true },
      relations: ['account'],
    });

    if (!category) {
      throw new BadRequestException('Active expense category not found');
    }

    if (!category.account_id || !category.account) {
      throw new BadRequestException(
        'Expense category has no ledger account',
      );
    }

    if (
      category.account.account_type !== AccountType.EXPENSE ||
      !category.account.is_active
    ) {
      throw new BadRequestException(
        'Expense category must have an active expense ledger account',
      );
    }

    return category;
  }

  private async validateEmployee(employeeId: string) {
    const employee = await this.dataSource
      .getRepository(Employee)
      .findOne({ where: { id: employeeId } });

    if (!employee) {
      throw new BadRequestException('Employee not found');
    }

    return employee;
  }

  private async validatePaymentAccount(
    manager: any,
    accountId: string,
    lock = true,
  ): Promise<CashBankAccount> {
    const account = await manager.findOne(CashBankAccount, {
      where: { id: accountId },
      ...(lock ? { lock: { mode: 'pessimistic_write' } } : {}),
    });

    if (!account || !account.is_active) {
      throw new BadRequestException(
        'Payment cash/bank account is inactive or missing',
      );
    }

    const ledger = account.ledger_account_id
      ? await manager.findOne(ChartOfAccounts, {
          where: { id: account.ledger_account_id },
        })
      : null;

    if (!account.ledger_account_id || !ledger?.is_active) {
      throw new BadRequestException(
        'Payment account has no active linked ledger account',
      );
    }

    account.ledger_account = ledger;

    return account;
  }

  private validateRecurringDetails(
    expenseType: ExpenseType,
    frequency?: RecurringFrequency | null,
    nextDate?: Date | null,
    endDate?: Date | null,
  ) {
    if (expenseType !== ExpenseType.RECURRING) return;

    if (!frequency || !Object.values(RecurringFrequency).includes(frequency)) {
      throw new BadRequestException('Valid recurring frequency is required');
    }

    if (!nextDate || Number.isNaN(nextDate.getTime())) {
      throw new BadRequestException('Valid next recurring date is required');
    }

    if (endDate && Number.isNaN(endDate.getTime())) {
      throw new BadRequestException('Invalid recurring end date');
    }

    if (endDate && endDate.getTime() < nextDate.getTime()) {
      throw new BadRequestException(
        'Recurring end date cannot be earlier than next recurring date',
      );
    }
  }

  /**
   * Creates one Fixed Asset Register record for a posted capital purchase.
   * Called from the same database transaction as the expense journal posting.
   */
  private async createFixedAssetForExpense(
    manager: any,
    expense: Expense,
  ): Promise<FixedAsset | null> {
    if (expense.expense_type !== ExpenseType.CAPITAL_PURCHASE) {
      return null;
    }

    if (expense.status !== ExpenseStatus.POSTED) {
      return null;
    }

    if (!expense.fixed_asset_account_id) {
      throw new BadRequestException(
        'Capital purchase is missing its fixed asset ledger account',
      );
    }

    const existing = await manager.findOne(FixedAsset, {
      where: { source_expense_id: expense.id },
    });

    if (existing) {
      return existing;
    }

    const assetCode = `FA-${expense.expense_number}`
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .slice(0, 60);

    const asset = manager.create(FixedAsset, {
      asset_code: assetCode,
      asset_name: expense.description,
      source_expense_id: expense.id,
      acquisition_date: expense.expense_date,
      cost: this.round(Number(expense.total_amount)),
      asset_account_id: expense.fixed_asset_account_id,
      status: 'ACTIVE',
    });

    return manager.save(FixedAsset, asset);
  }

  async findFixedAssets() {
    return this.fixedAssetRepository.find({
      order: { acquisition_date: 'DESC', created_at: 'DESC' },
    });
  }

  async findFixedAssetById(assetId: string) {
    const asset = await this.fixedAssetRepository.findOne({
      where: { id: assetId },
    });

    if (!asset) {
      throw new NotFoundException('Fixed asset not found');
    }

    return asset;
  }

  async getCategories() {
    return this.categoryRepository.find({
      relations: ['account'],
      order: { name: 'ASC' },
    });
  }

  async createCategory(data: CreateExpenseCategoryDto) {
    const name = data.name.trim();

    if (!name) {
      throw new BadRequestException('Category name is required');
    }

    const existing = await this.categoryRepository.findOne({
      where: { name: ILike(name) },
    });

    if (existing) {
      throw new BadRequestException('Expense category already exists');
    }

    if (data.parent_id) {
      const parent = await this.categoryRepository.findOne({
        where: { id: data.parent_id, is_active: true },
      });

      if (!parent) {
        throw new BadRequestException('Parent expense category not found');
      }
    }

    if (data.account_id) {
      const account = await this.accountingService.getAccountById(
        data.account_id,
      );

      if (
        account.account_type !== AccountType.EXPENSE ||
        !account.is_active
      ) {
        throw new BadRequestException(
          'Please select an active expense ledger account',
        );
      }
    }

    const category = this.categoryRepository.create({
      name,
      parent_id: data.parent_id || null,
      account_id: data.account_id || null,
      is_active: data.is_active ?? true,
    });

    return this.categoryRepository.save(category);
  }

  async getSummary() {
    const summary = await this.expenseRepository
      .createQueryBuilder('expense')
      .select('COUNT(*)', 'total_expenses')
      .addSelect(
        `COUNT(*) FILTER (WHERE expense.status = 'DRAFT')`,
        'draft_expenses',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE expense.status = 'POSTED')`,
        'posted_expenses',
      )
      .addSelect(
        `COUNT(*) FILTER (WHERE expense.status = 'REVERSED')`,
        'reversed_expenses',
      )
      .addSelect(
        `COALESCE(SUM(expense.total_amount), 0)`,
        'total_amount',
      )
      .getRawOne();

    return {
      total_expenses: Number(summary?.total_expenses || 0),
      draft_expenses: Number(summary?.draft_expenses || 0),
      posted_expenses: Number(summary?.posted_expenses || 0),
      reversed_expenses: Number(summary?.reversed_expenses || 0),
      total_amount: this.round(Number(summary?.total_amount || 0)),
    };
  }

  async findAll() {
    return this.expenseRepository.find({
      relations: [
        'category',
        'vendor',
        'employee',
        'payment_account',
      ],
      order: { expense_date: 'DESC' },
    });
  }

  async findById(id: string) {
    const expense = await this.expenseRepository.findOne({
      where: { id },
      relations: [
        'category',
        'category.account',
        'vendor',
        'employee',
        'payment_account',
        'journal_entry',
      ],
    });

    if (!expense) {
      throw new NotFoundException('Expense not found');
    }

    return expense;
  }

  private async nextExpenseClassificationReference(
    manager: EntityManager,
    expense: Expense,
    voucherType: ExpenseVoucherType,
    acquireLock: boolean,
  ): Promise<string> {
    if (acquireLock) {
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtext($1))',
        [`expense_classification_sequence:${expense.financial_year_id}:${voucherType}`],
      );
    }

    const financialYear = await manager.findOne(FinancialYear, {
      where: { id: expense.financial_year_id },
    });
    if (!financialYear) {
      throw new BadRequestException(
        'Expense financial year could not be found',
      );
    }

    const column =
      voucherType === ExpenseVoucherType.VOUCHER
        ? 'voucher_no'
        : 'non_voucher_reference';
    const sequenceRows: { sequence: number | string | null }[] =
      await manager.query(
        `SELECT COALESCE(MAX(CAST(SUBSTRING(${column} FROM '[0-9]+$') AS INTEGER)), 0) AS sequence
         FROM expenses
         WHERE financial_year_id = $1
           AND voucher_type = $2
           AND ${column} ~ '[0-9]+$'`,
        [expense.financial_year_id, voucherType],
      );
    const sequence = Number(sequenceRows[0]?.sequence || 0) + 1;
    const prefix =
      voucherType === ExpenseVoucherType.VOUCHER
        ? `VCH-${financialYear.name}`
        : `REF-${financialYear.name}`;

    return `${prefix}-${String(sequence).padStart(4, '0')}`;
  }

  async getExpenseClassificationReference(
    id: string,
    voucherType: ExpenseVoucherType,
  ): Promise<{ reference: string }> {
    if (!Object.values(ExpenseVoucherType).includes(voucherType)) {
      throw new BadRequestException('Unsupported expense voucher type');
    }

    return this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, { where: { id } });
      if (!expense) {
        throw new NotFoundException('Expense not found');
      }
      if (expense.voucher_type) {
        throw new BadRequestException('Expense is already classified');
      }

      return {
        reference: await this.nextExpenseClassificationReference(
          manager,
          expense,
          voucherType,
          false,
        ),
      };
    });
  }

  private validateExpenseProofFile(file: ExpenseProofFile): void {
    const extension = extname(file.originalname).toLowerCase();
    const buffer = file.buffer;
    const isPdf =
      extension === '.pdf' &&
      file.mimetype === 'application/pdf' &&
      buffer.subarray(0, 5).toString() === '%PDF-';
    const isJpeg =
      (extension === '.jpg' || extension === '.jpeg') &&
      file.mimetype === 'image/jpeg' &&
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;
    const isPng =
      extension === '.png' &&
      file.mimetype === 'image/png' &&
      buffer.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );

    if (
      !file.originalname.trim() ||
      file.size <= 0 ||
      file.size > 10 * 1024 * 1024 ||
      file.buffer.length !== file.size ||
      !(isPdf || isJpeg || isPng)
    ) {
      throw new BadRequestException(
        'Voucher proofs must be PDF, JPG, JPEG or PNG files no larger than 10 MB.',
      );
    }
  }

  private isVoucherIdUniqueViolation(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false;
    const driverError = error.driverError as {
      code?: string;
      constraint?: string;
    };
    return (
      driverError.code === '23505' &&
      driverError.constraint === 'UQ_expenses_voucher_id_normalized'
    );
  }

  async classifyExpense(
    id: string,
    dto: ClassifyExpenseVoucherDto,
    files: ExpenseProofFile[] = [],
    userId: string,
  ): Promise<Expense> {
    if (!Object.values(ExpenseVoucherType).includes(dto.voucher_type)) {
      throw new BadRequestException('Unsupported expense voucher type');
    }
    if (
      dto.voucher_id !== undefined &&
      typeof dto.voucher_id !== 'string'
    ) {
      throw new BadRequestException('Voucher ID must be a string');
    }

    const initialExpense = await this.findById(id);
    if (initialExpense.voucher_type) {
      throw new ConflictException('Expense is already classified');
    }

    const proofFiles = files ?? [];
    if (dto.voucher_type === ExpenseVoucherType.VOUCHER) {
      if (!dto.voucher_id?.trim()) {
        throw new BadRequestException('Voucher ID is required');
      }
      if (proofFiles.length === 0) {
        throw new BadRequestException(
          'At least one voucher proof file is required',
        );
      }
      if (proofFiles.length > 10) {
        throw new BadRequestException(
          'A maximum of 10 voucher proof files can be uploaded',
        );
      }
      proofFiles.forEach((file) => this.validateExpenseProofFile(file));
    } else if (dto.voucher_id?.trim() || proofFiles.length > 0) {
      throw new BadRequestException(
        'Voucher ID and proof files are only allowed for Voucher expenses',
      );
    }

    const uploadedAttachments: Attachment[] = [];
    let result: {
      expense: Expense;
      oldValues: Record<string, unknown>;
    };

    try {
      result = await this.dataSource.transaction(async (manager) => {
        const expense = await manager.findOne(Expense, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!expense) {
          throw new NotFoundException('Expense not found');
        }
        if (expense.voucher_type) {
          throw new ConflictException('Expense is already classified');
        }

        const oldValues = {
          voucher_type: expense.voucher_type,
          voucher_no: expense.voucher_no,
          voucher_id: expense.voucher_id,
          non_voucher_reference: expense.non_voucher_reference,
          expense_date: this.dateOnly(expense.expense_date),
          description: expense.description,
        };
        const requestedDescription = dto.description?.trim();
        if (dto.description !== undefined && !requestedDescription) {
          throw new BadRequestException('Expense description is required');
        }
        const descriptionChanged =
          requestedDescription !== undefined &&
          requestedDescription !== expense.description;
        const requestedDate = dto.expense_date
          ? new Date(dto.expense_date)
          : null;
        if (requestedDate && Number.isNaN(requestedDate.getTime())) {
          throw new BadRequestException('Invalid expense date');
        }
        const dateChanged =
          requestedDate !== null &&
          this.dateOnly(requestedDate) !== this.dateOnly(expense.expense_date);

        if (
          (descriptionChanged || dateChanged) &&
          expense.status !== ExpenseStatus.DRAFT
        ) {
          throw new BadRequestException(
            'Only draft expenses can have their date or description changed',
          );
        }

        if (dateChanged && requestedDate) {
          const financialYear =
            await this.companyService.getActiveFinancialYear();
          if (!financialYear) {
            throw new BadRequestException('No active financial year found');
          }
          this.validateExpenseDate(requestedDate, financialYear);
          expense.expense_date = requestedDate;
        }

        if (descriptionChanged && requestedDescription) {
          expense.description = requestedDescription;
        }

        const voucherId = dto.voucher_id?.trim() || null;
        if (voucherId) {
          const duplicateVoucherId = await manager
            .createQueryBuilder(Expense, 'expense')
            .where('LOWER(expense.voucher_id) = LOWER(:voucherId)', {
              voucherId,
            })
            .andWhere('expense.id <> :expenseId', { expenseId: id })
            .getOne();
          if (duplicateVoucherId) {
            throw new ConflictException('Voucher ID already exists');
          }
        }

        const reference = await this.nextExpenseClassificationReference(
          manager,
          expense,
          dto.voucher_type,
          true,
        );
        for (const file of proofFiles) {
          uploadedAttachments.push(
            await this.attachmentsService.upload(
              'expense-voucher',
              id,
              file,
              userId,
            ),
          );
        }

        expense.voucher_type = dto.voucher_type;
        expense.voucher_no =
          dto.voucher_type === ExpenseVoucherType.VOUCHER
            ? reference
            : null;
        expense.voucher_id =
          dto.voucher_type === ExpenseVoucherType.VOUCHER
            ? voucherId
            : null;
        expense.non_voucher_reference =
          dto.voucher_type === ExpenseVoucherType.NON_VOUCHER
            ? reference
            : null;

        return {
          expense: await manager.save(Expense, expense),
          oldValues,
        };
      });
    } catch (error: unknown) {
      await Promise.all(
        uploadedAttachments.map((attachment) =>
          this.attachmentsService.remove(attachment.id, userId),
        ),
      );
      if (this.isVoucherIdUniqueViolation(error)) {
        throw new ConflictException('Voucher ID already exists');
      }
      throw error;
    }

    if (this.auditService) {
      await this.auditService.log({
        user_id: userId,
        action: 'CLASSIFY_EXPENSE_VOUCHER',
        entity_type: 'EXPENSE',
        entity_id: result.expense.id,
        old_values: result.oldValues,
        new_values: {
          voucher_type: result.expense.voucher_type,
          voucher_no: result.expense.voucher_no,
          voucher_id: result.expense.voucher_id,
          non_voucher_reference: result.expense.non_voucher_reference,
          expense_date: this.dateOnly(result.expense.expense_date),
          description: result.expense.description,
          attachment_ids: uploadedAttachments.map(
            (attachment) => attachment.id,
          ),
        },
      });
    }

    return result.expense;
  }

  // ---------------------------------------------------------
  // CREATE EXPENSE + AUDIT + NOTIFICATION
  // ---------------------------------------------------------

  async createExpense(dto: CreateExpenseDto, userId: string) {
    const fy = await this.companyService.getActiveFinancialYear();

    if (!fy) {
      throw new BadRequestException('No active financial year found');
    }

    const category = await this.validateCategory(dto.category_id);
    const taxable = this.round(Number(dto.taxable_amount));
    const cgst = this.round(Number(dto.cgst_amount ?? 0));
    const sgst = this.round(Number(dto.sgst_amount ?? 0));
    const igst = this.round(Number(dto.igst_amount ?? 0));
    const total = this.validateAmounts(taxable, cgst, sgst, igst);

    const expenseType = dto.expense_type ?? ExpenseType.CASH_BANK;
    const status = dto.status ?? ExpenseStatus.POSTED;

    if (!Object.values(ExpenseType).includes(expenseType)) {
      throw new BadRequestException('Unsupported expense type');
    }

    if (
      status !== ExpenseStatus.DRAFT &&
      status !== ExpenseStatus.POSTED
    ) {
      throw new BadRequestException(
        'New expenses can only be created as DRAFT or POSTED',
      );
    }

    if (
      expenseType === ExpenseType.RECURRING &&
      status === ExpenseStatus.POSTED
    ) {
      throw new BadRequestException(
        'Recurring expenses must be saved as drafts',
      );
    }

    if (
      expenseType === ExpenseType.CAPITAL_PURCHASE &&
      !dto.fixed_asset_account_id
    ) {
      throw new BadRequestException(
        'Select an active ASSET ledger account for this capital purchase',
      );
    }

    if (
      expenseType === ExpenseType.CAPITAL_PURCHASE &&
      status === ExpenseStatus.POSTED &&
      !dto.payment_account_id &&
      !dto.vendor_id
    ) {
      throw new BadRequestException(
        'Select a payment account or vendor for a capital purchase',
      );
    }

    if (
      expenseType === ExpenseType.CASH_BANK &&
      !dto.payment_account_id
    ) {
      throw new BadRequestException(
        'Cash/bank expense requires a payment account',
      );
    }

    if (
      expenseType === ExpenseType.REIMBURSEMENT &&
      !dto.employee_id
    ) {
      throw new BadRequestException(
        'Employee is required for reimbursement expenses',
      );
    }

    if (dto.employee_id) {
      await this.validateEmployee(dto.employee_id);
    }

    const nextRecurringDate = dto.next_recurring_date
      ? new Date(dto.next_recurring_date)
      : null;

    const recurringEndDate = dto.recurring_end_date
      ? new Date(dto.recurring_end_date)
      : null;

    this.validateRecurringDetails(
      expenseType,
      dto.recurring_frequency ?? null,
      nextRecurringDate,
      recurringEndDate,
    );

    if (!dto.description?.trim()) {
      throw new BadRequestException('Expense description is required');
    }

    const expenseDate = dto.expense_date
      ? new Date(dto.expense_date)
      : new Date();

    if (Number.isNaN(expenseDate.getTime())) {
      throw new BadRequestException('Invalid expense date');
    }
    this.validateExpenseDate(expenseDate, fy);

    const savedExpense = await this.dataSource.transaction(async (manager) => {
      const supplierBillNumber = dto.bill_number?.trim();

      if (dto.vendor_id && supplierBillNumber) {
        const vendor = await manager.findOne(Vendor, {
          where: { id: dto.vendor_id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!vendor) {
          throw new BadRequestException('Vendor not found');
        }

        const duplicateExpense = await manager
          .createQueryBuilder(Expense, 'expense')
          .where('expense.vendor_id = :vendorId', {
            vendorId: dto.vendor_id,
          })
          .andWhere(
            'UPPER(TRIM(expense.bill_number)) = UPPER(:billNumber)',
            { billNumber: supplierBillNumber },
          )
          .getOne();

        if (duplicateExpense) {
          throw new BadRequestException(
            `Supplier invoice number already exists in expense ${duplicateExpense.expense_number}`,
          );
        }

        const duplicateVendorBill = await manager
          .createQueryBuilder(VendorBill, 'bill')
          .where('bill.vendor_id = :vendorId', {
            vendorId: dto.vendor_id,
          })
          .andWhere(
            'bill.vendor_bill_number IS NOT NULL AND UPPER(TRIM(bill.vendor_bill_number)) = UPPER(:billNumber)',
            { billNumber: supplierBillNumber },
          )
          .getOne();

        if (duplicateVendorBill) {
          throw new BadRequestException(
            `Supplier invoice number already exists in vendor bill ${duplicateVendorBill.bill_number}`,
          );
        }
      }

      let fixedAssetAccount: ChartOfAccounts | null = null;

      if (expenseType === ExpenseType.CAPITAL_PURCHASE) {
        fixedAssetAccount = await manager.findOne(ChartOfAccounts, {
          where: {
            id: dto.fixed_asset_account_id,
            account_type: AccountType.ASSET,
            is_active: true,
          },
        });

        if (!fixedAssetAccount) {
          throw new BadRequestException(
            'Selected fixed asset ledger must be an active ASSET account',
          );
        }
      }

      let paymentAccount: CashBankAccount | null = null;

      if (dto.payment_account_id) {
        const lockedAccount = await manager.findOne(CashBankAccount, {
          where: { id: dto.payment_account_id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!lockedAccount) {
          throw new BadRequestException(
            'Payment cash/bank account not found',
          );
        }

        paymentAccount = await this.validatePaymentAccount(
          manager,
          lockedAccount.id,
        );
      }

      await manager.query(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [`accounts_software_expense_sequence:${fy.id}`],
      );

      const sequenceResult = await manager
        .getRepository(Expense)
        .createQueryBuilder('expense')
        .select(
          `COALESCE(MAX(CAST(SUBSTRING(expense.expense_number FROM '[0-9]+$') AS INTEGER)), 0)`,
          'sequence',
        )
        .where('expense.financial_year_id = :fyId', { fyId: fy.id })
        .andWhere(`expense.expense_number ~ '[0-9]+$'`)
        .getRawOne();

      const sequence = Number(sequenceResult?.sequence || 0) + 1;
      const expenseNumber =
        `EXP/${fy.name}/${String(sequence).padStart(4, '0')}`;
      const draftNumber =
        status === ExpenseStatus.DRAFT
          ? await generateDraftNumber(manager)
          : null;

      const expense = manager.create(Expense, {
        expense_number: expenseNumber,
        draft_number: draftNumber,
        category_id: category.id,
        vendor_id: dto.vendor_id || null,
        employee_id: dto.employee_id || null,
        description: dto.description.trim(),
        expense_date: expenseDate,
        taxable_amount: taxable,
        cgst_amount: cgst,
        sgst_amount: sgst,
        igst_amount: igst,
        total_amount: total,
        payment_account_id: paymentAccount?.id || null,
        payment_mode: dto.payment_mode || null,
        bill_number: dto.bill_number?.trim() || null,
        attachment_path: dto.attachment_path?.trim() || null,
        remarks: dto.remarks?.trim() || null,
        expense_type: expenseType,
        status,
        recurring_frequency: dto.recurring_frequency || null,
        next_recurring_date: nextRecurringDate,
        recurring_end_date: recurringEndDate,
        is_fixed_asset:
          expenseType === ExpenseType.CAPITAL_PURCHASE ||
          dto.is_fixed_asset === true,
        fixed_asset_account_id: fixedAssetAccount?.id || null,
        financial_year_id: fy.id,
        created_by_id: userId,
      });

      const saved = await manager.save(Expense, expense);

      if (status === ExpenseStatus.POSTED) {
        const lines: any[] = [
          {
            account_id:
              expenseType === ExpenseType.CAPITAL_PURCHASE
                ? fixedAssetAccount!.id
                : category.account_id,
            debit: taxable,
            credit: 0,
            description: saved.description,
          },
        ];

        await this.addTaxJournalLines(lines, cgst, sgst, igst, manager);
        await this.addExpenseCreditLine(
          lines,
          expenseType,
          paymentAccount,
          total,
          manager,
        );

        const journal = await this.accountingService.postJournalEntry(
          {
            narration: `Expense ${expenseNumber}: ${saved.description}`,
            posting_date: saved.expense_date,
            source_type: JournalSourceType.EXPENSE,
            source_id: saved.id,
            financial_year_id: fy.id,
            created_by_id: userId,
            idempotency_key: `expense:${saved.id}`,
            lines,
          },
          manager,
        );

        saved.journal_entry_id = journal.id;

        if (
          (expenseType === ExpenseType.CASH_BANK ||
            expenseType === ExpenseType.CAPITAL_PURCHASE) &&
          paymentAccount
        ) {
          paymentAccount.current_balance = this.round(
            Number(paymentAccount.current_balance) - total,
          );
          await manager.save(CashBankAccount, paymentAccount);
        }

        await manager.save(Expense, saved);

        // Capital purchase enters Fixed Asset Register only after posting.
        await this.createFixedAssetForExpense(manager, saved);
      }

      return saved;
    });

    if (this.auditService) {
      await this.auditService.log({
        user_id: userId,
        action: 'CREATE_EXPENSE',
        entity_type: 'EXPENSE',
        entity_id: savedExpense.id,
        new_values: this.createExpenseAuditSnapshot(savedExpense),
      });
    }

    // Notify only when the expense was created as POSTED.
    // Draft creation does not generate a notification.
    if (savedExpense.status === ExpenseStatus.POSTED) {
      await this.notificationsService.notifyOtherRoleSafely(userId, {
        title: 'Expense Posted',
        message: `Expense ${savedExpense.expense_number} has been posted successfully.`,
        type: 'EXPENSE_POSTED',
        module: 'expenses',
        related_record_id: savedExpense.id,
        event_key: `expense:${savedExpense.id}:posted`,
      });
    }

    return savedExpense;
  }

  private async addTaxJournalLines(
    lines: any[],
    cgst: number,
    sgst: number,
    igst: number,
    manager: any,
  ) {
    const accountRepository = manager.getRepository(ChartOfAccounts);
    const inputCgst = await accountRepository.findOne({ where: { code: '1200' } });
    const inputSgst = await accountRepository.findOne({ where: { code: '1201' } });
    const inputIgst = await accountRepository.findOne({ where: { code: '1202' } });

    if (cgst > 0) {
      if (!inputCgst || !inputCgst.is_active) {
        throw new BadRequestException(
          'Input CGST account is not configured',
        );
      }
      lines.push({
        account_id: inputCgst.id,
        debit: cgst,
        credit: 0,
      });
    }

    if (sgst > 0) {
      if (!inputSgst || !inputSgst.is_active) {
        throw new BadRequestException(
          'Input SGST account is not configured',
        );
      }
      lines.push({
        account_id: inputSgst.id,
        debit: sgst,
        credit: 0,
      });
    }

    if (igst > 0) {
      if (!inputIgst || !inputIgst.is_active) {
        throw new BadRequestException(
          'Input IGST account is not configured',
        );
      }
      lines.push({
        account_id: inputIgst.id,
        debit: igst,
        credit: 0,
      });
    }
  }

  private async addExpenseCreditLine(
    lines: any[],
    expenseType: ExpenseType,
    paymentAccount: CashBankAccount | null,
    total: number,
    manager: any,
  ) {
    if (
      expenseType === ExpenseType.CASH_BANK ||
      (expenseType === ExpenseType.CAPITAL_PURCHASE && paymentAccount)
    ) {
      if (!paymentAccount) {
        throw new BadRequestException('Payment account is required');
      }

      if (!paymentAccount.ledger_account_id) {
        throw new BadRequestException(
          'Payment account has no linked ledger account',
        );
      }

      lines.push({
        account_id: paymentAccount.ledger_account_id,
        debit: 0,
        credit: total,
      });
      return;
    }

    if (
      expenseType === ExpenseType.CREDIT ||
      (expenseType === ExpenseType.CAPITAL_PURCHASE && !paymentAccount)
    ) {
      const ap = await manager
        .getRepository(ChartOfAccounts)
        .findOne({ where: { code: '2000' } });

      if (!ap || !ap.is_active) {
        throw new BadRequestException(
          'Accounts Payable account is not configured',
        );
      }

      lines.push({
        account_id: ap.id,
        debit: 0,
        credit: total,
      });
      return;
    }

    if (expenseType === ExpenseType.REIMBURSEMENT) {
      const liability = await manager
        .getRepository(ChartOfAccounts)
        .findOne({ where: { code: '2200' } });

      if (!liability || !liability.is_active) {
        throw new BadRequestException(
          'Employee reimbursement liability account is not configured',
        );
      }

      lines.push({
        account_id: liability.id,
        debit: 0,
        credit: total,
      });
      return;
    }

    throw new BadRequestException(
      'Unsupported expense type for posting',
    );
  }

  async updateDraft(id: string, dto: UpdateExpenseDto, userId?: string) {
    const result = await this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!expense) {
        throw new NotFoundException('Expense not found');
      }

      if (expense.status !== ExpenseStatus.DRAFT) {
        throw new BadRequestException(
          'Only draft expenses can be updated',
        );
      }

      const oldValues = this.createExpenseAuditSnapshot(expense);

      if (dto.category_id !== undefined) {
        const category = await this.validateCategory(dto.category_id);
        expense.category_id = category.id;
      }

      if (dto.description !== undefined) {
        if (!dto.description.trim()) {
          throw new BadRequestException(
            'Expense description is required',
          );
        }
        expense.description = dto.description.trim();
      }

      if (dto.expense_date !== undefined) {
        const date = new Date(dto.expense_date);
        if (Number.isNaN(date.getTime())) {
          throw new BadRequestException('Invalid expense date');
        }
        const fy = await this.companyService.getActiveFinancialYear();
        if (!fy) {
          throw new BadRequestException('No active financial year found');
        }
        this.validateExpenseDate(date, fy);
        expense.expense_date = date;
      }

      if (dto.taxable_amount !== undefined) {
        expense.taxable_amount = this.round(Number(dto.taxable_amount));
      }
      if (dto.cgst_amount !== undefined) {
        expense.cgst_amount = this.round(Number(dto.cgst_amount));
      }
      if (dto.sgst_amount !== undefined) {
        expense.sgst_amount = this.round(Number(dto.sgst_amount));
      }
      if (dto.igst_amount !== undefined) {
        expense.igst_amount = this.round(Number(dto.igst_amount));
      }

      if (dto.vendor_id !== undefined) {
        expense.vendor_id = dto.vendor_id || null;
      }
      if (dto.employee_id !== undefined) {
        expense.employee_id = dto.employee_id || null;
      }
      if (expense.employee_id) {
        await this.validateEmployee(expense.employee_id);
      }

      if (dto.payment_account_id !== undefined) {
        if (dto.payment_account_id) {
          const account = await this.validatePaymentAccount(
            manager,
            dto.payment_account_id,
            false,
          );
          expense.payment_account_id = account.id;
        } else {
          expense.payment_account_id = null;
        }
      }

      if (dto.payment_mode !== undefined) {
        expense.payment_mode = dto.payment_mode;
      }
      if (dto.bill_number !== undefined) {
        expense.bill_number = dto.bill_number.trim() || null;
      }
      if (dto.attachment_path !== undefined) {
        expense.attachment_path = dto.attachment_path.trim() || null;
      }
      if (dto.remarks !== undefined) {
        expense.remarks = dto.remarks.trim() || null;
      }
      if (dto.expense_type !== undefined) {
        expense.expense_type = dto.expense_type;
      }
      if (dto.recurring_frequency !== undefined) {
        expense.recurring_frequency = dto.recurring_frequency;
      }

      if (dto.next_recurring_date !== undefined) {
        if (dto.next_recurring_date === null) {
          expense.next_recurring_date = null;
        } else {
          const date = new Date(dto.next_recurring_date);
          if (Number.isNaN(date.getTime())) {
            throw new BadRequestException(
              'Invalid next recurring date',
            );
          }
          expense.next_recurring_date = date;
        }
      }

      if (dto.recurring_end_date !== undefined) {
        if (dto.recurring_end_date === null) {
          expense.recurring_end_date = null;
        } else {
          const date = new Date(dto.recurring_end_date);
          if (Number.isNaN(date.getTime())) {
            throw new BadRequestException(
              'Invalid recurring end date',
            );
          }
          expense.recurring_end_date = date;
        }
      }

      if (dto.is_fixed_asset !== undefined) {
        expense.is_fixed_asset = dto.is_fixed_asset;
      }
      if (dto.fixed_asset_account_id !== undefined) {
        expense.fixed_asset_account_id =
          dto.fixed_asset_account_id || null;
      }

      if (
        expense.expense_type === ExpenseType.CASH_BANK &&
        !expense.payment_account_id
      ) {
        throw new BadRequestException(
          'Cash/bank expense requires a payment account',
        );
      }

      if (
        expense.expense_type === ExpenseType.REIMBURSEMENT &&
        !expense.employee_id
      ) {
        throw new BadRequestException(
          'Employee is required for reimbursement expenses',
        );
      }

      if (expense.expense_type === ExpenseType.CAPITAL_PURCHASE) {
        expense.is_fixed_asset = true;

        if (!expense.fixed_asset_account_id) {
          throw new BadRequestException(
            'Select an active ASSET ledger account for this capital purchase',
          );
        }

        const assetAccount = await manager.findOne(ChartOfAccounts, {
          where: {
            id: expense.fixed_asset_account_id,
            account_type: AccountType.ASSET,
            is_active: true,
          },
        });

        if (!assetAccount) {
          throw new BadRequestException(
            'Selected fixed asset ledger must be an active ASSET account',
          );
        }
      } else {
        expense.fixed_asset_account_id = null;
      }

      this.validateRecurringDetails(
        expense.expense_type,
        expense.recurring_frequency,
        expense.next_recurring_date,
        expense.recurring_end_date,
      );

      if (expense.expense_type === ExpenseType.RECURRING) {
        expense.status = ExpenseStatus.DRAFT;
      }

      const supplierBillNumber = expense.bill_number?.trim();

      if (expense.vendor_id && supplierBillNumber) {
        const vendor = await manager.findOne(Vendor, {
          where: { id: expense.vendor_id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!vendor) {
          throw new BadRequestException('Vendor not found');
        }

        const duplicateExpense = await manager
          .createQueryBuilder(Expense, 'expense')
          .where('expense.vendor_id = :vendorId', {
            vendorId: expense.vendor_id,
          })
          .andWhere('expense.id <> :expenseId', {
            expenseId: expense.id,
          })
          .andWhere(
            'UPPER(TRIM(expense.bill_number)) = UPPER(:billNumber)',
            { billNumber: supplierBillNumber },
          )
          .getOne();

        if (duplicateExpense) {
          throw new BadRequestException(
            `Supplier invoice number already exists in expense ${duplicateExpense.expense_number}`,
          );
        }

        const duplicateVendorBill = await manager
          .createQueryBuilder(VendorBill, 'bill')
          .where('bill.vendor_id = :vendorId', {
            vendorId: expense.vendor_id,
          })
          .andWhere(
            'bill.vendor_bill_number IS NOT NULL AND UPPER(TRIM(bill.vendor_bill_number)) = UPPER(:billNumber)',
            { billNumber: supplierBillNumber },
          )
          .getOne();

        if (duplicateVendorBill) {
          throw new BadRequestException(
            `Supplier invoice number already exists in vendor bill ${duplicateVendorBill.bill_number}`,
          );
        }
      }

      expense.total_amount = this.validateAmounts(
        Number(expense.taxable_amount),
        Number(expense.cgst_amount),
        Number(expense.sgst_amount),
        Number(expense.igst_amount),
      );

      const saved = await manager.save(Expense, expense);

      return {
        saved,
        oldValues,
      };
    });

    if (this.auditService) {
      await this.auditService.log({
        user_id: userId ?? null,
        action: 'UPDATE_EXPENSE',
        entity_type: 'EXPENSE',
        entity_id: result.saved.id,
        old_values: result.oldValues,
        new_values: this.createExpenseAuditSnapshot(result.saved),
      });
    }

    return result.saved;
  }

  async postExpense(id: string, userId: string) {
    const oldExpense = await this.expenseRepository.findOne({
      where: { id },
    });

    if (!oldExpense) {
      throw new NotFoundException('Expense not found');
    }

    const oldValues = this.createExpenseAuditSnapshot(oldExpense);

    const postedExpense = await this.createPostedExisting(id, userId);

    if (this.auditService) {
      await this.auditService.log({
        user_id: userId,
        action: 'POST_EXPENSE',
        entity_type: 'EXPENSE',
        entity_id: postedExpense.id,
        old_values: oldValues,
        new_values: this.createExpenseAuditSnapshot(postedExpense),
      });
    }

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Expense Posted',
      message: `Expense ${postedExpense.expense_number} has been posted successfully.`,
      type: 'EXPENSE_POSTED',
      module: 'expenses',
      related_record_id: postedExpense.id,
      event_key: `expense:${postedExpense.id}:posted`,
    });

    return postedExpense;
  }

  private async createPostedExisting(id: string, userId: string) {
    return this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!expense) {
        throw new NotFoundException('Expense not found');
      }

      if (expense.status !== ExpenseStatus.DRAFT) {
        throw new BadRequestException(
          'Only draft expenses can be posted',
        );
      }

      if (expense.expense_type === ExpenseType.RECURRING) {
        throw new BadRequestException(
          'Recurring expenses cannot be posted directly',
        );
      }

      if (
        expense.expense_type === ExpenseType.CAPITAL_PURCHASE &&
        !expense.payment_account_id &&
        !expense.vendor_id
      ) {
        throw new BadRequestException(
          'Select a payment account or vendor before posting this capital purchase',
        );
      }

      if (expense.expense_type === ExpenseType.REIMBURSEMENT) {
        if (!expense.employee_id) {
          throw new BadRequestException(
            'Employee is required for reimbursement expenses',
          );
        }
        await this.validateEmployee(expense.employee_id);
      }

      const category = await manager.findOne(ExpenseCategory, {
        where: { id: expense.category_id, is_active: true },
      });

      if (!category?.account_id) {
        throw new BadRequestException(
          'Expense category ledger account is required',
        );
      }

      let debitAccountId = category.account_id;

      if (expense.expense_type === ExpenseType.CAPITAL_PURCHASE) {
        if (!expense.fixed_asset_account_id) {
          throw new BadRequestException(
            'Select an active ASSET ledger account for this capital purchase',
          );
        }

        const assetAccount = await manager.findOne(ChartOfAccounts, {
          where: {
            id: expense.fixed_asset_account_id,
            account_type: AccountType.ASSET,
            is_active: true,
          },
        });

        if (!assetAccount) {
          throw new BadRequestException(
            'Selected fixed asset ledger must be an active ASSET account',
          );
        }

        debitAccountId = assetAccount.id;
      } else {
        const categoryAccount =
          await manager.findOne(ChartOfAccounts, {
            where: { id: category.account_id },
          });

        if (
          !categoryAccount ||
          categoryAccount.account_type !== AccountType.EXPENSE ||
          !categoryAccount.is_active
        ) {
          throw new BadRequestException(
            'Expense category must have an active expense ledger account',
          );
        }
      }

      const total = this.validateAmounts(
        Number(expense.taxable_amount),
        Number(expense.cgst_amount),
        Number(expense.sgst_amount),
        Number(expense.igst_amount),
      );

      let paymentAccount: CashBankAccount | null = null;

      if (
        expense.expense_type === ExpenseType.CASH_BANK ||
        (expense.expense_type === ExpenseType.CAPITAL_PURCHASE &&
          expense.payment_account_id)
      ) {
        if (!expense.payment_account_id) {
          throw new BadRequestException(
            'Cash/bank expense requires a payment account',
          );
        }

        paymentAccount = await this.validatePaymentAccount(
          manager,
          expense.payment_account_id,
        );
      }

      const lines: any[] = [
        {
          account_id: debitAccountId,
          debit: Number(expense.taxable_amount),
          credit: 0,
          description: expense.description,
        },
      ];

      await this.addTaxJournalLines(
        lines,
        Number(expense.cgst_amount),
        Number(expense.sgst_amount),
        Number(expense.igst_amount),
        manager,
      );

      await this.addExpenseCreditLine(
        lines,
        expense.expense_type,
        paymentAccount,
        total,
        manager,
      );

      const journal = await this.accountingService.postJournalEntry(
        {
          narration:
            `Expense ${expense.expense_number}: ${expense.description}`,
          posting_date: expense.expense_date,
          source_type: JournalSourceType.EXPENSE,
          source_id: expense.id,
          financial_year_id: expense.financial_year_id,
          created_by_id: userId,
          idempotency_key: `expense:${expense.id}`,
          lines,
        },
        manager,
      );

      expense.status = ExpenseStatus.POSTED;
      expense.journal_entry_id = journal.id;
      expense.total_amount = total;

      await manager.save(Expense, expense);

      if (paymentAccount) {
        paymentAccount.current_balance = this.round(
          Number(paymentAccount.current_balance) - total,
        );
        await manager.save(CashBankAccount, paymentAccount);
      }

      // Draft capital purchase is added to the register when posted.
      await this.createFixedAssetForExpense(manager, expense);

      return expense;
    });
  }

  async settleCreditExpense(
    id: string,
    dto: CreateExpensePaymentDto,
    userId: string,
    idempotencyKey?: string,
  ) {
    const amount = this.round(Number(dto.amount));
    const paymentDate = new Date(dto.payment_date);
    const normalizedIdempotencyKey = this.normalizeIdempotencyKey(idempotencyKey);
    const requestHash = normalizedIdempotencyKey
      ? this.createExpensePaymentRequestHash(id, dto, userId)
      : null;

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException(
        'Payment amount must be greater than zero',
      );
    }

    if (Number.isNaN(paymentDate.getTime())) {
      throw new BadRequestException('Invalid payment date');
    }

    const fy = await this.companyService.getActiveFinancialYear();
    if (!fy) {
      throw new BadRequestException('No active financial year found');
    }
    this.validateActiveFinancialYearDate(paymentDate, 'Payment date', fy);

    try {
      return await this.dataSource.transaction(async (manager) => {
        const expense = await manager.findOne(Expense, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!expense) {
          throw new NotFoundException('Expense not found');
        }

        if (normalizedIdempotencyKey) {
          const existingPayment = await manager
            .getRepository(ExpensePayment)
            .findOne({ where: { idempotency_key: normalizedIdempotencyKey } });

          if (existingPayment) {
            if (
              existingPayment.expense_id !== expense.id ||
              existingPayment.request_hash !== requestHash
            ) {
              throw new ConflictException(
                'Idempotency key is already used for a different payment payload',
              );
            }

            return this.getStoredExpensePaymentResponse(existingPayment);
          }
        }

        if (
          expense.status !== ExpenseStatus.POSTED ||
          expense.expense_type !== ExpenseType.CREDIT
        ) {
          throw new BadRequestException(
            'Only posted credit expenses can be settled',
          );
        }

        if (!expense.journal_entry_id) {
          throw new BadRequestException(
            'Credit expense has no original journal entry',
          );
        }

        const paymentAccount = await this.validatePaymentAccount(
          manager,
          dto.payment_account_id,
        );
        const ledgerAccount = paymentAccount.ledger_account;

        const paymentTotal = await manager
          .createQueryBuilder(ExpensePayment, 'payment')
          .select('COALESCE(SUM(payment.amount), 0)', 'total')
          .where('payment.expense_id = :expenseId', {
            expenseId: expense.id,
          })
          .andWhere('payment.payment_status = :status', {
            status: PaymentStatus.POSTED,
          })
          .getRawOne();

        const alreadyPaid = this.round(Number(paymentTotal?.total || 0));
        const outstanding = this.round(
          Number(expense.total_amount) - alreadyPaid,
        );

        if (outstanding <= 0) {
          throw new BadRequestException(
            'This credit expense is already fully paid',
          );
        }

        if (amount > outstanding) {
          throw new BadRequestException(
            `Payment exceeds outstanding balance of ${outstanding.toFixed(2)}`,
          );
        }

        const apAccount = await manager
          .getRepository(ChartOfAccounts)
          .findOne({ where: { code: '2000' } });

        if (!apAccount || !apAccount.is_active) {
          throw new BadRequestException(
            'Accounts Payable account is not configured',
          );
        }

        const payment = manager.create(ExpensePayment, {
          payment_number:
            `EXPPAY-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          expense_id: expense.id,
          payment_date: paymentDate,
          amount,
          payment_account_id: paymentAccount.id,
          payment_mode: dto.payment_mode || null,
          journal_entry_id: null,
          payment_status: PaymentStatus.POSTED,
          reversal_reason: null,
          reversed_at: null,
          reversed_by_id: null,
          reversal_journal_entry_id: null,
          created_by_id: userId,
          idempotency_key: normalizedIdempotencyKey,
          request_hash: requestHash,
          response_snapshot: null,
        });

        const savedPayment = await manager.save(ExpensePayment, payment);

        const journal = await this.accountingService.postJournalEntry(
          {
            narration:
              `Credit expense payment ${savedPayment.payment_number} - ${expense.expense_number}`,
            posting_date: paymentDate,
            source_type: JournalSourceType.EXPENSE,
            source_id: savedPayment.id,
            financial_year_id: expense.financial_year_id,
            created_by_id: userId,
            idempotency_key: `expense-payment:${savedPayment.id}`,
            lines: [
              {
                account_id: apAccount.id,
                debit: amount,
                credit: 0,
              },
              {
                account_id: ledgerAccount.id,
                debit: 0,
                credit: amount,
              },
            ],
          },
          manager,
        );

        savedPayment.journal_entry_id = journal.id;
        await manager.save(ExpensePayment, savedPayment);

        paymentAccount.current_balance = this.round(
          Number(paymentAccount.current_balance) - amount,
        );
        await manager.save(CashBankAccount, paymentAccount);

        const totalPaid = this.round(alreadyPaid + amount);
        const balanceDue = this.round(
          Number(expense.total_amount) - totalPaid,
        );

        const {
          idempotency_key: _idempotencyKey,
          request_hash: _requestHash,
          response_snapshot: _responseSnapshot,
          ...paymentResponse
        } = savedPayment;

        const response = {
          message: 'Expense payment recorded successfully',
          payment: paymentResponse,
          expense_id: expense.id,
          expense_number: expense.expense_number,
          total_amount: Number(expense.total_amount),
          total_paid: totalPaid,
          outstanding_balance: Math.max(0, balanceDue),
          payment_status: balanceDue <= 0 ? 'PAID' : 'PARTIALLY_PAID',
        };

        if (normalizedIdempotencyKey) {
          savedPayment.response_snapshot = response;
          await manager.save(ExpensePayment, savedPayment);
        }

        if (this.auditService) {
          await this.auditService.log(
            {
              user_id: userId,
              action: 'CREATE_EXPENSE_PAYMENT',
              entity_type: 'EXPENSE_PAYMENT',
              entity_id: savedPayment.id,
              new_values: {
                ...this.createExpensePaymentAuditSnapshot(savedPayment),
                expense_number: expense.expense_number,
                outstanding_balance: response.outstanding_balance,
              },
            },
            manager,
          );
        }

        return response;
      });
    } catch (error: any) {
      if (!normalizedIdempotencyKey || !this.isExpensePaymentIdempotencyViolation(error)) {
        throw error;
      }

      return this.dataSource.transaction(async (manager) => {
        const racedPayment = await manager
          .getRepository(ExpensePayment)
          .findOne({ where: { idempotency_key: normalizedIdempotencyKey } });

        if (!racedPayment) {
          throw new ConflictException(
            'Idempotency key is already being processed',
          );
        }

        if (
          racedPayment.expense_id !== id ||
          racedPayment.request_hash !== requestHash
        ) {
          throw new ConflictException(
            'Idempotency key is already used for a different payment payload',
          );
        }

        return this.getStoredExpensePaymentResponse(racedPayment);
      });
    }
  }

  async getExpensePaymentHistory(id: string) {
    const expense = await this.expenseRepository.findOne({
      where: { id },
    });

    if (!expense) {
      throw new NotFoundException('Expense not found');
    }

    const payments = await this.dataSource
      .getRepository(ExpensePayment)
      .find({
        where: { expense_id: id },
        relations: [
          'payment_account',
          'journal_entry',
          'reversal_journal_entry',
          'created_by',
          'reversed_by',
        ],
        order: { payment_date: 'DESC', created_at: 'DESC' },
      });

    const totalPaid = this.round(
      payments.reduce(
        (sum, payment) =>
          sum +
          (payment.payment_status === PaymentStatus.POSTED
            ? Number(payment.amount)
            : 0),
        0,
      ),
    );

    const balanceDue = this.round(
      Number(expense.total_amount) - totalPaid,
    );

    return {
      expense_id: expense.id,
      expense_number: expense.expense_number,
      total_amount: Number(expense.total_amount),
      total_paid: totalPaid,
      outstanding_balance: Math.max(0, balanceDue),
      payment_status:
        balanceDue <= 0
          ? 'PAID'
          : totalPaid > 0
            ? 'PARTIALLY_PAID'
            : 'UNPAID',
      payments,
    };
  }

  // ---------------------------------------------------------
  // REVERSE CREDIT EXPENSE PAYMENT + AUDIT
  // ---------------------------------------------------------

  async reverseExpensePayment(
    expenseId: string,
    paymentId: string,
    reason: string,
    userId: string,
  ) {
    if (!reason?.trim()) {
      throw new BadRequestException(
        'Payment reversal reason is required',
      );
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, {
        where: { id: expenseId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!expense) {
        throw new NotFoundException('Expense not found');
      }

      if (
        expense.status !== ExpenseStatus.POSTED ||
        expense.expense_type !== ExpenseType.CREDIT
      ) {
        throw new BadRequestException(
          'Only payments belonging to posted credit expenses can be reversed',
        );
      }

      const payment = await manager.findOne(ExpensePayment, {
        where: { id: paymentId, expense_id: expenseId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!payment) {
        throw new NotFoundException('Expense payment not found');
      }

      if (payment.payment_status === PaymentStatus.REVERSED) {
        throw new BadRequestException(
          'Expense payment is already reversed',
        );
      }

      if (payment.payment_status !== PaymentStatus.POSTED) {
        throw new BadRequestException(
          'Only posted payments can be reversed',
        );
      }

      if (!payment.journal_entry_id) {
        throw new BadRequestException(
          'Expense payment has no linked journal entry',
        );
      }

      const oldValues = this.createExpensePaymentAuditSnapshot(payment);
      const paymentAccount = await manager.findOne(CashBankAccount, {
        where: { id: payment.payment_account_id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!paymentAccount) {
        throw new NotFoundException('Payment account not found');
      }

      const reversalJournal =
        await this.accountingService.reverseJournalEntry(
          payment.journal_entry_id,
          userId,
          reason.trim(),
          manager,
        );

      paymentAccount.current_balance = this.round(
        Number(paymentAccount.current_balance) + Number(payment.amount),
      );
      await manager.save(CashBankAccount, paymentAccount);

      payment.payment_status = PaymentStatus.REVERSED;
      payment.reversal_reason = reason.trim();
      payment.reversed_at = new Date();
      payment.reversed_by_id = userId;
      payment.reversal_journal_entry_id = reversalJournal.id;

      await manager.save(ExpensePayment, payment);

      const activePaymentTotal = await manager
        .createQueryBuilder(ExpensePayment, 'payment')
        .select('COALESCE(SUM(payment.amount), 0)', 'total')
        .where('payment.expense_id = :expenseId', { expenseId })
        .andWhere('payment.payment_status = :status', {
          status: PaymentStatus.POSTED,
        })
        .getRawOne();

      const totalPaid = this.round(
        Number(activePaymentTotal?.total || 0),
      );
      const balanceDue = this.round(
        Number(expense.total_amount) - totalPaid,
      );

      return {
        response: {
          message: 'Expense payment reversed successfully',
          payment,
          reversal_journal_entry: reversalJournal,
          expense_id: expense.id,
          expense_number: expense.expense_number,
          total_amount: Number(expense.total_amount),
          total_paid: totalPaid,
          outstanding_balance: Math.max(0, balanceDue),
          payment_status:
            balanceDue <= 0
              ? 'PAID'
              : totalPaid > 0
                ? 'PARTIALLY_PAID'
                : 'UNPAID',
        },
        oldValues,
      };
    });

    if (this.auditService) {
      await this.auditService.log({
        user_id: userId,
        action: 'REVERSE_EXPENSE_PAYMENT',
        entity_type: 'EXPENSE_PAYMENT',
        entity_id: result.response.payment.id,
        old_values: result.oldValues,
        new_values: {
          ...this.createExpensePaymentAuditSnapshot(
            result.response.payment,
          ),
          reversal_reason: reason.trim(),
        },
      });
    }

    return result.response;
  }

  // ---------------------------------------------------------
  // REVERSE EXPENSE + AUDIT + NOTIFICATION
  // ---------------------------------------------------------

  async reverseExpense(
    id: string,
    reason: string,
    userId: string,
  ) {
    if (!reason?.trim()) {
      throw new BadRequestException('Reversal reason is required');
    }

    const result = await this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!expense) {
        throw new NotFoundException('Expense not found');
      }

      if (expense.status !== ExpenseStatus.POSTED) {
        throw new BadRequestException(
          'Only posted expenses can be reversed',
        );
      }

      if (!expense.journal_entry_id) {
        throw new BadRequestException(
          'Expense has no linked journal',
        );
      }

      const oldValues = this.createExpenseAuditSnapshot(expense);
      if (
        expense.expense_type === ExpenseType.CREDIT ||
        expense.expense_type === ExpenseType.REIMBURSEMENT
      ) {
        const paymentCount = await manager.count(ExpensePayment, {
          where: {
            expense_id: expense.id,
            payment_status: PaymentStatus.POSTED,
          },
        });

        if (paymentCount > 0) {
          throw new BadRequestException(
            'This expense has posted payment records. Reverse those payments before reversing the expense.',
          );
        }
      }

      await this.accountingService.reverseJournalEntry(
        expense.journal_entry_id,
        userId,
        reason.trim(),
        manager,
      );

      if (
        (expense.expense_type === ExpenseType.CASH_BANK ||
          expense.expense_type === ExpenseType.CAPITAL_PURCHASE) &&
        expense.payment_account_id
      ) {
        const account = await manager.findOne(CashBankAccount, {
          where: { id: expense.payment_account_id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!account) {
          throw new NotFoundException('Payment account not found');
        }

        account.current_balance = this.round(
          Number(account.current_balance) + Number(expense.total_amount),
        );
        await manager.save(CashBankAccount, account);
      }

      // Keep the register record for audit history; mark it reversed.
      if (expense.expense_type === ExpenseType.CAPITAL_PURCHASE) {
        const fixedAsset = await manager.findOne(FixedAsset, {
          where: { source_expense_id: expense.id },
          lock: { mode: 'pessimistic_write' },
        });

        if (fixedAsset) {
          fixedAsset.status = 'REVERSED';
          await manager.save(FixedAsset, fixedAsset);
        }
      }

      expense.status = ExpenseStatus.REVERSED;
      expense.remarks =
        `${expense.remarks || ''} [Reversed: ${reason.trim()}]`.trim();

      const saved = await manager.save(Expense, expense);

      return {
        saved,
        oldValues,
      };
    });

    if (this.auditService) {
      await this.auditService.log({
        user_id: userId,
        action: 'REVERSE_EXPENSE',
        entity_type: 'EXPENSE',
        entity_id: result.saved.id,
        old_values: result.oldValues,
        new_values: {
          ...this.createExpenseAuditSnapshot(result.saved),
          reversal_reason: reason.trim(),
        },
      });
    }

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Expense Reversed',
      message: `Expense ${result.saved.expense_number} has been reversed successfully.`,
      type: 'EXPENSE_REVERSED',
      module: 'expenses',
      related_record_id: result.saved.id,
      event_key: `expense:${result.saved.id}:reversed`,
    });

    return result.saved;
  }

  // ---------------------------------------------------------
  // DELETE DRAFT EXPENSE + AUDIT
  // ---------------------------------------------------------

  async deleteDraft(id: string, userId?: string) {
    const deletion = await this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!expense) {
        throw new NotFoundException('Expense not found');
      }

      if (expense.status !== ExpenseStatus.DRAFT) {
        throw new BadRequestException(
          'Only draft expenses can be deleted',
        );
      }

      if (expense.journal_entry_id) {
        throw new BadRequestException(
          'Expense linked to a journal entry cannot be deleted',
        );
      }

      const snapshot = this.createExpenseAuditSnapshot(expense);

      await manager.delete(Expense, { id });

      return {
        oldValues: snapshot,
        hasVoucherProofs: expense.voucher_type === ExpenseVoucherType.VOUCHER,
      };
    });

    if (this.auditService) {
      await this.auditService.log({
        user_id: userId ?? null,
        action: 'DELETE_EXPENSE',
        entity_type: 'EXPENSE',
        entity_id: id,
        old_values: deletion.oldValues,
      });
    }

    if (deletion.hasVoucherProofs) {
      await this.attachmentsService.removeVoucherProofsAfterExpenseDeletion(id);
    }

    return {
      success: true,
      message: 'Draft expense deleted successfully',
    };
  }
}
