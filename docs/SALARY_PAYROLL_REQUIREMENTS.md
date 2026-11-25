# DUROZEN ACCOUNTS — Salary & Payroll Requirements

## Status

This document records current functionality and requirements for business approval. Any rule marked **PENDING APPROVAL** must not be treated as an approved business policy.

## 1. Existing Salary Functionality

The system currently supports these employee salary fields:

- Basic Salary
- HRA
- Allowances

An existing payroll calculation applies PF at 12% of Basic Salary. This rate is **PENDING APPROVAL** and is documented only as existing behavior, not as an approved requirement.

## 2. Deduction Rules — PENDING APPROVAL

No statutory rate or eligibility rule is specified here. The business owner must approve the following before implementation:

| Component | Business decision required |
| --- | --- |
| PF | Eligibility, calculation basis, and rate |
| ESI | Eligibility, calculation basis, and rate |
| Professional Tax | Applicable rules and calculation |
| TDS | Applicable calculation method |
| Other deductions | Applicable rules and whether each is a fixed amount or percentage |

Do not invent or hardcode statutory rates or eligibility rules while these decisions are pending.

## 3. Deduction Configuration

After the applicable rules are approved:

- An authorized administrator must be able to configure approved deduction rules.
- Configuration must support fixed amounts and percentages where required by the approved rule.
- Inputs must be validated for valid amounts, percentages, and decimal precision.
- Authorization for configuring rules must be enforced.

The specific rules, limits, and percentage ranges are **PENDING APPROVAL**; this document does not prescribe them.

## 4. Salary Revisions and History

- Salary revisions must record an effective date.
- The system must retain salary history rather than overwriting prior salary values without a historical record.
- Effective-date behavior, including the treatment of a revision entered after its effective date, is **PENDING APPROVAL**.

## 5. Historical Payroll and Recalculation

- Previously finalized payroll calculations must be preserved; changing a salary or deduction rule must not silently alter historical payroll results.
- Treatment of already-calculated but not finalized payroll, including whether and when it may be recalculated, is **PENDING APPROVAL**.
- Any approved recalculation behavior must be explicit and must preserve an auditable distinction between prior and recalculated results.

## 6. Ownership and Coordination

- **Member 5:** Requirements documentation and business approval coordination.
- **Member 4:** Payroll engine, salary-structure data model, and calculation implementation.
- **Integration:** Members 4 and 5 coordinate API, UI, and testing responsibilities.

Implementation of policy-dependent calculations must wait until the corresponding business rules are approved. Members 4 and 5 should coordinate the approved requirements, API/UI behavior, and tests before implementation.
