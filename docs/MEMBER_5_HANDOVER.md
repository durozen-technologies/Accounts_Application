# DUROZEN ACCOUNTS — Member 5 Handover

## Status key

- **Completed:** Implemented and verified within the stated scope.
- **Pending:** Requires approval, integration, or ownership by another member.
- This handover records source-backed work and its known limitations; it is not a full release sign-off.

## 1. Member 5 scope and responsibility

The [Five-Member Project Plan](../DUROZEN_Five_Member_Project_Plan.pdf) assigns Member 5 project governance, requirements/SRS, a centralized project dashboard, GitHub integration, and verification. The project plan also assigns domain ownership to Members 1–4. In this workstream, Member 5 completed task-scoped employee, dashboard, reports, GST, accounting UI, and CSV work while preserving those domain ownership boundaries.

Member 5 is responsible for documenting requirements and coordinating cross-member integration. Work that requires business-policy approval, another member's domain API, or an authorization decision remains pending below.

## 2. Employee Management

### Completed

- Create and update DTOs validate required employee text/date fields, optional status enums, and nonnegative salary values with at most two decimal places. Optional identity and bank fields accept nullable strings. See [`create-employee.dto.ts`](../backend/src/modules/employees/dto/create-employee.dto.ts) and [`update-employee.dto.ts`](../backend/src/modules/employees/dto/update-employee.dto.ts).
- Update service logic ignores `undefined` values, preserves explicit `null` for nullable fields, rejects empty updates, checks duplicate employee codes, and maps PostgreSQL unique-key conflicts to a conflict response. See [`employees.service.ts`](../backend/src/modules/employees/employees.service.ts).
- List, details, create, and update responses are explicitly allowlisted: `id`, `employee_code`, `name`, `department`, `designation`, `joining_date`, `status`, `basic_salary`, `hra`, and `allowances`. The controller maps create/update responses through `toSafeResponse`; the list uses [`EmployeeListResponse`](../backend/src/modules/employees/dto/employee-list-response.dto.ts) and details use [`EmployeeDetailsResponse`](../backend/src/modules/employees/dto/employee-details-response.dto.ts). See [`employees.controller.ts`](../backend/src/modules/employees/employees.controller.ts).
- The payroll page includes employee editing and deactivate/reactivate actions ([`page.tsx`](../frontend/src/app/payroll/page.tsx)).
- The Employee Directory CSV export contains only employee code, name, department, designation, and status.

### Data-safety note

PAN, UAN, ESI, and bank fields are excluded from the employee list/details response allowlists. Salary components (`basic_salary`, `hra`, `allowances`) are **still returned** by those responses and are used by the existing UI. The Employee Directory CSV intentionally excludes salary, IDs, joining dates, and sensitive identity/bank data; this does not remove salary data from the API response or other UI.

## 3. Dashboard

### Completed

- The main dashboard has independent loading, error, and retry handling for financial summary, recent transactions, receivables ageing, and payables ageing. Per-section in-flight guards prevent duplicate requests ([`page.tsx`](../frontend/src/app/page.tsx)).
- The shared navigation has a responsive mobile drawer and header trigger ([`Sidebar.tsx`](../frontend/src/components/Sidebar.tsx), [`Header.tsx`](../frontend/src/components/Header.tsx)).

### Pending

- No safe employee-count or payroll-summary API is available for dashboard cards. Aggregate-only contracts and authorization review are still required.
- Dashboard period buttons update UI state but are not passed as date parameters to the dashboard API calls. Date-filtered dashboard figures are not implemented.

## 4. Reports and accounting

### Completed

- The Reports page provides independent loading/error/empty states and retry for Profit & Loss, Balance Sheet, and Cash Flow ([`reports/page.tsx`](../frontend/src/app/reports/page.tsx)).
- The GST page provides independent section loading/error/empty states and retry for GSTR-1, GSTR-3B, and tax rates; its report tables have horizontal overflow handling ([`gst/page.tsx`](../frontend/src/app/gst/page.tsx)).
- Accounting includes a Trial Balance `asOfDate` filter and Ledger `startDate`/`endDate` filters. Ledger dates can be used independently and are validated; a filtered summary is labelled “Period Net Movement.” Trial Balance, Ledger, and Journal Register tables are horizontally scrollable ([`accounting/page.tsx`](../frontend/src/app/accounting/page.tsx)).

### Limitations

- The Reports page currently calls its report endpoints without date parameters. GST endpoints accept optional date parameters, but the GST page currently makes unfiltered calls and has no date controls.
- The Journal Register has no date filter. Trial Balance and Ledger date filters do not apply to it.
- The dashboard period selector is UI-only, as noted above.
- Cash Flow currently derives operating cash from Profit & Loss net profit, sets adjustments/investing/financing to zero, and sets net change in cash equal to net profit. Its response has no period metadata. See [`reports.service.ts`](../backend/src/modules/reports/reports.service.ts).

## 5. CSV exports

The following frontend CSV exports are implemented:

| Export | Concise field coverage |
| --- | --- |
| Trial Balance | Account code, name, type, debit/credit balances, and existing displayed totals; includes the as-of date. |
| Ledger | Posting date, entry number, source type, narration, debit, credit, running balance; account identity, date filters, and the correctly labelled closing summary are included. |
| Journal Register | Posting date, journal number, source, narration, account code/name, debit, credit, and status. Journal lines are separate CSV rows; actions and `created_by` are excluded. |
| GSTR-1 | Supply type, invoice number/date, customer name/GSTIN, place of supply, tax treatment, taxable value, CGST, SGST, IGST, and total. |
| GSTR-3B | Output tax, eligible ITC, reverse-charge liability, and API-returned total net payable summary fields. This is a summary export, not a transaction-level or statutory filing export. |
| Receivables | Receipt number, customer, payment date/mode, receiving account, reference, amount, and status. |
| Payables | Payment number, vendor, payment date/mode, paying account, reference, amount, and status. |
| Financial Reports | Active report only: P&L account lines/totals/net profit; Balance Sheet account groups/totals/current-year earnings; or the displayed Cash Flow activity/net-change values. |
| Employee Directory | Employee code, name, department, designation, and status only. No salary or sensitive identity/bank fields. |

Implemented CSV downloads use UTF-8 BOM, quoted/escaped cells, spreadsheet-formula-injection protection, Blob downloads, and object-URL cleanup. Exports generally use currently loaded page data or summary values; they do not recalculate business figures.

**Journal Register completeness:** Its export fetches pages with a fixed page size of 100 until the reported total is reached. It stops with an error and does not download partial data if a request or response fails validation, an early page is empty, the total changes, or duplicate entries are returned. The backend uses offset pagination; records changing during export can still prevent a stable snapshot. The UI does not claim snapshot consistency.

## 6. Salary/payroll requirements

[`SALARY_PAYROLL_REQUIREMENTS.md`](./SALARY_PAYROLL_REQUIREMENTS.md) is requirements documentation, not a payroll-engine implementation or approval of statutory rules. It records Basic Salary, HRA, and Allowances as existing salary fields and marks the existing PF 12% calculation as **PENDING APPROVAL**, not an approved policy.

Per the [project plan](../DUROZEN_Five_Member_Project_Plan.pdf), Member 4 owns the payroll engine, salary structure/schema, and related payroll APIs. Salary-rule approval and payroll calculation changes remain pending; Member 5's responsibility is requirements documentation and coordination. No payroll CSV export or safe aggregate payroll-summary API is claimed as completed.

## 7. Attachments

[`ATTACHMENT_REQUIREMENTS.md`](./ATTACHMENT_REQUIREMENTS.md) documents the proposed attachment contract and pending decisions. The backend `Attachment` entity and `AttachmentsModule` exist, but **upload/download APIs, storage implementation, validation, and frontend integration are not complete**. Proposed targets, limits, storage, permissions, deletion, and retention policies remain pending approval.

## 8. Testing and verification

- Frontend production builds passed for the relevant completed UI and CSV tasks. Backend production builds passed for the employee DTO/update work.
- `git diff --check` passed for the individual scoped changes.
- No end-to-end browser/download validation was completed for the new CSV exports, and authenticated live API integration testing was not completed for those changes.
- Automated employee/report test coverage is limited: the project does not have a usable employee/report test suite configured in the inspected environment. Employee service mock checks were not live database tests.

These are task-level verification results, not a claim that the full acceptance suite in the project plan has passed.

## 9. Pending integration and ownership

- **Member 1:** Review explicit role authorization and record-level access policy, including employee/payroll and attachment access.
- **Member 2:** Owns company/master data and accounting per the project plan; coordinate those data dependencies for financial dashboard and report completeness.
- **Member 3:** Owns sales, invoices, and receivables; coordinate those data dependencies for complete dashboard/report calculations.
- **Member 4:** Owns purchases, expenses, payroll, and financial reports per the project plan. Payroll engine/schema and safe aggregate payroll-summary/export APIs remain outside the completed Member 5 frontend work.
- **Team/business approval:** Salary rules, statutory calculations, attachment targets, file types/size limits, storage provider, role permissions, deletion, and retention remain pending decisions.

## 10. Final completion checklist

### Completed independent work

- [x] Employee DTO validation, update safety, response allowlists, and Employee Edit/Deactivate/Reactivate UI.
- [x] Employee Directory CSV restricted to five directory fields.
- [x] Independent dashboard and Reports/GST loading, error, and retry UX.
- [x] Responsive mobile navigation and responsive accounting tables.
- [x] Trial Balance and Ledger date controls.
- [x] Frontend CSV exports listed in Section 5, with the Journal Register pagination limitation documented.
- [x] Salary/payroll requirements and attachment requirements documented with pending decisions clearly marked.

### Pending blockers and coordination

- [ ] Member 1 approval of role and record-level authorization policies.
- [ ] Member 4 integration for payroll engine/schema and safe payroll summary/export APIs.
- [ ] Member 2/3 data integration for complete accounting and sales/receivables-derived dashboard/report calculations; coordinate Member 4 purchase/report dependencies.
- [ ] Business approval of salary policies and attachment policies.
- [ ] Data-backed date-filter behavior for dashboard, reports, and GST where required.
- [ ] Cash Flow calculation and period-metadata limitations resolved by the owning report module.
- [ ] End-to-end browser/API verification and an automated employee/report test suite.
