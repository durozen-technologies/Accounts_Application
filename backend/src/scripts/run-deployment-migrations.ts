import 'reflect-metadata';
import { existsSync, statSync } from 'fs';
import { spawnSync } from 'child_process';
import { lookup } from 'dns/promises';
import { DataSource, QueryRunner } from 'typeorm';
import { MigrationExecutor } from 'typeorm/migration/MigrationExecutor';
import deploymentDataSource from '../database/deployment-data-source';

const APPROVED_MIGRATIONS = [
  'AddEmployeeEmploymentHistory1796500000000',
  'AddPayrollEmploymentDayBreakdown1796500000001',
  'AddSalaryPaymentIdempotencyKey1796600000000',
  'AddPayrollRefundAndReversalLinks1796600000001',
];
const EXPECTED_REGISTERED_MIGRATIONS = [
  'InitialSchema1795167913012',
  'AddGstComplianceFields1795167914013',
  'AddUserTokenVersion1795400000000',
  'AddAuthenticationSessionSchema1795401000000',
  'AddCustomerPaymentFields1795402000000',
  'AddBankStatementReconciliation1795403000000',
  'AddVendorBillItcClassification1795404000000',
  'CompleteExpenseIntegrationFields1795406000000',
  'AddBankStatementMatchUniqueness1795407000000',
  'AddOtherCashEquivalentAccountType1795408000000',
  'AddVendorBankVerificationFields1795409000000',
  'AddExpensePaymentsAndFixedAssets1795410000000',
  'AddAccountantReversalPermission1795673000000',
  'AddUnallocatedAmountToCustomerPayments1795775577489',
  'AddJournalEntryReversalPermission1795867800000',
  'ReplaceGlobalReversalPermissionWithPagePermissions1795871400000',
  'AddVendorDebitNotesEligibleItcAndPaymentIdempotency1795872000000',
  'AddIdempotencyKeyToCustomerPayments1796040000000',
  'AddAutomaticDraftNumbers1796102400000',
  'BackfillDraftNumbers1796103000000',
  'AddEmployeeIncentivesColumn1796190753060',
  'AddEmployeeDeductionsColumn1796190753061',
  'CreateEmployeeSalaryAdvances1796190753062',
  'CreateEmployeeSalaryAdvanceRecoveryAllocations1796190753063',
  'AddNotificationEventMetadata1796190753064',
  'AddEmployeeEmploymentHistory1796500000000',
  'AddPayrollEmploymentDayBreakdown1796500000001',
  'AddSalaryPaymentIdempotencyKey1796600000000',
  'AddPayrollRefundAndReversalLinks1796600000001',
];
const BACKUP_FILE = process.env.DEPLOYMENT_BACKUP_FILE;
const ADVISORY_LOCK_KEY = 1795407000000;
const PROTECTED_TABLES = [
  'users',
  'vendors',
  'vendor_bills',
  'expenses',
  'journal_entries',
  'cash_bank_accounts',
  'account_transactions',
];

type MigrationRow = { name: string; timestamp: string };
type TableCount = Record<string, string>;

function fail(message: string): never {
  throw new Error(message);
}

function validateBackup(): void {
  if (!BACKUP_FILE || !existsSync(BACKUP_FILE) || !statSync(BACKUP_FILE).isFile()) {
    fail('Deployment backup file is missing or is not a regular file.');
  }

  const result = spawnSync('pg_restore', ['--list', BACKUP_FILE], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error || result.status !== 0 || !/\bdbname:\s*S_Account_db\b/i.test(result.stdout || '')) {
    fail('pg_restore could not validate the deployment backup archive.');
  }
}

async function getMigrationRows(queryRunner: QueryRunner): Promise<MigrationRow[]> {
  return queryRunner.query('SELECT name, timestamp FROM "migrations" ORDER BY timestamp');
}

async function getRegisteredMigrationNames(dataSource: DataSource): Promise<string[]> {
  const names = dataSource.migrations.map((migration: any) => {
    if (typeof migration === 'function') return migration.name;
    return migration.name || migration.constructor?.name;
  });
  return names.sort((left, right) => migrationTimestamp(left) - migrationTimestamp(right));
}

function migrationTimestamp(name: string): number {
  const match = name.match(/(\d{13})$/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

async function getProtectedCounts(queryRunner: QueryRunner): Promise<TableCount> {
  const counts: TableCount = {};
  for (const table of PROTECTED_TABLES) {
    const result = await queryRunner.query(`SELECT count(*)::text AS count FROM "${table}"`);
    counts[table] = result[0].count;
  }
  return counts;
}

async function verifySchema(queryRunner: QueryRunner): Promise<void> {
  const tables = await queryRunner.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ANY($1::text[])`,
    [[
  'bank_statements',
  'bank_statement_lines',
  'vendor_bill_itc_classifications',
  'employee_inactive_periods',
  'payroll_runs',
  'salary_payments',
  'account_transactions',
]],
  );
  const actualTables = new Set(tables.map((row: { table_name: string }) => row.table_name));
  for (const table of ['bank_statements', 'bank_statement_lines', 'vendor_bill_itc_classifications']) {
    if (!actualTables.has(table)) fail(`Required table is missing after migration: ${table}`);
  }

  const expectedColumns: Record<string, string[]> = {
    vendors: ['bank_verification_status', 'bank_verified_by_id', 'bank_verified_at', 'bank_verification_notes'],
    vendor_bills: ['cess_amount', 'is_reverse_charge', 'itc_eligible', 'itc_blocked_reason', 'notes'],
    vendor_bill_items: ['cess_rate', 'cess_amount'],
    expenses: ['employee_id', 'attachment_path', 'recurring_frequency', 'next_recurring_date', 'recurring_end_date', 'is_fixed_asset', 'fixed_asset_account_id'],
    employees: [
  'employment_history_complete',
  'termination_effective_date',
],

payroll_items: [
  'active_days',
  'paid_inactive_days',
  'unpaid_inactive_days',
  'unpaid_salary_deduction',
],
payroll_runs: ['reversal_journal_entry_id'],
salary_payments: ['idempotency_key'],
account_transactions: ['salary_payment_id'],
  };
  for (const [table, columns] of Object.entries(expectedColumns)) {
    const rows = await queryRunner.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = $1 AND column_name = ANY($2::text[])`,
      [table, columns],
    );
    const actualColumns = new Set(rows.map((row: { column_name: string }) => row.column_name));
    for (const column of columns) {
      if (!actualColumns.has(column)) fail(`Required column is missing after migration: ${table}.${column}`);
    }
  }

  const nullablePayrollColumns = await queryRunner.query(
    `SELECT table_name, column_name, is_nullable
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND (table_name, column_name) IN (
         ('payroll_runs', 'reversal_journal_entry_id'),
         ('salary_payments', 'idempotency_key'),
         ('account_transactions', 'salary_payment_id')
       )`,
  );
  for (const column of nullablePayrollColumns) {
    if (column.is_nullable !== 'YES') {
      fail(`Expected nullable payroll link column: ${column.table_name}.${column.column_name}`);
    }
  }
  if (nullablePayrollColumns.length !== 3) {
    fail('Required nullable payroll reversal/refund columns are missing.');
  }

  const indexes = await queryRunner.query(
  `SELECT indexname FROM pg_indexes
   WHERE schemaname = 'public'
     AND indexname = ANY($1::text[])`,
  [[
    'idx_bank_statement_lines_statement_date',
    'idx_vendor_bill_itc_status',
    'uq_bank_statement_lines_matched_journal_line',
    'IDX_employee_inactive_periods_employee_from',
    'IDX_account_transactions_salary_payment_id',
  ]],
);

const actualIndexes = new Set(
  indexes.map((row: { indexname: string }) => row.indexname),
);

for (const index of [
  'idx_bank_statement_lines_statement_date',
  'idx_vendor_bill_itc_status',
  'uq_bank_statement_lines_matched_journal_line',
  'IDX_employee_inactive_periods_employee_from',
  'IDX_account_transactions_salary_payment_id',
]) {
  if (!actualIndexes.has(index)) {
    fail(`Required index is missing after migration: ${index}`);
  }
}

  const constraints = await queryRunner.query(
    `SELECT conname FROM pg_constraint
     WHERE connamespace = 'public'::regnamespace
       AND conname = ANY($1::text[])`,
    [['bank_statements_period_order', 'bank_statement_lines_amount_direction', 'bank_statement_lines_status_valid']],
  );
  const actualConstraints = new Set(constraints.map((row: { conname: string }) => row.conname));
  for (const constraint of ['bank_statements_period_order', 'bank_statement_lines_amount_direction', 'bank_statement_lines_status_valid']) {
    if (!actualConstraints.has(constraint)) fail(`Required constraint is missing after migration: ${constraint}`);
  }

  const uniquePayrollColumns = await queryRunner.query(
    `SELECT tc.table_name, kcu.column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON tc.constraint_schema = kcu.constraint_schema
      AND tc.constraint_name = kcu.constraint_name
      AND tc.table_name = kcu.table_name
     WHERE tc.constraint_schema = 'public'
       AND tc.constraint_type = 'UNIQUE'
       AND (tc.table_name, kcu.column_name) = ('salary_payments', 'idempotency_key')`,
  );
  if (uniquePayrollColumns.length !== 1) {
    fail('Required salary payment idempotency uniqueness constraint is missing.');
  }

  const foreignKeys = await queryRunner.query(
    `SELECT tc.table_name, kcu.column_name,
            ccu.table_name AS foreign_table_name,
            ccu.column_name AS foreign_column_name
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON tc.constraint_schema = kcu.constraint_schema
      AND tc.constraint_name = kcu.constraint_name
      AND tc.table_name = kcu.table_name
     JOIN information_schema.constraint_column_usage ccu
       ON tc.constraint_schema = ccu.constraint_schema
      AND tc.constraint_name = ccu.constraint_name
     WHERE tc.constraint_schema = 'public'
       AND tc.constraint_type = 'FOREIGN KEY'
       AND tc.table_name = ANY($1::text[])`,
    [
     [
  [
    'bank_statements',
    'bank_statement_lines',
    'vendor_bill_itc_classifications',
    'expenses',
    'employee_inactive_periods',
    'payroll_runs',
    'account_transactions',
  ],
],
    ],
  );
  const fkKeys = new Set(foreignKeys.map((row: any) => `${row.table_name}.${row.column_name}->${row.foreign_table_name}.${row.foreign_column_name}`));
  for (const key of [
    'bank_statements.bank_account_id->cash_bank_accounts.id',
    'bank_statements.imported_by_id->users.id',
    'bank_statement_lines.statement_id->bank_statements.id',
    'bank_statement_lines.matched_journal_line_id->journal_entry_lines.id',
    'vendor_bill_itc_classifications.vendor_bill_id->vendor_bills.id',
    'expenses.employee_id->employees.id',
    'expenses.fixed_asset_account_id->chart_of_accounts.id',
    'employee_inactive_periods.employee_id->employees.id',
'employee_inactive_periods.created_by_id->users.id',
    'payroll_runs.reversal_journal_entry_id->journal_entries.id',
    'account_transactions.salary_payment_id->salary_payments.id',
  ]) {
    if (!fkKeys.has(key)) fail(`Required foreign key is missing after migration: ${key}`);
  }
}

async function verifyIdentity(queryRunner: QueryRunner): Promise<void> {
  const identity = await queryRunner.query(
    'SELECT current_database() AS database, current_user AS username, inet_server_addr()::text AS host, inet_server_port() AS port',
  );
  const current = identity[0];
  const options = deploymentDataSource.options as { host: string; port: number; username: string };
  const resolvedHosts = await lookup(options.host, { all: true });
  const normalizeHost = (value: string) => value.replace(/\/\d+$/, '').replace(/^\[|\]$/g, '');
  const actualHost = normalizeHost(current.host);
  const hostMatches = actualHost === normalizeHost(options.host) || resolvedHosts.some((entry) => normalizeHost(entry.address) === actualHost);
  if (!hostMatches || Number(current.port) !== options.port || current.database !== 'S_Account_db' || current.username !== options.username) {
    fail('Connected database identity does not match the explicitly configured deployment target.');
  }
}

async function verifyMigrationPolicy(queryRunner: QueryRunner): Promise<void> {
  const registered = (await getRegisteredMigrationNames(deploymentDataSource)).sort(
    (left, right) => migrationTimestamp(left) - migrationTimestamp(right),
  );
  if (registered.length !== EXPECTED_REGISTERED_MIGRATIONS.length || registered.some((name, index) => name !== EXPECTED_REGISTERED_MIGRATIONS[index])) {
    fail(`Unexpected executable migration set: ${registered.join(', ')}`);
  }

  const applied = await getMigrationRows(queryRunner);
  const appliedNames = new Set(applied.map((migration) => migration.name));
  const pending = registered
    .filter((name) => !appliedNames.has(name))
    .sort((left, right) => migrationTimestamp(left) - migrationTimestamp(right));
  const expectedPending = APPROVED_MIGRATIONS
    .filter((name) => !appliedNames.has(name))
    .sort((left, right) => migrationTimestamp(left) - migrationTimestamp(right));
  if (pending.length !== expectedPending.length || pending.some((name, index) => name !== expectedPending[index])) {
    fail(`Unexpected pending migration set: ${pending.join(', ')}`);
  }
}
async function main(): Promise<void> {
  const preflightOnly = process.argv.includes('--preflight-only');

  if (!preflightOnly) {
    validateBackup();
  }

  await deploymentDataSource.initialize();
  const queryRunner = deploymentDataSource.createQueryRunner();
  let transactionStarted = false;
  let lockAcquired = false;
  try {
    await queryRunner.connect();
    await verifyIdentity(queryRunner);
    await verifyMigrationPolicy(queryRunner);
    const beforeCounts = await getProtectedCounts(queryRunner);
    if (process.argv.includes('--preflight-only')) {
      console.log('Deployment migration preflight succeeded; no migration was executed.');
      return;
    }

    await queryRunner.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    lockAcquired = true;
    await verifyIdentity(queryRunner);
    await verifyMigrationPolicy(queryRunner);
    await queryRunner.startTransaction();
    transactionStarted = true;
    const executor = new MigrationExecutor(deploymentDataSource, queryRunner);
    executor.transaction = 'none';
    await executor.executePendingMigrations();
    await verifySchema(queryRunner);
    const afterCounts = await getProtectedCounts(queryRunner);
    if (JSON.stringify(beforeCounts) !== JSON.stringify(afterCounts)) {
      fail('Protected business-record counts changed during migration execution.');
    }
    await queryRunner.commitTransaction();
    transactionStarted = false;
    console.log('Deployment migration preflight, migration execution and schema verification succeeded.');
  } catch (error) {
    if (transactionStarted && queryRunner.isTransactionActive) {
      await queryRunner.rollbackTransaction();
    }
    throw error;
  } finally {
    if (lockAcquired) {
      await queryRunner.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
    }
    await queryRunner.release();
    if (deploymentDataSource.isInitialized) await deploymentDataSource.destroy();
  }
}

main().catch((error: Error) => {
  console.error(`Deployment migration aborted: ${error.message}`);
  process.exitCode = 1;
});
