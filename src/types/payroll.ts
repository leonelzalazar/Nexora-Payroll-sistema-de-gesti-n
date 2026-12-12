import type { Timestamp } from 'firebase/firestore';

export type CurrencyCode = 'ARS' | 'USD' | 'EUR' | 'MXN' | 'COP' | 'CLP' | 'PEN';

export interface CurrencyOption {
  code: CurrencyCode;
  label: string;
  locale: string;
  symbol: string;
}

export const CURRENCY_OPTIONS: CurrencyOption[] = [
  { code: 'ARS', label: 'Peso argentino (ARS)', locale: 'es-AR', symbol: '$' },
  { code: 'USD', label: 'Dólar estadounidense (USD)', locale: 'en-US', symbol: 'US$' },
  { code: 'EUR', label: 'Euro (EUR)', locale: 'es-ES', symbol: '€' },
  { code: 'MXN', label: 'Peso mexicano (MXN)', locale: 'es-MX', symbol: '$' },
  { code: 'COP', label: 'Peso colombiano (COP)', locale: 'es-CO', symbol: '$' },
  { code: 'CLP', label: 'Peso chileno (CLP)', locale: 'es-CL', symbol: '$' },
  { code: 'PEN', label: 'Sol peruano (PEN)', locale: 'es-PE', symbol: 'S/' },
];

export const VALID_CURRENCY_CODES: readonly CurrencyCode[] = [
  'ARS',
  'USD',
  'EUR',
  'MXN',
  'COP',
  'CLP',
  'PEN',
];

/**
 * Verbatim volumetric limits synced with firebase-blueprint.json & firestore.rules.
 */
export const LIMITS = {
  idMax: 128,
  displayNameMin: 1,
  displayNameMax: 120,
  emailMin: 3,
  emailMax: 160,
  companyNameMin: 1,
  companyNameMax: 120,
  companyTaxIdMax: 40,
  companyAddressMax: 180,
  dniMin: 4,
  dniMax: 24,
  fullNameMin: 2,
  fullNameMax: 120,
  roleMin: 2,
  roleMax: 100,
  departmentMax: 80,
  conceptMax: 140,
  notesMax: 400,
  receiptNumberMin: 3,
  receiptNumberMax: 40,
  hourlyRateMax: 10_000_000,
  hoursMax: 744,
  overtimeMultiplierMin: 1,
  overtimeMultiplierMax: 5,
  bonusMax: 100_000_000,
  deductionMax: 100_000_000,
  passwordMin: 8,
  passwordMax: 128,
} as const;

/**
 * Verbatim regular expressions synced with firebase-blueprint.json & firestore.rules.
 */
export const PATTERNS = {
  id: /^[a-zA-Z0-9_-]+$/,
  email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  optionalEmail: /^$|^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  taxId: /^[a-zA-Z0-9.\-\s]*$/,
  dni: /^[a-zA-Z0-9.-]+$/,
  receiptNumber: /^[A-Z0-9-]+$/,
  period: /^[0-9]{4}-(0[1-9]|1[0-2])$/,
  isoDate: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  optionalIsoDate: /^$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
} as const;

export interface UserProfile {
  ownerId: string;
  displayName: string;
  email: string;
  companyName: string;
  companyTaxId: string;
  companyAddress: string;
  currencyCode: CurrencyCode;
  defaultOvertimeRate: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface UserProfileInput {
  displayName: string;
  companyName: string;
  companyTaxId: string;
  companyAddress: string;
  currencyCode: CurrencyCode;
  defaultOvertimeRate: number;
}

export type EmployeeStatus = 'active' | 'inactive';

export interface Employee {
  id: string;
  ownerId: string;
  dni: string;
  fullName: string;
  role: string;
  department: string;
  hourlyRate: number;
  defaultHours: number;
  defaultBonus: number;
  defaultDeduction: number;
  email: string;
  hireDate: string;
  status: EmployeeStatus;
  notes: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface EmployeeInput {
  dni: string;
  fullName: string;
  role: string;
  department: string;
  hourlyRate: number;
  defaultHours: number;
  defaultBonus: number;
  defaultDeduction: number;
  email: string;
  hireDate: string;
  status: EmployeeStatus;
  notes: string;
}

export interface EmployeeFormDraft {
  dni: string;
  fullName: string;
  role: string;
  department: string;
  hourlyRate: string;
  defaultHours: string;
  defaultBonus: string;
  defaultDeduction: string;
  email: string;
  hireDate: string;
  status: EmployeeStatus;
  notes: string;
}

export type PayrollStatus = 'issued' | 'paid' | 'void';

export interface PayrollReceipt {
  id: string;
  ownerId: string;
  receiptNumber: string;
  employeeId: string;
  employeeDni: string;
  employeeName: string;
  employeeRole: string;
  employeeDepartment: string;
  period: string;
  paymentDate: string;
  hourlyRate: number;
  regularHours: number;
  overtimeHours: number;
  overtimeMultiplier: number;
  bonus: number;
  bonusConcept: string;
  deduction: number;
  deductionConcept: string;
  regularPay: number;
  overtimePay: number;
  grossPay: number;
  netPay: number;
  notes: string;
  status: PayrollStatus;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PayrollCalculationInput {
  hourlyRate: number;
  regularHours: number;
  overtimeHours: number;
  overtimeMultiplier: number;
  bonus: number;
  deduction: number;
}

export interface PayrollCalculationResult {
  regularPay: number;
  overtimeHourlyRate: number;
  overtimePay: number;
  bonus: number;
  grossPay: number;
  deduction: number;
  netPay: number;
  totalHours: number;
  isValid: boolean;
  error: string | null;
}

export interface PayrollCreateInput extends PayrollCalculationInput {
  period: string;
  paymentDate: string;
  bonusConcept: string;
  deductionConcept: string;
  notes: string;
  status: 'issued' | 'paid';
}

export type NavSection = 'overview' | 'employees' | 'payroll' | 'receipts' | 'reports';

export interface BackupEmployeeRecord {
  id: string;
  dni: string;
  fullName: string;
  role: string;
  department: string;
  hourlyRate: number;
  defaultHours: number;
  defaultBonus: number;
  defaultDeduction: number;
  email: string;
  hireDate: string;
  status: EmployeeStatus;
  notes: string;
}

export interface BackupPayrollRecord {
  id: string;
  receiptNumber: string;
  employeeId: string;
  employeeDni: string;
  employeeName: string;
  employeeRole: string;
  employeeDepartment: string;
  period: string;
  paymentDate: string;
  hourlyRate: number;
  regularHours: number;
  overtimeHours: number;
  overtimeMultiplier: number;
  bonus: number;
  bonusConcept: string;
  deduction: number;
  deductionConcept: string;
  regularPay: number;
  overtimePay: number;
  grossPay: number;
  netPay: number;
  notes: string;
  status: PayrollStatus;
}

export interface BackupPayload {
  app: 'NEXORA_PAYROLL';
  version: 1;
  exportedAt: string;
  company: UserProfileInput;
  employees: BackupEmployeeRecord[];
  payrolls: BackupPayrollRecord[];
}

export interface EncryptedBackupEnvelope {
  app: 'NEXORA_PAYROLL_ENCRYPTED';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string;
  iv: string;
  ciphertext: string;
}
