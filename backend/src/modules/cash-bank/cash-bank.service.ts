import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { EntityManager } from 'typeorm';
import { CashBankAccount } from './entities/cash-bank-account.entity';
import { AccountTransaction } from './entities/account-transaction.entity';
import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { AccountTransactionType } from '../../shared/enums/account-transaction-type.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { JournalStatus } from '../../shared/enums/journal-status.enum';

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
  ) {}

  private async getPostedAssetBalance(manager: EntityManager, ledgerAccountId: string): Promise<number> {
    const result = await manager.getRepository(JournalEntryLine)
      .createQueryBuilder('line')
      .leftJoin('line.journal_entry', 'entry')
      .where('line.account_id = :ledgerAccountId', { ledgerAccountId })
      .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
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

  async postTransaction(
    accountId: string,
    type: AccountTransactionType,
    contraAccountId: string,
    amount: number,
    date: Date,
    description: string,
    idempotencyKey: string | undefined,
    userId: string,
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

      if (idempotencyKey) {
        const existing = await manager.getRepository(JournalEntry).findOne({ where: { idempotency_key: idempotencyKey }, relations: ['lines'] });
        if (existing) {
          this.assertTransactionPayloadMatches(existing, account, contra, type, transactionAmount, date, description);
          return { message: 'Transaction already processed', journal_entry: existing, account };
        }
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
        description: description?.trim() || type,
        transaction_date: date || new Date(),
      });
      await manager.save(transaction);
      return { message: 'Cash/Bank transaction posted successfully', journal_entry: journalEntry, account, transaction };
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
    return new Date(value || new Date()).toISOString();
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
  async getTransactions(accountId: string) {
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
      .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
      .orderBy('transaction.transaction_date', 'DESC')
      .addOrderBy('transaction.created_at', 'DESC')
      .getMany();
    return {
      account,
      transactions: transactions.map((transaction: AccountTransaction & { journal_entry?: JournalEntry }) => ({
        ...transaction,
        journal_id: transaction.reference_id,
        entry_number: transaction.journal_entry?.entry_number ?? null,
        source_type: transaction.journal_entry?.source_type ?? null,
        source_id: transaction.journal_entry?.source_id ?? null,
        journal_entry: undefined,
      })),
    };
  }

  async getBook(accountId: string, startDate?: string, endDate?: string) {
    const account = await this.findById(accountId);
    const ledger = await this.accountingService.getLedger(account.ledger_account_id, startDate, endDate);
    return {
      book_type: account.account_type === 'CASH' || account.account_type === 'PETTY_CASH' ? 'CASH_BOOK' : 'BANK_BOOK',
      account,
      opening_balance: ledger.brought_forward_balance ?? 0,
      total_debit: ledger.transactions.reduce((sum, row) => sum + Number(row.debit), 0),
      total_credit: ledger.transactions.reduce((sum, row) => sum + Number(row.credit), 0),
      closing_balance: ledger.closing_balance,
      transactions: ledger.transactions,
    };
  }
}
