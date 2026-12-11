import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, In } from 'typeorm';
import { EntityManager } from 'typeorm';
import { CashBankAccount } from './entities/cash-bank-account.entity';
import { AccountTransaction } from './entities/account-transaction.entity';
import { BankStatement, BankStatementStatus } from './entities/bank-statement.entity';
import { BankStatementLine, BankStatementLineStatus } from './entities/bank-statement-line.entity';
import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { AuditService } from '../audit/audit.service';
import { AccountTransactionType } from '../../shared/enums/account-transaction-type.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { SalaryPayment } from '../payroll/entities/salary-payment.entity';
import { PayrollItem } from '../payroll/entities/payroll-item.entity';
import { PayrollRun } from '../payroll/entities/payroll-run.entity';
import { PayrollStatus } from '../../shared/enums/payroll-status.enum';
import { SalaryPaymentStatus } from '../../shared/enums/salary-payment-status.enum';
import {
  amountToCents,
  centsToDecimal,
} from '../payroll/dto/salary-advance-response.dto';
import { getPostedSalaryPaymentRefundTotals } from '../payroll/salary-payment-refund.util';

@Injectable()
export class CashBankService {
  constructor(
    @InjectRepository(CashBankAccount)
    private readonly accountRepository: Repository<CashBankAccount>,
    @InjectRepository(AccountTransaction)
    private readonly txRepository: Repository<AccountTransaction>,
    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly dataSource: DataSource,
    @Optional()
    private readonly auditService?: AuditService,
  ) {}

  private async getPostedAssetBalance(manager: EntityManager, ledgerAccountId: string): Promise<number> {
    const result = await manager.getRepository(JournalEntryLine)
      .createQueryBuilder('line')
      .leftJoin('line.journal_entry', 'entry')
      .where('line.account_id = :ledgerAccountId', { ledgerAccountId })
      .andWhere('entry.status IN (:...statuses)', {
        statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
      })
      .select('COALESCE(SUM(line.debit), 0)', 'debit')
      .addSelect('COALESCE(SUM(line.credit), 0)', 'credit')
      .getRawOne();
    return Number((Number(result?.debit || 0) - Number(result?.credit || 0)).toFixed(2));
  }

  async findAll(): Promise<CashBankAccount[]> {
    const accounts = await this.accountRepository.find({
      relations: ['ledger_account'],
      order: { created_at: 'ASC' },
    });
    return Promise.all(accounts.map(async (account) => {
      const ledger = await this.accountingService.getLedger(account.ledger_account_id);
      return { ...account, current_balance: Number(ledger.closing_balance || 0) } as CashBankAccount;
    }));
  }

  async findById(id: string): Promise<CashBankAccount> {
    const acc = await this.accountRepository.findOne({
      where: { id },
      relations: ['ledger_account'],
    });
    if (!acc) throw new NotFoundException('Cash/Bank account not found');
    return acc;
  }

  async create(data: Partial<CashBankAccount>): Promise<CashBankAccount> {
    if (!data.account_name?.trim()) throw new BadRequestException('Account name is required');
    if (!data.account_type) throw new BadRequestException('Account type is required');
    if (!Object.values(CashBankAccountType).includes(data.account_type as CashBankAccountType)) {
      throw new BadRequestException('Unsupported Cash/Bank account type');
    }
    if (!data.ledger_account_id) throw new BadRequestException('A ledger account is required');
    const duplicateLedger = typeof this.accountRepository.findOne === 'function'
      ? await this.accountRepository.findOne({ where: { ledger_account_id: data.ledger_account_id } })
      : null;
    if (duplicateLedger) {
      throw new ConflictException('This ledger account is already linked to another Cash/Bank account');
    }
    const ledgerAccount = await this.accountingService.getAccountById(data.ledger_account_id);
    if (!ledgerAccount.is_active || ledgerAccount.account_type !== 'ASSET') {
      throw new BadRequestException('Cash/Bank accounts must link to an active asset ledger account');
    }
    const openingBalance = Number(data.opening_balance ?? 0);
    if (!Number.isFinite(openingBalance) || openingBalance < 0) {
      throw new BadRequestException('Opening balance must be a non-negative number');
    }
    if (openingBalance !== 0) {
      throw new BadRequestException('Post opening balances through the controlled Accounting Ledger workflow');
    }
    const acc = this.accountRepository.create(data);
    return this.accountRepository.save(acc);
  }

  async updateAccount(
    id: string,
    data: {
      account_name?: string;
      bank_name?: string | null;
      account_number?: string | null;
      ifsc_code?: string | null;
    },
    userId?: string,
    ipAddress?: string,
  ): Promise<CashBankAccount> {
    const account = await this.findById(id);
    if (data.account_name !== undefined && !data.account_name.trim()) {
      throw new BadRequestException('Account name is required');
    }
    const oldValues = {
      account_name: account.account_name,
      bank_name: account.bank_name,
      account_number: account.account_number,
      ifsc_code: account.ifsc_code,
      is_active: account.is_active,
    };
    if (data.account_name !== undefined) account.account_name = data.account_name.trim();
    if (data.bank_name !== undefined) account.bank_name = data.bank_name?.trim() || null;
    if (data.account_number !== undefined) account.account_number = data.account_number?.trim() || null;
    if (data.ifsc_code !== undefined) account.ifsc_code = data.ifsc_code?.trim() || null;
    const saved = await this.accountRepository.save(account);
    if (this.auditService) {
      await this.auditService.log({
        user_id: userId || null,
        action: 'UPDATE',
        entity_type: 'CASH_BANK_ACCOUNT',
        entity_id: saved.id,
        old_values: oldValues,
        new_values: {
          account_name: saved.account_name,
          bank_name: saved.bank_name,
          account_number: saved.account_number,
          ifsc_code: saved.ifsc_code,
          is_active: saved.is_active,
        },
        ip_address: ipAddress || null,
      });
    }
    return saved;
  }

  async deactivateAccount(id: string, userId?: string, ipAddress?: string): Promise<CashBankAccount> {
    const run = async (manager: EntityManager): Promise<CashBankAccount> => {
      const repo = manager.getRepository(CashBankAccount);
      const account = await repo.findOne({ where: { id } });
      if (!account) {
        throw new NotFoundException('Cash/Bank account not found');
      }
      if (!account.is_active) {
        throw new BadRequestException('Cash/Bank account is already inactive');
      }

      const lineRepo = manager.getRepository(JournalEntryLine);
      if (lineRepo && typeof lineRepo.createQueryBuilder === 'function') {
        const balance = await this.getPostedAssetBalance(manager, account.ledger_account_id);
        if (Math.round(balance * 100) !== 0) {
          throw new BadRequestException(
            'Cannot deactivate a Cash/Bank account with a non-zero posted balance',
          );
        }
      }

      const stmtRepo = manager.getRepository(BankStatement);
      if (stmtRepo && typeof stmtRepo.count === 'function') {
        const unreconciledStatements = await stmtRepo.count({
          where: { bank_account_id: id, status: BankStatementStatus.IMPORTED },
        });
        if (unreconciledStatements > 0) {
          throw new BadRequestException(
            'Complete or clear pending bank reconciliation statements before deactivating this account',
          );
        }
      }

      const statementLineRepo = manager.getRepository(BankStatementLine);
      if (statementLineRepo && typeof statementLineRepo.createQueryBuilder === 'function') {
        const unmatchedLines = await statementLineRepo
          .createQueryBuilder('line')
          .innerJoin('line.statement', 'statement')
          .where('statement.bank_account_id = :accountId', { accountId: id })
          .andWhere('line.status = :status', { status: BankStatementLineStatus.UNMATCHED })
          .getCount();
        if (unmatchedLines > 0) {
          throw new BadRequestException(
            'Resolve unmatched bank statement lines before deactivating this account',
          );
        }
      }

      account.is_active = false;
      const saved = await repo.save(account);
      if (this.auditService) {
        await this.auditService.log(
          {
            user_id: userId || null,
            action: 'DEACTIVATE',
            entity_type: 'CASH_BANK_ACCOUNT',
            entity_id: saved.id,
            old_values: { is_active: true },
            new_values: { is_active: false },
            ip_address: ipAddress || null,
          },
          manager,
        );
      }
      return saved;
    };

    if (typeof this.dataSource?.transaction === 'function') {
      return this.dataSource.transaction(run);
    }
    const fallbackManager: any = this.accountRepository.manager || {
      getRepository: (entity: any) => (entity === CashBankAccount ? this.accountRepository : undefined),
    };
    return run(fallbackManager);
  }

  async reactivateAccount(id: string, userId?: string, ipAddress?: string): Promise<CashBankAccount> {
    const run = async (manager: EntityManager): Promise<CashBankAccount> => {
      const repo = manager.getRepository(CashBankAccount);
      const account = await repo.findOne({ where: { id } });
      if (!account) {
        throw new NotFoundException('Cash/Bank account not found');
      }
      if (account.is_active) {
        throw new BadRequestException('Cash/Bank account is already active');
      }

      const ledgerAccount = await this.accountingService.getAccountById(account.ledger_account_id);
      if (!ledgerAccount.is_active || ledgerAccount.account_type !== 'ASSET') {
        throw new BadRequestException('Linked asset ledger account must be active before reactivating this Cash/Bank account');
      }

      account.is_active = true;
      const saved = await repo.save(account);
      if (this.auditService) {
        await this.auditService.log(
          {
            user_id: userId || null,
            action: 'REACTIVATE',
            entity_type: 'CASH_BANK_ACCOUNT',
            entity_id: saved.id,
            old_values: { is_active: false },
            new_values: { is_active: true },
            ip_address: ipAddress || null,
          },
          manager,
        );
      }
      return saved;
    };

    if (typeof this.dataSource?.transaction === 'function') {
      return this.dataSource.transaction(run);
    }
    const fallbackManager: any = this.accountRepository.manager || {
      getRepository: (entity: any) => (entity === CashBankAccount ? this.accountRepository : undefined),
    };
    return run(fallbackManager);
  }

  async postTransaction(
    accountId: string,
    type: AccountTransactionType,
    contraAccountId: string,
    amount: number,
    date: Date,
    description: string,
    idempotencyKey: string | undefined,
    userId: string,
    salaryPaymentId?: string,
  ) {
    const supportedTypes = [
      AccountTransactionType.RECEIPT,
      AccountTransactionType.PAYMENT,
      AccountTransactionType.CHARGE,
      AccountTransactionType.INTEREST,
      AccountTransactionType.DEPOSIT,
      AccountTransactionType.WITHDRAWAL,
    ];
    if (!supportedTypes.includes(type)) throw new BadRequestException('Unsupported cash/bank transaction type');
    if (accountId === contraAccountId) throw new BadRequestException('Cash/Bank and contra accounts must be different');
    if (salaryPaymentId && (type !== AccountTransactionType.RECEIPT || !idempotencyKey)) {
      throw new BadRequestException(
        'Salary refunds require a receipt transaction and an idempotency key',
      );
    }
    const transactionAmount = Number(Number(amount).toFixed(2));
    if (!Number.isFinite(transactionAmount) || transactionAmount <= 0) {
      throw new BadRequestException('Transaction amount must be greater than zero');
    }
    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) throw new BadRequestException('No active financial year found');

    return this.dataSource.transaction(async (manager) => {
      const account = await manager.getRepository(CashBankAccount)
        .createQueryBuilder('account')
        .setLock('pessimistic_write', undefined, ['account'])
        .where('account.id = :id', { id: accountId })
        .leftJoinAndSelect('account.ledger_account', 'ledger_account')
        .getOne();
      if (!account || !account.is_active) throw new NotFoundException('Active Cash/Bank account not found');
      if (!account.ledger_account || !account.ledger_account.is_active || account.ledger_account.account_type !== 'ASSET') {
        throw new BadRequestException('Cash/Bank account must link to an active asset ledger account');
      }
      const contra = await manager.getRepository(ChartOfAccounts).findOne({ where: { id: contraAccountId } });
      if (!contra || !contra.is_active) throw new BadRequestException('Active contra ledger account not found');
      if (contra.id === account.ledger_account_id) throw new BadRequestException('Cash/Bank and contra accounts must be different');
      if (
        contra.code === '2200' &&
        (type !== AccountTransactionType.RECEIPT || !salaryPaymentId)
      ) {
        throw new BadRequestException(
          'Salary payable transactions must use payroll payment or linked refund workflows',
        );
      }
      if (salaryPaymentId && contra.code !== '2200') {
        throw new BadRequestException(
          'Salary refunds must use Net Salary Payable (2200) as the contra account',
        );
      }

      if (idempotencyKey) {
        const existing = await manager.getRepository(JournalEntry).findOne({ where: { idempotency_key: idempotencyKey }, relations: ['lines'] });
        if (existing) {
          this.assertTransactionPayloadMatches(existing, account, contra, type, transactionAmount, date, description);
          const existingTransaction = await manager
            .getRepository(AccountTransaction)
            .findOne({
              where: {
                reference_id: existing.id,
                reference_type: 'JOURNAL',
              },
            });
          if (
            (existingTransaction?.salary_payment_id ?? null) !==
            (salaryPaymentId ?? null)
          ) {
            throw new ConflictException(
              'Idempotency key is already used for a different transaction payload',
            );
          }
          return { message: 'Transaction already processed', journal_entry: existing, account };
        }
      }

      let salaryRefundContext: {
        payment: SalaryPayment;
        item: PayrollItem;
        run: PayrollRun;
        refundedBeforeCents: bigint;
      } | null = null;
      if (salaryPaymentId) {
        const paymentRepository = manager.getRepository(SalaryPayment);
        const paymentReference = await paymentRepository.findOne({
          where: { id: salaryPaymentId },
        });
        if (!paymentReference) {
          throw new NotFoundException('Salary payment not found');
        }

        const item = await manager.getRepository(PayrollItem).findOne({
          where: { id: paymentReference.payroll_item_id },
        });
        if (!item) {
          throw new NotFoundException('Payroll item for salary payment not found');
        }

        const payrollRun = await manager.getRepository(PayrollRun).findOne({
          where: { id: item.payroll_run_id },
          lock: { mode: 'pessimistic_write' },
        });
        if (
          !payrollRun ||
          (payrollRun.status !== PayrollStatus.PARTIALLY_PAID &&
            payrollRun.status !== PayrollStatus.PAID)
        ) {
          throw new BadRequestException(
            'Salary refunds can only be recorded for a partially or fully paid payroll run',
          );
        }

        const salaryPayment = await paymentRepository.findOne({
          where: { id: salaryPaymentId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!salaryPayment?.journal_entry_id) {
          throw new BadRequestException(
            'Salary payment has no posted accounting journal',
          );
        }
        const paymentJournal = await manager
          .getRepository(JournalEntry)
          .findOne({ where: { id: salaryPayment.journal_entry_id } });
        if (
          !paymentJournal ||
          paymentJournal.status !== JournalStatus.POSTED ||
          paymentJournal.reversed_by_id ||
          paymentJournal.source_type !== JournalSourceType.PAYROLL ||
          paymentJournal.source_id !== salaryPayment.id
        ) {
          throw new BadRequestException(
            'Salary payment journal is not posted and cannot be refunded',
          );
        }

        const previousRefunds = await manager
          .getRepository(AccountTransaction)
          .find({
            where: {
              salary_payment_id: salaryPayment.id,
              transaction_type: AccountTransactionType.RECEIPT,
            },
          });
        const refundJournalIds = previousRefunds
          .filter(
            (transaction) =>
              transaction.reference_type === 'JOURNAL' &&
              transaction.reference_id,
          )
          .map((transaction) => transaction.reference_id);
        const refundJournals =
          refundJournalIds.length > 0
            ? await manager.getRepository(JournalEntry).find({
                where: { id: In(refundJournalIds) },
              })
            : [];
        const postedRefundJournalIds = new Set(
          refundJournals
            .filter(
              (journal) =>
                journal.status === JournalStatus.POSTED &&
                !journal.reversed_by_id,
            )
            .map((journal) => journal.id),
        );
        const refundedCents = previousRefunds.reduce(
          (total, transaction) =>
            transaction.reference_id &&
            postedRefundJournalIds.has(transaction.reference_id)
              ? total + amountToCents(transaction.amount, true)
              : total,
          0n,
        );
        const salaryPaymentCents = amountToCents(salaryPayment.amount, true);
        const refundAmountCents = amountToCents(transactionAmount);
        if (refundAmountCents > salaryPaymentCents - refundedCents) {
          throw new BadRequestException(
            'Salary refund cannot exceed the remaining unrefunded payment amount',
          );
        }
        salaryRefundContext = {
          payment: salaryPayment,
          item,
          run: payrollRun,
          refundedBeforeCents: refundedCents,
        };
      }

      const bookBalance = await this.getPostedAssetBalance(manager, account.ledger_account_id);
      const accountIncreases = type === AccountTransactionType.RECEIPT || type === AccountTransactionType.INTEREST || type === AccountTransactionType.DEPOSIT;
      if (!accountIncreases && bookBalance < transactionAmount) throw new BadRequestException('Insufficient funds');
      const journalEntry = await this.accountingService.postJournalEntry({
        narration: description?.trim() || `${type} - ${account.account_name}`,
        posting_date: date || new Date(),
        source_type: JournalSourceType.MANUAL,
        financial_year_id: activeFy.id,
        created_by_id: userId,
        idempotency_key: idempotencyKey,
        lines: accountIncreases
          ? [{ account_id: account.ledger_account_id, debit: transactionAmount, credit: 0 }, { account_id: contra.id, debit: 0, credit: transactionAmount }]
          : [{ account_id: contra.id, debit: transactionAmount, credit: 0 }, { account_id: account.ledger_account_id, debit: 0, credit: transactionAmount }],
      }, manager);

      const nextBalance = Number((bookBalance + (accountIncreases ? transactionAmount : -transactionAmount)).toFixed(2));
      account.current_balance = nextBalance;
      await manager.save(account);
      const transaction = manager.create(AccountTransaction, {
        account_id: account.id,
        transaction_type: type,
        amount: transactionAmount,
        running_balance: nextBalance,
        reference_id: journalEntry.id,
        reference_type: 'JOURNAL',
        salary_payment_id: salaryPaymentId ?? null,
        description: description?.trim() || type,
        transaction_date: date || new Date(),
      });
      await manager.save(transaction);
      if (salaryRefundContext) {
        const totalRefundedCents =
          salaryRefundContext.refundedBeforeCents +
          amountToCents(transactionAmount, true);
        const remainingRefundCents =
          amountToCents(salaryRefundContext.payment.amount, true) -
          totalRefundedCents;
        const payrollRunStatus = await this.refreshSalaryPaymentRunStatus(
          manager,
          salaryRefundContext.run,
        );
        if (this.auditService) {
          await this.auditService.log(
            {
              user_id: userId,
              action: 'SALARY_PAYMENT_REFUNDED',
              entity_type: 'SALARY_PAYMENT',
              entity_id: salaryRefundContext.payment.id,
              old_values: {
                refunded_amount: centsToDecimal(
                  salaryRefundContext.refundedBeforeCents,
                ),
              },
              new_values: {
                payroll_run_id: salaryRefundContext.run.id,
                payroll_item_id: salaryRefundContext.item.id,
                payment_status:
                  totalRefundedCents >=
                  amountToCents(salaryRefundContext.payment.amount, true)
                    ? 'REFUNDED'
                    : 'PARTIALLY_REFUNDED',
                payroll_run_status: payrollRunStatus,
                refund_amount: centsToDecimal(
                  amountToCents(transactionAmount, true),
                ),
                refunded_amount: centsToDecimal(totalRefundedCents),
                remaining_refund_amount: centsToDecimal(
                  remainingRefundCents,
                ),
                refund_transaction_id: transaction.id,
                refund_journal_entry_id: journalEntry.id,
              },
            },
            manager,
          );
        }
      }
      return { message: 'Cash/Bank transaction posted successfully', journal_entry: journalEntry, account, transaction };
    });
  }

  private async refreshSalaryPaymentRunStatus(
    manager: EntityManager,
    run: PayrollRun,
  ): Promise<PayrollStatus> {
    const items = await manager.find(PayrollItem, {
      where: { payroll_run_id: run.id },
    });
    const activeItems = items.filter((item) => !item.reversed_at);
    if (activeItems.length === 0) {
      run.status = PayrollStatus.POSTED;
      await manager.save(run);
      return run.status;
    }

    const payments = await manager.find(SalaryPayment, {
      where: { payroll_item_id: In(activeItems.map((item) => item.id)) },
    });
    const refundsByPayment = await getPostedSalaryPaymentRefundTotals(
      manager,
      payments.map((payment) => payment.id),
    );
    const paidCentsByItem = new Map<string, bigint>();
    const paymentCountByItem = new Map<string, number>();
    for (const payment of payments) {
      const amountCents = amountToCents(payment.amount, true);
      const refundedCents = refundsByPayment.get(payment.id) ?? 0n;
      const remainingCents =
        amountCents > refundedCents ? amountCents - refundedCents : 0n;
      paymentCountByItem.set(
        payment.payroll_item_id,
        (paymentCountByItem.get(payment.payroll_item_id) ?? 0) + 1,
      );
      paidCentsByItem.set(
        payment.payroll_item_id,
        (paidCentsByItem.get(payment.payroll_item_id) ?? 0n) +
          remainingCents,
      );
    }

    for (const item of activeItems) {
      const netCents = amountToCents(item.net_pay, true);
      item.payment_status =
        netCents === 0n ||
        (paidCentsByItem.get(item.id) ?? 0n) >= netCents
          ? SalaryPaymentStatus.PAID
          : (paymentCountByItem.get(item.id) ?? 0) > 0
            ? SalaryPaymentStatus.PENDING
            : item.payment_status;
    }
    await manager.save(activeItems);

    const allPaid = activeItems.every((item) => {
      const netCents = amountToCents(item.net_pay, true);
      return (
        netCents === 0n ||
        (paidCentsByItem.get(item.id) ?? 0n) >= netCents
      );
    });
    const anyPaid = [...paidCentsByItem.values()].some(
      (amount) => amount > 0n,
    );
    run.status = allPaid
      ? PayrollStatus.PAID
      : anyPaid
        ? PayrollStatus.PARTIALLY_PAID
        : PayrollStatus.POSTED;
    await manager.save(run);
    return run.status;
  }

  async getEligibleSalaryPaymentRefunds() {
    const manager = this.dataSource.manager;
    const payments = await manager.getRepository(SalaryPayment).find({
      relations: {
        payroll_item: {
          employee: true,
          payroll_run: true,
        },
      },
      order: { payment_date: 'DESC', created_at: 'DESC' },
    });
    if (payments.length === 0) return [];

    const candidatePayments = payments.filter(
      (payment) =>
        payment.payroll_item?.payroll_run &&
        [PayrollStatus.PARTIALLY_PAID, PayrollStatus.PAID].includes(
          payment.payroll_item.payroll_run.status,
        ) &&
        payment.journal_entry_id,
    );
    if (candidatePayments.length === 0) return [];

    const paymentJournals = await manager.getRepository(JournalEntry).find({
      where: { id: In(candidatePayments.map((payment) => payment.journal_entry_id)) },
    });
    const paymentJournalsById = new Map(
      paymentJournals.map((journal) => [journal.id, journal]),
    );
    const eligiblePayments = candidatePayments.filter((payment) => {
      const journal = paymentJournalsById.get(payment.journal_entry_id!);
      return (
        journal?.status === JournalStatus.POSTED &&
        !journal.reversed_by_id &&
        journal.source_type === JournalSourceType.PAYROLL &&
        journal.source_id === payment.id
      );
    });
    if (eligiblePayments.length === 0) return [];

    const paymentIds = eligiblePayments.map((payment) => payment.id);
    const refunds = await this.txRepository.find({
      where: {
        salary_payment_id: In(paymentIds),
        transaction_type: AccountTransactionType.RECEIPT,
      },
    });
    const journalIds = refunds
      .filter(
        (refund) =>
          refund.reference_type === 'JOURNAL' && refund.reference_id,
      )
      .map((refund) => refund.reference_id);
    const refundJournals =
      journalIds.length > 0
        ? await manager.getRepository(JournalEntry).find({
            where: { id: In(journalIds) },
          })
        : [];
    const postedJournalIds = new Set(
      refundJournals
        .filter(
          (journal) =>
            journal.status === JournalStatus.POSTED && !journal.reversed_by_id,
        )
        .map((journal) => journal.id),
    );

    return eligiblePayments.flatMap((payment) => {
      const item = payment.payroll_item;
      const employee = item?.employee;
      const payrollRun = item?.payroll_run;
      if (!item || !employee || !payrollRun) return [];
      const refundedCents = refunds.reduce(
        (total, refund) =>
          refund.salary_payment_id === payment.id &&
          refund.reference_id &&
          postedJournalIds.has(refund.reference_id)
            ? total + amountToCents(refund.amount, true)
            : total,
        0n,
      );
      const paymentCents = amountToCents(payment.amount, true);
      if (refundedCents >= paymentCents) return [];

      return [
        {
          salary_payment_id: payment.id,
          payroll_run_id: payrollRun.id,
          payroll_month: payrollRun.payroll_month,
          payroll_year: payrollRun.payroll_year,
          employee_id: employee.id,
          employee_code: employee.employee_code,
          employee_name: employee.name,
          payment_date: payment.payment_date,
          payment_amount: centsToDecimal(paymentCents),
          refunded_amount: centsToDecimal(refundedCents),
          remaining_refund_amount: centsToDecimal(
            paymentCents - refundedCents,
          ),
        },
      ];
    });
  }

  // Internal transfer between accounts (e.g. Bank A -> Bank B, Cash -> Bank deposit, Bank -> Cash withdrawal)
  async transfer(
    fromAccountId: string,
    toAccountId: string,
    amount: number,
    date: Date,
    description: string,
    idempotencyKey: string | undefined,
    userId: string,
  ) {
    if (fromAccountId === toAccountId) {
      throw new BadRequestException('Cannot transfer to the same account');
    }
    const transferAmount = Number(Number(amount).toFixed(2));
    if (!Number.isFinite(transferAmount) || transferAmount <= 0) {
      throw new BadRequestException('Transfer amount must be greater than zero');
    }

    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) throw new BadRequestException('No active financial year found');

    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(CashBankAccount);
      const [firstId, secondId] = [fromAccountId, toAccountId].sort();
      const first = await repo.createQueryBuilder('account').where('account.id = :id', { id: firstId }).setLock('pessimistic_write').getOne();
      const second = await repo.createQueryBuilder('account').where('account.id = :id', { id: secondId }).setLock('pessimistic_write').getOne();
      if (!first || !second) throw new NotFoundException('Cash/Bank account not found');
      const fromAcc = first.id === fromAccountId ? first : second;
      const toAcc = first.id === toAccountId ? first : second;
      if (!fromAcc.is_active || !toAcc.is_active) throw new BadRequestException('Both accounts must be active');
      const ledgerRepository = manager.getRepository(ChartOfAccounts);
      const fromLedger = await ledgerRepository.findOne({ where: { id: fromAcc.ledger_account_id } });
      const toLedger = await ledgerRepository.findOne({ where: { id: toAcc.ledger_account_id } });
      if (!fromLedger || !fromLedger.is_active || fromLedger.account_type !== 'ASSET') {
        throw new BadRequestException('Source linked ledger account must be an active asset account');
      }
      if (!toLedger || !toLedger.is_active || toLedger.account_type !== 'ASSET') {
        throw new BadRequestException('Destination linked ledger account must be an active asset account');
      }
      if (idempotencyKey) {
        const existingJournal = await manager.getRepository(JournalEntry).findOne({
          where: { idempotency_key: idempotencyKey },
          relations: ['lines'],
        });
        if (existingJournal) {
          this.assertTransferPayloadMatches(existingJournal, fromAcc, toAcc, transferAmount, date, description);
          return {
            message: 'Transfer already processed',
            journal_entry: existingJournal,
            from_account: fromAcc,
            to_account: toAcc,
          };
        }
      }
      const fromBookBalance = await this.getPostedAssetBalance(manager, fromAcc.ledger_account_id);
      const toBookBalance = await this.getPostedAssetBalance(manager, toAcc.ledger_account_id);
      if (fromBookBalance < transferAmount) throw new BadRequestException('Insufficient funds');
      // 1. Deduct from source account
      fromAcc.current_balance = Number(
        (fromBookBalance - transferAmount).toFixed(2),
      );
      await manager.save(fromAcc);

      // 2. Add to destination account
      toAcc.current_balance = Number(
        (toBookBalance + transferAmount).toFixed(2),
      );
      await manager.save(toAcc);

      // 3. Post Balanced Journal Entry (Neither income nor expense)
      // Debit: To Account Ledger
      // Credit: From Account Ledger
      const journalEntry = await this.accountingService.postJournalEntry({
        narration: `Internal transfer: ${fromAcc.account_name} -> ${toAcc.account_name}. ${description || ''}`,
        posting_date: date || new Date(),
        source_type: JournalSourceType.TRANSFER,
        financial_year_id: activeFy.id,
        created_by_id: userId,
        idempotency_key: idempotencyKey,
        lines: [
          {
            account_id: toAcc.ledger_account_id,
            debit: transferAmount,
            credit: 0,
          },
          {
            account_id: fromAcc.ledger_account_id,
            debit: 0,
            credit: transferAmount,
          },
        ],
      }, manager);

      // 4. Record transactions
      const txOut = manager.create(AccountTransaction, {
        account_id: fromAcc.id,
        transaction_type: AccountTransactionType.TRANSFER_OUT,
        amount: transferAmount,
        running_balance: fromAcc.current_balance,
        reference_id: journalEntry.id,
        reference_type: 'JOURNAL',
        description: `Transfer to ${toAcc.account_name}`,
        transaction_date: date || new Date(),
      });

      const txIn = manager.create(AccountTransaction, {
        account_id: toAcc.id,
        transaction_type: AccountTransactionType.TRANSFER_IN,
        amount: transferAmount,
        running_balance: toAcc.current_balance,
        reference_id: journalEntry.id,
        reference_type: 'JOURNAL',
        description: `Transfer from ${fromAcc.account_name}`,
        transaction_date: date || new Date(),
      });

      await manager.save([txOut, txIn]);

      return {
        message: 'Transfer completed successfully',
        journal_entry: journalEntry,
        from_account: fromAcc,
        to_account: toAcc,
      };
    });
  }

  private normalizeAmount(value: unknown): number {
    return Number(Number(value).toFixed(2));
  }

  private normalizeDate(value: Date | string | undefined): string {
    if (!value) return '';
    if (typeof value === 'string') {
      const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})/);
      if (match) return match[1];
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    if (
      date.getUTCHours() === 0 &&
      date.getUTCMinutes() === 0 &&
      date.getUTCSeconds() === 0
    ) {
      return date.toISOString().slice(0, 10);
    }
    if (
      date.getHours() === 0 &&
      date.getMinutes() === 0 &&
      date.getSeconds() === 0
    ) {
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }
    return date.toISOString().slice(0, 10);
  }

  private assertTransactionPayloadMatches(
    existing: JournalEntry,
    account: CashBankAccount,
    contra: ChartOfAccounts,
    type: AccountTransactionType,
    amount: number,
    date: Date,
    description: string,
  ): void {
    const increases = type === AccountTransactionType.RECEIPT || type === AccountTransactionType.INTEREST || type === AccountTransactionType.DEPOSIT;
    const expectedLines = increases
      ? [{ account_id: account.ledger_account_id, debit: amount, credit: 0 }, { account_id: contra.id, debit: 0, credit: amount }]
      : [{ account_id: contra.id, debit: amount, credit: 0 }, { account_id: account.ledger_account_id, debit: 0, credit: amount }];
    this.assertJournalLinesMatch(existing, expectedLines, {
      sourceType: JournalSourceType.MANUAL,
      postingDate: date,
      narration: description?.trim() || `${type} - ${account.account_name}`,
    });
  }

  private assertTransferPayloadMatches(
    existing: JournalEntry,
    fromAccount: CashBankAccount,
    toAccount: CashBankAccount,
    amount: number,
    date: Date,
    description: string,
  ): void {
    this.assertJournalLinesMatch(existing, [
      { account_id: toAccount.ledger_account_id, debit: amount, credit: 0 },
      { account_id: fromAccount.ledger_account_id, debit: 0, credit: amount },
    ], {
      sourceType: JournalSourceType.TRANSFER,
      postingDate: date,
      narration: `Internal transfer: ${fromAccount.account_name} -> ${toAccount.account_name}. ${description || ''}`,
    });
  }

  private assertJournalLinesMatch(
    existing: JournalEntry,
    expectedLines: { account_id: string; debit: number; credit: number }[],
    expected: { sourceType: JournalSourceType; postingDate: Date; narration: string },
  ): void {
    const actualLines = [...(existing.lines || [])]
      .map((line) => ({ account_id: line.account_id, debit: this.normalizeAmount(line.debit), credit: this.normalizeAmount(line.credit) }))
      .sort((a, b) => a.account_id.localeCompare(b.account_id));
    const requestedLines = expectedLines
      .map((line) => ({ account_id: line.account_id, debit: this.normalizeAmount(line.debit), credit: this.normalizeAmount(line.credit) }))
      .sort((a, b) => a.account_id.localeCompare(b.account_id));
    if (existing.status !== JournalStatus.POSTED
      || existing.source_type !== expected.sourceType
      || this.normalizeDate(existing.posting_date) !== this.normalizeDate(expected.postingDate)
      || (existing.narration || '') !== expected.narration
      || JSON.stringify(actualLines) !== JSON.stringify(requestedLines)) {
      throw new ConflictException('Idempotency key is already used for a different transaction payload');
    }
  }

  // Get statement / transaction list for an account
  async getTransactions(accountId: string, startDate?: string, endDate?: string) {
    const account = await this.findById(accountId);
    const transactions = await this.txRepository
      .createQueryBuilder('transaction')
      .innerJoinAndMapOne(
        'transaction.journal_entry',
        JournalEntry,
        'entry',
        'entry.id = transaction.reference_id AND transaction.reference_type = :referenceType',
        { referenceType: 'JOURNAL' },
      )
      .where('transaction.account_id = :accountId', { accountId })
      .andWhere('entry.status IN (:...statuses)', {
        statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
      })
      .orderBy('transaction.transaction_date', 'DESC')
      .addOrderBy('transaction.created_at', 'DESC')
      .getMany();
    const journalIds = transactions.map((transaction) => transaction.reference_id).filter(Boolean);
    const reversalEntries: JournalEntry[] = journalIds.length && typeof this.dataSource.getRepository === 'function'
      ? await this.dataSource.getRepository(JournalEntry).find({
        where: { reversal_of_id: In(journalIds), status: JournalStatus.POSTED },
        relations: ['lines'],
      })
      : [];
    const reversalJournalIds = new Set(reversalEntries.map((entry) => entry.reversal_of_id));
    const orphanReversedJournalIds = new Set(
      transactions
        .filter((transaction) => (transaction as AccountTransaction & { journal_entry?: JournalEntry }).journal_entry?.status === JournalStatus.REVERSED)
        .filter((transaction) => !reversalJournalIds.has(transaction.reference_id))
        .map((transaction) => transaction.reference_id),
    );
    const originalByJournalId = new Map(
      transactions.map((transaction) => [transaction.reference_id, transaction]),
    );
    const historyRows = [
      ...transactions.map((transaction: AccountTransaction & { journal_entry?: JournalEntry }) => ({
          ...transaction,
          journal_id: transaction.reference_id,
          entry_number: transaction.journal_entry?.entry_number ?? null,
          source_type: transaction.journal_entry?.source_type ?? null,
          source_id: transaction.journal_entry?.source_id ?? null,
          status: transaction.journal_entry?.status ?? null,
          balance_delta: orphanReversedJournalIds.has(transaction.reference_id)
            ? 0
            : [
            AccountTransactionType.RECEIPT,
            AccountTransactionType.TRANSFER_IN,
            AccountTransactionType.DEPOSIT,
            AccountTransactionType.INTEREST,
              ].includes(transaction.transaction_type)
                ? this.normalizeAmount(Number(transaction.amount))
                : this.normalizeAmount(-Number(transaction.amount)),
          journal_entry: undefined,
        })),
      ...reversalEntries.flatMap((reversal) => {
          const original = originalByJournalId.get(reversal.reversal_of_id || '');
          const line = reversal.lines?.find((entryLine) => entryLine.account_id === account.ledger_account_id);
          if (!original || !line) return [];
          return [{
            id: `reversal-${reversal.id}`,
            account_id: account.id,
            transaction_type: original.transaction_type,
            amount: this.normalizeAmount(Number(line.debit) + Number(line.credit)),
            balance_delta: this.normalizeAmount(Number(line.debit) - Number(line.credit)),
            reference_type: 'JOURNAL',
            reference_id: reversal.id,
            description: reversal.narration,
            transaction_date: reversal.posting_date,
            created_at: reversal.created_at,
            journal_id: reversal.id,
            entry_number: reversal.entry_number,
            source_type: reversal.source_type,
            source_id: reversal.source_id,
            status: reversal.status,
            is_reversal: true,
          }];
        }),
    ];
    const compareHistoryRows = (a: any, b: any) => {
      const aDate = new Date(a.transaction_date).getTime();
      const bDate = new Date(b.transaction_date).getTime();
      if (!Number.isFinite(aDate) || !Number.isFinite(bDate)) return 0;
      const dateDifference = aDate - bDate;
      if (dateDifference !== 0) return dateDifference;
      const aCreated = new Date((a as any).created_at || (a as any).journal_entry?.created_at || 0).getTime();
      const bCreated = new Date((b as any).created_at || (b as any).journal_entry?.created_at || 0).getTime();
      if (aCreated !== bCreated) return aCreated - bCreated;
      return String(a.id).localeCompare(String(b.id));
    };
    const chronologicalRows = [...historyRows].sort(compareHistoryRows);
    const ledger = typeof this.accountingService.getLedger === 'function'
      ? await this.accountingService.getLedger(account.ledger_account_id)
      : null;
    const ledgerTransactions = ledger?.transactions || [];
    const ledgerBalances = new Map<string, number>();
    const ledgerBalanceRows: Array<{ date: string; balance: number }> = [];
    let ledgerRunningBalance = 0;
    if (ledgerTransactions.length > 0) {
      const firstLedgerRow = ledgerTransactions[0];
      ledgerRunningBalance = this.normalizeAmount(
        Number(firstLedgerRow.running_balance || 0)
        - (Number(firstLedgerRow.debit || 0) - Number(firstLedgerRow.credit || 0)),
      );
      for (const ledgerRow of ledgerTransactions) {
        const delta = this.normalizeAmount(Number(ledgerRow.debit || 0) - Number(ledgerRow.credit || 0));
        if (!orphanReversedJournalIds.has(ledgerRow.journal_entry_id)) {
          ledgerRunningBalance = this.normalizeAmount(ledgerRunningBalance + delta);
        }
        ledgerBalances.set(ledgerRow.journal_entry_id, ledgerRunningBalance);
        const ledgerDate = ledgerRow.posting_date ? this.normalizeDate(ledgerRow.posting_date) : '';
        if (ledgerDate) {
          ledgerBalanceRows.push({ date: ledgerDate, balance: ledgerRunningBalance });
        }
      }
    }
    const openingBalance = this.normalizeAmount(
      ledgerTransactions
        .filter((ledgerRow) => ledgerRow.source_type === JournalSourceType.OPENING)
        .reduce((sum, ledgerRow) => sum + Number(ledgerRow.debit || 0) - Number(ledgerRow.credit || 0), 0),
    );
    let runningBalance = chronologicalRows.length > 0
      ? this.normalizeAmount(Number((chronologicalRows[0] as any).running_balance || 0) - Number((chronologicalRows[0] as any).balance_delta || 0))
      : openingBalance;
    let fallbackBalance = ledgerTransactions.length > 0 ? ledgerRunningBalance : runningBalance;
    for (const row of chronologicalRows) {
      const ledgerBalance = ledgerBalances.get((row as any).journal_id);
      if (ledgerBalance !== undefined) {
        runningBalance = ledgerBalance;
        fallbackBalance = ledgerBalance;
      } else {
        fallbackBalance = this.normalizeAmount(fallbackBalance + Number((row as any).balance_delta || 0));
        runningBalance = fallbackBalance;
      }
      (row as any).running_balance = runningBalance;
      delete (row as any).balance_delta;
    }
    const startDateKey = startDate ? this.normalizeDate(startDate) : '';
    const endDateKey = endDate ? this.normalizeDate(endDate) : '';
    const periodRows = chronologicalRows.filter((row) => {
      const rowDate = this.normalizeDate((row as any).transaction_date);
      if (startDateKey && rowDate < startDateKey) return false;
      if (endDateKey && rowDate > endDateKey) return false;
      return true;
    });
    const ledgerOpeningRow = startDateKey
      ? [...ledgerBalanceRows].reverse().find((row) => row.date < startDateKey)
      : null;
    const periodOpeningBalance = startDateKey
      ? this.normalizeAmount(ledgerOpeningRow?.balance ?? openingBalance)
      : openingBalance;
    const ledgerClosingRow = endDateKey
      ? [...ledgerBalanceRows].reverse().find((row) => row.date <= endDateKey)
      : ledgerBalanceRows[ledgerBalanceRows.length - 1];
    const periodClosingBalance = ledgerBalanceRows.length > 0
      ? this.normalizeAmount(ledgerClosingRow?.balance ?? periodOpeningBalance)
      : periodRows.length > 0
        ? this.normalizeAmount(Number((periodRows[periodRows.length - 1] as any).running_balance))
        : periodOpeningBalance;
    return {
      account,
      opening_balance: periodOpeningBalance,
      closing_balance: periodClosingBalance,
      transactions: periodRows.sort((a, b) => compareHistoryRows(b, a)),
    };
  }

  async getBook(accountId: string, startDate?: string, endDate?: string) {
    const account = await this.findById(accountId);
    const ledger = await this.accountingService.getLedger(account.ledger_account_id, startDate, endDate);
    const totalDebit = this.normalizeAmount(
      ledger.transactions.reduce((sum, row) => sum + Number(row.debit), 0),
    );
    const totalCredit = this.normalizeAmount(
      ledger.transactions.reduce((sum, row) => sum + Number(row.credit), 0),
    );
    return {
      book_type: account.account_type === 'CASH' || account.account_type === 'PETTY_CASH' ? 'CASH_BOOK' : 'BANK_BOOK',
      account,
      opening_balance: this.normalizeAmount(ledger.brought_forward_balance ?? 0),
      total_debit: totalDebit,
      total_credit: totalCredit,
      closing_balance: this.normalizeAmount(ledger.closing_balance),
      transactions: ledger.transactions,
    };
  }
}
