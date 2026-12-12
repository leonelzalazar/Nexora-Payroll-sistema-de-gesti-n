import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getIdToken,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../../firebase';
import {
  LIMITS,
  PATTERNS,
  VALID_CURRENCY_CODES,
  type CurrencyCode,
  type UserProfile,
  type UserProfileInput,
} from '../../types/payroll';
import { parseStrictNonNegativeNumber } from '../payroll/calculator';

export interface PasswordStrengthReport {
  valid: boolean;
  score: number;
  label: string;
  checks: {
    length: boolean;
    uppercase: boolean;
    lowercase: boolean;
    digit: boolean;
  };
}

/**
 * Evaluates password strength on registration or password update.
 * Actual hashing (salted modified scrypt) and verification happen strictly server-side
 * inside Firebase Authentication; plaintext passwords are never stored in Firestore or local storage.
 */
export function evaluatePasswordStrength(password: string): PasswordStrengthReport {
  const checks = {
    length: password.length >= LIMITS.passwordMin && password.length <= LIMITS.passwordMax,
    uppercase: /[A-ZÁÉÍÓÚÑ]/.test(password),
    lowercase: /[a-záéíóúñ]/.test(password),
    digit: /[0-9]/.test(password),
  };

  let score = 0;
  if (checks.length) score += 1;
  if (checks.uppercase) score += 1;
  if (checks.lowercase) score += 1;
  if (checks.digit) score += 1;
  if (password.length >= 12 && /[^A-Za-z0-9]/.test(password)) {
    score = 4;
  }

  const valid = checks.length && checks.uppercase && checks.lowercase && checks.digit;
  const label = !password
    ? ''
    : score <= 1
      ? 'Débil'
      : score === 2
        ? 'Regular'
        : score === 3
          ? 'Media'
          : 'Segura';

  return { valid, score, label, checks };
}

export async function signInWithGoogle(): Promise<User> {
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function registerWithEmailPassword(
  email: string,
  password: string,
  displayName: string,
): Promise<User> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = displayName.trim().slice(0, LIMITS.displayNameMax);

  if (cleanName.length < LIMITS.displayNameMin) {
    throw new Error('Ingresa tu nombre completo para crear la cuenta.');
  }
  if (!PATTERNS.email.test(cleanEmail) || cleanEmail.length > LIMITS.emailMax) {
    throw new Error('Ingresa un correo electrónico válido.');
  }
  const strength = evaluatePasswordStrength(password);
  if (!strength.valid) {
    throw new Error(
      'La contraseña debe tener al menos 8 caracteres, una mayúscula, una minúscula y un número.',
    );
  }

  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  await updateProfile(credential.user, { displayName: cleanName });
  await sendEmailVerification(credential.user);
  return credential.user;
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User> {
  const cleanEmail = email.trim().toLowerCase();
  if (!PATTERNS.email.test(cleanEmail)) {
    throw new Error('Ingresa un correo electrónico válido.');
  }
  if (password.length === 0 || password.length > LIMITS.passwordMax) {
    throw new Error('Ingresa tu contraseña.');
  }
  const credential = await signInWithEmailAndPassword(auth, cleanEmail, password);
  return credential.user;
}

export async function resendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('No hay una sesión activa.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function refreshVerifiedSession(): Promise<boolean> {
  if (!auth.currentUser) return false;
  await reload(auth.currentUser);
  await getIdToken(auth.currentUser, true);
  return auth.currentUser.emailVerified;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  if (!PATTERNS.email.test(cleanEmail)) {
    throw new Error('Ingresa un correo electrónico válido para enviar el enlace de recuperación.');
  }
  await sendPasswordResetEmail(auth, cleanEmail);
}

export function hasPasswordProvider(user: User | null): boolean {
  if (!user) return false;
  return user.providerData.some((p) => p.providerId === 'password');
}

export async function changeAccountPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.email || !hasPasswordProvider(user)) {
    throw new Error('Tu cuenta inicia sesión mediante Google y la contraseña se administra allí.');
  }
  if (!currentPassword) {
    throw new Error('Ingresa tu contraseña actual.');
  }
  if (currentPassword === newPassword) {
    throw new Error('La nueva contraseña debe ser diferente a la actual.');
  }
  const strength = evaluatePasswordStrength(newPassword);
  if (!strength.valid) {
    throw new Error(
      'La nueva contraseña debe tener al menos 8 caracteres, una mayúscula, una minúscula y un número.',
    );
  }
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export interface AuthErrorFeedback {
  message: string;
  isProviderDisabled: boolean;
}

export function getAuthErrorMessage(error: unknown): AuthErrorFeedback {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'auth/operation-not-allowed':
      return {
        message:
          'El inicio de sesión con correo y contraseña aún no está activado en tu proyecto de Firebase.',
        isProviderDisabled: true,
      };
    case 'auth/email-already-in-use':
      return {
        message: 'Ya existe una cuenta registrada con ese correo electrónico.',
        isProviderDisabled: false,
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        message: 'Correo electrónico o contraseña incorrectos.',
        isProviderDisabled: false,
      };
    case 'auth/invalid-email':
      return {
        message: 'El formato del correo electrónico no es válido.',
        isProviderDisabled: false,
      };
    case 'auth/weak-password':
      return {
        message: 'La contraseña es demasiado débil. Usa letras mayúsculas, minúsculas y números.',
        isProviderDisabled: false,
      };
    case 'auth/too-many-requests':
      return {
        message: 'Demasiados intentos en poco tiempo. Espera unos minutos antes de reintentar.',
        isProviderDisabled: false,
      };
    case 'auth/popup-closed-by-user':
      return {
        message: 'Se cerró la ventana de acceso antes de completar el inicio de sesión.',
        isProviderDisabled: false,
      };
    case 'auth/popup-blocked':
      return {
        message: 'El navegador bloqueó la ventana emergente. Permite pop-ups e intenta nuevamente.',
        isProviderDisabled: false,
      };
    case 'auth/network-request-failed':
      return {
        message: 'Error de red al conectar con el servicio de autenticación.',
        isProviderDisabled: false,
      };
    case 'auth/requires-recent-login':
      return {
        message: 'Por seguridad, vuelve a iniciar sesión antes de actualizar tu contraseña.',
        isProviderDisabled: false,
      };
    default:
      if (error instanceof Error && !error.message.startsWith('Firebase:')) {
        return { message: error.message, isProviderDisabled: false };
      }
      return {
        message: 'No se pudo completar la autenticación. Intenta nuevamente.',
        isProviderDisabled: false,
      };
  }
}

export interface CompanyFormDraft {
  displayName: string;
  companyName: string;
  companyTaxId: string;
  companyAddress: string;
  currencyCode: CurrencyCode;
  defaultOvertimeRate: string;
}

export function validateCompanyDraft(
  draft: CompanyFormDraft,
): { ok: true; data: UserProfileInput } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const displayName = draft.displayName.trim();
  const companyName = draft.companyName.trim();
  const companyTaxId = draft.companyTaxId.trim();
  const companyAddress = draft.companyAddress.trim();

  if (displayName.length < LIMITS.displayNameMin || displayName.length > LIMITS.displayNameMax) {
    errors.displayName = `Ingresa un nombre entre ${LIMITS.displayNameMin} y ${LIMITS.displayNameMax} caracteres.`;
  }
  if (companyName.length < LIMITS.companyNameMin || companyName.length > LIMITS.companyNameMax) {
    errors.companyName = `Ingresa la razón social (${LIMITS.companyNameMin} a ${LIMITS.companyNameMax} caracteres).`;
  }
  if (companyTaxId.length > LIMITS.companyTaxIdMax || !PATTERNS.taxId.test(companyTaxId)) {
    errors.companyTaxId = 'Usa solo letras, números, puntos, guiones y espacios (máx. 40).';
  }
  if (companyAddress.length > LIMITS.companyAddressMax) {
    errors.companyAddress = `Máximo ${LIMITS.companyAddressMax} caracteres.`;
  }
  if (!VALID_CURRENCY_CODES.includes(draft.currencyCode)) {
    errors.currencyCode = 'Selecciona una moneda válida.';
  }

  const rateResult = parseStrictNonNegativeNumber(
    draft.defaultOvertimeRate,
    'El recargo de horas extras',
    {
      min: LIMITS.overtimeMultiplierMin,
      max: LIMITS.overtimeMultiplierMax,
      maxDecimals: 2,
    },
  );
  if (!rateResult.ok) {
    errors.defaultOvertimeRate = rateResult.error;
  }

  if (Object.keys(errors).length > 0 || !rateResult.ok) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    data: {
      displayName,
      companyName,
      companyTaxId,
      companyAddress,
      currencyCode: draft.currencyCode,
      defaultOvertimeRate: rateResult.value,
    },
  };
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snapshot = await getDoc(doc(db, 'users', uid));
    if (!snapshot.exists()) return null;
    return snapshot.data() as UserProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createUserProfile(
  uid: string,
  email: string,
  input: UserProfileInput,
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const cleanEmail = email.trim().toLowerCase().slice(0, LIMITS.emailMax);
  const payload = {
    ownerId: uid,
    displayName: input.displayName.trim().slice(0, LIMITS.displayNameMax),
    email: cleanEmail,
    companyName: input.companyName.trim().slice(0, LIMITS.companyNameMax),
    companyTaxId: input.companyTaxId.trim().slice(0, LIMITS.companyTaxIdMax),
    companyAddress: input.companyAddress.trim().slice(0, LIMITS.companyAddressMax),
    currencyCode: input.currencyCode,
    defaultOvertimeRate: input.defaultOvertimeRate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid), payload);
    return {
      ownerId: payload.ownerId,
      displayName: payload.displayName,
      email: payload.email,
      companyName: payload.companyName,
      companyTaxId: payload.companyTaxId,
      companyAddress: payload.companyAddress,
      currencyCode: payload.currencyCode,
      defaultOvertimeRate: payload.defaultOvertimeRate,
      createdAt: null,
      updatedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateUserProfile(
  uid: string,
  email: string,
  input: UserProfileInput,
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const cleanEmail = email.trim().toLowerCase().slice(0, LIMITS.emailMax);
  const payload = {
    displayName: input.displayName.trim().slice(0, LIMITS.displayNameMax),
    email: cleanEmail,
    companyName: input.companyName.trim().slice(0, LIMITS.companyNameMax),
    companyTaxId: input.companyTaxId.trim().slice(0, LIMITS.companyTaxIdMax),
    companyAddress: input.companyAddress.trim().slice(0, LIMITS.companyAddressMax),
    currencyCode: input.currencyCode,
    defaultOvertimeRate: input.defaultOvertimeRate,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'users', uid), payload);
    return {
      ownerId: uid,
      displayName: payload.displayName,
      email: payload.email,
      companyName: payload.companyName,
      companyTaxId: payload.companyTaxId,
      companyAddress: payload.companyAddress,
      currencyCode: payload.currencyCode,
      defaultOvertimeRate: payload.defaultOvertimeRate,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
