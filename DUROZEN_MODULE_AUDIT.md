# Durozen Customers, Sales & Receivables Audit

## Audit basis and safety

Primary source: *DUROZEN ACCOUNTS Final Developer-Ready SRS v1.0*, especially sections 2, 3.1, 4.2–4.4, 5, 6, 7, 9.1, and 11. The additional checks in the request (including GSTIN checksum and ₹5 lakh validations) are also included; the SRS itself does not prescribe a ₹5 lakh cap.

This is a snapshot of the implementation before fixes. The worktree already contained uncommitted changes in these modules; those changes were treated as the current implementation and preserved. No application server or database test was run. In particular, the customer verification script and e2e app bootstrap were not run because they can connect to the default local `S_Account_db`.

## A. Fully implemented (within the audited scope)

| Requirement | Evidence and qualification |
|---|---|
| Authenticated customer, invoice, and receipt APIs | `CustomersController`, `InvoicesController`, and `ReceivablesController` use JWT and role guards. The module controllers restrict access to CEO/Accountant; receipt reversal is CEO-only. |
| Common API envelope and HTTP exception formatting | `ResponseInterceptor` and `HttpExceptionFilter` provide standard success/error envelopes; `main.ts` enables DTO transformation and validation. Unknown DTO fields are stripped rather than rejected. |
| Basic customer required-field, email, mobile, state/state-code and duplicate prechecks | Customer DTOs and `CustomersService` validate these fields. GSTIN and mobile duplicate checks are application-level prechecks only, not database-enforced. |
| Opening-balance journal creation | Customer create/update posts balanced AR/Opening Equity journal adjustments inside the customer transaction. This is not sufficient to make all customer balances journal-derived or reconcilable. |
| Invoice draft/post flow, tax totals, official number format, PDF, cancellation, credit-note and history endpoints | Implemented in `InvoicesService` and its controller, with important limitations and correctness risks listed below. |
| Basic intra-/inter-state tax split, tax-after-discount calculation, allowed GST rates, quantity/rate checks and invoice rounding | Implemented in backend calculation logic and mirrored by the create-invoice preview. No focused automated tests establish parity or edge-case correctness. |
| Receipt creation with multi-invoice allocation, automatic FIFO allocation, unallocated advances, journal posting, PDF, history and reversal | Implemented in `ReceivablesService`; unallocated receipt amount is credited to Customer Advances rather than revenue. Allocation and consistency risks are listed below. |
| Receipt idempotency key persistence and retry lookup | A unique receipt idempotency key and retry matching exist. The frontend retains the same key after a failed request and sends it in the body and header. Concurrency and allocation consistency remain insufficiently protected. |
| Ageing buckets and due-date-today classification | Receivables and customer-ledger calculations classify due date equal to today as Current and use 1–30 / 31–60 / 61–90 / >90 overdue ranges. |

## B. Partially implemented requirements

| Requirement | Existing implementation | Gap / exact change needed | Impact and validation/tests |
|---|---|---|---|
| Customer master and duplicate validation | `backend/src/modules/customers/dto/*`, `customers.service.ts`, `entities/customer.entity.ts`; `frontend/src/app/customers/page.tsx` | Frontend checks GSTIN length only; backend checks format but not checksum or GSTIN/state-code agreement. Mobile/GSTIN uniqueness is not protected against concurrent creates because the columns are not unique. Add checksum/state consistency validation and database-backed uniqueness through a safe schema migration. | Frontend + API + DB. Test valid/invalid checksums, state mismatch, duplicate sequential and concurrent create; handle unique-constraint conflicts as 409. |
| Customer opening balance and ledger | `customers.service.ts`, `accounting.service.ts`, `customer.entity.ts` | Opening adjustments are journaled, but later customer statement balances are computed from document fields rather than posted journal lines. Opening-balance updates have no customer audit event; negative/customer-credit opening balances cannot be represented. | Backend/accounting + schema/product decision. Test create/update journal debit/credit and customer/control-account reconciliation. |
| Invoice creation and calculation | `invoices.service.ts`, `dto/invoice.dto.ts`, `frontend/src/app/invoices/new/page.tsx` | Frontend and backend largely use the same order, but there are no parity tests; both line discount fields can be supplied and the percentage silently takes precedence. Place-of-supply matching is brittle in the frontend and PDF. Rounding is hard-coded. The create form submits an empty optional `supply_date`, which fails date validation. | Frontend/API/business logic. Normalize optional dates, reject or define simultaneous discounts, share/test calculation rules, validate POS using state codes, and test rendered tax split. |
| Invoice numbering and posting idempotency | `invoices.service.ts`, `invoice.entity.ts`, `accounting.service.ts` | Posting an already-posted invoice returns the existing result, and the journal has an idempotency key. Number allocation uses a count without a financial-year sequence lock; concurrent posts can collide and return a database error. Journal entry numbering has the same count-based race. | Backend/DB. Use a serialized sequence strategy and return deterministic retry results; test parallel posting in an isolated PostgreSQL DB. |
| Receipt allocation, advances, and consistency | `receivables.service.ts`, `payment-allocation.entity.ts`, receipt DTO | Multi-invoice and advance allocation exist, but advance allocations do not aggregate duplicate invoice IDs or lock/re-read invoices. Receipt validations are mostly server-side; receipt creation posts immediately rather than exposing a separate draft/review state. | Backend/DB/workflow. Aggregate and validate allocations under row locks, constrain duplicate allocation rows, test concurrent over-allocation and advance posting/reversal. |
| Frontend loading, errors, retry and duplicate-submit behavior | Customer, invoice and receivables pages | Submit buttons are disabled while selected submissions are pending, and receipt/invoice-payment keys are retained after errors. Several list/detail load failures only go to `console.error`, leaving indistinguishable empty data; customer/invoice creation has no request idempotency key. | Frontend/API. Add visible error/retry states and test timeout/retry and repeated submit behavior. |
| Customer ledger and receivables views | `customers.service.ts`, `receivables.service.ts` and corresponding pages | Invoice balances, customer summaries, receipts, credits and ageing are displayed, but the customer statement ledger credits the full receipt amount even when some is unallocated. This makes its running balance disagree with the allocated-payment outstanding summary. | Backend/frontend financial display. Show only allocated receipt credit in AR ledger; keep the unallocated advance separately; test receipt split and reconciliation. |
| Invoice/receipt history and PDF | Invoice and receivables services/pages | PDFs and history exist, but invoice/receipt PDFs embed company and bank particulars and invoice PDF infers interstate status from a literal Tamil Nadu string. The generated document can therefore disagree with company settings, state codes, or configured accounts. | Backend/PDF. Source company/account data from settings and classify POS with the same tax helper; verify output for intra/inter-state and alternate company configuration. |

## C. Missing requirements / coverage

1. **Automated workflow tests:** there are no focused customer, invoice or receivables unit/integration suites or module test scripts. The customer verification script is a manual DB-connected script, not a safe automated suite. The existing e2e bootstrap imports the live application configuration and must not be run against `S_Account_db`.
2. **Required cases not covered by automated tests:** customer create/update validation, GSTIN checksum, duplicate/race validation, opening-balance journal and updates, invoice totals after discount/GST, invalid rate/date order/POS, invoice posting idempotency/numbering, outstanding/allocated vs unallocated advances, receipt multi-invoice allocation/retry/duplicate prevention, current-on-due-date ageing, PDF output and end-to-end ledger reconciliation.
3. **Database migrations:** the backend uses TypeORM `synchronize: true` and no migration files were found. The SRS requires version-controlled schema changes; adding uniqueness/foreign-key constraints without a migration and duplicate-data preflight risks existing data.
4. **Control-account reconciliation:** customer balances and ageing are reconstructed from customer/invoice/payment tables; no reconciliation verifies the customer subsidiary ledger against posted AR journal lines. Journal lines do not carry a customer dimension.
5. **Customer update audit trail:** customer edits, including opening-balance changes, do not log a customer audit event. The opening journal gives accounting traceability but not a complete customer-change history.
6. **Financial-year/date filtering and pagination for sales/receipt APIs:** invoice and receipt list endpoints return all records and do not expose the general date/filter/pagination contract described in the SRS.
7. **Receipt draft/review state:** receipt creation posts immediately; there is no separate receipt draft endpoint/state transition.
8. **Duplicate receipt semantics:** idempotency-key reuse is protected, but a semantically duplicated payment submitted with a different key is not detected by reference number or other business-key policy. The SRS does not define the exact duplicate key; establish one before enforcing it.
9. **Credit-note reversal/idempotency and tax validation:** credit notes are posted directly; no idempotency token or controlled credit-note reversal path was found. Submitted credit-note tax components are checked for arithmetic total, but not against the invoice’s jurisdiction/rates or remaining per-taxable-component limits.

## D. Incorrect / buggy / risky implementations

### Critical

1. **Receipt ledger overstates AR settlement (🐛).**
   - Requirement: customer balances are based on allocations; unallocated advances remain liabilities. SRS §§4.2, 4.4, 5.4.
   - Current: `backend/src/modules/customers/customers.service.ts`, `getLedger()` computes outstanding using allocated amounts but builds statement entries with `credit: p.amount`.
   - Wrong: an unallocated receipt portion reduces the statement running AR balance despite remaining in Customer Advances; statement and summary diverge.
   - Modify: `customers.service.ts` (and customer-ledger presentation only if its labels need clarification).
   - Change: credit AR only by the sum of receipt allocations; expose unallocated amount separately, and include only posted credit notes/payments.
   - Validate/test: receipt amount 100, allocations 60, advance 40 → ledger AR credit 60, advance 40, and running/summary balance reconcile.

2. **Advance allocation accepts repeated invoice IDs and can corrupt invoice balances (🐛).**
   - Requirement: receipt allocation must preserve invoice/payment balance consistency. SRS §§4.4, 5.3, 11.1.
   - Current: `backend/src/modules/receivables/receivables.service.ts`, `allocateAdvance()` loops DTO allocations independently and loads the same invoice repeatedly; the invoice balance is saved from stale values.
   - Wrong: duplicate allocations can each pass an individual balance check, create multiple allocation rows, and leave invoice `balance_due`/`amount_paid` inconsistent with the allocations and journal.
   - Modify: `receivables.service.ts`, `payment-allocation.entity.ts`, and a migration once migration support is in place.
   - Change: aggregate by invoice before validation, lock/re-read each invoice inside the transaction, update each once, and enforce a unique `(payment_id, invoice_id)` allocation key.
   - Validate/test: duplicate allocations that sum above balance must return 400 with no rows/journal changes; valid duplicate entries should either aggregate once or be explicitly rejected.

3. **Concurrent receipts can over-allocate invoices and lose cash/bank balance updates (🔴).**
   - Requirement: atomic posting, no duplicate submission, database consistency; SRS §§5.3, 9.1, 11.1.
   - Current: receipt checks invoice balances before its transaction and later writes stale invoice entities. `receiving_account.current_balance` is also read before the transaction and saved as an absolute value.
   - Wrong: two distinct receipts can both validate against the same balance; concurrent bank-account updates can overwrite one another. Receipt-number count allocation can also collide.
   - Modify: `receivables.service.ts`, sequence/schema support and associated migration.
   - Change: perform balance reads/checks/updates under pessimistic row locks in one transaction; update account balance atomically from the locked current row; allocate receipt numbers through a serialized financial-year sequence.
   - Validate/test: run parallel distinct-key receipts against a dedicated temporary PostgreSQL database and verify no overpayment, lost balance, duplicate number, or partial journal. Never run this against `S_Account_db`.

### High

4. **GSTIN checksum is not validated (⚠️/🐛).**
   - Requirement: GSTIN validation/checksum in the task; SRS §4.2 requires format.
   - Current: `backend/src/modules/customers/constants/indian-states.constant.ts` validates length/state/pattern only; customer frontend validates length and duplicates only.
   - Wrong: structurally valid but checksum-invalid GSTINs can be stored.
   - Modify: the state/GSTIN helper, customer DTO/service, `frontend/src/app/customers/page.tsx`.
   - Change: implement GSTIN check-digit validation and consistent client/server feedback; ensure GSTIN state prefix matches supplied state code.
   - Validate/test: known valid and altered-check-digit GSTINs, invalid state prefix, case/whitespace normalization.

5. **Customer duplicate checks are not race-safe (🔴).**
   - Requirement: duplicate checks should consider GSTIN and mobile. SRS §4.2.
   - Current: application prechecks in `customers.service.ts`; `customer.entity.ts` has non-unique mobile/GSTIN indexes.
   - Wrong: two concurrent requests can create duplicate customers; check-then-insert is not a uniqueness guarantee.
   - Modify: customer entity and a safe database migration; map unique violations to 409 in the service. Preflight existing data before adding constraints.
   - Validate/test: duplicate mobile/GSTIN sequential and concurrent requests; allow multiple null GSTINs.

6. **Credit-note and receipt operations have concurrency/idempotency gaps (🔴).**
   - Requirement: controlled accounting changes and financial posting idempotency. SRS §§4.3–4.4, 5.3.
   - Current: credit-note creation reads invoice balance before its transaction and has no retry key; cancellation similarly reads invoice before locking. Receipt key handling protects same-key receipt creation but does not solve concurrent different-key allocations.
   - Wrong: concurrent credits/cancellation can race; retrying a credit-note request can duplicate it if an outcome is uncertain.
   - Modify: `invoices.service.ts`, `invoices.controller.ts`, DTO/entity/migration, and receipt transaction logic.
   - Change: serialize invoice financial mutations under invoice row locks, validate remaining amount/tax within the transaction, and add idempotency for credit-note creation if the API contract supports it.
   - Validate/test: duplicate retry, concurrent credit note/payment/cancel, rollback atomicity, and balanced journal checks.

7. **Invoice numbering is count-based and vulnerable to concurrency (🔴).**
   - Requirement: unique financial-year invoice numbers; drafts do not consume statutory numbers. SRS §4.3.
   - Current: `InvoicesService.postInvoice()` counts non-draft invoices and derives the next suffix inside a transaction, but does not serialize different invoice posts for the same financial year.
   - Wrong: simultaneous posts can choose the same number; the unique constraint turns one into a DB error rather than a controlled retry.
   - Modify: `invoices.service.ts` plus sequence/migration support.
   - Change: lock the financial-year sequence or use a dedicated atomic sequence table; keep cancelled numbers consumed.
   - Validate/test: parallel post requests in isolated PostgreSQL; retries on the same invoice return the same posted invoice/journal.

8. **Invoice cancel authorization is broader than the SRS role matrix (⚠️).**
   - Requirement: CEO may reverse; accountant reversal is permission-based. SRS §2.
   - Current: `InvoicesController` applies CEO+Accountant to all endpoints, including invoice cancellation; there is no per-action permission model.
   - Wrong: any accountant can cancel/reverse a posted invoice.
   - Modify: invoice controller and authorization policy/guard (or a CEO-only decorator until granular permissions exist).
   - Change: enforce the selected SRS policy server-side and retain the audit reason.
   - Validate/test: CEO allowed; accountant denied unless an explicit permission is granted; hiding UI controls is not sufficient.

9. **Customer ledger, opening balances and journal source of truth do not fully reconcile (⚠️/🔴).**
   - Requirement: posted double-entry journal is the source of truth; customer sub-ledger must reconcile. SRS §§1.4, 4.2, 5.4, 11.1.
   - Current: profile totals use customer opening balance, invoice status/totals, allocations and credit notes; journals are not queried/reconciled. Opening journal source identifies the customer but journal lines have no customer dimension.
   - Wrong: inconsistent/missing journal state can be invisible in customer totals; no control-account reconciliation is reported.
   - Modify: accounting/sub-ledger schema and migration, posting services, customer ledger and reconciliation tests.
   - Change: establish a party dimension or deterministic source-document reconciliation and report mismatches; do not silently adjust totals.
   - Validate/test: customer sub-ledger total equals posted AR control account after invoice, allocation, advance, credit note, reversal and opening balance.

### Medium

10. **Optional supply date is rejected when left blank (🐛).**
    - Requirement: supply date/place required where applicable. SRS §4.3.
    - Current: `frontend/src/app/invoices/new/page.tsx` sends `supply_date: ""`; `invoice.dto.ts` applies `@IsDateString()`.
    - Wrong: an optional form field can prevent invoice creation.
    - Modify: invoice form and DTO/service default handling.
    - Change: omit empty supply date and use invoice date when not supplied; preserve validation when a value is provided.
    - Validate/test: form submission with blank supply date succeeds and stores invoice date; malformed non-empty date returns 400.

11. **PDF tax/POS and company details can be wrong (🐛).**
    - Requirement: generated tax invoice reflects configured company, taxes, and place of supply. SRS §§4.3, 7.
    - Current: `invoices.service.ts` hard-codes company/bank data and treats every place except literal `"Tamil Nadu"` as interstate.
    - Wrong: state-code POS or alternate company settings produce inaccurate invoice rendering.
    - Modify: invoice PDF/service and company settings integration; use shared POS classification.
    - Validate/test: Tamil Nadu name/code and out-of-state name/code PDFs match the backend tax calculation and configured company data.

12. **Customer opening balance can be edited without customer audit history (⚠️).**
    - Requirement: controlled opening journal and retained audit history. SRS §§4.2, 6.2, 9.4.
    - Current: update posts an adjustment journal but does not log the customer edit; no authorization distinction for editing opening balance.
    - Modify: customer service/controller and audit service integration.
    - Change: log before/after opening balance and actor; require permitted role/workflow for opening-balance changes.
    - Validate/test: update produces one balanced delta journal and an audit record; failed post rolls back customer change.

13. **Status and ageing can diverge from due date or source activity (⚠️).**
    - Requirement: overdue is due date plus remaining balance; statuses track payment workflow. SRS §4.3.
    - Current: effective status is computed on some invoice reads, while receipt allocation writes `PARTIALLY_PAID` without considering an already-past due date; ageing is calculated separately.
    - Wrong: stored invoice status and returned status/reporting can differ.
    - Modify: shared invoice status helper used by receipt posting, advance allocation, reversal, and list/ageing APIs.
    - Validate/test: due yesterday with balance remains OVERDUE after partial payment; due today is Current/Posted as appropriate; paid balance is Paid.

14. **Unallocated advances and customer ageing totals are not presented on one consistent basis (⚠️).**
    - Requirement: invoice-level receivable ageing and customer-wise receivables; unallocated advances are liabilities. SRS §4.4.
    - Current: invoice ageing excludes advances (correct for AR); the customer ledger ageing `total_outstanding` includes opening balance while its buckets only include invoices.
    - Wrong: customer ageing total can differ from the sum of its buckets without explaining opening balances.
    - Modify: customer ledger response/UI to show opening balance separately or define an ageing date/bucket for migrated balances.
    - Validate/test: buckets reconcile to invoice receivable total and opening balance is visibly separate; advances never reduce invoice ageing.

15. **Frontend load failures can look like empty successful results (⚠️).**
    - Requirement: useful error and empty states. SRS §3.1.
    - Current: customer/invoice/receivables list-load catches frequently only log to console.
    - Wrong: users cannot distinguish no records from API/network failure.
    - Modify: the three module pages.
    - Change: display an explicit recoverable error and retry action while retaining genuine empty states.
    - Validate/test: API failure shows error; retry success populates the view.

16. **Creation retry can create duplicate drafts/customers (🔴).**
    - Requirement: financial posting idempotency and duplicate prevention. SRS §5.3.
    - Current: payment actions preserve idempotency keys; customer create and invoice draft creation do not.
    - Wrong: uncertain network outcomes followed by retry can create duplicate masters or drafts.
    - Modify: customer/invoice API contract and UI submit handlers if retry is supported.
    - Change: use idempotency for creation where the service can safely return the original result, or explicitly prevent retry until request outcome is resolved.
    - Validate/test: timeout then same-key retry returns one customer/draft; different payload with same key conflicts.

17. **Hard-coded five-lakh caps are not specified by the SRS (⚠️ product-rule mismatch).**
    - Requirement: the task asks to check ₹5 lakh rate/limit “where required by the document”; the SRS contains no such cap.
    - Current: backend and UI cap line rate, invoice total, receipts and credit notes at ₹5,00,000.
    - Wrong/risk: legitimate larger invoices/receipts are rejected unless a separate business policy requires this.
    - Modify: invoice/receipt/credit-note DTOs, services, and frontend limits only after Durozen confirms the policy.
    - Validate/test: boundary and above-boundary cases against the confirmed limit; do not silently assume the SRS mandates it.

## E. Missing validations

- GSTIN check digit and agreement between GSTIN prefix, selected state and state code.
- Invoice discount fields supplied together; fixed line discount exceeding line subtotal is backend-checked, but the UI does not clearly prevent it before submit.
- Credit-note tax component/rate/jurisdiction and accumulated per-component limits against its invoice.
- Optional supply-date blank normalization.
- Receipt allocation aggregation and invoice remaining-balance validation under lock.
- Duplicate unique fields protected at the database layer; current prechecks alone are race-prone.
- API query UUID validation on receipt/customer filters is inconsistent; several invoice/receipt path IDs lack `ParseUUIDPipe`.
- Existing API validation strips unknown body fields (`forbidNonWhitelisted: false`), which can silently discard misspelled client fields.

## F. API/backend and database findings

- **Positive:** `/api/v1` prefix, global DTO transformation/validation, common exception filter/response wrapper, CEO/Accountant guards, transaction use for posting, balanced-journal enforcement, payment idempotency and audit events for invoice/receipt operations.
- **Gaps:** no OpenAPI documentation found; list endpoints lack pagination/filtering; concurrent sequence generation is count-based; some controller IDs are not UUID-validated; customer/audit lifecycle is incomplete; invoice cancellation authorization is too broad; no customer control-account reconciliation exists.
- **Schema risk:** `synchronize: true` is enabled in `backend/src/app.module.ts`, while no migration files were found. Do not validate schema changes by launching the app against `S_Account_db`. Add migration infrastructure and preflight duplicates before introducing unique constraints.
- **Error status:** DTO/business errors generally use Nest 400/404/409 and the exception filter maps them consistently. Raw DB uniqueness races can still surface as 500 where not explicitly mapped.

## G. Frontend findings

- **Positive:** invoice preview follows the documented discount-before-GST calculation order; receipt/invoice-payment forms have pending-submit states and retry-preserving idempotency; errors from explicit submit operations are generally displayed.
- **Bugs:** GSTIN UI does not validate pattern/checksum; invoice creation submits empty optional `supply_date`; receivables uses `new Date()` during client-component initialization/render and fails production prerender; invoice PDF/payment displays can depend on stale/hard-coded data; load failures are often console-only.
- **Date handling:** receivables default uses UTC `toISOString()` for a local business date (can show the previous date near India midnight); date-only values should be formatted in `Asia/Kolkata` without UTC date drift.
- **Calculation parity:** the invoice preview mirrors the backend’s basic discount/tax/rounding order, but no automated parity test exists. Frontend POS compares a literal state name while backend resolves state names/codes.
- **Lint/build:** audited customer/invoice/receivables pages pass a targeted ESLint run. Whole-frontend ESLint fails with 77 errors and 28 warnings across unrelated files (105 findings); those unrelated files are not included in this module audit/fix scope.

## H. Integration test coverage

| Workflow/test requested | Current status | Exact test target/change |
|---|---|---|
| Customer creation, validation, duplicate customer, GSTIN checksum | 🧪 Missing | Unit/API tests for DTO/service and database uniqueness; use isolated PostgreSQL for race test. |
| Opening balance journal and customer outstanding | 🧪 Missing | Service integration test asserting customer row, balanced AR/equity journal, and ledger reconciliation. |
| Invoice creation, discount + GST, invalid rate, invalid dates, POS/tax | 🧪 Missing | Pure calculation tests plus DTO/service API tests; assert preview/backend numeric parity. |
| Invoice posting/idempotency/numbering | 🧪 Missing | Isolated-DB integration test for draft→posted, duplicate retry, concurrent sequence allocation, and journal balance. |
| Allocated payment vs unallocated advance | 🧪 Missing | Receipt integration test for mixed allocation, advance liability account and customer statement. |
| Receipt creation, multi-invoice allocation and duplicate/retry prevention | 🧪 Missing | API/service integration test with same-key retry, mismatched key reuse, duplicate invoice IDs, and parallel distinct keys. |
| Due date equals today ageing | 🧪 Missing | Deterministic clock/date test for Current and each overdue boundary. |
| Invoice/payment/receivable consistency | 🧪 Missing | End-to-end isolated database test: invoice journal → receipt journal/allocation → customer/ageing/API state. |
| PDF/payment voucher generation | 🧪 Missing | PDF response/content smoke tests and representative tax/advance cases. |

No DB integration tests were run. The existing `backend/src/modules/customers/test-customer-verification.ts` and `backend/test/app.e2e-spec.ts` are unsafe to run as-is because the application/test configuration can default to `S_Account_db`; a test-only database configuration and explicit guard are required first.

## I. Lint/build/type-check results (before fixes)

- Backend: `backend` `npm run build` — **passed**.
- Frontend TypeScript: `frontend` `npx tsc --noEmit -p tsconfig.json` — **passed**.
- Targeted ESLint on customers, invoice list/create, and receivables pages — **passed**.
- Full frontend ESLint — **failed**: 77 errors, 28 warnings across the project; unrelated findings were not changed as part of this module task.
- Frontend production build — **failed** prerendering `/receivables`: Next.js reports unstable `new Date()` in a Client Component at `frontend/src/app/receivables/page.tsx:227`; another render-time current-date expression is also present at line 1421 and should be removed with the same fix.

## J. Priority list

### Critical
1. Repair AR statement math so unallocated advances do not reduce customer receivables.
2. Fix advance allocation duplicate-invoice handling and protect invoice/account balances with transactional locks.
3. Add safe database-enforced duplicate customer checks and serialized financial numbering, through migrations with existing-data preflight.

### High
4. Add GSTIN checksum/state-prefix validation consistently in frontend and backend.
5. Restrict invoice cancellation/reversal according to CEO/permission policy.
6. Make credit-note/cancellation/receipt mutations concurrency-safe and idempotent.
7. Add isolated-database integration coverage for the core customer→invoice→receipt→ledger workflow.

### Medium
8. Fix optional supply date submission and use one POS/date/tax rule across UI, backend and PDF.
9. Fix the receivables prerender build and visible error/retry states.
10. Add audit events for customer and opening-balance updates; define customer ageing treatment for opening balances.
11. Address API filtering/pagination, UUID validation, and unknown-field behavior.

### Low / requires product confirmation
12. Confirm whether the five-lakh rate/transaction caps are a real business rule; they are not specified in SRS v1.0.
13. Confirm whether receipts need a separate draft/review stage and define the business key for duplicate receipts.
