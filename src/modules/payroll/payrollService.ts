import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../firebase';
import {
  LIMITS,
  PATTERNS,
  type Employee,
  type PayrollCreateInput,
  type PayrollReceipt,
} from '../../types/payroll';
import { calculatePayroll } from './calculator';

export function subscribePayrolls(
  uid: string,
  onData: (payrolls: PayrollReceipt[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/payrolls`;
  const q = query(collection(db, 'users', uid, 'payrolls'), where('ownerId', '==', uid), limit(500));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: PayrollReceipt[] = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...(docSnap.data() as Omit<PayrollReceipt, 'id'>),
      }));
      items.sort((a, b) => {
        if (a.period !== b.period) return b.period.localeCompare(a.period);
        if (a.paymentDate !== b.paymentDate) return b.paymentDate.localeCompare(a.paymentDate);
        return b.receiptNumber.localeCompare(a.receiptNumber);
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export function generateNextReceiptNumber(
  period: string,
  existingPayrolls: PayrollReceipt[],
  offset = 0,
): string {
  const compact = period.replace('-', '');
  const prefix = `REC-${compact}-`;
  let maxSeq = 0;

  for (const receipt of existingPayrolls) {
    if (receipt.receiptNumber.startsWith(prefix)) {
      const tail = receipt.receiptNumber.slice(prefix.length);
      const parsed = Number.parseInt(tail, 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }

  const next = String(maxSeq + 1 + offset).padStart(4, '0');
  return `${prefix}${next}`.slice(0, LIMITS.receiptNumberMax);
}

function buildPayrollDocument(
  uid: string,
  employee: Employee,
  input: PayrollCreateInput,
  receiptNumber: string,
) {
  if (!PATTERNS.period.test(input.period)) {
    throw new Error('El período debe tener formato AAAA-MM.');
  }
  if (!PATTERNS.isoDate.test(input.paymentDate)) {
    throw new Error('La fecha de pago debe tener formato AAAA-MM-DD.');
  }
  const cleanReceipt = receiptNumber.trim().toUpperCase().slice(0, LIMITS.receiptNumberMax);
  if (!PATTERNS.receiptNumber.test(cleanReceipt)) {
    throw new Error('El número de recibo solo admite letras mayúsculas, números y guiones.');
  }

  const calc = calculatePayroll({
    hourlyRate: input.hourlyRate,
    regularHours: input.regularHours,
    overtimeHours: input.overtimeHours,
    overtimeMultiplier: input.overtimeMultiplier,
    bonus: input.bonus,
    deduction: input.deduction,
  });

  if (!calc.isValid) {
    throw new Error(calc.error ?? 'Los cálculos de liquidación no son válidos.');
  }

  return {
    ownerId: uid,
    receiptNumber: cleanReceipt,
    employeeId: employee.id,
    employeeDni: employee.dni.trim().slice(0, LIMITS.dniMax),
    employeeName: employee.fullName.trim().slice(0, LIMITS.fullNameMax),
    employeeRole: employee.role.trim().slice(0, LIMITS.roleMax),
    employeeDepartment: employee.department.trim().slice(0, LIMITS.departmentMax),
    period: input.period,
    paymentDate: input.paymentDate,
    hourlyRate: input.hourlyRate,
    regularHours: input.regularHours,
    overtimeHours: input.overtimeHours,
    overtimeMultiplier: input.overtimeMultiplier,
    bonus: calc.bonus,
    bonusConcept: input.bonusConcept.trim().slice(0, LIMITS.conceptMax),
    deduction: calc.deduction,
    deductionConcept: input.deductionConcept.trim().slice(0, LIMITS.conceptMax),
    regularPay: calc.regularPay,
    overtimePay: calc.overtimePay,
    grossPay: calc.grossPay,
    netPay: calc.netPay,
    notes: input.notes.trim().slice(0, LIMITS.notesMax),
    status: input.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function createPayrollReceipt(
  uid: string,
  employee: Employee,
  input: PayrollCreateInput,
  existingPayrolls: PayrollReceipt[],
): Promise<string> {
  const ref = doc(collection(db, 'users', uid, 'payrolls'));
  const path = `users/${uid}/payrolls/${ref.id}`;
  const receiptNumber = generateNextReceiptNumber(input.period, existingPayrolls);
  const payload = buildPayrollDocument(uid, employee, input, receiptNumber);

  try {
    await setDoc(ref, payload);
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createBatchPayrollReceipts(
  uid: string,
  entries: { employee: Employee; input: PayrollCreateInput }[],
  existingPayrolls: PayrollReceipt[],
): Promise<number> {
  if (entries.length === 0) return 0;
  const path = `users/${uid}/payrolls`;

  // Split into safe chunks under Firestore's 500-write batch limit
  const chunkSize = 200;
  let offset = 0;

  try {
    for (let i = 0; i < entries.length; i += chunkSize) {
      const slice = entries.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const entry of slice) {
        const ref = doc(collection(db, 'users', uid, 'payrolls'));
        const receiptNumber = generateNextReceiptNumber(entry.input.period, existingPayrolls, offset);
        offset += 1;
        batch.set(ref, buildPayrollDocument(uid, entry.employee, entry.input, receiptNumber));
      }
      await batch.commit();
    }
    return entries.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markPayrollPaid(
  uid: string,
  payrollId: string,
  paymentDate: string,
): Promise<void> {
  const path = `users/${uid}/payrolls/${payrollId}`;
  if (!PATTERNS.isoDate.test(paymentDate)) {
    throw new Error('La fecha de pago debe tener formato AAAA-MM-DD.');
  }
  try {
    await updateDoc(doc(db, 'users', uid, 'payrolls', payrollId), {
      status: 'paid',
      paymentDate,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function voidPayrollReceipt(
  uid: string,
  payrollId: string,
  reason: string,
  existingNotes: string,
): Promise<void> {
  const path = `users/${uid}/payrolls/${payrollId}`;
  const cleanReason = reason.trim();
  const combined = existingNotes.trim()
    ? `${existingNotes.trim()} | Anulado: ${cleanReason || 'Sin motivo indicado'}`
    : `Anulado: ${cleanReason || 'Sin motivo indicado'}`;

  try {
    await updateDoc(doc(db, 'users', uid, 'payrolls', payrollId), {
      status: 'void',
      notes: combined.slice(0, LIMITS.notesMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteVoidPayrollReceipt(uid: string, payrollId: string): Promise<void> {
  const path = `users/${uid}/payrolls/${payrollId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'payrolls', payrollId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
