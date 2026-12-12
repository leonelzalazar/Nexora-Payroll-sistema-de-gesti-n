# Nexora Payroll — Security Specification (Phase 0 TDD)

## 1. Data Invariants & Relationship Mapping

- **Master Source of Truth**: Every tenant vault is rooted at `/users/{userId}` where `userId == request.auth.uid` and `request.auth.token.email_verified == true`.
- **Zero Cross-User Access**: There are no shared or public collections. No authenticated user can read, list, create, update, or delete any document under `/users/{otherUserId}` or list `/users`.
- **PII Isolation**: User email, address, employee DNI, and employee email live strictly inside owner-only documents (`/users/{userId}` and `/users/{userId}/employees/{employeeId}`).
- **Relational Integrity**:
  - `employees/{employeeId}` requires parent `/users/{userId}` to exist on create/update/delete.
  - `payrolls/{payrollId}` requires parent `/users/{userId}` to exist AND referenced `/users/{userId}/employees/{incoming().employeeId}` to exist (`exists` or `existsAfter` for atomic backup batches) on create.
- **Temporal & Field Immutability**:
  - `createdAt == request.time` on create; unchanged on update.
  - `updatedAt == request.time` on both create and update.
  - `ownerId` is always equal to both `userId` path wildcard and `request.auth.uid`, and immutable on update.
  - On `payrolls`, `employeeId`, `receiptNumber`, financial inputs, and computed totals are immutable after emission.
- **Arithmetic Integrity**:
  - `regularPay ≈ regularHours * hourlyRate` (within 0.02 rounding epsilon).
  - `overtimePay ≈ overtimeHours * hourlyRate * overtimeMultiplier` (within 0.02 epsilon).
  - `grossPay ≈ regularPay + overtimePay + bonus` (within 0.02 epsilon).
  - `netPay ≈ grossPay - deduction` (within 0.02 epsilon), `deduction <= grossPay`, `netPay >= 0`.
- **Terminal State Locking**:
  - Once a `PayrollReceipt` reaches `status == 'void'`, no subsequent update is permitted.
  - Active (`issued` or `paid`) receipts cannot be deleted; only `void` receipts may be deleted.

## 2. The "Dirty Dozen" Adversarial Payloads (All MUST Return `PERMISSION_DENIED`)

1. **Cross-Tenant Profile Read**: User B calls `get(/users/userA)` -> DENIED.
2. **User Directory Enumeration**: User A calls `list(/users)` -> DENIED.
3. **Unverified Email Write**: Authenticated User A with `email_verified: false` calls `create(/users/userA)` -> DENIED.
4. **Identity Spoofing on Employee Create**: User A calls `create(/users/userA/employees/emp1)` with `{ ownerId: "userB", ... }` -> DENIED.
5. **Shadow / Ghost Field Injection**: User A creates or updates an employee with extra key `isAdmin: true` -> DENIED (`hasOnly` + `affectedKeys().hasOnly`).
6. **ID Poisoning / Oversized Path**: User A creates `/users/userA/employees/${"a".repeat(200)}` -> DENIED (`isValidId`).
7. **Orphan Payroll Receipt**: User A creates `/users/userA/payrolls/rec1` referencing non-existent `employeeId: "ghost_emp"` -> DENIED (`exists`/`existsAfter`).
8. **Forged Salary Math**: User A creates a payroll receipt with `hourlyRate: 10, regularHours: 10, regularPay: 999999` -> DENIED (arithmetic guard).
9. **Negative Net Pay / Excessive Deduction**: User A creates a payroll receipt where `deduction > grossPay` or `netPay: -50` -> DENIED.
10. **Text Type Poisoning in Numeric Field**: User A writes `hourlyRate: "mil pesos"` on employee update -> DENIED (`isNum`).
11. **Timestamp Backdating**: User A writes `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> DENIED.
12. **Terminal State Violation**: User A attempts to update a receipt with `existing().status == 'void'` back to `status: 'paid'` -> DENIED.
