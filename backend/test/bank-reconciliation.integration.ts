import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
const cookieParser = require('cookie-parser');
import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { User } from '../src/modules/users/entities/user.entity';
import { FinancialYear } from '../src/modules/company/entities/financial-year.entity';
import { ChartOfAccounts } from '../src/modules/accounting/entities/chart-of-accounts.entity';
import { JournalEntry } from '../src/modules/accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../src/modules/accounting/entities/journal-entry-line.entity';
import { CashBankAccount } from '../src/modules/cash-bank/entities/cash-bank-account.entity';
import { BankStatement } from '../src/modules/cash-bank/entities/bank-statement.entity';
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
const apiBase = 'http://localhost:4001/api/v1';
const tag = `M4-INT-${Date.now()}`;
const email = `${tag.toLowerCase()}@example.test`;
const password = 'M4Integration!2026';
let activeApp: any;
let activeDataSource: DataSource | undefined;
let csrfTokenForRequests = '';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cookiesFrom(response: Response): string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return headers.getSetCookie?.() ?? (headers.get('set-cookie') ? [headers.get('set-cookie') as string] : []);
}

function mergeCookies(current: string[], response: Response): string[] {
  const merged = new Map(current.map((cookie) => [cookie.split('=', 1)[0], cookie]));
  cookiesFrom(response).forEach((cookie) => merged.set(cookie.split('=', 1)[0], cookie.split(';', 1)[0]));
  return [...merged.values()];
}

async function request(path: string, init: RequestInit = {}, cookies: string[] = []) {
  const headers = new Headers(init.headers);
  if (cookies.length) headers.set('cookie', cookies.join('; '));
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  if (init.method && !['GET', 'HEAD', 'OPTIONS'].includes(init.method.toUpperCase())) {
    headers.set('origin', 'http://localhost:3000');
    if (csrfTokenForRequests) headers.set('x-csrf-token', csrfTokenForRequests);
  }
  const response = await fetch(`${apiBase}${path}`, { ...init, headers });
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { response, body };
}

async function cleanup(dataSource: DataSource) {
  const user = await dataSource.query('SELECT id FROM users WHERE email = $1', [email]);
  if (!user.length) return;
  const userId = user[0].id;
  await dataSource.query(
    'DELETE FROM bank_statements WHERE bank_account_id IN (SELECT id FROM cash_bank_accounts WHERE account_name = $1)',
    [`${tag} Bank`],
  );
  await dataSource.query('DELETE FROM journal_entries WHERE narration = $1', [tag]);
  await dataSource.query('DELETE FROM cash_bank_accounts WHERE account_name = $1', [`${tag} Bank`]);
  await dataSource.query('DELETE FROM chart_of_accounts WHERE code IN ($1, $2)', [`${tag}-BANK`, `${tag}-OFFSET`]);
  await dataSource.query('DELETE FROM financial_years WHERE name = $1', [tag]);
  await dataSource.query('DELETE FROM audit_logs WHERE user_id = $1', [userId]);
  await dataSource.query('DELETE FROM notifications WHERE user_id = $1', [userId]);
  await dataSource.query('DELETE FROM user_sessions WHERE user_id = $1', [userId]);
  await dataSource.query('DELETE FROM users WHERE id = $1', [userId]);
}

async function main() {
  assert(process.env.DB_NAME === expectedDatabase, `Refusing fixture test for DB_NAME=${process.env.DB_NAME}`);
  assert((process.env.DB_HOST || expectedHost) === expectedHost, 'Refusing fixture test for non-local DB_HOST');
  assert(Number(process.env.DB_PORT || expectedPort) === expectedPort, 'Refusing fixture test for non-5432 DB_PORT');

  const app = await NestFactory.create(AppModule, { logger: false });
  activeApp = app;
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  await app.listen(4001);
  const dataSource = app.get(DataSource);
  activeDataSource = dataSource;

  try {

  const identity = await dataSource.query('SELECT current_database() AS database, inet_server_addr() AS host, inet_server_port() AS port');
  console.log(JSON.stringify({ runtimeDatabase: identity[0] }));
  assert(identity[0].database === expectedDatabase, 'Runtime database identity mismatch');
  assert(identity[0].host === '127.0.0.1' || identity[0].host === '::1', 'Runtime host is not local');
  assert(Number(identity[0].port) === expectedPort, 'Runtime PostgreSQL port mismatch');

  const userRepo = dataSource.getRepository(User);
  const fyRepo = dataSource.getRepository(FinancialYear);
  const coaRepo = dataSource.getRepository(ChartOfAccounts);
  const journalRepo = dataSource.getRepository(JournalEntry);
  const accountRepo = dataSource.getRepository(CashBankAccount);
  const statementRepo = dataSource.getRepository(BankStatement);

  const user = await userRepo.save(userRepo.create({ name: tag, email, password_hash: await bcrypt.hash(password, 4), role: Role.CEO, status: UserStatus.ACTIVE }));
  const fy = await fyRepo.save(fyRepo.create({ name: tag, start_date: new Date('2026-04-01'), end_date: new Date('2027-03-31'), status: FinancialYearStatus.ACTIVE }));
  const bankLedger = await coaRepo.save(coaRepo.create({ code: `${tag}-BANK`, name: `${tag} Bank Ledger`, account_type: AccountType.ASSET, is_system_account: false, is_active: true }));
  const offsetLedger = await coaRepo.save(coaRepo.create({ code: `${tag}-OFFSET`, name: `${tag} Offset Ledger`, account_type: AccountType.EQUITY, is_system_account: false, is_active: true }));
  const account = await accountRepo.save(accountRepo.create({ account_name: `${tag} Bank`, account_type: CashBankAccountType.CURRENT_ACCOUNT, bank_name: 'Test Bank', account_number: tag, ifsc_code: 'TEST0000001', opening_balance: 10000, current_balance: 10000, ledger_account_id: bankLedger.id, is_active: true }));

  const saveJournal = async (entryNumber: string, date: string, status: JournalStatus, debit: number, reversalOfId: string | null = null, bankCredit = 0) => journalRepo.save(journalRepo.create({ entry_number: entryNumber, source_type: JournalSourceType.MANUAL, source_id: null, narration: tag, posting_date: new Date(date), status, reversal_of_id: reversalOfId, financial_year_id: fy.id, created_by_id: user.id, lines: [
    { account_id: bankLedger.id, debit, credit: bankCredit },
    { account_id: offsetLedger.id, debit: bankCredit, credit: debit },
  ] }));
  await saveJournal(`${tag}-OPENING`, '2026-03-31', JournalStatus.POSTED, 10000);
  const postedJournal = await saveJournal(`${tag}-POSTED`, '2026-04-01', JournalStatus.POSTED, 1000);
  await saveJournal(`${tag}-OUTSTANDING`, '2026-04-02', JournalStatus.POSTED, 500);
  const reversedJournal = await saveJournal(`${tag}-REVERSED`, '2026-04-03', JournalStatus.REVERSED, 250);
  const concurrentJournal = await saveJournal(`${tag}-CONCURRENT`, '2026-04-04', JournalStatus.POSTED, 1000);
  const postedLine = postedJournal.lines[0] as JournalEntryLine;
  const reversedLine = reversedJournal.lines[0] as JournalEntryLine;
  const concurrentJournalLine = concurrentJournal.lines[0] as JournalEntryLine;

  let cookies: string[] = [];
  const csrf = await request('/auth/csrf');
  cookies = mergeCookies(cookies, csrf.response);
  csrfTokenForRequests = csrf.body?.csrfToken;
  assert(typeof csrfTokenForRequests === 'string' && csrfTokenForRequests.length > 0, 'CSRF token was not returned');
  const login = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, cookies);
  cookies = mergeCookies(cookies, login.response);
  assert(login.response.status === 200, `Test login failed: ${login.response.status}`);

  const unauthorized = await request(`/cash-bank/statements/account/${account.id}`);
  assert(unauthorized.response.status === 401, `Unauthorized request was not rejected: ${unauthorized.response.status}`);

  const csv = 'Date,Description,Reference,Debit,Credit,Balance\n2026-04-01,M4 TEST RECEIPT,M4-REF-1,0,1000,11000';
  const preview = await request('/cash-bank/statements/import/preview', { method: 'POST', body: JSON.stringify({ csv }) }, cookies);
  assert(preview.response.status === 201 && Array.isArray(preview.body?.headers) && Array.isArray(preview.body?.rows) && preview.body.rows.length === 1, `Preview failed: ${preview.response.status} ${JSON.stringify(preview.body)}`);
  const invalidPreview = await request('/cash-bank/statements/import/preview', { method: 'POST', body: JSON.stringify({ csv: 'Date,Description,Debit,Credit\nnot-a-date,,0,0' }) }, cookies);
  assert(invalidPreview.response.status === 400, `Malformed CSV was not rejected: ${invalidPreview.response.status}`);

  const invalidImport = await request('/cash-bank/statements/import', { method: 'POST', body: JSON.stringify({ bank_account_id: account.id, csv, opening_balance: 10000, closing_balance: 9999 }) }, cookies);
  assert(invalidImport.response.status === 400, `Invalid closing balance was not rejected: ${invalidImport.response.status}`);
  assert(await statementRepo.count({ where: { bank_account_id: account.id } }) === 0, 'Invalid closing balance created a statement');

  const imported = await request('/cash-bank/statements/import', { method: 'POST', body: JSON.stringify({ bank_account_id: account.id, csv, opening_balance: 10000, closing_balance: 11000 }) }, cookies);
  assert(imported.response.status === 201, `Import failed: ${imported.response.status}`);
  const statementId = imported.body.id;
  const statement = await statementRepo.findOne({ where: { id: statementId }, relations: ['lines'] });
  assert(statement?.lines?.length === 1, 'Persisted statement line count mismatch');
  const lineId = statement.lines[0].id;

  const duplicate = await request('/cash-bank/statements/import', { method: 'POST', body: JSON.stringify({ bank_account_id: account.id, csv, opening_balance: 10000, closing_balance: 11000 }) }, cookies);
  assert(duplicate.response.status === 409, `Duplicate import was not rejected: ${duplicate.response.status}`);
  assert(await statementRepo.count({ where: { bank_account_id: account.id } }) === 1, 'Duplicate import created a statement');

  const candidates = await request(`/cash-bank/statements/${lineId}/candidates`, {}, cookies);
  assert(candidates.response.status === 200, `Candidate lookup failed: ${candidates.response.status}`);
  assert(candidates.body.some((candidate: any) => candidate.id === postedLine.id), `Posted journal line was not suggested: ${JSON.stringify({ postedLineId: postedLine.id, candidates: candidates.body })}`);
  assert(!candidates.body.some((candidate: any) => candidate.id === reversedLine.id), 'Reversed journal line was suggested');

  const match = await request(`/cash-bank/statements/${lineId}/match`, { method: 'POST', body: JSON.stringify({ journal_line_id: postedLine.id }) }, cookies);
  assert(match.response.status === 201, `Match failed: ${match.response.status} ${JSON.stringify(match.body)}`);
  const duplicateMatch = await request(`/cash-bank/statements/${lineId}/match`, { method: 'POST', body: JSON.stringify({ journal_line_id: postedLine.id }) }, cookies);
  assert(duplicateMatch.response.status === 409, `Duplicate match was not rejected: ${duplicateMatch.response.status}`);
  const concurrentCsv = 'Date,Description,Reference,Debit,Credit,Balance\n2026-04-04,M4 TEST CONCURRENT A,M4-CONCURRENT-A,0,1000,12000\n2026-04-04,M4 TEST CONCURRENT B,M4-CONCURRENT-B,0,1000,13000';
  const concurrentImport = await request('/cash-bank/statements/import', { method: 'POST', body: JSON.stringify({ bank_account_id: account.id, csv: concurrentCsv, opening_balance: 11000, closing_balance: 13000 }) }, cookies);
  assert(concurrentImport.response.status === 201, `Concurrent-match statement import failed: ${concurrentImport.response.status}`);
  const concurrentStatement = await statementRepo.findOne({ where: { id: concurrentImport.body.id }, relations: ['lines'] });
  assert(concurrentStatement?.lines?.length === 2, 'Concurrent-match statement line count mismatch');
  const concurrentLineIds = concurrentStatement.lines.map((statementLine) => statementLine.id);
  assert(concurrentLineIds.length === 2, 'Concurrent-match statement line IDs were not available');
  const competingMatches = await Promise.all([
    request(`/cash-bank/statements/${concurrentLineIds[0]}/match`, { method: 'POST', body: JSON.stringify({ journal_line_id: concurrentJournalLine.id }) }, cookies),
    request(`/cash-bank/statements/${concurrentLineIds[1]}/match`, { method: 'POST', body: JSON.stringify({ journal_line_id: concurrentJournalLine.id }) }, cookies),
  ]);
  const competingStatuses = competingMatches.map((result) => result.response.status).sort((a, b) => a - b);
  assert(competingStatuses[0] === 201 && competingStatuses[1] === 409, `Concurrent duplicate match was not serialized: ${competingStatuses.join(',')}`);
  const concurrentPersisted = await statementRepo.findOne({ where: { id: concurrentImport.body.id }, relations: ['lines'] });
  assert(concurrentPersisted?.lines?.filter((statementLine) => statementLine.status === 'MATCHED').length === 1, 'Concurrent matching did not leave exactly one matched line');

  const reconciliation = await request(`/cash-bank/statements/${statementId}/reconcile`, { method: 'POST' }, cookies);
  assert(reconciliation.response.status === 201, `Reconciliation failed: ${reconciliation.response.status}`);
  assert(Number(reconciliation.body.difference) === 0, `Reconciliation difference was not zero: ${JSON.stringify(reconciliation.body)}`);
  const persisted = await statementRepo.findOneByOrFail({ id: statementId });
  assert(persisted.status === 'RECONCILED', 'Reconciled status was not persisted');

  const afterReconcile = await request(`/cash-bank/statements/${lineId}/unmatch`, { method: 'POST' }, cookies);
  assert(afterReconcile.response.status === 409, `Reconciled statement was modifiable: ${afterReconcile.response.status}`);
  const repeatedReconcile = await request(`/cash-bank/statements/${statementId}/reconcile`, { method: 'POST' }, cookies);
  assert(repeatedReconcile.response.status === 409, `Repeated reconciliation was not rejected: ${repeatedReconcile.response.status}`);

  const postedReversalJournal = await saveJournal(`${tag}-POSTED-REVERSAL`, '2026-04-01', JournalStatus.POSTED, 0, postedJournal.id, 1000);
  const postedReversalLine = postedReversalJournal.lines[0] as JournalEntryLine;
  const reversalCsv = 'Date,Description,Reference,Debit,Credit,Balance\n2026-04-01,M4 TEST POSTED REVERSAL,M4-REVERSAL,1000,0,10000';
  const reversalImport = await request('/cash-bank/statements/import', { method: 'POST', body: JSON.stringify({ bank_account_id: account.id, csv: reversalCsv, opening_balance: 11000, closing_balance: 10000 }) }, cookies);
  assert(reversalImport.response.status === 201, `Posted reversal statement import failed: ${reversalImport.response.status}`);
  const reversalStatement = await statementRepo.findOne({ where: { id: reversalImport.body.id }, relations: ['lines'] });
  assert(reversalStatement?.lines?.length === 1, 'Posted reversal statement line count mismatch');
  const reversalCandidates = await request(`/cash-bank/statements/${reversalStatement.lines[0].id}/candidates`, {}, cookies);
  assert(reversalCandidates.response.status === 200, `Posted reversal candidate lookup failed: ${reversalCandidates.response.status}`);
  assert(reversalCandidates.body.some((candidate: any) => candidate.id === postedReversalLine.id), 'Posted reversal journal line was not suggested');
  const reversedMatch = await request(`/cash-bank/statements/${reversalStatement.lines[0].id}/match`, { method: 'POST', body: JSON.stringify({ journal_line_id: postedReversalLine.id }) }, cookies);
  assert(reversedMatch.response.status === 201, `Posted reversal match failed: ${reversedMatch.response.status} ${JSON.stringify(reversedMatch.body)}`);

  const badOpeningCsv = 'Date,Description,Reference,Debit,Credit,Balance\n2026-04-02,M4 TEST WRONG OPENING,M4-REF-BAD-OPEN,0,200,11200';
  const clearedApr2Journal = await saveJournal(`${tag}-CLEARED-APR2`, '2026-04-02', JournalStatus.POSTED, 200);
  const clearedApr2Line = clearedApr2Journal.lines[0] as JournalEntryLine;
  const badOpeningImport = await request('/cash-bank/statements/import', { method: 'POST', body: JSON.stringify({ bank_account_id: account.id, csv: badOpeningCsv, opening_balance: 11000, closing_balance: 11200 }) }, cookies);
  assert(badOpeningImport.response.status === 201, `Bad opening statement import failed: ${badOpeningImport.response.status}`);
  const badOpeningMatch = await request(`/cash-bank/statements/${badOpeningImport.body.lines[0].id}/match`, { method: 'POST', body: JSON.stringify({ journal_line_id: clearedApr2Line.id }) }, cookies);
  assert(badOpeningMatch.response.status === 201, `Bad opening line match failed: ${badOpeningMatch.response.status}`);
  const badOpeningReconcile = await request(`/cash-bank/statements/${badOpeningImport.body.id}/reconcile`, { method: 'POST' }, cookies);
  assert(badOpeningReconcile.response.status === 400, `Mismatched opening balance was not rejected: ${badOpeningReconcile.response.status}`);
  const badOpeningUnmatch = await request(`/cash-bank/statements/${badOpeningImport.body.lines[0].id}/unmatch`, { method: 'POST' }, cookies);
  assert(badOpeningUnmatch.response.status === 201, `Cleanup unmatch failed: ${badOpeningUnmatch.response.status}`);

  const outstandingCsv = 'Date,Description,Reference,Debit,Credit,Balance\n2026-04-02,M4 TEST CLEARED DEPOSIT,M4-REF-2,0,200,10200';
  const outstandingImport = await request('/cash-bank/statements/import', { method: 'POST', body: JSON.stringify({ bank_account_id: account.id, csv: outstandingCsv, opening_balance: 10000, closing_balance: 10200 }) }, cookies);
  assert(outstandingImport.response.status === 201, `Outstanding transaction import failed: ${outstandingImport.response.status}`);
  const outstandingStatementId = outstandingImport.body.id;
  const outstandingLineId = outstandingImport.body.lines[0].id;
  const unmatchedReconcile = await request(`/cash-bank/statements/${outstandingStatementId}/reconcile`, { method: 'POST' }, cookies);
  assert(unmatchedReconcile.response.status === 400, `Unmatched statement was not rejected: ${unmatchedReconcile.response.status}`);
  const outstandingMatch = await request(`/cash-bank/statements/${outstandingLineId}/match`, { method: 'POST', body: JSON.stringify({ journal_line_id: clearedApr2Line.id }) }, cookies);
  assert(outstandingMatch.response.status === 201, `Outstanding cleared line match failed: ${outstandingMatch.response.status} ${JSON.stringify(outstandingMatch.body)}`);
  const outstandingReconcile = await request(`/cash-bank/statements/${outstandingStatementId}/reconcile`, { method: 'POST' }, cookies);
  assert(outstandingReconcile.response.status === 201 && Number(outstandingReconcile.body.difference) === 0 && Number(outstandingReconcile.body.outstanding_book?.net) === 500, `Outstanding transaction reconciliation failed: ${outstandingReconcile.response.status} ${JSON.stringify(outstandingReconcile.body)}`);

  const book = await request(`/cash-bank/accounts/${account.id}/book`, {}, cookies);
  assert(book.response.status === 200, `Book balance lookup failed: ${book.response.status}`);

  console.log(JSON.stringify({ status: 'PASS', statementId, outstandingStatementId, accountId: account.id, postedLineId: postedLine.id }));

  } finally {
    try {
      if (activeDataSource?.isInitialized) await cleanup(activeDataSource);
    } catch (cleanupError) {
      console.error(cleanupError instanceof Error ? cleanupError.message : cleanupError);
    } finally {
      if (activeApp) await activeApp.close();
      activeApp = undefined;
      activeDataSource = undefined;
    }
  }
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
