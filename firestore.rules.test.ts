/**
 * Phase 0 Payload-First Security Test Cases for Nexora Payroll Firestore Rules.
 * Run against the Firestore Emulator or use as contract fixtures matching security_spec.md.
 */

export interface SecurityTestCase {
  id: string;
  title: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; emailVerified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    id: 'DD-01',
    title: 'Cross-tenant user profile read',
    operation: 'get',
    path: '/users/userA',
    auth: { uid: 'userB', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    title: 'User directory enumeration',
    operation: 'list',
    path: '/users',
    auth: { uid: 'userA', emailVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    title: 'Unverified email write rejected',
    operation: 'create',
    path: '/users/userA',
    auth: { uid: 'userA', emailVerified: false },
    payload: { ownerId: 'userA', displayName: 'Ana', email: 'ana@example.com' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    title: 'Plaintext password field injection blocked on UserProfile',
    operation: 'create',
    path: '/users/userA',
    auth: { uid: 'userA', emailVerified: true },
    payload: {
      ownerId: 'userA',
      displayName: 'Ana',
      email: 'ana@example.com',
      companyName: 'Nexora',
      password: 'plaintext-secret-must-fail',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    title: 'Identity spoofing on employee create',
    operation: 'create',
    path: '/users/userA/employees/emp1',
    auth: { uid: 'userA', emailVerified: true },
    payload: { ownerId: 'userB', dni: '30123456', fullName: 'Juan Perez', role: 'Analista' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    title: 'Shadow/ghost field injection (isAdmin)',
    operation: 'update',
    path: '/users/userA/employees/emp1',
    auth: { uid: 'userA', emailVerified: true },
    payload: { isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    title: 'Oversized document ID poisoning',
    operation: 'create',
    path: `/users/userA/employees/${'a'.repeat(180)}`,
    auth: { uid: 'userA', emailVerified: true },
    payload: { ownerId: 'userA' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    title: 'Orphan payroll receipt referencing missing employee',
    operation: 'create',
    path: '/users/userA/payrolls/rec1',
    auth: { uid: 'userA', emailVerified: true },
    payload: { ownerId: 'userA', employeeId: 'non_existent_employee', period: '2026-12' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    title: 'Forged payroll arithmetic rejected',
    operation: 'create',
    path: '/users/userA/payrolls/rec2',
    auth: { uid: 'userA', emailVerified: true },
    payload: {
      ownerId: 'userA',
      hourlyRate: 10,
      regularHours: 10,
      overtimeHours: 0,
      overtimeMultiplier: 1.5,
      bonus: 0,
      deduction: 0,
      regularPay: 999999,
      overtimePay: 0,
      grossPay: 999999,
      netPay: 999999,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    title: 'Deduction exceeding gross salary (negative net pay)',
    operation: 'create',
    path: '/users/userA/payrolls/rec3',
    auth: { uid: 'userA', emailVerified: true },
    payload: {
      ownerId: 'userA',
      hourlyRate: 100,
      regularHours: 10,
      grossPay: 1000,
      deduction: 1500,
      netPay: -500,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    title: 'Text type poisoning inside numeric hourlyRate field',
    operation: 'update',
    path: '/users/userA/employees/emp1',
    auth: { uid: 'userA', emailVerified: true },
    payload: { hourlyRate: 'mil quinientos' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    title: 'Terminal state violation reopening void receipt',
    operation: 'update',
    path: '/users/userA/payrolls/void_rec',
    auth: { uid: 'userA', emailVerified: true },
    payload: { status: 'paid' },
    expected: 'PERMISSION_DENIED',
  },
];
