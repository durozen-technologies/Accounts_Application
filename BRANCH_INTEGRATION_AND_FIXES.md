# Branch Integration, Conflicts & Fixes Reference (`dev`)

This document records the branch consolidation, merge conflicts, build/lint/test errors, database migration issues, and environment setup resolved to produce a working `dev` branch.

---

## 1. Branch Consolidation Summary

### Initial State Across Remote Branches
- **Stale default branches**: `origin/main` was at `Initial commit` (47 commits behind `origin/sync-review`), and `origin/master` was 36 commits behind `origin/sync-review`.
- **Unresolved conflict markers**: `<<<<<<< HEAD` markers were already committed in `README.md` on 5 older branches (`origin/integrate-teammate-dev`, `origin/member-3-fixes`, `origin/member-4`, `origin/nithya`, `origin/teammate-dev`).
- **Diverged active branches**:
  - `origin/sync-review` had the latest Member 4 + integration work.
  - `origin/member-4` had 1 unmerged commit (`281f8b9`) that merged cleanly into `origin/sync-review`.
  - `origin/identity-audit-work` (which already included `origin/nithya` and `origin/member5-dev` as ancestors) had 7 unmerged commits and conflicted on 17 files with `origin/sync-review`.

### How `dev` Was Built
1. Created `dev` from `origin/sync-review`.
2. Merged `origin/member-4` cleanly (`--no-edit`).
3. Merged `origin/identity-audit-work` (bringing in `identity-audit-work`, `nithya`, and `member5-dev`) and resolved all 17 conflicts (`8cb662e`).

---

## 2. Merge Conflicts & Resolutions (17 Files)

### Root & Configuration
| File | Conflict | Resolution |
| --- | --- | --- |
| `README.md` | Divergent titles (`# DUROZEN ACCOUNTS` vs `# Accounts_Software`) | Standardized to `# DUROZEN ACCOUNTS (Accounts_Software)`. |
| `backend/package.json` | `build` script (`tsconfig.json` vs `tsconfig.build.json`) and test/migration scripts | Used `tsc -p tsconfig.build.json` and kept both migration test/deployment scripts and `test:e2e`. |
| `backend/src/database/data-source.ts` | `migrations` glob pattern + `migrationsTableName` + commented duplicate `dataSource` | Kept `export default new DataSource(...)` with `migrations: [__dirname + '/migrations/[0-9]*{.ts,.js}']` and `migrationsTableName: 'typeorm_migrations'`. |

### Backend Services & Tests
| File | Conflict | Resolution |
| --- | --- | --- |
| `backend/src/modules/accounting/accounting.service.ts` | Audit log payload formats, `postJournal` `transactionManager` vs idempotency retry, `reverseJournalEntry` FY/advisory-lock checks | Guarded `auditService` with `if (this.auditService)` using the structured audit payloads; wrapped `transactionManager` / `dataSource.transaction` inside the `23505` idempotency catch + `assertJournalPayloadMatches`; kept `reverseJournalEntry` with FY date validation and `pg_advisory_xact_lock`. |
| `backend/src/modules/expenses/expenses.service.ts` | Idempotency helpers vs active FY date validation helpers; `settleCreditExpense` transaction wrapper | Kept both idempotency helpers and `dateOnly` / `validateActiveFinancialYearDate` helpers; ran active FY check before the `try { return await this.dataSource.transaction(...) }` block. |
| `backend/src/modules/invoices/invoices.service.ts` | `cancelInvoice` simple `POSTED` check vs `receivablesService` allocation-release flow | Kept `origin/identity-audit-work` implementation that locks payment receipts, releases allocations, reverses journal entry, and logs detailed audit metadata. |
| `backend/src/modules/vendor-bills/vendor-bills.service.ts` | `TaxRate` / `TaxType` imports vs `generateDraftNumber` import | Kept all three imports. |
| `backend/src/modules/reports/reports.service.spec.ts` | `add/add` conflict between journal reversal tests and `getProfitLoss` date-validation tests | Combined both `describe` suites into one spec file. |

### Frontend Pages & Stores
| File | Conflict | Resolution |
| --- | --- | --- |
| `frontend/src/components/SessionActivityMonitor.tsx` | Mount `checkAuth()` restoration on browser refresh | Kept `HEAD` mount `checkAuth()` restoration with `/login` redirect when unauthenticated. |
| `frontend/src/store/auth.store.ts` | `code` / `isNetworkError` vs `retryAfter` / `retryAfterMs` on login errors | Combined all error fields (`code`, `isNetworkError`, `retryAfter`, `retryAfterMs`) in `AuthState` and `login()` catch handling. |
| `frontend/src/app/login/page.tsx` | `mapLoginError` + `hasSubmittedLoginRef` vs `lockTimer` + `429` countdown | Kept `hasSubmittedLoginRef`, `lockTimer`, `mapLoginError`, and `429` countdown handling together. |
| `frontend/src/app/page.tsx` | In-component `RecentJournalTx` types vs `sectionRequestIds`, `vendorCommitments`, `incomeExpenseTrend` | Kept `sectionRequestIds`, `vendorCommitments`, `incomeExpenseTrend`, and `Promise.resolve().then(...)` effect cleanup. |
| `frontend/src/app/accounting/page.tsx` | `OPENING` tab, COA modal, manual journals vs `ApiError` / `EMPTY_TRIAL_BALANCE` | Kept `HEAD` full feature set (`TRIAL_BALANCE`, `LEDGER`, `JOURNALS`, `COA`, `OPENING` tabs) with `type="button"` and `whitespace-nowrap` tab styling. |
| `frontend/src/app/audit/page.tsx` | `activeModule` vs `selectedModule` + `contextKey` prop pattern | Adopted `AuditPageContent` with `key={contextKey}` and `selectedModule`, plus `Promise.resolve().then(...)` effect wrapper and `optgroup` action filtering. |
| `frontend/src/app/payables/page.tsx` | Server wrapper (`PayablesClientPage` + `export const instant = false`) vs old monolithic client page | Kept the clean Server Component wrapper delegating to `payables/client-page.tsx`. |
| `frontend/src/app/payroll/page.tsx` | Typed state (`PayrollRunRecord[]`, `PayrollEmployeeRecord[]`) vs `payrollActionRunId` + `handleApprovePayroll` | Combined the typed state with `payrollActionRunId`, `handleApprovePayroll`, and `getApiErrorMessage`. |
| `frontend/src/app/reports/page.tsx` | `Promise.resolve().then(...)` effect wrapper loading all 5 report types | Kept the `HEAD` `Promise.resolve().then(...)` wrapper loading `PNL`, `BALANCE_SHEET`, `CASH_FLOW`, `VENDOR_LEDGER`, and `PAYROLL_REPORT`. |

---

## 3. Post-Merge Build, TypeScript, ESLint & Test Fixes (`05a008c`)

### TypeScript & Build Fixes
- **Backend (`tsc -p tsconfig.build.json`)**:
  - Restored `const count = await manager.count(JournalEntry);` in `reverseJournalEntry` inside `backend/src/modules/accounting/accounting.service.ts`.
  - Excluded `src/modules/customers/test-customer-verification.ts` from `backend/tsconfig.build.json`.
- **Frontend (`next build`)**:
  - Restored `interface LedgerTransaction` in `frontend/src/app/accounting/page.tsx`.
  - Imported `formatDate` from `../../lib/format` in `frontend/src/app/audit/page.tsx`.
  - Moved `RecentJournalLine` and `RecentJournalTx` to module scope in `frontend/src/app/page.tsx`.
  - Added `incentives` / `total_deductions` / `deductions` fields to `PayrollRunItem` and `PayrollEmployeeRecord` in `frontend/src/app/payroll/page.tsx`.
  - Configured `NEXT_PUBLIC_API_URL` (required at Next.js build time by `frontend/src/lib/api.ts`).

### ESLint Fixes (`npm --workspace=frontend run lint`)
- Replaced `useState<any[]>([])` with `useState<RecentJournalTx[]>([])` and replaced ref-touching callback properties inside `ageingCards` with `sectionKey` (`react-hooks/refs`) in `frontend/src/app/page.tsx`.
- Wrapped synchronous `setState` calls inside `Promise.resolve().then(...)` (`react-hooks/set-state-in-effect`) in `frontend/src/app/reports/page.tsx`.
- Result: **0 errors** (2 pre-existing `react-hooks/exhaustive-deps` warnings remain in `frontend/src/app/vendor-debit-notes/page.tsx`).

### Backend Unit Test Fixes (`npx --workspace=backend vitest run`)
- `backend/src/app.controller.spec.ts`: Replaced `@nestjs/testing` (not installed) with direct `AppController` + `AppService` instantiation using `vitest`.
- `backend/src/modules/auth/auth.service.spec.ts`: Added `loginLockService` mock and updated failed-login assertions to verify `loginLockService.recordFailedLogin(...)`.
- `backend/src/modules/expenses/expenses.service.spec.ts`: Provided `companyService.getActiveFinancialYear` mock to `ExpensesService` test instances.
- `backend/src/modules/expenses/recurring-expense.service.spec.ts`: Added `query` and `count` mocks to `txManager` for `generateDraftNumber`.
- `backend/src/modules/payables/payables.service.spec.ts`: Added `start_date` and `end_date` to mocked `getActiveFinancialYear()` responses.
- `backend/src/modules/reports/reports.service.spec.ts`: Updated `getProfitLoss` query assertions to expect `entry.status IN (:...statuses)` with `[JournalStatus.POSTED, JournalStatus.REVERSED]`.
- Result: **27/27 test files passed (456/456 tests passed)**.

---

## 4. Database & Migration Fixes

- **Out-of-order migration removed (`adb14e3`)**:
  - `1764500000001-AddDraftNumberToVendorBills.ts` had a timestamp earlier than `1795167913012-InitialSchema.ts`, causing `migration:run` on a fresh database to fail with `Error: vendor_bills table does not exist`.
  - Removed it because `1796102400000-AddAutomaticDraftNumbers.ts` already adds `draft_number` and its unique index to both `vendor_bills` and `expenses` with `IF NOT EXISTS`.
  - Verified all **29 remaining migrations** execute cleanly on a fresh PostgreSQL database.
- **Missing `user_sessions` table on seeded DB**:
  - `backend/src/database/seeds/seed.ts` only synchronizes a subset of entities, which left `user_sessions` missing and caused `POST /api/v1/auth/login` to return HTTP `500` (`relation "user_sessions" does not exist`).
  - Synchronizing all compiled entities (`backend/dist/modules/**/*.entity.js`) or running migrations resolves this.

---

## 5. Repo Hygiene & Root Environment Setup (`d1a92a7`, `ddbf73c`)

- Untracked `backend/tsconfig.tsbuildinfo` and `backend/tsconfig.build.tsbuildinfo` and added `*.tsbuildinfo` to `backend/.gitignore`.
- Removed hardcoded fallback DB passwords (`'user'`, `'12345'`) from `backend/src/database/seeds/seed.ts` and `backend/src/modules/customers/test-customer-verification.ts`.
- Added root `.example.env` documenting all required keys (`DB_*`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `EMPLOYEE_DATA_ENCRYPTION_KEY`, `PORT`, `BACKEND_URL`, `FRONTEND_URL`, `NEXT_PUBLIC_API_URL`, `ENABLE_AUTOMATIC_FY_CLOSING`, `TRUST_PROXY`).
- Updated `backend/src/app.module.ts` (`envFilePath: ['.env', '../.env']`) and `scripts/dev.js` to load the root `.env` and assign port `3000` to Frontend and `4000` to Backend.

---

## 6. Local Setup & Verification Commands

1. Copy `.example.env` to `.env` at the repo root and set `DB_PASSWORD`, a 32+ char `JWT_SECRET`, and a Base64-encoded 32-byte `EMPLOYEE_DATA_ENCRYPTION_KEY`.
2. Ensure PostgreSQL database `S_Account_db` exists, run migrations or entity sync, and seed initial data:
   ```bash
   npm install
   npm --workspace=backend run seed
   ```
3. Run builds, tests, and dev servers:
   ```bash
   npm --workspace=backend run build
   npx --workspace=backend vitest run
   npm --workspace=frontend run build
   npm --workspace=frontend run lint
   npm run dev
   ```
4. Seeded login credentials:
   - **CEO**: `admin@durozen.com` / `Admin@123`
   - **Accountant**: `accountant@durozen.com` / `Accountant@123`
