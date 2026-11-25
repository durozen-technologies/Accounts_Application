# DUROZEN ACCOUNTS — Attachment Requirements

## Status and scope

This document separates the **current implementation** from **proposed requirements**. Every target, limit, permission, and lifecycle policy described as **PENDING APPROVAL** is a proposal only; it is not an implemented feature or approved business policy.

## 1. Current implementation

The backend has an `Attachment` TypeORM entity in [`attachment.entity.ts`](../backend/src/modules/attachments/entities/attachment.entity.ts). It contains:

| Field | Current representation |
| --- | --- |
| `id` | UUID primary key inherited from `BaseEntity` |
| `entity_type` | String identifying a target type; no allowlist is defined in the entity |
| `entity_id` | UUID value; no relation to a target business entity is defined |
| `file_name` | String |
| `file_path` | String |
| `file_size` | Integer |
| `mime_type` | String |
| `uploaded_by_id` | UUID with a `ManyToOne` relation to `User` |
| `created_at`, `updated_at` | Timestamps inherited from `BaseEntity` |

The entity has no explicit file size, MIME type, extension, filename, or path validation. [`AttachmentsModule`](../backend/src/modules/attachments/attachments.module.ts) registers the entity repository only; it does not define a controller, service, upload API, or download API. The module is imported by [`AppModule`](../backend/src/app.module.ts), but **upload/download APIs and a storage implementation are currently missing**. No attachment frontend integration was found.

Existing controllers commonly apply `JwtAuthGuard` and `RolesGuard`; role metadata is supplied with `@Roles(...)`, and the current role enum contains `CEO` and `ACCOUNTANT`. The roles guard allows access when no role metadata is declared, so a guard alone does not define an attachment permission matrix. These patterns are defined in [`jwt-auth.guard.ts`](../backend/src/modules/auth/guards/jwt-auth.guard.ts), [`roles.guard.ts`](../backend/src/modules/auth/guards/roles.guard.ts), and [`role.enum.ts`](../backend/src/shared/enums/role.enum.ts). The [`CurrentUser` decorator](../backend/src/modules/auth/decorators/current-user.decorator.ts) exposes the authenticated request user to controllers. These mechanisms do not, by themselves, establish access to a particular business record; record-level authorization must also be designed.

The backend has a global response wrapper in [`response.interceptor.ts`](../backend/src/shared/interceptors/response.interceptor.ts). A proposed binary download response must bypass or otherwise accommodate that JSON wrapper so file bytes are returned as a file response.

## 2. Proposed attachment targets — PENDING APPROVAL

Each listed entity inherits a UUID `id` from `BaseEntity`. The targets and the canonical `entity_type` values below are proposed and require team approval.

| Proposed target | Existing module/entity and table | Proposed `entity_type` |
| --- | --- | --- |
| Customer | `customers` / `Customer` / `customers` | `customer` |
| Vendor | `vendors` / `Vendor` / `vendors` | `vendor` |
| Sales invoice | `invoices` / `Invoice` / `invoices` | `sales_invoice` |
| Purchase bill | `vendor-bills` / `VendorBill` / `vendor_bills` | `purchase_bill` |
| Journal entry | `accounting` / `JournalEntry` / `journal_entries` | `journal_entry` |
| Employee | `employees` / `Employee` / `employees` | `employee` |
| Payroll record | `payroll` / `PayrollRun` (`payroll_runs`) or `PayrollItem` (`payroll_items`) | `payroll_run` or `payroll_item` |

**Payroll target decision: PENDING APPROVAL.** The team must decide whether “Payroll record” means a payroll run, an individual employee payroll item, or both. The supported target list itself is also **PENDING APPROVAL**.

## 3. Proposed API contract — NOT IMPLEMENTED

All routes below are proposals, not existing endpoints. Proposed requests require an authenticated bearer token. Responses except downloads follow the current `{ success, message, data }` response wrapper.

### Upload an attachment

`POST /attachments` — `multipart/form-data`

| Form field | Description |
| --- | --- |
| `entity_type` | Approved target type, for example `customer` |
| `entity_id` | UUID of an existing target record |
| `file` | File bytes |

Example request fields:

```text
entity_type=customer
entity_id=018f0000-0000-7000-8000-000000000001
file=<binary file content>
```

Expected success: **201 Created**

```json
{
  "success": true,
  "message": "Success",
  "data": {
    "id": "018f0000-0000-7000-8000-000000000002",
    "entity_type": "customer",
    "entity_id": "018f0000-0000-7000-8000-000000000001",
    "file_name": "invoice-copy.pdf",
    "file_size": 48210,
    "mime_type": "application/pdf",
    "created_at": "2026-11-23T12:00:00.000Z"
  }
}
```

The response must not expose a server filesystem path, object-store credentials, or internal storage key.

### List attachments for a target record

`GET /attachments?entity_type=customer&entity_id=<uuid>`

Expected success: **200 OK**. Return metadata for only the authorized target record; do not return file bytes or `file_path`.

```json
{
  "success": true,
  "message": "Success",
  "data": {
    "items": [
      {
        "id": "018f0000-0000-7000-8000-000000000002",
        "entity_type": "customer",
        "entity_id": "018f0000-0000-7000-8000-000000000001",
        "file_name": "invoice-copy.pdf",
        "file_size": 48210,
        "mime_type": "application/pdf",
        "created_at": "2026-11-23T12:00:00.000Z"
      }
    ]
  }
}
```

### Download an attachment

`GET /attachments/:id/download`

Expected success: **200 OK**, with the file bytes and a safe `Content-Disposition: attachment` filename. This binary response must bypass or accommodate the global JSON response interceptor. Never construct a filesystem path directly from the attachment ID or client input.

### Delete an attachment

`DELETE /attachments/:id`

Proposed success: **200 OK**, with a wrapped result such as:

```json
{
  "success": true,
  "message": "Success",
  "data": {
    "id": "018f0000-0000-7000-8000-000000000002",
    "deleted": true
  }
}
```

The meaning of “deleted” (soft delete or permanent deletion of metadata and bytes) is **PENDING APPROVAL**.

### Expected status codes

| Status | Proposed use |
| --- | --- |
| `200` | List, download, or delete succeeded |
| `201` | Upload succeeded |
| `400` | Invalid target type, target ID, or request fields |
| `401` | Missing or invalid authentication |
| `403` | Authenticated user lacks the required role-level permission |
| `404` | Target or attachment does not exist; inaccessible records may also be concealed with this status to avoid revealing their existence |
| `413` | File exceeds the approved maximum size |
| `415` | File type is not on the approved allowlist or content validation fails |

The exact error response body should follow the backend’s approved error format.

## 4. Proposed file validation — PENDING APPROVAL

- Use an explicit allowlist of approved extensions and file content types. The approved types are **PENDING APPROVAL**; do not treat a client-provided MIME value as proof of file content.
- Configure the maximum size, for example through `ATTACHMENT_MAX_SIZE_BYTES`. Its value and deployment-specific limits are **PENDING APPROVAL**.
- Reject zero-byte files.
- Validate the extension and inspect the actual file content/signature. Reject mismatches and disallowed content.
- Generate a unique storage name on the server, such as a UUID-based key. Preserve a safe display filename as metadata; never use the original filename as a storage path.
- Enforce limits on filename and metadata lengths as part of the approved policy.

## 5. Proposed security requirements

- Require authentication for upload, list, download, and delete operations.
- **Member 1 must review and approve** the role and record-level authorization policy before implementation. Existing `CEO` and `ACCOUNTANT` roles are not, by themselves, an approved attachment permission matrix.
- Verify that the target exists and that the current user is allowed to access that specific customer, vendor, invoice, bill, journal entry, employee, or payroll record.
- Accept only approved `entity_type` values; do not use arbitrary client-supplied table names or entity types to build queries.
- Never trust or accept a client-supplied `file_path` or storage key. Resolve storage locations only from server-generated identifiers.
- Prevent path traversal by avoiding client-controlled path segments and by constraining any local storage resolution to a configured private root.
- Keep stored files private; do not expose an unauthenticated static-file URL.
- Apply stricter access controls and careful metadata handling to employee and payroll attachments, which may contain personal, banking, or compensation information. Detailed permissions are **PENDING APPROVAL**.

## 6. Proposed storage and lifecycle — PENDING APPROVAL

- The storage provider (private local storage or an approved object-storage service) is **PENDING APPROVAL** by the backend team. No provider is currently implemented.
- Store file bytes in the selected private storage system and metadata in the database; do not store file bytes in the attachment metadata row.
- **Duplicate behavior: PENDING APPROVAL.** Decide whether identical file content creates separate attachment records or is deduplicated. Until decided, no deduplication behavior should be assumed.
- **Deletion behavior: PENDING APPROVAL.** Decide between soft deletion and permanent deletion, including whether deletion removes both the database metadata and file bytes.
- Define orphan handling before launch: if storing bytes succeeds but metadata persistence fails, attempt to remove the unreferenced object; periodically reconcile storage objects without database metadata and metadata whose object is missing. Cleanup timing, retention window, and failure handling are **PENDING APPROVAL**.
- Record upload and deletion outcomes in an auditable way without logging file contents, credentials, or sensitive storage paths.

## 7. Responsibility split

- **Member 5:** Requirements and API contract documentation; frontend integration after the API and authorization contract are ready.
- **Backend owner:** Upload/list/download/delete APIs, storage provider integration, metadata persistence, file validation, and cleanup.
- **Member 1:** Authentication, role policy, and record-level authorization review.
- **Other module owners:** Confirm target support and integrate attachments with their business records.
- **Payroll/employee owners:** Review sensitive-data access and retention before enabling employee or payroll targets.

## 8. Open decisions — PENDING APPROVAL

- Approved file extensions and actual content types.
- Maximum file size and any per-module limits.
- Storage provider and deployment configuration.
- Which proposed target modules are supported.
- Whether payroll attachments belong to a payroll run, payroll item, or both.
- Role permissions and record-level access rules for each target.
- Whether deletion is soft or permanent, including byte-retention behavior.
- Retention period, cleanup cadence, and audit requirements.
- Duplicate upload behavior.

## 9. Source references inspected

- Attachment entity and module: [`attachment.entity.ts`](../backend/src/modules/attachments/entities/attachment.entity.ts), [`attachments.module.ts`](../backend/src/modules/attachments/attachments.module.ts).
- Authentication and roles: [`jwt-auth.guard.ts`](../backend/src/modules/auth/guards/jwt-auth.guard.ts), [`roles.guard.ts`](../backend/src/modules/auth/guards/roles.guard.ts), [`roles.decorator.ts`](../backend/src/modules/auth/decorators/roles.decorator.ts), [`current-user.decorator.ts`](../backend/src/modules/auth/decorators/current-user.decorator.ts), [`role.enum.ts`](../backend/src/shared/enums/role.enum.ts).
- Target entities: [`customer.entity.ts`](../backend/src/modules/customers/entities/customer.entity.ts), [`vendor.entity.ts`](../backend/src/modules/vendors/entities/vendor.entity.ts), [`invoice.entity.ts`](../backend/src/modules/invoices/entities/invoice.entity.ts), [`vendor-bill.entity.ts`](../backend/src/modules/vendor-bills/entities/vendor-bill.entity.ts), [`journal-entry.entity.ts`](../backend/src/modules/accounting/entities/journal-entry.entity.ts), [`employee.entity.ts`](../backend/src/modules/employees/entities/employee.entity.ts), [`payroll-run.entity.ts`](../backend/src/modules/payroll/entities/payroll-run.entity.ts), and [`payroll-item.entity.ts`](../backend/src/modules/payroll/entities/payroll-item.entity.ts).
- API response behavior: [`response.interceptor.ts`](../backend/src/shared/interceptors/response.interceptor.ts).
