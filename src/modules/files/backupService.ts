import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../firebase';
import {
  LIMITS,
  PATTERNS,
  VALID_CURRENCY_CODES,
  type BackupEmployeeRecord,
  type BackupPayload,
  type BackupPayrollRecord,
  type CurrencyCode,
  type Employee,
  type EncryptedBackupEnvelope,
  type PayrollReceipt,
  type UserProfile,
} from '../../types/payroll';
import { calculatePayroll, getRecentPeriods } from '../payroll/calculator';

const PBKDF2_ITERATIONS = 310_000;
const MAX_IMPORT_EMPLOYEES = 250;
const MAX_IMPORT_PAYROLLS = 500;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as unknown as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Builds a clean portable backup snapshot without credentials, password hashes, or tokens.
 */
export function buildBackupPayload(
  profile: UserProfile,
  employees: Employee[],
  payrolls: PayrollReceipt[],
): BackupPayload {
  return {
    app: 'NEXORA_PAYROLL',
    version: 1,
    exportedAt: new Date().toISOString(),
    company: {
      displayName: profile.displayName,
      companyName: profile.companyName,
      companyTaxId: profile.companyTaxId,
      companyAddress: profile.companyAddress,
      currencyCode: profile.currencyCode,
      defaultOvertimeRate: profile.defaultOvertimeRate,
    },
    employees: employees.map((e) => ({
      id: e.id,
      dni: e.dni,
      fullName: e.fullName,
      role: e.role,
      department: e.department,
      hourlyRate: e.hourlyRate,
      defaultHours: e.defaultHours,
      defaultBonus: e.defaultBonus,
      defaultDeduction: e.defaultDeduction,
      email: e.email,
      hireDate: e.hireDate,
      status: e.status,
      notes: e.notes,
    })),
    payrolls: payrolls.map((p) => ({
      id: p.id,
      receiptNumber: p.receiptNumber,
      employeeId: p.employeeId,
      employeeDni: p.employeeDni,
      employeeName: p.employeeName,
      employeeRole: p.employeeRole,
      employeeDepartment: p.employeeDepartment,
      period: p.period,
      paymentDate: p.paymentDate,
      hourlyRate: p.hourlyRate,
      regularHours: p.regularHours,
      overtimeHours: p.overtimeHours,
      overtimeMultiplier: p.overtimeMultiplier,
      bonus: p.bonus,
      bonusConcept: p.bonusConcept,
      deduction: p.deduction,
      deductionConcept: p.deductionConcept,
      regularPay: p.regularPay,
      overtimePay: p.overtimePay,
      grossPay: p.grossPay,
      netPay: p.netPay,
      notes: p.notes,
      status: p.status,
    })),
  };
}

export async function encryptBackupPayload(
  payload: BackupPayload,
  passphrase: string,
): Promise<EncryptedBackupEnvelope> {
  if (passphrase.length < 8) {
    throw new Error('La clave de cifrado del respaldo debe tener al menos 8 caracteres.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    encoded,
  );

  return {
    app: 'NEXORA_PAYROLL_ENCRYPTED',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export function isEncryptedBackupEnvelope(raw: unknown): raw is EncryptedBackupEnvelope {
  if (typeof raw !== 'object' || raw === null) return false;
  const candidate = raw as Record<string, unknown>;
  return (
    candidate.app === 'NEXORA_PAYROLL_ENCRYPTED' &&
    candidate.version === 1 &&
    candidate.kdf === 'PBKDF2-SHA256' &&
    candidate.cipher === 'AES-256-GCM' &&
    typeof candidate.salt === 'string' &&
    typeof candidate.iv === 'string' &&
    typeof candidate.ciphertext === 'string' &&
    typeof candidate.iterations === 'number' &&
    candidate.iterations >= 100_000 &&
    candidate.iterations <= 2_000_000
  );
}

export async function decryptBackupEnvelope(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
): Promise<unknown> {
  if (!passphrase) {
    throw new Error('Ingresa la contraseña utilizada al cifrar este respaldo.');
  }
  try {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const key = await deriveAesKey(passphrase, salt, envelope.iterations);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as unknown as BufferSource },
      key,
      ciphertext as unknown as BufferSource,
    );
    const text = new TextDecoder().decode(decrypted);
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error('Contraseña incorrecta o archivo de respaldo alterado.');
  }
}

function isValidNumberInRange(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isFinite(val) && !Number.isNaN(val) && val >= min && val <= max;
}

function asTrimmedString(val: unknown, max: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, max);
}

export function parseAndValidateBackup(
  raw: unknown,
  fallbackProfile: UserProfile,
): { ok: true; data: BackupPayload; warnings: string[] } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'El archivo JSON no contiene un objeto de respaldo válido.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'NEXORA_PAYROLL' || obj.version !== 1) {
    return { ok: false, error: 'El archivo no corresponde a un respaldo compatible de Nexora Payroll.' };
  }
  if (!Array.isArray(obj.employees) || !Array.isArray(obj.payrolls)) {
    return { ok: false, error: 'Faltan las listas de empleados o recibos en el archivo.' };
  }
  if (obj.employees.length > MAX_IMPORT_EMPLOYEES) {
    return { ok: false, error: `El respaldo supera el límite de ${MAX_IMPORT_EMPLOYEES} empleados por importación.` };
  }
  if (obj.payrolls.length > MAX_IMPORT_PAYROLLS) {
    return { ok: false, error: `El respaldo supera el límite de ${MAX_IMPORT_PAYROLLS} recibos por importación.` };
  }

  const warnings: string[] = [];
  const rawCompany = (typeof obj.company === 'object' && obj.company !== null
    ? obj.company
    : {}) as Record<string, unknown>;

  const currencyCode: CurrencyCode = VALID_CURRENCY_CODES.includes(
    rawCompany.currencyCode as CurrencyCode,
  )
    ? (rawCompany.currencyCode as CurrencyCode)
    : fallbackProfile.currencyCode;

  const defaultOvertimeRate = isValidNumberInRange(
    rawCompany.defaultOvertimeRate,
    LIMITS.overtimeMultiplierMin,
    LIMITS.overtimeMultiplierMax,
  )
    ? rawCompany.defaultOvertimeRate
    : fallbackProfile.defaultOvertimeRate;

  const taxIdCandidate = asTrimmedString(rawCompany.companyTaxId, LIMITS.companyTaxIdMax);

  const company = {
    displayName:
      asTrimmedString(rawCompany.displayName, LIMITS.displayNameMax) || fallbackProfile.displayName,
    companyName:
      asTrimmedString(rawCompany.companyName, LIMITS.companyNameMax) || fallbackProfile.companyName,
    companyTaxId: PATTERNS.taxId.test(taxIdCandidate) ? taxIdCandidate : '',
    companyAddress: asTrimmedString(rawCompany.companyAddress, LIMITS.companyAddressMax),
    currencyCode,
    defaultOvertimeRate,
  };

  const validEmployees: BackupEmployeeRecord[] = [];
  const employeeIdSet = new Set<string>();

  obj.employees.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) {
      warnings.push(`Empleado #${index + 1} omitido: formato inválido.`);
      return;
    }
    const e = item as Record<string, unknown>;
    const id = asTrimmedString(e.id, LIMITS.idMax);
    const dni = asTrimmedString(e.dni, LIMITS.dniMax);
    const fullName = asTrimmedString(e.fullName, LIMITS.fullNameMax);
    const role = asTrimmedString(e.role, LIMITS.roleMax);
    const department = asTrimmedString(e.department, LIMITS.departmentMax);
    const email = asTrimmedString(e.email, LIMITS.emailMax).toLowerCase();
    const hireDate = asTrimmedString(e.hireDate, 10);
    const notes = asTrimmedString(e.notes, LIMITS.notesMax);
    const status = e.status === 'inactive' ? 'inactive' : 'active';

    if (
      !PATTERNS.id.test(id) ||
      dni.length < LIMITS.dniMin ||
      !PATTERNS.dni.test(dni) ||
      fullName.length < LIMITS.fullNameMin ||
      role.length < LIMITS.roleMin ||
      !isValidNumberInRange(e.hourlyRate, 0, LIMITS.hourlyRateMax) ||
      !isValidNumberInRange(e.defaultHours, 0, LIMITS.hoursMax) ||
      !isValidNumberInRange(e.defaultBonus, 0, LIMITS.bonusMax) ||
      !isValidNumberInRange(e.defaultDeduction, 0, LIMITS.deductionMax) ||
      !PATTERNS.optionalEmail.test(email) ||
      !PATTERNS.optionalIsoDate.test(hireDate)
    ) {
      warnings.push(`Empleado #${index + 1} omitido: contiene campos inválidos o fuera de rango.`);
      return;
    }

    if (employeeIdSet.has(id)) return;
    employeeIdSet.add(id);
    validEmployees.push({
      id,
      dni,
      fullName,
      role,
      department,
      hourlyRate: e.hourlyRate,
      defaultHours: e.defaultHours,
      defaultBonus: e.defaultBonus,
      defaultDeduction: e.defaultDeduction,
      email,
      hireDate,
      status,
      notes,
    });
  });

  const validPayrolls: BackupPayrollRecord[] = [];
  const payrollIdSet = new Set<string>();

  obj.payrolls.forEach((item, index) => {
    if (typeof item !== 'object' || item === null) {
      warnings.push(`Recibo #${index + 1} omitido: formato inválido.`);
      return;
    }
    const p = item as Record<string, unknown>;
    const id = asTrimmedString(p.id, LIMITS.idMax);
    const receiptNumber = asTrimmedString(p.receiptNumber, LIMITS.receiptNumberMax).toUpperCase();
    const employeeId = asTrimmedString(p.employeeId, LIMITS.idMax);
    const employeeDni = asTrimmedString(p.employeeDni, LIMITS.dniMax);
    const employeeName = asTrimmedString(p.employeeName, LIMITS.fullNameMax);
    const employeeRole = asTrimmedString(p.employeeRole, LIMITS.roleMax);
    const employeeDepartment = asTrimmedString(p.employeeDepartment, LIMITS.departmentMax);
    const period = asTrimmedString(p.period, 7);
    const paymentDate = asTrimmedString(p.paymentDate, 10);
    const bonusConcept = asTrimmedString(p.bonusConcept, LIMITS.conceptMax);
    const deductionConcept = asTrimmedString(p.deductionConcept, LIMITS.conceptMax);
    const notes = asTrimmedString(p.notes, LIMITS.notesMax);
    const status =
      p.status === 'paid' || p.status === 'void' || p.status === 'issued' ? p.status : 'issued';

    if (
      !PATTERNS.id.test(id) ||
      receiptNumber.length < LIMITS.receiptNumberMin ||
      !PATTERNS.receiptNumber.test(receiptNumber) ||
      !PATTERNS.id.test(employeeId) ||
      !employeeIdSet.has(employeeId) ||
      employeeDni.length < LIMITS.dniMin ||
      !PATTERNS.dni.test(employeeDni) ||
      employeeName.length < LIMITS.fullNameMin ||
      employeeRole.length < LIMITS.roleMin ||
      !PATTERNS.period.test(period) ||
      !PATTERNS.isoDate.test(paymentDate) ||
      !isValidNumberInRange(p.hourlyRate, 0, LIMITS.hourlyRateMax) ||
      !isValidNumberInRange(p.regularHours, 0, LIMITS.hoursMax) ||
      !isValidNumberInRange(p.overtimeHours, 0, LIMITS.hoursMax) ||
      !isValidNumberInRange(
        p.overtimeMultiplier,
        LIMITS.overtimeMultiplierMin,
        LIMITS.overtimeMultiplierMax,
      ) ||
      !isValidNumberInRange(p.bonus, 0, LIMITS.bonusMax) ||
      !isValidNumberInRange(p.deduction, 0, LIMITS.deductionMax)
    ) {
      warnings.push(`Recibo #${index + 1} omitido: datos inválidos o empleado ausente en el respaldo.`);
      return;
    }

    const recomputed = calculatePayroll({
      hourlyRate: p.hourlyRate,
      regularHours: p.regularHours,
      overtimeHours: p.overtimeHours,
      overtimeMultiplier: p.overtimeMultiplier,
      bonus: p.bonus,
      deduction: p.deduction,
    });

    if (!recomputed.isValid) {
      warnings.push(`Recibo ${receiptNumber} omitido: ${recomputed.error}`);
      return;
    }

    if (payrollIdSet.has(id)) return;
    payrollIdSet.add(id);
    validPayrolls.push({
      id,
      receiptNumber,
      employeeId,
      employeeDni,
      employeeName,
      employeeRole,
      employeeDepartment,
      period,
      paymentDate,
      hourlyRate: p.hourlyRate,
      regularHours: p.regularHours,
      overtimeHours: p.overtimeHours,
      overtimeMultiplier: p.overtimeMultiplier,
      bonus: recomputed.bonus,
      bonusConcept,
      deduction: recomputed.deduction,
      deductionConcept,
      regularPay: recomputed.regularPay,
      overtimePay: recomputed.overtimePay,
      grossPay: recomputed.grossPay,
      netPay: recomputed.netPay,
      notes,
      status,
    });
  });

  return {
    ok: true,
    data: {
      app: 'NEXORA_PAYROLL',
      version: 1,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      company,
      employees: validEmployees,
      payrolls: validPayrolls,
    },
    warnings,
  };
}

export interface RestoreSummary {
  employeesAdded: number;
  employeesUpdated: number;
  payrollsAdded: number;
  payrollsSkipped: number;
}

export async function restoreBackupToFirestore(
  uid: string,
  email: string,
  payload: BackupPayload,
  existingEmployeeIds: Set<string>,
  existingPayrollIds: Set<string>,
  overwriteCompany: boolean,
): Promise<RestoreSummary> {
  const summary: RestoreSummary = {
    employeesAdded: 0,
    employeesUpdated: 0,
    payrollsAdded: 0,
    payrollsSkipped: 0,
  };

  try {
    if (overwriteCompany) {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), {
        displayName: payload.company.displayName,
        email: email.trim().toLowerCase().slice(0, LIMITS.emailMax),
        companyName: payload.company.companyName,
        companyTaxId: payload.company.companyTaxId,
        companyAddress: payload.company.companyAddress,
        currencyCode: payload.company.currencyCode,
        defaultOvertimeRate: payload.company.defaultOvertimeRate,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }

    const chunkSize = 200;
    for (let i = 0; i < payload.employees.length; i += chunkSize) {
      const slice = payload.employees.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const emp of slice) {
        const ref = doc(db, 'users', uid, 'employees', emp.id);
        if (existingEmployeeIds.has(emp.id)) {
          batch.update(ref, {
            dni: emp.dni,
            fullName: emp.fullName,
            role: emp.role,
            department: emp.department,
            hourlyRate: emp.hourlyRate,
            defaultHours: emp.defaultHours,
            defaultBonus: emp.defaultBonus,
            defaultDeduction: emp.defaultDeduction,
            email: emp.email,
            hireDate: emp.hireDate,
            status: emp.status,
            notes: emp.notes,
            updatedAt: serverTimestamp(),
          });
          summary.employeesUpdated += 1;
        } else {
          batch.set(ref, {
            ownerId: uid,
            dni: emp.dni,
            fullName: emp.fullName,
            role: emp.role,
            department: emp.department,
            hourlyRate: emp.hourlyRate,
            defaultHours: emp.defaultHours,
            defaultBonus: emp.defaultBonus,
            defaultDeduction: emp.defaultDeduction,
            email: emp.email,
            hireDate: emp.hireDate,
            status: emp.status,
            notes: emp.notes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          summary.employeesAdded += 1;
        }
      }
      await batch.commit();
    }

    const newPayrolls = payload.payrolls.filter((p) => {
      if (existingPayrollIds.has(p.id)) {
        summary.payrollsSkipped += 1;
        return false;
      }
      return true;
    });

    for (let i = 0; i < newPayrolls.length; i += chunkSize) {
      const slice = newPayrolls.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const p of slice) {
        const ref = doc(db, 'users', uid, 'payrolls', p.id);
        batch.set(ref, {
          ownerId: uid,
          receiptNumber: p.receiptNumber,
          employeeId: p.employeeId,
          employeeDni: p.employeeDni,
          employeeName: p.employeeName,
          employeeRole: p.employeeRole,
          employeeDepartment: p.employeeDepartment,
          period: p.period,
          paymentDate: p.paymentDate,
          hourlyRate: p.hourlyRate,
          regularHours: p.regularHours,
          overtimeHours: p.overtimeHours,
          overtimeMultiplier: p.overtimeMultiplier,
          bonus: p.bonus,
          bonusConcept: p.bonusConcept,
          deduction: p.deduction,
          deductionConcept: p.deductionConcept,
          regularPay: p.regularPay,
          overtimePay: p.overtimePay,
          grossPay: p.grossPay,
          netPay: p.netPay,
          notes: p.notes,
          status: p.status,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        summary.payrollsAdded += 1;
      }
      await batch.commit();
    }

    return summary;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

/**
 * Explicit user-initiated demo dataset loader (4 employees + 6 receipts = 10 documents max).
 */
export async function loadSamplePayrollData(uid: string, profile: UserProfile): Promise<void> {
  const rateScale: Record<CurrencyCode, number> = {
    ARS: 6500,
    USD: 28,
    EUR: 26,
    MXN: 240,
    COP: 38000,
    CLP: 11500,
    PEN: 45,
  };
  const unit = rateScale[profile.currencyCode] ?? 28;
  const [prev2, prev1, current] = getRecentPeriods(3);

  const sampleEmployees = [
    {
      id: 'demo_emp_01',
      dni: '34.812.450',
      fullName: 'Lucía Fernández',
      role: 'Contadora Senior',
      department: 'Finanzas',
      hourlyRate: Math.round(unit * 1.45),
      defaultHours: 160,
      defaultBonus: Math.round(unit * 12),
      defaultDeduction: Math.round(unit * 18),
      email: 'lucia.fernandez@ejemplo.com',
      hireDate: '2023-03-15',
      status: 'active' as const,
      notes: 'Cierre contable mensual y control impositivo.',
    },
    {
      id: 'demo_emp_02',
      dni: '38.204.918',
      fullName: 'Martín Quiroga',
      role: 'Desarrollador Full-Stack',
      department: 'Tecnología',
      hourlyRate: Math.round(unit * 1.65),
      defaultHours: 160,
      defaultBonus: Math.round(unit * 15),
      defaultDeduction: Math.round(unit * 22),
      email: 'martin.quiroga@ejemplo.com',
      hireDate: '2024-01-08',
      status: 'active' as const,
      notes: 'Guardias técnicas con recargo estándar.',
    },
    {
      id: 'demo_emp_03',
      dni: '36.551.072',
      fullName: 'Valentina Sosa',
      role: 'Coordinadora de Operaciones',
      department: 'Operaciones',
      hourlyRate: Math.round(unit * 1.2),
      defaultHours: 160,
      defaultBonus: Math.round(unit * 8),
      defaultDeduction: Math.round(unit * 14),
      email: 'valentina.sosa@ejemplo.com',
      hireDate: '2023-09-01',
      status: 'active' as const,
      notes: 'Turno diurno completo.',
    },
    {
      id: 'demo_emp_04',
      dni: '40.119.384',
      fullName: 'Diego Morales',
      role: 'Analista de Soporte',
      department: 'Operaciones',
      hourlyRate: Math.round(unit * 0.95),
      defaultHours: 140,
      defaultBonus: Math.round(unit * 5),
      defaultDeduction: Math.round(unit * 10),
      email: 'diego.morales@ejemplo.com',
      hireDate: '2025-02-10',
      status: 'active' as const,
      notes: 'Atención técnica y seguimiento de incidencias.',
    },
  ];

  const receiptSpecs = [
    { id: 'demo_rec_01', empIdx: 0, period: prev2, ot: 4, status: 'paid' as const, seq: '0001' },
    { id: 'demo_rec_02', empIdx: 1, period: prev2, ot: 8, status: 'paid' as const, seq: '0002' },
    { id: 'demo_rec_03', empIdx: 1, period: prev1, ot: 6, status: 'paid' as const, seq: '0001' },
    { id: 'demo_rec_04', empIdx: 2, period: prev1, ot: 10, status: 'paid' as const, seq: '0002' },
    { id: 'demo_rec_05', empIdx: 0, period: current, ot: 6, status: 'paid' as const, seq: '0001' },
    { id: 'demo_rec_06', empIdx: 3, period: current, ot: 5, status: 'issued' as const, seq: '0002' },
  ];

  try {
    const batch = writeBatch(db);
    for (const emp of sampleEmployees) {
      batch.set(doc(db, 'users', uid, 'employees', emp.id), {
        ownerId: uid,
        dni: emp.dni,
        fullName: emp.fullName,
        role: emp.role,
        department: emp.department,
        hourlyRate: emp.hourlyRate,
        defaultHours: emp.defaultHours,
        defaultBonus: emp.defaultBonus,
        defaultDeduction: emp.defaultDeduction,
        email: emp.email,
        hireDate: emp.hireDate,
        status: emp.status,
        notes: emp.notes,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const spec of receiptSpecs) {
      const emp = sampleEmployees[spec.empIdx];
      const mult = profile.defaultOvertimeRate || 1.5;
      const calc = calculatePayroll({
        hourlyRate: emp.hourlyRate,
        regularHours: emp.defaultHours,
        overtimeHours: spec.ot,
        overtimeMultiplier: mult,
        bonus: emp.defaultBonus,
        deduction: emp.defaultDeduction,
      });

      batch.set(doc(db, 'users', uid, 'payrolls', spec.id), {
        ownerId: uid,
        receiptNumber: `REC-${spec.period.replace('-', '')}-${spec.seq}`,
        employeeId: emp.id,
        employeeDni: emp.dni,
        employeeName: emp.fullName,
        employeeRole: emp.role,
        employeeDepartment: emp.department,
        period: spec.period,
        paymentDate: `${spec.period}-28`,
        hourlyRate: emp.hourlyRate,
        regularHours: emp.defaultHours,
        overtimeHours: spec.ot,
        overtimeMultiplier: mult,
        bonus: calc.bonus,
        bonusConcept: 'Presentismo y objetivos',
        deduction: calc.deduction,
        deductionConcept: 'Aportes previsionales y obra social',
        regularPay: calc.regularPay,
        overtimePay: calc.overtimePay,
        grossPay: calc.grossPay,
        netPay: calc.netPay,
        notes: '',
        status: spec.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

function escapeCsvCell(value: string | number): string {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '0';
  }
  const neutralized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function downloadTextFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportEmployeesCsv(employees: Employee[]): void {
  const headers = [
    'DNI',
    'Nombre completo',
    'Cargo',
    'Departamento',
    'Valor por hora',
    'Horas base',
    'Bono habitual',
    'Descuento habitual',
    'Correo',
    'Fecha de ingreso',
    'Estado',
    'Observaciones',
  ];

  const rows = employees.map((e) =>
    [
      e.dni,
      e.fullName,
      e.role,
      e.department,
      e.hourlyRate,
      e.defaultHours,
      e.defaultBonus,
      e.defaultDeduction,
      e.email,
      e.hireDate,
      e.status === 'active' ? 'Activo' : 'Inactivo',
      e.notes,
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  const csv = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
  const stamp = new Date().toISOString().slice(0, 10);
  downloadTextFile(csv, `nexora_empleados_${stamp}.csv`, 'text/csv;charset=utf-8;');
}

export function exportPayrollsCsv(receipts: PayrollReceipt[], suffix: string): void {
  const headers = [
    'Comprobante',
    'Período',
    'Fecha de pago',
    'Estado',
    'DNI',
    'Empleado',
    'Cargo',
    'Departamento',
    'Valor por hora',
    'Horas regulares',
    'Pago regular',
    'Horas extras',
    'Multiplicador extra',
    'Pago horas extras',
    'Bono',
    'Concepto bono',
    'Sueldo bruto',
    'Descuento',
    'Concepto descuento',
    'Sueldo neto',
    'Observaciones',
  ];

  const statusText = { issued: 'Emitido', paid: 'Pagado', void: 'Anulado' };
  const rows = receipts.map((r) =>
    [
      r.receiptNumber,
      r.period,
      r.paymentDate,
      statusText[r.status],
      r.employeeDni,
      r.employeeName,
      r.employeeRole,
      r.employeeDepartment,
      r.hourlyRate,
      r.regularHours,
      r.regularPay,
      r.overtimeHours,
      r.overtimeMultiplier,
      r.overtimePay,
      r.bonus,
      r.bonusConcept,
      r.grossPay,
      r.deduction,
      r.deductionConcept,
      r.netPay,
      r.notes,
    ]
      .map(escapeCsvCell)
      .join(','),
  );

  const csv = `\uFEFF${[headers.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
  downloadTextFile(csv, `nexora_nomina_${suffix}.csv`, 'text/csv;charset=utf-8;');
}
