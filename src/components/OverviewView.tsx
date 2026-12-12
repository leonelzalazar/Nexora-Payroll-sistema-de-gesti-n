import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  formatCurrency,
  formatDateDisplay,
  formatHours,
  formatPeriodLabel,
  getCurrentPeriod,
  getRecentPeriods,
} from '../modules/payroll/calculator';
import type { Employee, NavSection, PayrollReceipt, UserProfile } from '../types/payroll';

interface OverviewViewProps {
  profile: UserProfile;
  employees: Employee[];
  payrolls: PayrollReceipt[];
  loading: boolean;
  onNavigate: (section: NavSection) => void;
  onOpenNewEmployee: () => void;
  onSelectReceipt: (receiptId: string) => void;
  onLoadSampleData: () => Promise<void>;
}

const STATUS_META = {
  issued: { label: 'Emitido', className: 'text-[#0F4C5C]' },
  paid: { label: 'Pagado', className: 'text-[#15803D]' },
  void: { label: 'Anulado', className: 'text-[#B91C1C]' },
} as const;

export function OverviewView({
  profile,
  employees,
  payrolls,
  loading,
  onNavigate,
  onOpenNewEmployee,
  onSelectReceipt,
  onLoadSampleData,
}: OverviewViewProps) {
  const [seeding, setSeeding] = useState(false);
  const [hoveredPeriod, setHoveredPeriod] = useState<string | null>(null);
  const currentPeriod = getCurrentPeriod();

  const availablePeriods = useMemo(() => {
    const set = new Set<string>([currentPeriod]);
    payrolls.forEach((p) => set.add(p.period));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [currentPeriod, payrolls]);

  const [selectedPeriod, setSelectedPeriod] = useState<string>(currentPeriod);
  const activePeriod = availablePeriods.includes(selectedPeriod) ? selectedPeriod : availablePeriods[0];

  const periodReceipts = useMemo(
    () => payrolls.filter((p) => p.period === activePeriod && p.status !== 'void'),
    [payrolls, activePeriod],
  );

  const metrics = useMemo(() => {
    let netTotal = 0;
    let grossTotal = 0;
    let overtimePay = 0;
    let overtimeHours = 0;
    let paidCount = 0;
    let issuedCount = 0;

    for (const r of periodReceipts) {
      netTotal += r.netPay;
      grossTotal += r.grossPay;
      overtimePay += r.overtimePay;
      overtimeHours += r.overtimeHours;
      if (r.status === 'paid') paidCount += 1;
      if (r.status === 'issued') issuedCount += 1;
    }

    const activeEmployees = employees.filter((e) => e.status === 'active').length;
    return {
      netTotal,
      grossTotal,
      overtimePay,
      overtimeHours,
      paidCount,
      issuedCount,
      activeEmployees,
    };
  }, [periodReceipts, employees]);

  const monthlySeries = useMemo(() => {
    const months = getRecentPeriods(6, activePeriod);
    return months.map((period) => {
      const items = payrolls.filter((p) => p.period === period && p.status !== 'void');
      const gross = items.reduce((sum, item) => sum + item.grossPay, 0);
      const net = items.reduce((sum, item) => sum + item.netPay, 0);
      return { period, label: formatPeriodLabel(period, true), gross, net, count: items.length };
    });
  }, [activePeriod, payrolls]);

  const maxChartValue = useMemo(() => {
    const peak = monthlySeries.reduce((m, item) => Math.max(m, item.gross, item.net), 0);
    return peak > 0 ? peak * 1.12 : 1;
  }, [monthlySeries]);

  const activePoint =
    monthlySeries.find((m) => m.period === hoveredPeriod) ??
    monthlySeries[monthlySeries.length - 1];

  const departmentBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; net: number; count: number }>();
    for (const r of periodReceipts) {
      const dept = r.employeeDepartment.trim() || 'General';
      const current = map.get(dept) ?? { name: dept, net: 0, count: 0 };
      current.net += r.netPay;
      current.count += 1;
      map.set(dept, current);
    }
    const list = Array.from(map.values()).sort((a, b) => b.net - a.net);
    const total = list.reduce((sum, item) => sum + item.net, 0) || 1;
    return list.map((item) => ({ ...item, share: (item.net / total) * 100 }));
  }, [periodReceipts]);

  const recentReceipts = useMemo(() => payrolls.slice(0, 6), [payrolls]);

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await onLoadSampleData();
    } finally {
      setSeeding(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 border border-[#E2E6EC] rounded-lg bg-white divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6EC]">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="p-6 space-y-3">
              <div className="h-3.5 w-28 bg-[#E2E6EC] rounded animate-pulse" />
              <div className="h-7 w-36 bg-[#E2E6EC] rounded animate-pulse" />
              <div className="h-3 w-24 bg-[#F0F2F5] rounded animate-pulse" />
            </div>
          ))}
        </div>
        <div className="h-72 bg-white border border-[#E2E6EC] rounded-lg animate-pulse" />
      </div>
    );
  }

  if (employees.length === 0 && payrolls.length === 0) {
    return (
      <div className="bg-white border border-[#E2E6EC] rounded-lg p-10 sm:p-14 max-w-2xl">
        <h2 className="text-2xl font-bold tracking-tight text-[#0F172A]">
          Bienvenido a {profile.companyName}
        </h2>
        <p className="mt-3 text-sm text-[#475569] leading-relaxed">
          Tu espacio privado está listo y vacío. Todos los empleados, liquidaciones y recibos que
          registres se guardarán automáticamente y serán visibles únicamente desde tu cuenta.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onOpenNewEmployee}
            className="px-4 py-2.5 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Agregar primer empleado
          </button>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeed()}
            className="px-4 py-2.5 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {seeding ? 'Cargando ejemplo...' : 'Cargar datos de ejemplo'}
          </button>
        </div>
        <p className="mt-4 text-xs text-[#64748B]">
          Los datos de ejemplo agregan 4 empleados y 6 recibos distribuidos en los últimos 3 meses.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">
            {formatPeriodLabel(activePeriod)}
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            {periodReceipts.length} {periodReceipts.length === 1 ? 'recibo vigente' : 'recibos vigentes'}
            {' · '}
            {metrics.paidCount} pagados
            {' · '}
            {metrics.issuedCount} pendientes de pago
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <label htmlFor="overview-period" className="text-xs font-medium text-[#475569]">
            Período
          </label>
          <select
            id="overview-period"
            value={activePeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="rounded-md border border-[#CBD2DC] bg-white px-3 py-1.5 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
          >
            {availablePeriods.map((period) => (
              <option key={period} value={period}>
                {formatPeriodLabel(period)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Single flat 4-column KPI strip separated by hairline borders */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white border border-[#E2E6EC] rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-[#E2E6EC]">
        <div className="p-6">
          <p className="text-xs font-medium text-[#64748B]">Masa salarial neta</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0F4C5C] tracking-tight truncate">
            {formatCurrency(metrics.netTotal, profile.currencyCode)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">Total a pagar en el período</p>
        </div>

        <div className="p-6">
          <p className="text-xs font-medium text-[#64748B]">Total bruto liquidado</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0F172A] tracking-tight truncate">
            {formatCurrency(metrics.grossTotal, profile.currencyCode)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">Horas base, extras y bonos</p>
        </div>

        <div className="p-6">
          <p className="text-xs font-medium text-[#64748B]">Horas extras</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0F172A] tracking-tight truncate">
            {formatCurrency(metrics.overtimePay, profile.currencyCode)}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B] font-mono tabular-nums">
            {formatHours(metrics.overtimeHours)} registradas
          </p>
        </div>

        <div className="p-6">
          <p className="text-xs font-medium text-[#64748B]">Empleados activos</p>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-[#0F172A] tracking-tight">
            {metrics.activeEmployees}
          </p>
          <p className="mt-1.5 text-xs text-[#64748B]">
            {employees.length} {employees.length === 1 ? 'registrado en total' : 'registrados en total'}
          </p>
        </div>
      </div>

      {/* Monthly evolution chart + department distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white border border-[#E2E6EC] rounded-lg p-6 flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">Evolución mensual</h3>
              <p className="text-xs text-[#64748B]">Comparativa bruto y neto (últimos 6 meses)</p>
            </div>
            {activePoint && (
              <div className="text-xs text-[#475569] font-mono tabular-nums">
                <span className="font-sans font-medium text-[#0F172A] mr-2">
                  {formatPeriodLabel(activePoint.period)}:
                </span>
                <span>Bruto {formatCurrency(activePoint.gross, profile.currencyCode)}</span>
                <span aria-hidden="true" className="mx-1.5 text-[#CBD2DC]">
                  ·
                </span>
                <span className="text-[#0F4C5C] font-medium">
                  Neto {formatCurrency(activePoint.net, profile.currencyCode)}
                </span>
              </div>
            )}
          </div>

          <div className="mt-6">
            <svg
              viewBox="0 0 600 205"
              className="w-full h-52 overflow-visible"
              role="img"
              aria-label="Gráfico de barras de evolución salarial de los últimos 6 meses"
            >
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const y = 172 - ratio * 150;
                return (
                  <line
                    key={ratio}
                    x1="8"
                    y1={y}
                    x2="592"
                    y2={y}
                    stroke="#E2E6EC"
                    strokeWidth="1"
                  />
                );
              })}

              {monthlySeries.map((point, index) => {
                const slotWidth = 584 / monthlySeries.length;
                const centerX = 8 + slotWidth * index + slotWidth / 2;
                const barWidth = 22;
                const grossHeight = Math.max(point.gross > 0 ? 3 : 0, (point.gross / maxChartValue) * 150);
                const netHeight = Math.max(point.net > 0 ? 3 : 0, (point.net / maxChartValue) * 150);
                const isSelected = activePoint?.period === point.period;

                return (
                  <g
                    key={point.period}
                    onMouseEnter={() => setHoveredPeriod(point.period)}
                    onMouseLeave={() => setHoveredPeriod(null)}
                    onClick={() => {
                      if (availablePeriods.includes(point.period)) {
                        setSelectedPeriod(point.period);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    <rect
                      x={centerX - slotWidth / 2 + 4}
                      y="14"
                      width={slotWidth - 8}
                      height="182"
                      fill={isSelected ? '#F6F7F9' : 'transparent'}
                      rx="4"
                    />
                    <rect
                      x={centerX - barWidth - 2}
                      y={172 - grossHeight}
                      width={barWidth}
                      height={grossHeight}
                      fill="#CBD2DC"
                      rx="2"
                    />
                    <rect
                      x={centerX + 2}
                      y={172 - netHeight}
                      width={barWidth}
                      height={netHeight}
                      fill="#0F4C5C"
                      rx="2"
                    />
                    <text
                      x={centerX}
                      y="192"
                      textAnchor="middle"
                      fontSize="11"
                      fill={isSelected ? '#0F172A' : '#64748B'}
                      fontWeight={isSelected ? '600' : '400'}
                    >
                      {point.label}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="mt-3 flex items-center gap-5 text-xs text-[#64748B]">
              <span className="inline-flex items-center gap-2">
                <span className="inline-block w-3 h-2.5 rounded-xs bg-[#CBD2DC]" />
                Bruto
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="inline-block w-3 h-2.5 rounded-xs bg-[#0F4C5C]" />
                Neto
              </span>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-[#E2E6EC] rounded-lg p-6 flex flex-col">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">Distribución por área</h3>
              <p className="text-xs text-[#64748B]">Sueldo neto en {formatPeriodLabel(activePeriod)}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-medium text-[#0F4C5C] hover:underline whitespace-nowrap cursor-pointer"
            >
              Ver reporte
            </button>
          </div>

          {departmentBreakdown.length === 0 ? (
            <div className="flex-1 flex flex-col items-start justify-center py-8">
              <p className="text-sm text-[#64748B]">
                No hay liquidaciones vigentes registradas en {formatPeriodLabel(activePeriod)}.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('payroll')}
                className="mt-3 text-sm font-medium text-[#0F4C5C] hover:underline cursor-pointer"
              >
                Calcular nómina ahora
              </button>
            </div>
          ) : (
            <div className="mt-6 space-y-4">
              {departmentBreakdown.slice(0, 5).map((dept) => (
                <div key={dept.name} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="font-medium text-[#0F172A] truncate">
                      {dept.name}
                      <span className="ml-2 text-xs font-normal text-[#64748B]">
                        {dept.count} {dept.count === 1 ? 'recibo' : 'recibos'}
                      </span>
                    </span>
                    <span className="font-mono tabular-nums text-xs text-[#0F172A] shrink-0">
                      {formatCurrency(dept.net, profile.currencyCode)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#F0F2F5] rounded-xs overflow-hidden">
                    <div
                      className="h-full bg-[#0F4C5C]"
                      style={{ width: `${Math.max(2, Math.min(100, dept.share))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent payroll receipts */}
      <section className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E6EC] flex items-center justify-between gap-4">
          <h3 className="text-sm font-semibold text-[#0F172A]">Últimos recibos emitidos</h3>
          <button
            type="button"
            onClick={() => onNavigate('receipts')}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#0F4C5C] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ver todos
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {recentReceipts.length === 0 ? (
          <div className="px-6 py-10 text-sm text-[#64748B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <span>Todavía no emitiste ningún recibo de sueldo.</span>
            <button
              type="button"
              onClick={() => onNavigate('payroll')}
              className="px-3.5 py-2 rounded-md bg-[#0F4C5C] text-xs font-medium text-white hover:bg-[#0A3844] transition-colors whitespace-nowrap self-start cursor-pointer"
            >
              Liquidar primer sueldo
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#FAFBFD] text-xs font-medium text-[#64748B]">
                  <th className="py-2.5 pl-6 pr-3 font-medium">Comprobante</th>
                  <th className="py-2.5 px-3 font-medium">Empleado</th>
                  <th className="py-2.5 px-3 font-medium">Período</th>
                  <th className="py-2.5 px-3 font-medium">Fecha</th>
                  <th className="py-2.5 px-3 font-medium text-right">Neto</th>
                  <th className="py-2.5 pl-3 pr-6 font-medium text-right">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC] text-sm">
                {recentReceipts.map((receipt) => {
                  const status = STATUS_META[receipt.status];
                  return (
                    <tr
                      key={receipt.id}
                      onClick={() => onSelectReceipt(receipt.id)}
                      className="hover:bg-[#F6F7F9] transition-colors cursor-pointer"
                    >
                      <td className="py-3 pl-6 pr-3 font-mono tabular-nums text-xs text-[#0F172A] whitespace-nowrap">
                        {receipt.receiptNumber}
                      </td>
                      <td className="py-3 px-3 text-[#0F172A] whitespace-nowrap">
                        <span className="font-medium">{receipt.employeeName}</span>
                        <span className="ml-2 text-xs text-[#64748B] font-mono tabular-nums">
                          {receipt.employeeDni}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#475569] whitespace-nowrap">
                        {formatPeriodLabel(receipt.period)}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-xs text-[#475569] whitespace-nowrap">
                        {formatDateDisplay(receipt.paymentDate)}
                      </td>
                      <td
                        className={`py-3 px-3 font-mono tabular-nums text-sm font-medium text-right whitespace-nowrap ${
                          receipt.status === 'void'
                            ? 'text-[#94A3B8] line-through'
                            : 'text-[#0F172A]'
                        }`}
                      >
                        {formatCurrency(receipt.netPay, profile.currencyCode)}
                      </td>
                      <td
                        className={`py-3 pl-3 pr-6 text-xs font-medium text-right whitespace-nowrap ${status.className}`}
                      >
                        {status.label}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
