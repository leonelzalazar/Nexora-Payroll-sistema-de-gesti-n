import { type ChangeEvent, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Download, FileSpreadsheet, Lock, Upload } from 'lucide-react';
import { getReadableError } from '../firebase';
import {
  buildBackupPayload,
  decryptBackupEnvelope,
  downloadTextFile,
  encryptBackupPayload,
  exportEmployeesCsv,
  exportPayrollsCsv,
  isEncryptedBackupEnvelope,
  parseAndValidateBackup,
  restoreBackupToFirestore,
} from '../modules/files/backupService';
import {
  formatCurrency,
  formatHours,
  formatPeriodLabel,
  getCurrentPeriod,
} from '../modules/payroll/calculator';
import { downloadPayrollReportPdf } from '../modules/receipts/pdfGenerator';
import {
  changeAccountPassword,
  evaluatePasswordStrength,
  getAuthErrorMessage,
  hasPasswordProvider,
  updateUserProfile,
  validateCompanyDraft,
  type CompanyFormDraft,
} from '../modules/users/userService';
import {
  CURRENCY_OPTIONS,
  LIMITS,
  type BackupPayload,
  type CurrencyCode,
  type Employee,
  type EncryptedBackupEnvelope,
  type PayrollReceipt,
  type UserProfile,
} from '../types/payroll';

interface ReportsAndFilesViewProps {
  user: User;
  profile: UserProfile;
  employees: Employee[];
  payrolls: PayrollReceipt[];
  onProfileUpdated: (next: UserProfile) => void;
  onLoadSampleData: () => Promise<void>;
  onNotify: (message: string) => void;
}

type SubTab = 'reports' | 'files' | 'settings';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export function ReportsAndFilesView({
  user,
  profile,
  employees,
  payrolls,
  onProfileUpdated,
  onLoadSampleData,
  onNotify,
}: ReportsAndFilesViewProps) {
  const [tab, setTab] = useState<SubTab>('reports');
  const [periodScope, setPeriodScope] = useState<string>('all');

  // Backup export state
  const [encryptBackup, setEncryptBackup] = useState(true);
  const [exportPass, setExportPass] = useState('');
  const [exportPassConfirm, setExportPassConfirm] = useState('');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Backup import state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [encryptedEnvelope, setEncryptedEnvelope] = useState<EncryptedBackupEnvelope | null>(null);
  const [importPass, setImportPass] = useState('');
  const [pendingBackup, setPendingBackup] = useState<BackupPayload | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [overwriteCompany, setOverwriteCompany] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Company profile form state
  const [companyDraft, setCompanyDraft] = useState<CompanyFormDraft>({
    displayName: profile.displayName,
    companyName: profile.companyName,
    companyTaxId: profile.companyTaxId,
    companyAddress: profile.companyAddress,
    currencyCode: profile.currencyCode,
    defaultOvertimeRate: String(profile.defaultOvertimeRate),
  });
  const [companyErrors, setCompanyErrors] = useState<Record<string, string>>({});
  const [companySubmitError, setCompanySubmitError] = useState<string | null>(null);
  const [savingCompany, setSavingCompany] = useState(false);

  // Change password state (when using Email/Password auth)
  const isPasswordAccount = hasPasswordProvider(user);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const newStrength = useMemo(() => evaluatePasswordStrength(newPassword), [newPassword]);

  useEffect(() => {
    setCompanyDraft({
      displayName: profile.displayName,
      companyName: profile.companyName,
      companyTaxId: profile.companyTaxId,
      companyAddress: profile.companyAddress,
      currencyCode: profile.currencyCode,
      defaultOvertimeRate: String(profile.defaultOvertimeRate),
    });
  }, [profile]);

  const periods = useMemo(() => {
    const set = new Set<string>([getCurrentPeriod()]);
    payrolls.forEach((p) => set.add(p.period));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [payrolls]);

  const scopedReceipts = useMemo(
    () => (periodScope === 'all' ? payrolls : payrolls.filter((p) => p.period === periodScope)),
    [payrolls, periodScope],
  );

  const activeScoped = useMemo(
    () => scopedReceipts.filter((p) => p.status !== 'void'),
    [scopedReceipts],
  );

  const scopeLabel =
    periodScope === 'all' ? 'Histórico general' : formatPeriodLabel(periodScope);

  const summary = useMemo(() => {
    let regularHours = 0;
    let overtimeHours = 0;
    let regularPay = 0;
    let overtimePay = 0;
    let bonus = 0;
    let grossPay = 0;
    let deduction = 0;
    let netPay = 0;

    for (const r of activeScoped) {
      regularHours += r.regularHours;
      overtimeHours += r.overtimeHours;
      regularPay += r.regularPay;
      overtimePay += r.overtimePay;
      bonus += r.bonus;
      grossPay += r.grossPay;
      deduction += r.deduction;
      netPay += r.netPay;
    }

    return {
      regularHours,
      overtimeHours,
      regularPay,
      overtimePay,
      bonus,
      grossPay,
      deduction,
      netPay,
      averageNet: activeScoped.length > 0 ? netPay / activeScoped.length : 0,
      voidCount: scopedReceipts.length - activeScoped.length,
    };
  }, [activeScoped, scopedReceipts.length]);

  const byDepartment = useMemo(() => {
    const map = new Map<
      string,
      { name: string; count: number; hours: number; gross: number; deduction: number; net: number }
    >();
    for (const r of activeScoped) {
      const key = r.employeeDepartment.trim() || 'General';
      const entry = map.get(key) ?? {
        name: key,
        count: 0,
        hours: 0,
        gross: 0,
        deduction: 0,
        net: 0,
      };
      entry.count += 1;
      entry.hours += r.regularHours + r.overtimeHours;
      entry.gross += r.grossPay;
      entry.deduction += r.deduction;
      entry.net += r.netPay;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.net - a.net);
  }, [activeScoped]);

  const byEmployee = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        dni: string;
        name: string;
        role: string;
        count: number;
        regularHours: number;
        overtimeHours: number;
        gross: number;
        deduction: number;
        net: number;
      }
    >();
    for (const r of activeScoped) {
      const key = r.employeeId || r.employeeDni;
      const entry = map.get(key) ?? {
        key,
        dni: r.employeeDni,
        name: r.employeeName,
        role: r.employeeRole,
        count: 0,
        regularHours: 0,
        overtimeHours: 0,
        gross: 0,
        deduction: 0,
        net: 0,
      };
      entry.count += 1;
      entry.regularHours += r.regularHours;
      entry.overtimeHours += r.overtimeHours;
      entry.gross += r.grossPay;
      entry.deduction += r.deduction;
      entry.net += r.netPay;
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.net - a.net);
  }, [activeScoped]);

  const handleExportJson = async () => {
    setExportError(null);
    const payload = buildBackupPayload(profile, employees, payrolls);
    const stamp = new Date().toISOString().slice(0, 10);

    if (!encryptBackup) {
      downloadTextFile(
        JSON.stringify(payload, null, 2),
        `nexora_respaldo_${stamp}.json`,
        'application/json;charset=utf-8;',
      );
      onNotify('Respaldo JSON descargado correctamente.');
      return;
    }

    if (exportPass.length < 8) {
      setExportError('Define una contraseña de al menos 8 caracteres para cifrar el archivo.');
      return;
    }
    if (exportPass !== exportPassConfirm) {
      setExportError('Las contraseñas de cifrado no coinciden.');
      return;
    }

    setExporting(true);
    try {
      const envelope = await encryptBackupPayload(payload, exportPass);
      downloadTextFile(
        JSON.stringify(envelope, null, 2),
        `nexora_respaldo_cifrado_${stamp}.json`,
        'application/json;charset=utf-8;',
      );
      setExportPass('');
      setExportPassConfirm('');
      onNotify('Respaldo JSON cifrado descargado correctamente.');
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'No se pudo cifrar el respaldo.');
    } finally {
      setExporting(false);
    }
  };

  const resetImportState = () => {
    setEncryptedEnvelope(null);
    setImportPass('');
    setPendingBackup(null);
    setImportWarnings([]);
    setImportError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    setEncryptedEnvelope(null);
    setPendingBackup(null);
    setImportWarnings([]);
    setImportError(null);
    setImportPass('');

    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setImportError('El archivo supera el tamaño máximo permitido de 5 MB.');
      return;
    }

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      if (isEncryptedBackupEnvelope(parsed)) {
        setEncryptedEnvelope(parsed);
        return;
      }
      const checked = parseAndValidateBackup(parsed, profile);
      if (!checked.ok) {
        setImportError(checked.error);
        return;
      }
      setPendingBackup(checked.data);
      setImportWarnings(checked.warnings);
    } catch {
      setImportError('No se pudo leer el archivo. Asegúrate de elegir un respaldo JSON válido.');
    }
  };

  const handleDecryptBackup = async () => {
    if (!encryptedEnvelope) return;
    setImportError(null);
    try {
      const decrypted = await decryptBackupEnvelope(encryptedEnvelope, importPass);
      const checked = parseAndValidateBackup(decrypted, profile);
      if (!checked.ok) {
        setImportError(checked.error);
        return;
      }
      setEncryptedEnvelope(null);
      setImportPass('');
      setPendingBackup(checked.data);
      setImportWarnings(checked.warnings);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'No se pudo descifrar el archivo.');
    }
  };

  const handleRestore = async () => {
    if (!pendingBackup) return;
    setImportError(null);
    setRestoring(true);
    try {
      const existingEmpIds = new Set(employees.map((e) => e.id));
      const existingPayIds = new Set(payrolls.map((p) => p.id));
      const result = await restoreBackupToFirestore(
        user.uid,
        user.email || profile.email,
        pendingBackup,
        existingEmpIds,
        existingPayIds,
        overwriteCompany,
      );
      if (overwriteCompany) {
        onProfileUpdated({
          ...profile,
          ...pendingBackup.company,
        });
      }
      resetImportState();
      onNotify(
        `Respaldo restaurado: ${result.employeesAdded} empleados nuevos, ${result.employeesUpdated} actualizados, ${result.payrollsAdded} recibos agregados${result.payrollsSkipped > 0 ? ` (${result.payrollsSkipped} ya existentes)` : ''}.`,
      );
    } catch (error) {
      setImportError(getReadableError(error));
    } finally {
      setRestoring(false);
    }
  };

  const handleSaveCompany = async (event: FormEvent) => {
    event.preventDefault();
    setCompanySubmitError(null);
    const checked = validateCompanyDraft(companyDraft);
    if (!checked.ok) {
      setCompanyErrors(checked.errors);
      return;
    }
    setCompanyErrors({});
    setSavingCompany(true);
    try {
      const updated = await updateUserProfile(
        user.uid,
        user.email || profile.email,
        checked.data,
      );
      onProfileUpdated(updated);
      onNotify('Datos de empresa actualizados correctamente.');
    } catch (error) {
      setCompanySubmitError(getReadableError(error));
    } finally {
      setSavingCompany(false);
    }
  };

  const handleChangePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (!newStrength.valid) {
      setPasswordError(
        'La nueva contraseña debe tener al menos 8 caracteres, mayúscula, minúscula y número.',
      );
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('La confirmación de la nueva contraseña no coincide.');
      return;
    }
    setUpdatingPassword(true);
    try {
      await changeAccountPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      onNotify('Tu contraseña se actualizó de forma segura.');
    } catch (error) {
      setPasswordError(getAuthErrorMessage(error).message);
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await onLoadSampleData();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div
        className="inline-flex items-center gap-1 p-1 bg-[#ECEFF3] rounded-md overflow-x-auto max-w-full"
        role="tablist"
        aria-label="Secciones de reportes y configuración"
      >
        {(
          [
            ['reports', 'Reportes'],
            ['files', 'Archivos y respaldos'],
            ['settings', 'Empresa y seguridad'],
          ] as [SubTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === key ? 'bg-white text-[#0F172A]' : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'reports' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <label htmlFor="report-period" className="text-xs font-medium text-[#475569]">
                Alcance
              </label>
              <select
                id="report-period"
                value={periodScope}
                onChange={(e) => setPeriodScope(e.target.value)}
                className="rounded-md border border-[#CBD2DC] bg-white px-3 py-1.5 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
              >
                <option value="all">Histórico general (todos los meses)</option>
                {periods.map((period) => (
                  <option key={period} value={period}>
                    {formatPeriodLabel(period)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={scopedReceipts.length === 0}
                onClick={() => downloadPayrollReportPdf(scopeLabel, scopedReceipts, profile)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0F4C5C] text-xs font-medium text-white hover:bg-[#0A3844] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Exportar PDF
              </button>
              <button
                type="button"
                disabled={scopedReceipts.length === 0}
                onClick={() => exportPayrollsCsv(scopedReceipts, periodScope)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-[#CBD2DC] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F6F7F9] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Exportar CSV
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-[#E2E6EC] rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6EC]">
            <div className="p-6">
              <p className="text-xs font-medium text-[#64748B]">Bruto acumulado</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0F172A] truncate">
                {formatCurrency(summary.grossPay, profile.currencyCode)}
              </p>
              <p className="mt-1.5 text-xs text-[#64748B] font-mono tabular-nums">
                Bonos: {formatCurrency(summary.bonus, profile.currencyCode)}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-[#64748B]">Horas extras</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0F172A] truncate">
                {formatCurrency(summary.overtimePay, profile.currencyCode)}
              </p>
              <p className="mt-1.5 text-xs text-[#64748B] font-mono tabular-nums">
                {formatHours(summary.overtimeHours)} de {formatHours(summary.regularHours + summary.overtimeHours)}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-[#64748B]">Total descuentos</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#B91C1C] truncate">
                {formatCurrency(summary.deduction, profile.currencyCode)}
              </p>
              <p className="mt-1.5 text-xs text-[#64748B]">Retenciones aplicadas</p>
            </div>
            <div className="p-6">
              <p className="text-xs font-medium text-[#64748B]">Neto total</p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0F4C5C] truncate">
                {formatCurrency(summary.netPay, profile.currencyCode)}
              </p>
              <p className="mt-1.5 text-xs text-[#64748B] font-mono tabular-nums">
                Promedio: {formatCurrency(summary.averageNet, profile.currencyCode)}
              </p>
            </div>
          </div>

          <p className="text-xs text-[#64748B]">
            Alcance: {scopeLabel} · {activeScoped.length}{' '}
            {activeScoped.length === 1 ? 'recibo vigente' : 'recibos vigentes'}
            {summary.voidCount > 0 ? ` · ${summary.voidCount} anulados excluidos de las sumas` : ''}
          </p>

          {activeScoped.length === 0 ? (
            <div className="bg-white border border-[#E2E6EC] rounded-lg p-12 text-center text-sm text-[#64748B]">
              No hay liquidaciones vigentes registradas para {scopeLabel.toLowerCase()}.
            </div>
          ) : (
            <>
              <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-[#E2E6EC]">
                  <h3 className="text-sm font-semibold text-[#0F172A]">Resumen por departamento</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#E2E6EC] bg-[#FAFBFD] text-xs font-medium text-[#64748B]">
                        <th className="py-2.5 pl-6 pr-3 font-medium">Departamento</th>
                        <th className="py-2.5 px-3 font-medium text-right">Recibos</th>
                        <th className="py-2.5 px-3 font-medium text-right">Horas totales</th>
                        <th className="py-2.5 px-3 font-medium text-right">Bruto</th>
                        <th className="py-2.5 px-3 font-medium text-right">Descuentos</th>
                        <th className="py-2.5 pl-3 pr-6 font-medium text-right">Neto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E6EC]">
                      {byDepartment.map((dept) => (
                        <tr key={dept.name}>
                          <td className="py-3 pl-6 pr-3 font-medium text-[#0F172A]">{dept.name}</td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#475569]">
                            {dept.count}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#475569]">
                            {formatHours(dept.hours)}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#0F172A]">
                            {formatCurrency(dept.gross, profile.currencyCode)}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#B91C1C]">
                            {formatCurrency(dept.deduction, profile.currencyCode)}
                          </td>
                          <td className="py-3 pl-3 pr-6 font-mono tabular-nums text-xs font-semibold text-right text-[#0F4C5C]">
                            {formatCurrency(dept.net, profile.currencyCode)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-[#E2E6EC]">
                  <h3 className="text-sm font-semibold text-[#0F172A]">Detalle por empleado</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#E2E6EC] bg-[#FAFBFD] text-xs font-medium text-[#64748B]">
                        <th className="py-2.5 pl-6 pr-3 font-medium">Empleado</th>
                        <th className="py-2.5 px-3 font-medium">DNI</th>
                        <th className="py-2.5 px-3 font-medium text-right">Recibos</th>
                        <th className="py-2.5 px-3 font-medium text-right">Hs base</th>
                        <th className="py-2.5 px-3 font-medium text-right">Hs extra</th>
                        <th className="py-2.5 px-3 font-medium text-right">Bruto</th>
                        <th className="py-2.5 px-3 font-medium text-right">Descuentos</th>
                        <th className="py-2.5 pl-3 pr-6 font-medium text-right">Neto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E6EC]">
                      {byEmployee.map((row) => (
                        <tr key={row.key}>
                          <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                            <p className="font-medium text-[#0F172A]">{row.name}</p>
                            <p className="text-xs text-[#64748B]">{row.role}</p>
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-[#475569] whitespace-nowrap">
                            {row.dni}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#475569]">
                            {row.count}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#475569]">
                            {formatHours(row.regularHours)}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#475569]">
                            {formatHours(row.overtimeHours)}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#0F172A] whitespace-nowrap">
                            {formatCurrency(row.gross, profile.currencyCode)}
                          </td>
                          <td className="py-3 px-3 font-mono tabular-nums text-xs text-right text-[#B91C1C] whitespace-nowrap">
                            {formatCurrency(row.deduction, profile.currencyCode)}
                          </td>
                          <td className="py-3 pl-3 pr-6 font-mono tabular-nums text-xs font-semibold text-right text-[#0F4C5C] whitespace-nowrap">
                            {formatCurrency(row.net, profile.currencyCode)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {tab === 'files' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Export backup */}
          <section className="bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">Guardar copia de respaldo</h3>
              <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                Descarga todos tus datos ({employees.length} empleados y {payrolls.length} recibos)
                en un archivo JSON portátil. Nunca incluye contraseñas de acceso.
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-sm text-[#0F172A] cursor-pointer">
              <input
                type="checkbox"
                checked={encryptBackup}
                onChange={(e) => {
                  setEncryptBackup(e.target.checked);
                  setExportError(null);
                }}
                className="mt-0.5 h-4 w-4 accent-[#0F4C5C]"
              />
              <span>
                <span className="font-medium">Proteger el respaldo con contraseña</span>
                <span className="block text-xs text-[#64748B]">
                  Cifra el archivo localmente antes de descargarlo (AES-256-GCM).
                </span>
              </span>
            </label>

            {encryptBackup && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="bk-pass" className="block text-xs font-medium text-[#0F172A]">
                    Contraseña del archivo
                  </label>
                  <input
                    id="bk-pass"
                    type="password"
                    value={exportPass}
                    onChange={(e) => setExportPass(e.target.value)}
                    placeholder="Mínimo 8 caracteres"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="bk-pass-confirm" className="block text-xs font-medium text-[#0F172A]">
                    Repetir contraseña
                  </label>
                  <input
                    id="bk-pass-confirm"
                    type="password"
                    value={exportPassConfirm}
                    onChange={(e) => setExportPassConfirm(e.target.value)}
                    placeholder="Confirmar"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                  />
                </div>
              </div>
            )}

            {exportError && (
              <p className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                {exportError}
              </p>
            )}

            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportJson()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {exporting
                ? 'Cifrando respaldo...'
                : encryptBackup
                  ? 'Descargar respaldo cifrado'
                  : 'Descargar respaldo JSON'}
            </button>

            <div className="pt-5 border-t border-[#E2E6EC] space-y-3">
              <h4 className="text-xs font-semibold text-[#0F172A]">Exportar planillas CSV</h4>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={employees.length === 0}
                  onClick={() => exportEmployeesCsv(employees)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#CBD2DC] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F6F7F9] disabled:opacity-50 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  Empleados CSV
                </button>
                <button
                  type="button"
                  disabled={payrolls.length === 0}
                  onClick={() => exportPayrollsCsv(payrolls, 'completo')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#CBD2DC] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F6F7F9] disabled:opacity-50 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                  Nómina completa CSV
                </button>
              </div>
            </div>
          </section>

          {/* Restore backup */}
          <section className="bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">Cargar respaldo JSON</h3>
              <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                Importa un respaldo simple o cifrado exportado desde Nexora Payroll. Todos los
                campos y cálculos se validan y recalculan antes de guardarse.
              </p>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleFileSelected(e)}
                className="hidden"
                id="backup-file-input"
              />
              <label
                htmlFor="backup-file-input"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                Seleccionar archivo JSON
              </label>
            </div>

            {encryptedEnvelope && (
              <div className="pt-4 border-t border-[#E2E6EC] space-y-3">
                <p className="text-xs font-medium text-[#0F172A] flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#0F4C5C]" aria-hidden="true" />
                  Respaldo cifrado detectado. Ingresa su contraseña para previsualizarlo.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    value={importPass}
                    onChange={(e) => setImportPass(e.target.value)}
                    placeholder="Contraseña del respaldo"
                    className="flex-1 rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleDecryptBackup()}
                    className="px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] whitespace-nowrap cursor-pointer"
                  >
                    Descifrar
                  </button>
                </div>
              </div>
            )}

            {pendingBackup && (
              <div className="pt-4 border-t border-[#E2E6EC] space-y-4">
                <div className="bg-[#F6F7F9] rounded-md p-4 text-xs space-y-1.5 text-[#334155]">
                  <p className="font-semibold text-[#0F172A]">Vista previa validada</p>
                  <p>Empresa origen: {pendingBackup.company.companyName}</p>
                  <p className="font-mono tabular-nums">
                    Empleados válidos: {pendingBackup.employees.length} · Recibos válidos:{' '}
                    {pendingBackup.payrolls.length}
                  </p>
                </div>

                {importWarnings.length > 0 && (
                  <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E] space-y-1 max-h-32 overflow-y-auto">
                    <p className="font-medium">
                      Se omitieron {importWarnings.length} registros con inconsistencias:
                    </p>
                    {importWarnings.slice(0, 6).map((w, idx) => (
                      <p key={idx}>{w}</p>
                    ))}
                  </div>
                )}

                <label className="flex items-center gap-2 text-xs text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteCompany}
                    onChange={(e) => setOverwriteCompany(e.target.checked)}
                    className="h-4 w-4 accent-[#0F4C5C]"
                  />
                  <span>Actualizar también los datos de mi empresa</span>
                </label>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => void handleRestore()}
                    className="px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-60 cursor-pointer"
                  >
                    {restoring ? 'Restaurando...' : 'Restaurar en mi cuenta'}
                  </button>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={resetImportState}
                    className="px-3 py-2 text-sm text-[#475569] hover:text-[#0F172A] cursor-pointer"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}

            {importError && (
              <p className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                {importError}
              </p>
            )}

            {employees.length === 0 && payrolls.length === 0 && (
              <div className="pt-5 border-t border-[#E2E6EC] space-y-2.5">
                <h4 className="text-xs font-semibold text-[#0F172A]">Probar con datos de ejemplo</h4>
                <p className="text-xs text-[#64748B]">
                  Inserta 4 empleados ficticios y 6 recibos para explorar reportes y descargas PDF.
                </p>
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void handleSeed()}
                  className="px-3.5 py-2 rounded-md border border-[#CBD2DC] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F6F7F9] disabled:opacity-60 cursor-pointer"
                >
                  {seeding ? 'Cargando...' : 'Cargar datos de ejemplo'}
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveCompany}
            className="lg:col-span-7 bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-4"
            noValidate
          >
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">Datos de la empresa</h3>
              <p className="mt-1 text-xs text-[#64748B]">
                Se utilizan en el encabezado de tus recibos y reportes PDF.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label htmlFor="set-name" className="block text-xs font-medium text-[#0F172A]">
                  Responsable
                </label>
                <input
                  id="set-name"
                  type="text"
                  maxLength={LIMITS.displayNameMax}
                  value={companyDraft.displayName}
                  onChange={(e) =>
                    setCompanyDraft({ ...companyDraft, displayName: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                />
                {companyErrors.displayName && (
                  <p className="mt-1 text-xs text-[#B91C1C]">{companyErrors.displayName}</p>
                )}
              </div>

              <div>
                <label htmlFor="set-company" className="block text-xs font-medium text-[#0F172A]">
                  Razón social
                </label>
                <input
                  id="set-company"
                  type="text"
                  maxLength={LIMITS.companyNameMax}
                  value={companyDraft.companyName}
                  onChange={(e) =>
                    setCompanyDraft({ ...companyDraft, companyName: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                />
                {companyErrors.companyName && (
                  <p className="mt-1 text-xs text-[#B91C1C]">{companyErrors.companyName}</p>
                )}
              </div>

              <div>
                <label htmlFor="set-tax" className="block text-xs font-medium text-[#0F172A]">
                  CUIT / ID fiscal
                </label>
                <input
                  id="set-tax"
                  type="text"
                  maxLength={LIMITS.companyTaxIdMax}
                  value={companyDraft.companyTaxId}
                  onChange={(e) =>
                    setCompanyDraft({ ...companyDraft, companyTaxId: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                />
                {companyErrors.companyTaxId && (
                  <p className="mt-1 text-xs text-[#B91C1C]">{companyErrors.companyTaxId}</p>
                )}
              </div>

              <div>
                <label htmlFor="set-address" className="block text-xs font-medium text-[#0F172A]">
                  Domicilio legal
                </label>
                <input
                  id="set-address"
                  type="text"
                  maxLength={LIMITS.companyAddressMax}
                  value={companyDraft.companyAddress}
                  onChange={(e) =>
                    setCompanyDraft({ ...companyDraft, companyAddress: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                />
                {companyErrors.companyAddress && (
                  <p className="mt-1 text-xs text-[#B91C1C]">{companyErrors.companyAddress}</p>
                )}
              </div>

              <div>
                <label htmlFor="set-currency" className="block text-xs font-medium text-[#0F172A]">
                  Moneda
                </label>
                <select
                  id="set-currency"
                  value={companyDraft.currencyCode}
                  onChange={(e) =>
                    setCompanyDraft({
                      ...companyDraft,
                      currencyCode: e.target.value as CurrencyCode,
                    })
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                >
                  {CURRENCY_OPTIONS.map((currency) => (
                    <option key={currency.code} value={currency.code}>
                      {currency.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="set-ot" className="block text-xs font-medium text-[#0F172A]">
                  Recargo horas extras por defecto
                </label>
                <input
                  id="set-ot"
                  type="text"
                  inputMode="decimal"
                  value={companyDraft.defaultOvertimeRate}
                  onChange={(e) =>
                    setCompanyDraft({ ...companyDraft, defaultOvertimeRate: e.target.value })
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                />
                {companyErrors.defaultOvertimeRate && (
                  <p className="mt-1 text-xs text-[#B91C1C]">
                    {companyErrors.defaultOvertimeRate}
                  </p>
                )}
              </div>
            </div>

            {companySubmitError && (
              <p className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                {companySubmitError}
              </p>
            )}

            <div className="pt-3 flex justify-end">
              <button
                type="submit"
                disabled={savingCompany}
                className="px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-60 cursor-pointer"
              >
                {savingCompany ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </form>

          <section className="lg:col-span-5 bg-white border border-[#E2E6EC] rounded-lg p-6 space-y-5">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">Privacidad y contraseña</h3>
              <p className="mt-1 text-xs text-[#64748B]">
                Cuenta: <span className="text-[#0F172A]">{user.email}</span> · Verificada
              </p>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Método de acceso:{' '}
                <span className="text-[#0F172A]">
                  {isPasswordAccount ? 'Correo y contraseña' : 'Cuenta de Google'}
                </span>
              </p>
            </div>

            {isPasswordAccount ? (
              <form
                onSubmit={handleChangePassword}
                className="pt-4 border-t border-[#E2E6EC] space-y-3.5"
                noValidate
              >
                <h4 className="text-xs font-semibold text-[#0F172A]">Actualizar contraseña</h4>
                <div>
                  <label htmlFor="pw-current" className="block text-xs font-medium text-[#0F172A]">
                    Contraseña actual
                  </label>
                  <input
                    id="pw-current"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="pw-new" className="block text-xs font-medium text-[#0F172A]">
                    Nueva contraseña
                  </label>
                  <input
                    id="pw-new"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                  />
                  {newPassword.length > 0 && (
                    <p className="mt-1 text-xs text-[#64748B]">
                      Fortaleza: <span className="font-medium text-[#0F172A]">{newStrength.label}</span>
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="pw-confirm" className="block text-xs font-medium text-[#0F172A]">
                    Confirmar nueva contraseña
                  </label>
                  <input
                    id="pw-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
                  />
                </div>
                {passwordError && (
                  <p className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
                    {passwordError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-60 cursor-pointer"
                >
                  {updatingPassword ? 'Actualizando...' : 'Cambiar contraseña'}
                </button>
              </form>
            ) : (
              <div className="pt-4 border-t border-[#E2E6EC] text-xs text-[#475569] leading-relaxed">
                Iniciaste sesión con tu cuenta de Google. No se guarda ninguna contraseña en Nexora
                Payroll; cualquier cambio de clave o verificación en dos pasos se gestiona desde tu
                cuenta de Google.
              </div>
            )}

            <div className="pt-4 border-t border-[#E2E6EC] text-xs text-[#64748B] leading-relaxed">
              Las credenciales se verifican exclusivamente mediante el servidor de autenticación con
              hash criptográfico seguro y sal única por usuario. Ningún otro usuario puede leer ni
              modificar tus registros.
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
