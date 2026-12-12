import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { getReadableError } from '../firebase';
import {
  calculatePayroll,
  formatCurrency,
  formatHours,
  formatPeriodLabel,
  formatPlainNumber,
  getCurrentPeriod,
  getTodayIso,
  parseStrictNonNegativeNumber,
} from '../modules/payroll/calculator';
import {
  createBatchPayrollReceipts,
  createPayrollReceipt,
  generateNextReceiptNumber,
} from '../modules/payroll/payrollService';
import {
  LIMITS,
  PATTERNS,
  type Employee,
  type PayrollCreateInput,
  type PayrollReceipt,
  type UserProfile,
} from '../types/payroll';

interface PayrollViewProps {
  uid: string;
  profile: UserProfile;
  employees: Employee[];
  payrolls: PayrollReceipt[];
  preselectedEmployeeId: string | null;
  onClearPreselected: () => void;
  onOpenNewEmployee: () => void;
  onReceiptCreated: (receiptId: string) => void;
  onNotify: (message: string) => void;
}

type PayrollMode = 'single' | 'batch';

interface BatchRowDraft {
  selected: boolean;
  regularHours: string;
  overtimeHours: string;
  bonus: string;
  deduction: string;
}

const MULTIPLIER_PRESETS = ['1.25', '1.5', '2'];

export function PayrollView({
  uid,
  profile,
  employees,
  payrolls,
  preselectedEmployeeId,
  onClearPreselected,
  onOpenNewEmployee,
  onReceiptCreated,
  onNotify,
}: PayrollViewProps) {
  const activeEmployees = useMemo(
    () => employees.filter((e) => e.status === 'active'),
    [employees],
  );

  const [mode, setMode] = useState<PayrollMode>('single');

  // Single liquidation state
  const [selectedEmpId, setSelectedEmpId] = useState<string>(activeEmployees[0]?.id ?? '');
  const [period, setPeriod] = useState<string>(getCurrentPeriod());
  const [paymentDate, setPaymentDate] = useState<string>(getTodayIso());
  const [initialStatus, setInitialStatus] = useState<'issued' | 'paid'>('issued');
  const [hourlyRate, setHourlyRate] = useState<string>('');
  const [regularHours, setRegularHours] = useState<string>('160');
  const [overtimeHours, setOvertimeHours] = useState<string>('0');
  const [overtimeMultiplier, setOvertimeMultiplier] = useState<string>(
    String(profile.defaultOvertimeRate || 1.5),
  );
  const [bonus, setBonus] = useState<string>('0');
  const [bonusConcept, setBonusConcept] = useState<string>('');
  const [deduction, setDeduction] = useState<string>('0');
  const [deductionConcept, setDeductionConcept] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastCreatedId, setLastCreatedId] = useState<string | null>(null);

  // Batch liquidation state
  const [batchPeriod, setBatchPeriod] = useState<string>(getCurrentPeriod());
  const [batchPaymentDate, setBatchPaymentDate] = useState<string>(getTodayIso());
  const [batchMultiplier, setBatchMultiplier] = useState<string>(
    String(profile.defaultOvertimeRate || 1.5),
  );
  const [batchStatus, setBatchStatus] = useState<'issued' | 'paid'>('issued');
  const [batchRows, setBatchRows] = useState<Record<string, BatchRowDraft>>({});
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);

  const applyEmployeeDefaults = (emp: Employee | undefined) => {
    if (!emp) return;
    setSelectedEmpId(emp.id);
    setHourlyRate(String(emp.hourlyRate));
    setRegularHours(String(emp.defaultHours));
    setOvertimeHours('0');
    setOvertimeMultiplier(String(profile.defaultOvertimeRate || 1.5));
    setBonus(String(emp.defaultBonus));
    setDeduction(String(emp.defaultDeduction));
    setBonusConcept(emp.defaultBonus > 0 ? 'Bono habitual' : '');
    setDeductionConcept(emp.defaultDeduction > 0 ? 'Descuentos habituales' : '');
    setNotes('');
    setSubmitAttempted(false);
    setSubmitError(null);
    setLastCreatedId(null);
  };

  useEffect(() => {
    if (preselectedEmployeeId) {
      const target = activeEmployees.find((e) => e.id === preselectedEmployeeId);
      if (target) {
        setMode('single');
        applyEmployeeDefaults(target);
      }
      onClearPreselected();
      return;
    }
    if (!selectedEmpId && activeEmployees.length > 0) {
      applyEmployeeDefaults(activeEmployees[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectedEmployeeId, activeEmployees.length]);

  const paidInBatchPeriod = useMemo(() => {
    const ids = new Set<string>();
    for (const r of payrolls) {
      if (r.period === batchPeriod && r.status !== 'void') {
        ids.add(r.employeeId);
      }
    }
    return ids;
  }, [payrolls, batchPeriod]);

  useEffect(() => {
    setBatchRows(() => {
      const next: Record<string, BatchRowDraft> = {};
      for (const emp of activeEmployees) {
        next[emp.id] = {
          selected: !paidInBatchPeriod.has(emp.id),
          regularHours: String(emp.defaultHours),
          overtimeHours: '0',
          bonus: String(emp.defaultBonus),
          deduction: String(emp.defaultDeduction),
        };
      }
      return next;
    });
    setBatchError(null);
  }, [activeEmployees, paidInBatchPeriod]);

  const selectedEmployee = useMemo(
    () => activeEmployees.find((e) => e.id === selectedEmpId) ?? null,
    [activeEmployees, selectedEmpId],
  );

  const duplicateInSinglePeriod = useMemo(() => {
    if (!selectedEmployee || !PATTERNS.period.test(period)) return null;
    return (
      payrolls.find(
        (p) =>
          p.employeeId === selectedEmployee.id && p.period === period && p.status !== 'void',
      ) ?? null
    );
  }, [payrolls, selectedEmployee, period]);

  const singleParsed = useMemo(() => {
    const rate = parseStrictNonNegativeNumber(hourlyRate, 'El valor por hora', {
      max: LIMITS.hourlyRateMax,
      maxDecimals: 2,
    });
    const reg = parseStrictNonNegativeNumber(regularHours, 'Las horas regulares', {
      max: LIMITS.hoursMax,
      allowEmptyAsZero: true,
      maxDecimals: 2,
    });
    const ot = parseStrictNonNegativeNumber(overtimeHours, 'Las horas extras', {
      max: LIMITS.hoursMax,
      allowEmptyAsZero: true,
      maxDecimals: 2,
    });
    const mult = parseStrictNonNegativeNumber(overtimeMultiplier, 'El multiplicador', {
      min: LIMITS.overtimeMultiplierMin,
      max: LIMITS.overtimeMultiplierMax,
      maxDecimals: 2,
    });
    const bon = parseStrictNonNegativeNumber(bonus, 'Las bonificaciones', {
      max: LIMITS.bonusMax,
      allowEmptyAsZero: true,
      maxDecimals: 2,
    });
    const ded = parseStrictNonNegativeNumber(deduction, 'Los descuentos', {
      max: LIMITS.deductionMax,
      allowEmptyAsZero: true,
      maxDecimals: 2,
    });

    const periodValid = PATTERNS.period.test(period);
    const dateValid = PATTERNS.isoDate.test(paymentDate);
    const allNumbersOk = rate.ok && reg.ok && ot.ok && mult.ok && bon.ok && ded.ok;

    const calculation = allNumbersOk
      ? calculatePayroll({
          hourlyRate: rate.value,
          regularHours: reg.value,
          overtimeHours: ot.value,
          overtimeMultiplier: mult.value,
          bonus: bon.value,
          deduction: ded.value,
        })
      : null;

    return {
      rate,
      reg,
      ot,
      mult,
      bon,
      ded,
      periodValid,
      dateValid,
      allNumbersOk,
      calculation,
      canSubmit: Boolean(selectedEmployee && periodValid && dateValid && calculation?.isValid),
    };
  }, [
    hourlyRate,
    regularHours,
    overtimeHours,
    overtimeMultiplier,
    bonus,
    deduction,
    period,
    paymentDate,
    selectedEmployee,
  ]);

  const nextReceiptPreview = useMemo(() => {
    if (!PATTERNS.period.test(period)) return '—';
    return generateNextReceiptNumber(period, payrolls);
  }, [period, payrolls]);

  const handleSingleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitAttempted(true);
    setSubmitError(null);

    if (
      !selectedEmployee ||
      !singleParsed.canSubmit ||
      !singleParsed.rate.ok ||
      !singleParsed.reg.ok ||
      !singleParsed.ot.ok ||
      !singleParsed.mult.ok ||
      !singleParsed.bon.ok ||
      !singleParsed.ded.ok
    ) {
      return;
    }

    const input: PayrollCreateInput = {
      period,
      paymentDate,
      hourlyRate: singleParsed.rate.value,
      regularHours: singleParsed.reg.value,
      overtimeHours: singleParsed.ot.value,
      overtimeMultiplier: singleParsed.mult.value,
      bonus: singleParsed.bon.value,
      bonusConcept,
      deduction: singleParsed.ded.value,
      deductionConcept,
      notes,
      status: initialStatus,
    };

    setSubmitting(true);
    try {
      const createdId = await createPayrollReceipt(uid, selectedEmployee, input, payrolls);
      setLastCreatedId(createdId);
      onNotify(
        `Recibo ${nextReceiptPreview} emitido para ${selectedEmployee.fullName}.`,
      );
    } catch (error) {
      setSubmitError(error instanceof Error && !error.message.startsWith('{') ? error.message : getReadableError(error));
    } finally {
      setSubmitting(false);
    }
  };

  // Batch evaluation
  const batchMultiplierParsed = useMemo(
    () =>
      parseStrictNonNegativeNumber(batchMultiplier, 'El multiplicador', {
        min: LIMITS.overtimeMultiplierMin,
        max: LIMITS.overtimeMultiplierMax,
        maxDecimals: 2,
      }),
    [batchMultiplier],
  );

  const evaluatedBatch = useMemo(() => {
    const entries: {
      employee: Employee;
      draft: BatchRowDraft;
      error: string | null;
      calc: ReturnType<typeof calculatePayroll> | null;
      input: PayrollCreateInput | null;
    }[] = [];

    for (const emp of activeEmployees) {
      const row = batchRows[emp.id] ?? {
        selected: false,
        regularHours: String(emp.defaultHours),
        overtimeHours: '0',
        bonus: String(emp.defaultBonus),
        deduction: String(emp.defaultDeduction),
      };
      const reg = parseStrictNonNegativeNumber(row.regularHours, 'Horas base', {
        max: LIMITS.hoursMax,
        allowEmptyAsZero: true,
      });
      const ot = parseStrictNonNegativeNumber(row.overtimeHours, 'Horas extra', {
        max: LIMITS.hoursMax,
        allowEmptyAsZero: true,
      });
      const bon = parseStrictNonNegativeNumber(row.bonus, 'Bono', {
        max: LIMITS.bonusMax,
        allowEmptyAsZero: true,
      });
      const ded = parseStrictNonNegativeNumber(row.deduction, 'Descuento', {
        max: LIMITS.deductionMax,
        allowEmptyAsZero: true,
      });

      const firstErr = !batchMultiplierParsed.ok
        ? batchMultiplierParsed.error
        : !reg.ok
          ? reg.error
          : !ot.ok
            ? ot.error
            : !bon.ok
              ? bon.error
              : !ded.ok
                ? ded.error
                : null;

      if (firstErr || !batchMultiplierParsed.ok || !reg.ok || !ot.ok || !bon.ok || !ded.ok) {
        entries.push({ employee: emp, draft: row, error: firstErr, calc: null, input: null });
        continue;
      }

      const calc = calculatePayroll({
        hourlyRate: emp.hourlyRate,
        regularHours: reg.value,
        overtimeHours: ot.value,
        overtimeMultiplier: batchMultiplierParsed.value,
        bonus: bon.value,
        deduction: ded.value,
      });

      entries.push({
        employee: emp,
        draft: row,
        error: calc.isValid ? null : calc.error,
        calc,
        input: calc.isValid
          ? {
              period: batchPeriod,
              paymentDate: batchPaymentDate,
              hourlyRate: emp.hourlyRate,
              regularHours: reg.value,
              overtimeHours: ot.value,
              overtimeMultiplier: batchMultiplierParsed.value,
              bonus: bon.value,
              bonusConcept: bon.value > 0 ? 'Bono del período' : '',
              deduction: ded.value,
              deductionConcept: ded.value > 0 ? 'Descuentos del período' : '',
              notes: '',
              status: batchStatus,
            }
          : null,
      });
    }

    const selected = entries.filter((item) => item.draft.selected);
    const hasInvalidSelected = selected.some((item) => item.error !== null || !item.input);
    const totalGross = selected.reduce((sum, item) => sum + (item.calc?.grossPay ?? 0), 0);
    const totalDeduction = selected.reduce((sum, item) => sum + (item.calc?.deduction ?? 0), 0);
    const totalNet = selected.reduce((sum, item) => sum + (item.calc?.netPay ?? 0), 0);

    return { entries, selected, hasInvalidSelected, totalGross, totalDeduction, totalNet };
  }, [activeEmployees, batchRows, batchMultiplierParsed, batchPeriod, batchPaymentDate, batchStatus]);

  const handleBatchSubmit = async () => {
    setBatchError(null);
    if (!PATTERNS.period.test(batchPeriod) || !PATTERNS.isoDate.test(batchPaymentDate)) {
      setBatchError('Verifica que el período y la fecha de pago tengan un formato válido.');
      return;
    }
    if (evaluatedBatch.selected.length === 0) {
      setBatchError('Selecciona al menos un empleado para generar la liquidación.');
      return;
    }
    if (evaluatedBatch.hasInvalidSelected) {
      setBatchError('Corrige las filas seleccionadas con errores antes de emitir el lote.');
      return;
    }

    const validEntries = evaluatedBatch.selected
      .filter((item): item is typeof item & { input: PayrollCreateInput } => item.input !== null)
      .map((item) => ({ employee: item.employee, input: item.input }));

    setBatchSubmitting(true);
    try {
      const count = await createBatchPayrollReceipts(uid, validEntries, payrolls);
      onNotify(
        `Se emitieron ${count} ${count === 1 ? 'recibo' : 'recibos'} para ${formatPeriodLabel(batchPeriod)}.`,
      );
    } catch (error) {
      setBatchError(getReadableError(error));
    } finally {
      setBatchSubmitting(false);
    }
  };

  const updateBatchField = (
    employeeId: string,
    field: keyof BatchRowDraft,
    value: string | boolean,
  ) => {
    setBatchRows((prev) => ({
      ...prev,
      [employeeId]: {
        ...prev[employeeId],
        [field]: value,
      },
    }));
  };

  if (activeEmployees.length === 0) {
    return (
      <div className="bg-white border border-[#E2E6EC] rounded-lg p-12 text-center max-w-xl">
        <h3 className="text-base font-semibold text-[#0F172A]">
          No hay empleados activos para liquidar
        </h3>
        <p className="mt-2 text-sm text-[#64748B]">
          Agrega al menos un empleado activo (o reactiva uno existente) para calcular sueldos y
          emitir recibos.
        </p>
        <button
          type="button"
          onClick={onOpenNewEmployee}
          className="mt-5 px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] transition-colors cursor-pointer"
        >
          Agregar empleado
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#ECEFF3] rounded-md self-start" role="tablist" aria-label="Modo de liquidación">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'single'}
            onClick={() => setMode('single')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'single' ? 'bg-white text-[#0F172A]' : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Liquidación individual
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'batch'}
            onClick={() => setMode('batch')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'batch' ? 'bg-white text-[#0F172A]' : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            Liquidación por lote
          </button>
        </div>
        <p className="text-xs text-[#64748B]">
          Cálculos redondeados exactamente al centavo en {profile.currencyCode}.
        </p>
      </div>

      {mode === 'single' ? (
        <form onSubmit={handleSingleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start" noValidate>
          <div className="lg:col-span-7 bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="pay-emp" className="block text-xs font-medium text-[#0F172A]">
                  Empleado activo
                </label>
                <select
                  id="pay-emp"
                  value={selectedEmpId}
                  onChange={(e) => {
                    const found = activeEmployees.find((item) => item.id === e.target.value);
                    applyEmployeeDefaults(found);
                  }}
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                >
                  {activeEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} — DNI {emp.dni} ({emp.role})
                    </option>
                  ))}
                </select>
                {duplicateInSinglePeriod && (
                  <p className="mt-1.5 text-xs text-[#B45309]">
                    Nota: este empleado ya tiene un recibo vigente en {formatPeriodLabel(period)} (
                    {duplicateInSinglePeriod.receiptNumber}). Puedes continuar si se trata de un
                    ajuste o liquidación complementaria.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="pay-period" className="block text-xs font-medium text-[#0F172A]">
                  Período mensual
                </label>
                <input
                  id="pay-period"
                  type="month"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                />
                {!singleParsed.periodValid && (
                  <p className="mt-1 text-xs text-[#B91C1C]">Selecciona un período válido.</p>
                )}
              </div>

              <div>
                <label htmlFor="pay-date" className="block text-xs font-medium text-[#0F172A]">
                  Fecha de pago
                </label>
                <input
                  id="pay-date"
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                />
                {!singleParsed.dateValid && (
                  <p className="mt-1 text-xs text-[#B91C1C]">Selecciona una fecha válida.</p>
                )}
              </div>
            </div>

            <div className="pt-5 border-t border-[#E2E6EC] space-y-4">
              <h3 className="text-xs font-semibold text-[#0F172A]">Horas y tarifa</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pay-rate" className="block text-xs font-medium text-[#0F172A]">
                    Valor por hora ({profile.currencyCode})
                  </label>
                  <input
                    id="pay-rate"
                    type="text"
                    inputMode="decimal"
                    value={hourlyRate}
                    onChange={(e) => setHourlyRate(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {!singleParsed.rate.ok && (submitAttempted || hourlyRate !== '') && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{singleParsed.rate.error}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="pay-reg-hours" className="block text-xs font-medium text-[#0F172A]">
                    Horas regulares
                  </label>
                  <input
                    id="pay-reg-hours"
                    type="text"
                    inputMode="decimal"
                    value={regularHours}
                    onChange={(e) => setRegularHours(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {!singleParsed.reg.ok && (submitAttempted || regularHours !== '') && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{singleParsed.reg.error}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="pay-ot-hours" className="block text-xs font-medium text-[#0F172A]">
                    Horas extras
                  </label>
                  <input
                    id="pay-ot-hours"
                    type="text"
                    inputMode="decimal"
                    value={overtimeHours}
                    onChange={(e) => setOvertimeHours(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {!singleParsed.ot.ok && (submitAttempted || overtimeHours !== '') && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{singleParsed.ot.error}</p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="pay-ot-mult" className="block text-xs font-medium text-[#0F172A]">
                      Multiplicador extra
                    </label>
                    <div className="flex items-center gap-1">
                      {MULTIPLIER_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setOvertimeMultiplier(preset)}
                          className={`px-1.5 py-0.5 text-[11px] font-mono rounded transition-colors cursor-pointer ${
                            overtimeMultiplier === preset
                              ? 'bg-[#0F4C5C] text-white'
                              : 'bg-[#F0F2F5] text-[#475569] hover:text-[#0F172A]'
                          }`}
                        >
                          {preset}x
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    id="pay-ot-mult"
                    type="text"
                    inputMode="decimal"
                    value={overtimeMultiplier}
                    onChange={(e) => setOvertimeMultiplier(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {!singleParsed.mult.ok && (submitAttempted || overtimeMultiplier !== '') && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{singleParsed.mult.error}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-5 border-t border-[#E2E6EC] space-y-4">
              <h3 className="text-xs font-semibold text-[#0F172A]">Bonificaciones y descuentos</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pay-bonus" className="block text-xs font-medium text-[#0F172A]">
                    Bono / Adicional
                  </label>
                  <input
                    id="pay-bonus"
                    type="text"
                    inputMode="decimal"
                    value={bonus}
                    onChange={(e) => setBonus(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {!singleParsed.bon.ok && (submitAttempted || bonus !== '') && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{singleParsed.bon.error}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="pay-bonus-concept"
                    className="block text-xs font-medium text-[#0F172A]"
                  >
                    Concepto del bono <span className="text-[#64748B] font-normal">(opcional)</span>
                  </label>
                  <input
                    id="pay-bonus-concept"
                    type="text"
                    maxLength={LIMITS.conceptMax}
                    value={bonusConcept}
                    onChange={(e) => setBonusConcept(e.target.value)}
                    placeholder="Ej. Presentismo y productividad"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                </div>

                <div>
                  <label htmlFor="pay-deduction" className="block text-xs font-medium text-[#0F172A]">
                    Descuento / Retención
                  </label>
                  <input
                    id="pay-deduction"
                    type="text"
                    inputMode="decimal"
                    value={deduction}
                    onChange={(e) => setDeduction(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {!singleParsed.ded.ok && (submitAttempted || deduction !== '') && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{singleParsed.ded.error}</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="pay-deduction-concept"
                    className="block text-xs font-medium text-[#0F172A]"
                  >
                    Concepto del descuento{' '}
                    <span className="text-[#64748B] font-normal">(opcional)</span>
                  </label>
                  <input
                    id="pay-deduction-concept"
                    type="text"
                    maxLength={LIMITS.conceptMax}
                    value={deductionConcept}
                    onChange={(e) => setDeductionConcept(e.target.value)}
                    placeholder="Ej. Aportes jubilatorios y obra social"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                </div>
              </div>
            </div>

            <div className="pt-5 border-t border-[#E2E6EC] grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="pay-status" className="block text-xs font-medium text-[#0F172A]">
                  Estado al emitir
                </label>
                <select
                  id="pay-status"
                  value={initialStatus}
                  onChange={(e) =>
                    setInitialStatus(e.target.value === 'paid' ? 'paid' : 'issued')
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                >
                  <option value="issued">Emitido (pendiente de pago)</option>
                  <option value="paid">Pagado</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="pay-notes" className="block text-xs font-medium text-[#0F172A]">
                  Observaciones en recibo{' '}
                  <span className="text-[#64748B] font-normal">(opcional)</span>
                </label>
                <input
                  id="pay-notes"
                  type="text"
                  maxLength={LIMITS.notesMax}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ej. Transferencia bancaria cuenta sueldo"
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                />
              </div>
            </div>
          </div>

          {/* Live accounting summary */}
          <aside className="lg:col-span-5 bg-white border border-[#E2E6EC] rounded-lg p-6 lg:sticky lg:top-20 space-y-5">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#0F172A]">Resumen de liquidación</h3>
                <span className="font-mono text-xs text-[#64748B]">{nextReceiptPreview}</span>
              </div>
              {selectedEmployee && (
                <p className="mt-1 text-xs text-[#64748B]">
                  {selectedEmployee.fullName} · DNI {selectedEmployee.dni}
                </p>
              )}
            </div>

            {singleParsed.calculation && singleParsed.rate.ok && singleParsed.reg.ok && singleParsed.ot.ok && singleParsed.mult.ok ? (
              <div className="space-y-3 text-sm pt-4 border-t border-[#E2E6EC]">
                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <p className="text-[#0F172A]">Horas regulares</p>
                    <p className="text-xs text-[#64748B] font-mono tabular-nums">
                      {formatHours(singleParsed.reg.value)} ×{' '}
                      {formatCurrency(singleParsed.rate.value, profile.currencyCode)}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-[#0F172A]">
                    {formatCurrency(singleParsed.calculation.regularPay, profile.currencyCode)}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <p className="text-[#0F172A]">
                      Horas extras ({formatPlainNumber(singleParsed.mult.value, 2)}x)
                    </p>
                    <p className="text-xs text-[#64748B] font-mono tabular-nums">
                      {formatHours(singleParsed.ot.value)} ×{' '}
                      {formatCurrency(
                        singleParsed.calculation.overtimeHourlyRate,
                        profile.currencyCode,
                      )}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums text-[#0F172A]">
                    {formatCurrency(singleParsed.calculation.overtimePay, profile.currencyCode)}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <p className="text-[#0F172A]">Bonificaciones</p>
                    {bonusConcept.trim() && (
                      <p className="text-xs text-[#64748B] truncate max-w-[190px]">
                        {bonusConcept.trim()}
                      </p>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-[#15803D]">
                    +{formatCurrency(singleParsed.calculation.bonus, profile.currencyCode)}
                  </span>
                </div>

                <div className="pt-3 border-t border-[#E2E6EC] flex items-baseline justify-between gap-3 font-medium">
                  <span className="text-[#0F172A]">Sueldo bruto</span>
                  <span className="font-mono tabular-nums text-[#0F172A]">
                    {formatCurrency(singleParsed.calculation.grossPay, profile.currencyCode)}
                  </span>
                </div>

                <div className="flex items-baseline justify-between gap-3">
                  <div>
                    <p className="text-[#475569]">Descuentos</p>
                    {deductionConcept.trim() && (
                      <p className="text-xs text-[#64748B] truncate max-w-[190px]">
                        {deductionConcept.trim()}
                      </p>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-[#B91C1C]">
                    -{formatCurrency(singleParsed.calculation.deduction, profile.currencyCode)}
                  </span>
                </div>

                <div className="pt-4 border-t border-[#0F172A]/15 flex items-baseline justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-[#64748B]">Sueldo neto a cobrar</p>
                    <p className="text-xs text-[#64748B] font-mono tabular-nums">
                      {formatHours(singleParsed.calculation.totalHours)} totales
                    </p>
                  </div>
                  <p className="font-mono tabular-nums text-2xl font-semibold text-[#0F4C5C] tracking-tight">
                    {formatCurrency(singleParsed.calculation.netPay, profile.currencyCode)}
                  </p>
                </div>

                {!singleParsed.calculation.isValid && singleParsed.calculation.error && (
                  <p
                    role="alert"
                    className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
                  >
                    {singleParsed.calculation.error}
                  </p>
                )}
              </div>
            ) : (
              <div className="pt-4 border-t border-[#E2E6EC]">
                <p className="text-xs text-[#B91C1C]">
                  Corrige los campos numéricos marcados a la izquierda para calcular el sueldo neto.
                </p>
              </div>
            )}

            {submitError && (
              <p
                role="alert"
                className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
              >
                {submitError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || !singleParsed.canSubmit}
              className="w-full py-2.5 px-4 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? 'Emitiendo recibo...' : 'Emitir recibo de sueldo'}
            </button>

            {lastCreatedId && (
              <button
                type="button"
                onClick={() => onReceiptCreated(lastCreatedId)}
                className="w-full py-2 px-4 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] transition-colors cursor-pointer"
              >
                Abrir recibo emitido y descargar PDF
              </button>
            )}
          </aside>
        </form>
      ) : (
        <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
          <div className="p-6 border-b border-[#E2E6EC] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="batch-period" className="block text-xs font-medium text-[#0F172A]">
                Período a liquidar
              </label>
              <input
                id="batch-period"
                type="month"
                value={batchPeriod}
                onChange={(e) => setBatchPeriod(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="batch-date" className="block text-xs font-medium text-[#0F172A]">
                Fecha de pago
              </label>
              <input
                id="batch-date"
                type="date"
                value={batchPaymentDate}
                onChange={(e) => setBatchPaymentDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="batch-mult" className="block text-xs font-medium text-[#0F172A]">
                Multiplicador extra
              </label>
              <input
                id="batch-mult"
                type="text"
                inputMode="decimal"
                value={batchMultiplier}
                onChange={(e) => setBatchMultiplier(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
              />
              {!batchMultiplierParsed.ok && (
                <p className="mt-1 text-xs text-[#B91C1C]">{batchMultiplierParsed.error}</p>
              )}
            </div>
            <div>
              <label htmlFor="batch-status" className="block text-xs font-medium text-[#0F172A]">
                Estado inicial
              </label>
              <select
                id="batch-status"
                value={batchStatus}
                onChange={(e) => setBatchStatus(e.target.value === 'paid' ? 'paid' : 'issued')}
                className="mt-1 w-full rounded-md border border-[#CBD2DC] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
              >
                <option value="issued">Emitido</option>
                <option value="paid">Pagado</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#FAFBFD] text-xs font-medium text-[#64748B]">
                  <th className="py-2.5 pl-6 pr-2 w-10">
                    <span className="sr-only">Incluir</span>
                  </th>
                  <th className="py-2.5 px-3 font-medium">Empleado</th>
                  <th className="py-2.5 px-2 font-medium text-right">Valor / h</th>
                  <th className="py-2.5 px-2 font-medium text-right">Hs base</th>
                  <th className="py-2.5 px-2 font-medium text-right">Hs extra</th>
                  <th className="py-2.5 px-2 font-medium text-right">Bono</th>
                  <th className="py-2.5 px-2 font-medium text-right">Descuento</th>
                  <th className="py-2.5 pl-3 pr-6 font-medium text-right">Neto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC] text-sm">
                {evaluatedBatch.entries.map(({ employee, draft, error, calc }) => {
                  const alreadyIssued = paidInBatchPeriod.has(employee.id);
                  return (
                    <tr
                      key={employee.id}
                      className={draft.selected ? 'bg-white' : 'bg-[#FAFBFD] opacity-70'}
                    >
                      <td className="py-2.5 pl-6 pr-2">
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          aria-label={`Incluir a ${employee.fullName}`}
                          onChange={(e) => updateBatchField(employee.id, 'selected', e.target.checked)}
                          className="h-4 w-4 accent-[#0F4C5C] cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <p className="font-medium text-[#0F172A]">{employee.fullName}</p>
                        <p className="text-xs text-[#64748B]">
                          <span className="font-mono">{employee.dni}</span>
                          {alreadyIssued && (
                            <span className="text-[#B45309]"> · Ya liquidado este mes</span>
                          )}
                        </p>
                        {draft.selected && error && (
                          <p className="text-xs text-[#B91C1C] mt-0.5 max-w-xs whitespace-normal">
                            {error}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-xs text-[#475569] text-right whitespace-nowrap">
                        {formatCurrency(employee.hourlyRate, profile.currencyCode)}
                      </td>
                      <td className="py-2.5 px-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={draft.regularHours}
                          onChange={(e) =>
                            updateBatchField(employee.id, 'regularHours', e.target.value)
                          }
                          aria-label={`Horas base de ${employee.fullName}`}
                          className="w-20 ml-auto block rounded border border-[#CBD2DC] bg-white px-2 py-1 text-xs font-mono tabular-nums text-right focus:border-[#0F4C5C] focus:outline-none"
                        />
                      </td>
                      <td className="py-2.5 px-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={draft.overtimeHours}
                          onChange={(e) =>
                            updateBatchField(employee.id, 'overtimeHours', e.target.value)
                          }
                          aria-label={`Horas extra de ${employee.fullName}`}
                          className="w-20 ml-auto block rounded border border-[#CBD2DC] bg-white px-2 py-1 text-xs font-mono tabular-nums text-right focus:border-[#0F4C5C] focus:outline-none"
                        />
                      </td>
                      <td className="py-2.5 px-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={draft.bonus}
                          onChange={(e) => updateBatchField(employee.id, 'bonus', e.target.value)}
                          aria-label={`Bono de ${employee.fullName}`}
                          className="w-24 ml-auto block rounded border border-[#CBD2DC] bg-white px-2 py-1 text-xs font-mono tabular-nums text-right focus:border-[#0F4C5C] focus:outline-none"
                        />
                      </td>
                      <td className="py-2.5 px-2">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={draft.deduction}
                          onChange={(e) =>
                            updateBatchField(employee.id, 'deduction', e.target.value)
                          }
                          aria-label={`Descuento de ${employee.fullName}`}
                          className="w-24 ml-auto block rounded border border-[#CBD2DC] bg-white px-2 py-1 text-xs font-mono tabular-nums text-right focus:border-[#0F4C5C] focus:outline-none"
                        />
                      </td>
                      <td className="py-2.5 pl-3 pr-6 font-mono tabular-nums text-xs font-semibold text-right whitespace-nowrap text-[#0F172A]">
                        {calc && calc.isValid
                          ? formatCurrency(calc.netPay, profile.currencyCode)
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-6 py-4 border-t border-[#E2E6EC] bg-[#FAFBFD] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="text-xs text-[#475569] font-mono tabular-nums flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                Seleccionados: <strong className="text-[#0F172A]">{evaluatedBatch.selected.length}</strong>
              </span>
              <span>
                Bruto: {formatCurrency(evaluatedBatch.totalGross, profile.currencyCode)}
              </span>
              <span>
                Descuentos: {formatCurrency(evaluatedBatch.totalDeduction, profile.currencyCode)}
              </span>
              <span className="text-sm font-semibold text-[#0F4C5C]">
                Neto total: {formatCurrency(evaluatedBatch.totalNet, profile.currencyCode)}
              </span>
            </div>

            <button
              type="button"
              disabled={
                batchSubmitting ||
                evaluatedBatch.selected.length === 0 ||
                evaluatedBatch.hasInvalidSelected
              }
              onClick={() => void handleBatchSubmit()}
              className="px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {batchSubmitting
                ? 'Emitiendo lote...'
                : `Emitir ${evaluatedBatch.selected.length} ${evaluatedBatch.selected.length === 1 ? 'recibo' : 'recibos'}`}
            </button>
          </div>

          {batchError && (
            <div className="px-6 py-3 bg-[#FEF2F2] border-t border-[#FECACA] text-xs text-[#991B1B]">
              {batchError}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
