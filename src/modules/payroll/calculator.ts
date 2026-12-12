import {
  CURRENCY_OPTIONS,
  type CurrencyCode,
  type PayrollCalculationInput,
  type PayrollCalculationResult,
} from '../../types/payroll';

export type NumberParseResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

interface ParseNumberOptions {
  min?: number;
  max: number;
  allowEmptyAsZero?: boolean;
  maxDecimals?: number;
}

const STRICT_DECIMAL_PATTERN = /^[0-9]+(?:[.,][0-9]+)?$/;

/**
 * Strictly parses user numeric input so typing text, letters, currency symbols,
 * negative signs, scientific notation, or ambiguous thousand separators never breaks calculations.
 */
export function parseStrictNonNegativeNumber(
  raw: string,
  label: string,
  options: ParseNumberOptions,
): NumberParseResult {
  const { min = 0, max, allowEmptyAsZero = false, maxDecimals = 2 } = options;
  const trimmed = raw.trim();

  if (trimmed === '') {
    if (allowEmptyAsZero && min <= 0) {
      return { ok: true, value: 0 };
    }
    return { ok: false, error: `Ingresa un valor numérico en ${label}.` };
  }

  if (trimmed.includes('-') || trimmed.startsWith('+')) {
    return { ok: false, error: `${label} debe ser un número positivo o cero.` };
  }

  if (trimmed.includes('.') && trimmed.includes(',')) {
    return {
      ok: false,
      error: `En ${label}, usa solo un punto o una coma para decimales (sin separador de miles).`,
    };
  }

  if (!STRICT_DECIMAL_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error: `${label} solo admite dígitos numéricos válidos (no se permite texto ni símbolos).`,
    };
  }

  const normalized = trimmed.replace(',', '.');
  const [, fractional = ''] = normalized.split('.');
  if (fractional.length > maxDecimals) {
    return {
      ok: false,
      error: `${label} admite como máximo ${maxDecimals} decimales.`,
    };
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    return { ok: false, error: `${label} contiene un número inválido.` };
  }

  if (parsed < min) {
    return { ok: false, error: `${label} no puede ser menor a ${formatPlainNumber(min)}.` };
  }

  if (parsed > max) {
    return { ok: false, error: `${label} no puede superar ${formatPlainNumber(max)}.` };
  }

  return { ok: true, value: parsed };
}

/**
 * Rounds a non-negative number cleanly to 2 decimal places (integer cents),
 * using precision normalization to prevent binary IEEE-754 drift (e.g. 1.005).
 */
export function roundToCents(value: number): number {
  if (!Number.isFinite(value) || value < 0.0001) return 0;
  const normalized = Number(value.toPrecision(15));
  return Math.round(Number(`${normalized}e2`));
}

export function centsToAmount(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

export function sanitizeFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Number.isNaN(value)) {
    return fallback;
  }
  return value;
}

/**
 * Core payroll formula evaluated strictly in integer cents:
 * - regularPay  = round2(regularHours * hourlyRate)
 * - overtimePay = round2(overtimeHours * hourlyRate * overtimeMultiplier)
 * - grossPay    = regularPay + overtimePay + bonus
 * - netPay      = grossPay - deduction  (deduction must not exceed grossPay)
 */
export function calculatePayroll(input: PayrollCalculationInput): PayrollCalculationResult {
  const hourlyRate = sanitizeFiniteNumber(input.hourlyRate, -1);
  const regularHours = sanitizeFiniteNumber(input.regularHours, -1);
  const overtimeHours = sanitizeFiniteNumber(input.overtimeHours, -1);
  const overtimeMultiplier = sanitizeFiniteNumber(input.overtimeMultiplier, -1);
  const bonus = sanitizeFiniteNumber(input.bonus, -1);
  const deduction = sanitizeFiniteNumber(input.deduction, -1);

  if (
    hourlyRate < 0 ||
    regularHours < 0 ||
    overtimeHours < 0 ||
    overtimeMultiplier < 1 ||
    bonus < 0 ||
    deduction < 0
  ) {
    return {
      regularPay: 0,
      overtimeHourlyRate: 0,
      overtimePay: 0,
      bonus: 0,
      grossPay: 0,
      deduction: 0,
      netPay: 0,
      totalHours: 0,
      isValid: false,
      error: 'Todos los valores numéricos deben ser válidos y mayores o iguales a cero.',
    };
  }

  const regularCents = roundToCents(regularHours * hourlyRate);
  const overtimeHourlyCents = roundToCents(hourlyRate * overtimeMultiplier);
  const overtimeCents = roundToCents(overtimeHours * hourlyRate * overtimeMultiplier);
  const bonusCents = roundToCents(bonus);
  const deductionCents = roundToCents(deduction);

  const grossCents = regularCents + overtimeCents + bonusCents;
  const totalHours = centsToAmount(roundToCents(regularHours) + roundToCents(overtimeHours));

  if (deductionCents > grossCents) {
    return {
      regularPay: centsToAmount(regularCents),
      overtimeHourlyRate: centsToAmount(overtimeHourlyCents),
      overtimePay: centsToAmount(overtimeCents),
      bonus: centsToAmount(bonusCents),
      grossPay: centsToAmount(grossCents),
      deduction: centsToAmount(deductionCents),
      netPay: 0,
      totalHours,
      isValid: false,
      error: 'El descuento no puede superar el sueldo bruto calculado.',
    };
  }

  const netCents = grossCents - deductionCents;

  return {
    regularPay: centsToAmount(regularCents),
    overtimeHourlyRate: centsToAmount(overtimeHourlyCents),
    overtimePay: centsToAmount(overtimeCents),
    bonus: centsToAmount(bonusCents),
    grossPay: centsToAmount(grossCents),
    deduction: centsToAmount(deductionCents),
    netPay: centsToAmount(netCents),
    totalHours,
    isValid: true,
    error: null,
  };
}

const currencyFormatterCache = new Map<CurrencyCode, Intl.NumberFormat>();

export function formatCurrency(amount: number, currencyCode: CurrencyCode): string {
  let formatter = currencyFormatterCache.get(currencyCode);
  if (!formatter) {
    const meta = CURRENCY_OPTIONS.find((item) => item.code === currencyCode) ?? CURRENCY_OPTIONS[0];
    formatter = new Intl.NumberFormat(meta.locale, {
      style: 'currency',
      currency: meta.code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    currencyFormatterCache.set(currencyCode, formatter);
  }
  return formatter.format(Number.isFinite(amount) ? amount : 0);
}

export function formatPlainNumber(value: number, maxDecimals = 2): string {
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatHours(hours: number): string {
  return `${formatPlainNumber(hours, 2)} h`;
}

const SPANISH_MONTHS = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const SPANISH_MONTHS_SHORT = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

export function formatPeriodLabel(period: string, short = false): string {
  const match = /^([0-9]{4})-(0[1-9]|1[0-2])$/.exec(period);
  if (!match) return period;
  const year = match[1];
  const monthIdx = Number(match[2]) - 1;
  const list = short ? SPANISH_MONTHS_SHORT : SPANISH_MONTHS;
  return short ? `${list[monthIdx]} ${year.slice(2)}` : `${list[monthIdx]} ${year}`;
}

export function formatDateDisplay(isoDate: string): string {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate);
  if (!match) return isoDate || '—';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function getCurrentPeriod(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function getTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getRecentPeriods(count: number, basePeriod = getCurrentPeriod()): string[] {
  const match = /^([0-9]{4})-(0[1-9]|1[0-2])$/.exec(basePeriod);
  const startYear = match ? Number(match[1]) : new Date().getFullYear();
  const startMonth = match ? Number(match[2]) - 1 : new Date().getMonth();
  const periods: string[] = [];

  for (let i = count - 1; i >= 0; i--) {
    const date = new Date(startYear, startMonth - i, 1);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    periods.push(`${y}-${m}`);
  }
  return periods;
}
