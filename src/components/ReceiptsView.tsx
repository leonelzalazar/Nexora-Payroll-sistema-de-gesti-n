import { useMemo, useState } from 'react';
import { Ban, Check, Download, Printer, Search, Trash2 } from 'lucide-react';
import { getReadableError } from '../firebase';
import {
  formatCurrency,
  formatDateDisplay,
  formatHours,
  formatPeriodLabel,
  formatPlainNumber,
} from '../modules/payroll/calculator';
import {
  deleteVoidPayrollReceipt,
  markPayrollPaid,
  voidPayrollReceipt,
} from '../modules/payroll/payrollService';
import { downloadReceiptPdf } from '../modules/receipts/pdfGenerator';
import {
  LIMITS,
  type PayrollReceipt,
  type PayrollStatus,
  type UserProfile,
} from '../types/payroll';
import { BrandMark } from './BrandMark';

interface ReceiptsViewProps {
  uid: string;
  profile: UserProfile;
  payrolls: PayrollReceipt[];
  loading: boolean;
  selectedReceiptId: string | null;
  onSelectReceipt: (id: string | null) => void;
  onGoToPayroll: () => void;
  onNotify: (message: string) => void;
}

type StatusFilter = 'all' | PayrollStatus;

const STATUS_LABEL: Record<PayrollStatus, { text: string; className: string }> = {
  issued: { text: 'Emitido', className: 'text-[#0F4C5C]' },
  paid: { text: 'Pagado', className: 'text-[#15803D]' },
  void: { text: 'Anulado', className: 'text-[#B91C1C]' },
};

export function ReceiptsView({
  uid,
  profile,
  payrolls,
  loading,
  selectedReceiptId,
  onSelectReceipt,
  onGoToPayroll,
  onNotify,
}: ReceiptsViewProps) {
  const [search, setSearch] = useState('');
  const [periodFilter, setPeriodFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [voidModalOpen, setVoidModalOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const periods = useMemo(() => {
    const set = new Set<string>();
    payrolls.forEach((p) => set.add(p.period));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [payrolls]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payrolls.filter((r) => {
      if (periodFilter !== 'all' && r.period !== periodFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.receiptNumber.toLowerCase().includes(q) ||
        r.employeeName.toLowerCase().includes(q) ||
        r.employeeDni.toLowerCase().includes(q) ||
        r.employeeRole.toLowerCase().includes(q)
      );
    });
  }, [payrolls, search, periodFilter, statusFilter]);

  const activeReceipt = useMemo(() => {
    if (filtered.length === 0) return null;
    if (selectedReceiptId) {
      const exact = filtered.find((r) => r.id === selectedReceiptId);
      if (exact) return exact;
    }
    return filtered[0];
  }, [filtered, selectedReceiptId]);

  const handleMarkPaid = async () => {
    if (!activeReceipt || activeReceipt.status !== 'issued') return;
    setActionError(null);
    setBusy(true);
    try {
      await markPayrollPaid(uid, activeReceipt.id, activeReceipt.paymentDate);
      onNotify(`Recibo ${activeReceipt.receiptNumber} marcado como pagado.`);
    } catch (error) {
      setActionError(getReadableError(error));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmVoid = async () => {
    if (!activeReceipt || activeReceipt.status === 'void') return;
    setActionError(null);
    setBusy(true);
    try {
      await voidPayrollReceipt(uid, activeReceipt.id, voidReason, activeReceipt.notes);
      setVoidModalOpen(false);
      setVoidReason('');
      onNotify(`Recibo ${activeReceipt.receiptNumber} anulado.`);
    } catch (error) {
      setActionError(getReadableError(error));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!activeReceipt || activeReceipt.status !== 'void') return;
    setActionError(null);
    setBusy(true);
    try {
      const number = activeReceipt.receiptNumber;
      await deleteVoidPayrollReceipt(uid, activeReceipt.id);
      setDeleteModalOpen(false);
      onSelectReceipt(null);
      onNotify(`Recibo anulado ${number} eliminado.`);
    } catch (error) {
      setActionError(getReadableError(error));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="h-96 bg-white border border-[#E2E6EC] rounded-lg animate-pulse" />;
  }

  if (payrolls.length === 0) {
    return (
      <div className="bg-white border border-[#E2E6EC] rounded-lg p-12 text-center max-w-xl">
        <h3 className="text-base font-semibold text-[#0F172A]">Aún no hay recibos emitidos</h3>
        <p className="mt-2 text-sm text-[#64748B]">
          Cada liquidación que generes en el módulo de nómina quedará archivada aquí con vista
          oficial lista para imprimir o descargar en PDF.
        </p>
        <button
          type="button"
          onClick={onGoToPayroll}
          className="mt-5 px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] transition-colors cursor-pointer"
        >
          Ir a nómina
        </button>
      </div>
    );
  }

  const overtimeUnitRate = activeReceipt
    ? Number((activeReceipt.hourlyRate * activeReceipt.overtimeMultiplier).toFixed(2))
    : 0;
  const totalHours = activeReceipt
    ? Number((activeReceipt.regularHours + activeReceipt.overtimeHours).toFixed(2))
    : 0;

  return (
    <div className="space-y-5">
      {/* Filters */}
      <div className="no-print flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search
              className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar recibo, empleado o DNI..."
              aria-label="Buscar recibos"
              className="w-full rounded-md border border-[#CBD2DC] bg-white pl-9 pr-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
            />
          </div>

          <select
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value)}
            aria-label="Filtrar por período"
            className="rounded-md border border-[#CBD2DC] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
          >
            <option value="all">Todos los períodos</option>
            {periods.map((period) => (
              <option key={period} value={period}>
                {formatPeriodLabel(period)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#ECEFF3] rounded-md self-start overflow-x-auto">
          {(
            [
              ['all', 'Todos'],
              ['issued', 'Emitidos'],
              ['paid', 'Pagados'],
              ['void', 'Anulados'],
            ] as [StatusFilter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === key
                  ? 'bg-white text-[#0F172A]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-[#E2E6EC] rounded-lg p-12 text-center">
          <p className="text-sm text-[#475569]">No se encontraron recibos con esos filtros.</p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setPeriodFilter('all');
              setStatusFilter('all');
            }}
            className="mt-3 text-xs font-medium text-[#0F4C5C] hover:underline cursor-pointer"
          >
            Mostrar todos
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Master list */}
          <div className="no-print xl:col-span-5 bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E6EC] bg-[#FAFBFD] text-xs text-[#64748B] tabular-nums">
              {filtered.length} {filtered.length === 1 ? 'comprobante' : 'comprobantes'}
            </div>
            <ul className="divide-y divide-[#E2E6EC] max-h-[680px] overflow-y-auto">
              {filtered.map((receipt) => {
                const isSelected = activeReceipt?.id === receipt.id;
                const status = STATUS_LABEL[receipt.status];
                return (
                  <li key={receipt.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setActionError(null);
                        onSelectReceipt(receipt.id);
                      }}
                      className={`w-full text-left px-4 py-3.5 transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                        isSelected ? 'bg-[#EBF3F5]/75' : 'bg-white hover:bg-[#F6F7F9]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-medium text-[#0F172A]">
                          {receipt.receiptNumber}
                        </p>
                        <p className="mt-0.5 text-sm font-medium text-[#0F172A] truncate">
                          {receipt.employeeName}
                        </p>
                        <p className="mt-0.5 text-xs text-[#64748B] truncate">
                          {formatPeriodLabel(receipt.period)} · DNI {receipt.employeeDni}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p
                          className={`font-mono tabular-nums text-sm font-semibold ${
                            receipt.status === 'void'
                              ? 'text-[#94A3B8] line-through'
                              : 'text-[#0F172A]'
                          }`}
                        >
                          {formatCurrency(receipt.netPay, profile.currencyCode)}
                        </p>
                        <p className={`mt-0.5 text-xs font-medium ${status.className}`}>
                          {status.text}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Official printable receipt preview */}
          {activeReceipt && (
            <div className="xl:col-span-7 space-y-3">
              <div className="no-print flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadReceiptPdf(activeReceipt, profile)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0F4C5C] text-xs font-medium text-white hover:bg-[#0A3844] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Descargar PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-[#CBD2DC] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F6F7F9] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                    Imprimir
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeReceipt.status === 'issued' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleMarkPaid()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#CBD2DC] bg-white text-xs font-medium text-[#15803D] hover:bg-[#F0FDF4] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      Marcar pagado
                    </button>
                  )}
                  {activeReceipt.status !== 'void' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setVoidReason('');
                        setVoidModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#CBD2DC] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                      Anular
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setDeleteModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#FECACA] bg-white text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Eliminar anulado
                    </button>
                  )}
                </div>
              </div>

              {actionError && (
                <p
                  role="alert"
                  className="no-print rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#991B1B]"
                >
                  {actionError}
                </p>
              )}

              <article className="print-only-sheet bg-white border border-[#E2E6EC] rounded-lg p-7 sm:p-10 space-y-7">
                <header className="pt-3 border-t-4 border-[#0F4C5C] flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <BrandMark size={22} />
                      <h2 className="text-lg font-bold tracking-tight text-[#0F172A]">
                        {profile.companyName}
                      </h2>
                    </div>
                    {profile.companyTaxId && (
                      <p className="mt-1.5 text-xs text-[#475569] font-mono">
                        ID fiscal: {profile.companyTaxId}
                      </p>
                    )}
                    {profile.companyAddress && (
                      <p className="mt-0.5 text-xs text-[#64748B]">{profile.companyAddress}</p>
                    )}
                  </div>

                  <div className="sm:text-right">
                    <p className="text-xs font-semibold text-[#0F4C5C] tracking-wide">
                      Recibo de sueldo
                    </p>
                    <p className="mt-1 font-mono text-base font-semibold text-[#0F172A]">
                      {activeReceipt.receiptNumber}
                    </p>
                    <p className="mt-1 text-xs text-[#475569]">
                      Período: {formatPeriodLabel(activeReceipt.period)}
                    </p>
                    <p className="text-xs text-[#475569] font-mono tabular-nums">
                      Pago: {formatDateDisplay(activeReceipt.paymentDate)}
                    </p>
                    <p
                      className={`mt-1 text-xs font-semibold ${STATUS_LABEL[activeReceipt.status].className}`}
                    >
                      Estado: {STATUS_LABEL[activeReceipt.status].text}
                    </p>
                  </div>
                </header>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F6F7F9] px-5 py-4 rounded-md text-sm">
                  <div>
                    <p className="text-xs text-[#64748B]">Empleado</p>
                    <p className="mt-0.5 font-semibold text-[#0F172A]">
                      {activeReceipt.employeeName}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#64748B]">DNI / Documento</p>
                    <p className="mt-0.5 font-mono tabular-nums text-[#0F172A]">
                      {activeReceipt.employeeDni}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#64748B]">Cargo</p>
                    <p className="mt-0.5 text-[#0F172A]">{activeReceipt.employeeRole}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#64748B]">Departamento</p>
                    <p className="mt-0.5 text-[#0F172A]">
                      {activeReceipt.employeeDepartment || 'General'}
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-[#0F172A] text-xs font-medium text-[#475569]">
                        <th className="py-2 pr-3 font-medium">Concepto</th>
                        <th className="py-2 px-2 font-medium text-right">Cant.</th>
                        <th className="py-2 px-2 font-medium text-right">Tarifa</th>
                        <th className="py-2 px-2 font-medium text-right">Haberes</th>
                        <th className="py-2 pl-2 font-medium text-right">Descuentos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E6EC]">
                      <tr>
                        <td className="py-3 pr-3 text-[#0F172A]">Horas regulares trabajadas</td>
                        <td className="py-3 px-2 font-mono tabular-nums text-xs text-right text-[#475569] whitespace-nowrap">
                          {formatHours(activeReceipt.regularHours)}
                        </td>
                        <td className="py-3 px-2 font-mono tabular-nums text-xs text-right text-[#475569] whitespace-nowrap">
                          {formatCurrency(activeReceipt.hourlyRate, profile.currencyCode)}
                        </td>
                        <td className="py-3 px-2 font-mono tabular-nums text-xs text-right text-[#0F172A] whitespace-nowrap">
                          {formatCurrency(activeReceipt.regularPay, profile.currencyCode)}
                        </td>
                        <td className="py-3 pl-2 font-mono text-xs text-right text-[#94A3B8]">—</td>
                      </tr>

                      <tr>
                        <td className="py-3 pr-3 text-[#0F172A]">
                          Horas extras ({formatPlainNumber(activeReceipt.overtimeMultiplier, 2)}x)
                        </td>
                        <td className="py-3 px-2 font-mono tabular-nums text-xs text-right text-[#475569] whitespace-nowrap">
                          {formatHours(activeReceipt.overtimeHours)}
                        </td>
                        <td className="py-3 px-2 font-mono tabular-nums text-xs text-right text-[#475569] whitespace-nowrap">
                          {formatCurrency(overtimeUnitRate, profile.currencyCode)}
                        </td>
                        <td className="py-3 px-2 font-mono tabular-nums text-xs text-right text-[#0F172A] whitespace-nowrap">
                          {formatCurrency(activeReceipt.overtimePay, profile.currencyCode)}
                        </td>
                        <td className="py-3 pl-2 font-mono text-xs text-right text-[#94A3B8]">—</td>
                      </tr>

                      <tr>
                        <td className="py-3 pr-3">
                          <span className="text-[#0F172A]">Bonificaciones y adicionales</span>
                          {activeReceipt.bonusConcept && (
                            <span className="block text-xs text-[#64748B]">
                              {activeReceipt.bonusConcept}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-2 font-mono text-xs text-right text-[#475569]">
                          {activeReceipt.bonus > 0 ? '1' : '—'}
                        </td>
                        <td className="py-3 px-2 font-mono text-xs text-right text-[#94A3B8]">—</td>
                        <td className="py-3 px-2 font-mono tabular-nums text-xs text-right text-[#0F172A] whitespace-nowrap">
                          {formatCurrency(activeReceipt.bonus, profile.currencyCode)}
                        </td>
                        <td className="py-3 pl-2 font-mono text-xs text-right text-[#94A3B8]">—</td>
                      </tr>

                      <tr>
                        <td className="py-3 pr-3">
                          <span className="text-[#0F172A]">Descuentos y retenciones</span>
                          {activeReceipt.deductionConcept && (
                            <span className="block text-xs text-[#64748B]">
                              {activeReceipt.deductionConcept}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-2 font-mono text-xs text-right text-[#475569]">
                          {activeReceipt.deduction > 0 ? '1' : '—'}
                        </td>
                        <td className="py-3 px-2 font-mono text-xs text-right text-[#94A3B8]">—</td>
                        <td className="py-3 px-2 font-mono text-xs text-right text-[#94A3B8]">—</td>
                        <td className="py-3 pl-2 font-mono tabular-nums text-xs text-right text-[#B91C1C] whitespace-nowrap">
                          {formatCurrency(activeReceipt.deduction, profile.currencyCode)}
                        </td>
                      </tr>
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-[#CBD2DC] bg-[#FAFBFD] text-xs font-semibold">
                        <td colSpan={3} className="py-2.5 pr-3 text-[#0F172A]">
                          Subtotales
                        </td>
                        <td className="py-2.5 px-2 font-mono tabular-nums text-right text-[#0F172A] whitespace-nowrap">
                          {formatCurrency(activeReceipt.grossPay, profile.currencyCode)}
                        </td>
                        <td className="py-2.5 pl-2 font-mono tabular-nums text-right text-[#B91C1C] whitespace-nowrap">
                          {formatCurrency(activeReceipt.deduction, profile.currencyCode)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pt-2">
                  <div className="text-xs text-[#64748B] space-y-1">
                    <p className="font-mono tabular-nums">
                      Total de horas liquidadas: {formatHours(totalHours)}
                    </p>
                    <p>Moneda: {profile.currencyCode}</p>
                  </div>

                  <div className="bg-[#0F4C5C] text-white px-6 py-4 rounded-md sm:min-w-[250px] sm:text-right">
                    <p className="text-xs text-white/80">
                      {activeReceipt.status === 'void'
                        ? 'Comprobante anulado'
                        : 'Sueldo neto a cobrar'}
                    </p>
                    <p
                      className={`mt-1 font-mono tabular-nums text-2xl font-semibold tracking-tight ${
                        activeReceipt.status === 'void' ? 'line-through opacity-80' : ''
                      }`}
                    >
                      {formatCurrency(activeReceipt.netPay, profile.currencyCode)}
                    </p>
                  </div>
                </div>

                {activeReceipt.notes && (
                  <div className="pt-4 border-t border-[#E2E6EC] text-xs">
                    <p className="font-medium text-[#475569]">Observaciones</p>
                    <p className="mt-1 text-[#0F172A] leading-relaxed">{activeReceipt.notes}</p>
                  </div>
                )}

                <footer className="pt-12 grid grid-cols-2 gap-10 text-center text-xs text-[#64748B]">
                  <div>
                    <div className="border-t border-[#94A3B8] pt-2">
                      <p className="text-[#334155]">Firma del empleador</p>
                      <p className="mt-0.5 truncate">{profile.companyName}</p>
                    </div>
                  </div>
                  <div>
                    <div className="border-t border-[#94A3B8] pt-2">
                      <p className="text-[#334155]">Firma del empleado</p>
                      <p className="mt-0.5 font-mono">DNI {activeReceipt.employeeDni}</p>
                    </div>
                  </div>
                </footer>
              </article>
            </div>
          )}
        </div>
      )}

      {/* Void confirmation modal */}
      {voidModalOpen && activeReceipt && (
        <div
          className="no-print fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="void-receipt-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-lg p-6">
            <h2 id="void-receipt-title" className="text-base font-bold text-[#0F172A]">
              Anular recibo {activeReceipt.receiptNumber}
            </h2>
            <p className="mt-2 text-sm text-[#475569] leading-relaxed">
              Esta acción no se puede revertir. El recibo dejará de computarse en los totales y
              reportes mensuales.
            </p>
            <div className="mt-4">
              <label htmlFor="void-reason" className="block text-xs font-medium text-[#0F172A]">
                Motivo de anulación <span className="text-[#64748B] font-normal">(opcional)</span>
              </label>
              <input
                id="void-reason"
                type="text"
                maxLength={Math.min(180, LIMITS.notesMax)}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Ej. Error en cantidad de horas extras"
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none"
              />
            </div>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setVoidModalOpen(false)}
                className="px-4 py-2 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmVoid()}
                className="px-4 py-2 rounded-md bg-[#B91C1C] text-sm font-medium text-white hover:bg-[#991B1B] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Anulando...' : 'Confirmar anulación'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete void receipt modal */}
      {deleteModalOpen && activeReceipt && (
        <div
          className="no-print fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-receipt-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-lg p-6">
            <h2 id="delete-receipt-title" className="text-base font-bold text-[#0F172A]">
              Eliminar comprobante anulado
            </h2>
            <p className="mt-2 text-sm text-[#475569] leading-relaxed">
              ¿Deseas eliminar definitivamente el registro anulado{' '}
              <span className="font-mono font-medium text-[#0F172A]">
                {activeReceipt.receiptNumber}
              </span>
              ?
            </p>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteModalOpen(false)}
                className="px-4 py-2 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-md bg-[#B91C1C] text-sm font-medium text-white hover:bg-[#991B1B] disabled:opacity-60 cursor-pointer"
              >
                {busy ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
