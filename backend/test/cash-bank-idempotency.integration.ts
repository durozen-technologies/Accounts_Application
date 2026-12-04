import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { CashBankService } from '../src/modules/cash-bank/cash-bank.service';
import { AccountingService } from '../src/modules/accounting/accounting.service';
import { User } from '../src/modules/users/entities/user.entity';
import { ChartOfAccounts } from '../src/modules/accounting/entities/chart-of-accounts.entity';
import { JournalEntry } from '../src/modules/accounting/entities/journal-entry.entity';
import { AccountTransaction } from '../src/modules/cash-bank/entities/account-transaction.entity';
import { CashBankAccount } from '../src/modules/cash-bank/entities/cash-bank-account.entity';
import { FinancialYear } from '../src/modules/company/entities/financial-year.entity';
import { AccountTransactionType } from '../src/shared/enums/account-transaction-type.enum';
import { AccountType } from '../src/shared/enums/account-type.enum';
import { CashBankAccountType } from '../src/shared/enums/cash-bank-account-type.enum';
import { FinancialYearStatus } from '../src/shared/enums/financial-year-status.enum';
import { JournalSourceType } from '../src/shared/enums/journal-source-type.enum';
import { JournalStatus } from '../src/shared/enums/journal-status.enum';
import { Role } from '../src/shared/enums/role.enum';
import { UserStatus } from '../src/shared/enums/user-status.enum';

const expectedDatabase = 'durozen_test';
const expectedHost = 'localhost';
const expectedPort = 5432;
const tag = `M4-CB-IDEMP-${Date.now()}`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  assert(process.env.DB_NAME === expectedDatabase, `Refusing integration test for DB_NAME=${process.env.DB_NAME}`);
  assert((process.env.DB_HOST || expectedHost) === expectedHost, 'Refusing integration test for non-local DB_HOST');
  assert(Number(process.env.DB_PORT || expectedPort) === expectedPort, 'Refusing integration test for non-5432 DB_PORT');

  const app = await NestFactory.create(AppModule, { logger: false });
  const dataSource = app.get(DataSource);
  const cashBankService = app.get(CashBankService);
  const accountingService = app.get(AccountingService);
  const userRepository = dataSource.getRepository(User);
  const financialYearRepository = dataSource.getRepository(FinancialYear);
  const coaRepository = dataSource.getRepository(ChartOfAccounts);
  const journalRepository = dataSource.getRepository(JournalEntry);
  const transactionRepository = dataSource.getRepository(AccountTransaction);
  const cashBankRepository = dataSource.getRepository(CashBankAccount);
  let user: User | undefined;
  let sourceAccount: CashBankAccount | undefined;
  let destinationAccount: CashBankAccount | undefined;
  let sourceLedger: ChartOfAccounts | undefined;
  let destinationLedger: ChartOfAccounts | undefined;
  let contraLedger: ChartOfAccounts | undefined;
  let financialYear: FinancialYear | undefined;
  let ownsFinancialYear = false;
  let passed = 0;

  const test = async (name: string, callback: () => Promise<void>) => {
    await callback();
    passed += 1;
    console.log(`PASS ${name}`);
  };

  try {
    const identity = await dataSource.query('SELECT current_database() AS database, inet_server_addr() AS host, inet_server_port() AS port');
    console.log(JSON.stringify({ runtimeDatabase: identity[0] }));
    assert(identity[0].database === expectedDatabase, 'Runtime database identity mismatch');
    assert(identity[0].host === '127.0.0.1' || identity[0].host === '::1', 'Runtime host is not local');
    assert(Number(identity[0].port) === expectedPort, 'Runtime PostgreSQL port mismatch');

    financialYear = await financialYearRepository.findOne({ where: { status: FinancialYearStatus.ACTIVE } }) || undefined;
    if (!financialYear) {
      financialYear = await financialYearRepository.save(financialYearRepository.create({
        name: tag,
        start_date: new Date('2026-01-01'),
        end_date: new Date('2026-12-31'),
        status: FinancialYearStatus.ACTIVE,
      }));
      ownsFinancialYear = true;
    }
    const transactionDate = new Date(financialYear.start_date);

    user = await userRepository.save(userRepository.create({
      name: tag,
      email: `${tag.toLowerCase()}@example.test`,
      password_hash: 'integration-only',
      role: Role.CEO,
      status: UserStatus.ACTIVE,
    }));
    sourceLedger = await coaRepository.save(coaRepository.create({
      code: `${tag}-SRC`,
      name: `${tag} Source Cash Ledger`,
      account_type: AccountType.ASSET,
      is_system_account: false,
      is_active: true,
    }));
    destinationLedger = await coaRepository.save(coaRepository.create({
      code: `${tag}-DST`,
      name: `${tag} Destination Bank Ledger`,
      account_type: AccountType.ASSET,
      is_system_account: false,
      is_active: true,
    }));
    contraLedger = await coaRepository.save(coaRepository.create({
      code: `${tag}-CONTRA`,
      name: `${tag} Contra Ledger`,
      account_type: AccountType.INCOME,
      is_system_account: false,
      is_active: true,
    }));
    sourceAccount = await cashBankRepository.save(cashBankRepository.create({
      account_name: `${tag} Source`,
      account_type: CashBankAccountType.CASH,
      opening_balance: 0,
      current_balance: 0,
      ledger_account_id: sourceLedger.id,
      is_active: true,
    }));
    destinationAccount = await cashBankRepository.save(cashBankRepository.create({
      account_name: `${tag} Destination`,
      account_type: CashBankAccountType.CURRENT_ACCOUNT,
      opening_balance: 0,
      current_balance: 0,
      ledger_account_id: destinationLedger.id,
      is_active: true,
    }));

    await accountingService.postJournalEntry({
      narration: tag,
      posting_date: transactionDate,
      source_type: JournalSourceType.MANUAL,
      financial_year_id: financialYear.id,
      created_by_id: user.id,
      idempotency_key: `${tag}-OPENING-SOURCE`,
      lines: [
        { account_id: sourceLedger.id, debit: 10000, credit: 0 },
        { account_id: contraLedger.id, debit: 0, credit: 10000 },
      ],
    });
    await accountingService.postJournalEntry({
      narration: tag,
      posting_date: transactionDate,
      source_type: JournalSourceType.MANUAL,
      financial_year_id: financialYear.id,
      created_by_id: user.id,
      idempotency_key: `${tag}-OPENING-DESTINATION`,
      lines: [
        { account_id: destinationLedger.id, debit: 5000, credit: 0 },
        { account_id: contraLedger.id, debit: 0, credit: 5000 },
      ],
    });

    await test('concurrent identical Cash/Bank transaction and successful retry are idempotent', async () => {
      const key = `${tag}-RECEIPT`;
      const request = () => cashBankService.postTransaction(
        sourceAccount!.id,
        AccountTransactionType.RECEIPT,
        contraLedger!.id,
        125,
        transactionDate,
        tag,
        key,
        user!.id,
      );
      const [first, second] = await Promise.all([request(), request()]);
      const retry = await request();
      assert(first.journal_entry.id === second.journal_entry.id, 'Concurrent transaction callers returned different journals');
      assert(retry.journal_entry.id === first.journal_entry.id, 'Successful retry returned a different journal');
      assert(await journalRepository.count({ where: { idempotency_key: key } }) === 1, 'Duplicate transaction journals were created');
      assert(await transactionRepository.count({ where: { account_id: sourceAccount!.id, reference_id: first.journal_entry.id } }) === 1, 'Duplicate AccountTransaction rows were created');
    });

    await test('concurrent same-key different-payload transaction has one winner', async () => {
      const key = `${tag}-PAYLOAD-RACE`;
      const results = await Promise.allSettled([
        cashBankService.postTransaction(sourceAccount!.id, AccountTransactionType.RECEIPT, contraLedger!.id, 100, transactionDate, `${tag}-A`, key, user!.id),
        cashBankService.postTransaction(sourceAccount!.id, AccountTransactionType.RECEIPT, contraLedger!.id, 200, transactionDate, `${tag}-B`, key, user!.id),
      ]);
      assert(results.filter((result) => result.status === 'fulfilled').length === 1, 'Expected exactly one payload winner');
      assert(results.filter((result) => result.status === 'rejected').length === 1, 'Expected the losing payload to be rejected');
      assert(await journalRepository.count({ where: { idempotency_key: key } }) === 1, 'Payload race created duplicate journals');
    });

    await test('concurrent identical internal transfers update balances once', async () => {
      const key = `${tag}-TRANSFER`;
      const sourceLedgerBefore = await accountingService.getLedger(sourceLedger!.id);
      const destinationLedgerBefore = await accountingService.getLedger(destinationLedger!.id);
      const request = () => cashBankService.transfer(
        sourceAccount!.id,
        destinationAccount!.id,
        300,
        transactionDate,
        tag,
        key,
        user!.id,
      );
      const [first, second] = await Promise.all([request(), request()]);
      assert(first.journal_entry.id === second.journal_entry.id, 'Concurrent transfer callers returned different journals');
      assert(await journalRepository.count({ where: { idempotency_key: key } }) === 1, 'Duplicate transfer journals were created');
      const sourceAfter = await cashBankRepository.findOneByOrFail({ id: sourceAccount!.id });
      const destinationAfter = await cashBankRepository.findOneByOrFail({ id: destinationAccount!.id });
      assert(Number(sourceAfter.current_balance) === Number(sourceLedgerBefore.closing_balance) - 300, `Source balance changed incorrectly: ${sourceAfter.current_balance}`);
      assert(Number(destinationAfter.current_balance) === Number(destinationLedgerBefore.closing_balance) + 300, `Destination balance changed incorrectly: ${destinationAfter.current_balance}`);
      assert(await transactionRepository.count({ where: { reference_id: first.journal_entry.id } }) === 2, 'Transfer history was duplicated or incomplete');
    });

    await test('database uniqueness resolves a concurrent AccountingService journal race', async () => {
      const key = `${tag}-JOURNAL-RACE`;
      const dto = {
        narration: `${tag}-JOURNAL-RACE`,
        posting_date: transactionDate,
        source_type: JournalSourceType.MANUAL,
        financial_year_id: financialYear!.id,
        created_by_id: user!.id,
        idempotency_key: key,
        lines: [
          { account_id: sourceLedger!.id, debit: 11, credit: 0 },
          { account_id: contraLedger!.id, debit: 0, credit: 11 },
        ],
      };
      const results = await Promise.all([accountingService.postJournalEntry(dto), accountingService.postJournalEntry(dto)]);
      assert(results[0].id === results[1].id, 'Unique-key race returned different journal IDs');
      assert(await journalRepository.count({ where: { idempotency_key: key } }) === 1, 'Database uniqueness did not prevent duplicate journals');
    });

    await test('failed transfer posting rolls back balances and history', async () => {
      const key = `${tag}-ROLLBACK`;
      const sourceBefore = await cashBankRepository.findOneByOrFail({ id: sourceAccount!.id });
      const destinationBefore = await cashBankRepository.findOneByOrFail({ id: destinationAccount!.id });
      const sourceTransactionsBefore = await transactionRepository.count({ where: { account_id: sourceAccount!.id } });
      const destinationTransactionsBefore = await transactionRepository.count({ where: { account_id: destinationAccount!.id } });
      const originalPostJournalEntry = accountingService.postJournalEntry;
      (accountingService as any).postJournalEntry = async () => { throw new Error('forced integration journal failure'); };
      try {
        await cashBankService.transfer(sourceAccount!.id, destinationAccount!.id, 50, transactionDate, tag, key, user!.id)
          .then(() => { throw new Error('Failed transfer unexpectedly succeeded'); })
          .catch((error) => {
            assert(error instanceof Error && error.message === 'forced integration journal failure', `Unexpected rollback error: ${error}`);
          });
      } finally {
        (accountingService as any).postJournalEntry = originalPostJournalEntry;
      }
      const sourceAfter = await cashBankRepository.findOneByOrFail({ id: sourceAccount!.id });
      const destinationAfter = await cashBankRepository.findOneByOrFail({ id: destinationAccount!.id });
      assert(Number(sourceAfter.current_balance) === Number(sourceBefore.current_balance), 'Failed transfer changed source balance');
      assert(Number(destinationAfter.current_balance) === Number(destinationBefore.current_balance), 'Failed transfer changed destination balance');
      assert(await journalRepository.count({ where: { idempotency_key: key } }) === 0, 'Failed transfer left a journal');
      assert(await transactionRepository.count({ where: { account_id: sourceAccount!.id } }) === sourceTransactionsBefore, 'Failed transfer left source transaction history');
      assert(await transactionRepository.count({ where: { account_id: destinationAccount!.id } }) === destinationTransactionsBefore, 'Failed transfer left destination transaction history');
    });

    console.log(JSON.stringify({ status: 'PASS', database: expectedDatabase, tests: passed }));
  } finally {
    if (user) {
      await transactionRepository.delete({ account_id: sourceAccount?.id });
      await transactionRepository.delete({ account_id: destinationAccount?.id });
      await journalRepository.delete({ created_by_id: user.id });
      if (sourceAccount) await cashBankRepository.delete({ id: sourceAccount.id });
      if (destinationAccount) await cashBankRepository.delete({ id: destinationAccount.id });
      if (sourceLedger) await coaRepository.delete({ id: sourceLedger.id });
      if (destinationLedger) await coaRepository.delete({ id: destinationLedger.id });
      if (contraLedger) await coaRepository.delete({ id: contraLedger.id });
      if (ownsFinancialYear && financialYear) await financialYearRepository.delete({ id: financialYear.id });
      await dataSource.query('DELETE FROM audit_logs WHERE user_id = $1', [user.id]);
      await userRepository.delete({ id: user.id });
    }
    await app.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
