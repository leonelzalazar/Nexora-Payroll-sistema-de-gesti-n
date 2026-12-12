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
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../firebase';
import {
  LIMITS,
  PATTERNS,
  type Employee,
  type EmployeeFormDraft,
  type EmployeeInput,
  type EmployeeStatus,
} from '../../types/payroll';
import { parseStrictNonNegativeNumber } from '../payroll/calculator';

export function subscribeEmployees(
  uid: string,
  onData: (employees: Employee[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/employees`;
  const q = query(collection(db, 'users', uid, 'employees'), where('ownerId', '==', uid), limit(250));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Employee[] = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...(docSnap.data() as Omit<Employee, 'id'>),
      }));
      items.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es', { sensitivity: 'base' }));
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

export function normalizeDniForCompare(dni: string): string {
  return dni.replace(/[.\-\s]/g, '').toUpperCase();
}

export function validateEmployeeDraft(
  draft: EmployeeFormDraft,
  existingEmployees: Employee[],
  editingId?: string,
): { ok: true; data: EmployeeInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};

  const dni = draft.dni.trim();
  const fullName = draft.fullName.trim();
  const role = draft.role.trim();
  const department = draft.department.trim();
  const email = draft.email.trim().toLowerCase();
  const hireDate = draft.hireDate.trim();
  const notes = draft.notes.trim();

  if (dni.length < LIMITS.dniMin || dni.length > LIMITS.dniMax) {
    errors.dni = `El DNI debe tener entre ${LIMITS.dniMin} y ${LIMITS.dniMax} caracteres.`;
  } else if (!PATTERNS.dni.test(dni)) {
    errors.dni = 'El DNI solo puede contener letras, números, puntos y guiones.';
  } else {
    const normalized = normalizeDniForCompare(dni);
    const duplicate = existingEmployees.find(
      (emp) => emp.id !== editingId && normalizeDniForCompare(emp.dni) === normalized,
    );
    if (duplicate) {
      errors.dni = `Ya existe un empleado registrado con ese DNI (${duplicate.fullName}).`;
    }
  }

  if (fullName.length < LIMITS.fullNameMin || fullName.length > LIMITS.fullNameMax) {
    errors.fullName = `Ingresa nombre y apellido (${LIMITS.fullNameMin} a ${LIMITS.fullNameMax} caracteres).`;
  }

  if (role.length < LIMITS.roleMin || role.length > LIMITS.roleMax) {
    errors.role = `Ingresa el cargo (${LIMITS.roleMin} a ${LIMITS.roleMax} caracteres).`;
  }

  if (department.length > LIMITS.departmentMax) {
    errors.department = `Máximo ${LIMITS.departmentMax} caracteres.`;
  }

  const hourlyRate = parseStrictNonNegativeNumber(draft.hourlyRate, 'El valor por hora', {
    min: 0,
    max: LIMITS.hourlyRateMax,
    maxDecimals: 2,
  });
  if (!hourlyRate.ok) errors.hourlyRate = hourlyRate.error;

  const defaultHours = parseStrictNonNegativeNumber(draft.defaultHours, 'Las horas base', {
    min: 0,
    max: LIMITS.hoursMax,
    allowEmptyAsZero: true,
    maxDecimals: 2,
  });
  if (!defaultHours.ok) errors.defaultHours = defaultHours.error;

  const defaultBonus = parseStrictNonNegativeNumber(draft.defaultBonus, 'El bono habitual', {
    min: 0,
    max: LIMITS.bonusMax,
    allowEmptyAsZero: true,
    maxDecimals: 2,
  });
  if (!defaultBonus.ok) errors.defaultBonus = defaultBonus.error;

  const defaultDeduction = parseStrictNonNegativeNumber(
    draft.defaultDeduction,
    'El descuento habitual',
    {
      min: 0,
      max: LIMITS.deductionMax,
      allowEmptyAsZero: true,
      maxDecimals: 2,
    },
  );
  if (!defaultDeduction.ok) errors.defaultDeduction = defaultDeduction.error;

  if (email.length > LIMITS.emailMax || !PATTERNS.optionalEmail.test(email)) {
    errors.email = 'Ingresa un correo electrónico válido o déjalo vacío.';
  }

  if (!PATTERNS.optionalIsoDate.test(hireDate)) {
    errors.hireDate = 'La fecha debe tener formato AAAA-MM-DD.';
  }

  if (notes.length > LIMITS.notesMax) {
    errors.notes = `Máximo ${LIMITS.notesMax} caracteres.`;
  }

  const status: EmployeeStatus = draft.status === 'inactive' ? 'inactive' : 'active';

  if (
    Object.keys(errors).length > 0 ||
    !hourlyRate.ok ||
    !defaultHours.ok ||
    !defaultBonus.ok ||
    !defaultDeduction.ok
  ) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      dni,
      fullName,
      role,
      department,
      hourlyRate: hourlyRate.value,
      defaultHours: defaultHours.value,
      defaultBonus: defaultBonus.value,
      defaultDeduction: defaultDeduction.value,
      email,
      hireDate,
      status,
      notes,
    },
  };
}

export async function createEmployee(uid: string, input: EmployeeInput): Promise<string> {
  const ref = doc(collection(db, 'users', uid, 'employees'));
  const path = `users/${uid}/employees/${ref.id}`;
  const payload = {
    ownerId: uid,
    dni: input.dni.trim().slice(0, LIMITS.dniMax),
    fullName: input.fullName.trim().slice(0, LIMITS.fullNameMax),
    role: input.role.trim().slice(0, LIMITS.roleMax),
    department: input.department.trim().slice(0, LIMITS.departmentMax),
    hourlyRate: input.hourlyRate,
    defaultHours: input.defaultHours,
    defaultBonus: input.defaultBonus,
    defaultDeduction: input.defaultDeduction,
    email: input.email.trim().toLowerCase().slice(0, LIMITS.emailMax),
    hireDate: input.hireDate.trim().slice(0, 10),
    status: input.status,
    notes: input.notes.trim().slice(0, LIMITS.notesMax),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateEmployee(
  uid: string,
  employeeId: string,
  input: EmployeeInput,
): Promise<void> {
  const path = `users/${uid}/employees/${employeeId}`;
  const payload = {
    dni: input.dni.trim().slice(0, LIMITS.dniMax),
    fullName: input.fullName.trim().slice(0, LIMITS.fullNameMax),
    role: input.role.trim().slice(0, LIMITS.roleMax),
    department: input.department.trim().slice(0, LIMITS.departmentMax),
    hourlyRate: input.hourlyRate,
    defaultHours: input.defaultHours,
    defaultBonus: input.defaultBonus,
    defaultDeduction: input.defaultDeduction,
    email: input.email.trim().toLowerCase().slice(0, LIMITS.emailMax),
    hireDate: input.hireDate.trim().slice(0, 10),
    status: input.status,
    notes: input.notes.trim().slice(0, LIMITS.notesMax),
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'users', uid, 'employees', employeeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setEmployeeStatus(
  uid: string,
  employeeId: string,
  status: EmployeeStatus,
): Promise<void> {
  const path = `users/${uid}/employees/${employeeId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'employees', employeeId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteEmployee(uid: string, employeeId: string): Promise<void> {
  const path = `users/${uid}/employees/${employeeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'employees', employeeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
