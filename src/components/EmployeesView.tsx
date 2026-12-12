import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { Calculator, Pencil, Search, Trash2, X } from 'lucide-react';
import { getReadableError } from '../firebase';
import {
  createEmployee,
  deleteEmployee,
  setEmployeeStatus,
  updateEmployee,
  validateEmployeeDraft,
} from '../modules/employees/employeeService';
import {
  calculatePayroll,
  formatCurrency,
  formatHours,
  getTodayIso,
  parseStrictNonNegativeNumber,
} from '../modules/payroll/calculator';
import {
  LIMITS,
  type CurrencyCode,
  type Employee,
  type EmployeeFormDraft,
} from '../types/payroll';

interface EmployeesViewProps {
  uid: string;
  currencyCode: CurrencyCode;
  employees: Employee[];
  loading: boolean;
  openCreateToken: number;
  onLiquidateEmployee: (employeeId: string) => void;
  onNotify: (message: string) => void;
}

type StatusFilter = 'all' | 'active' | 'inactive';

function emptyDraft(): EmployeeFormDraft {
  return {
    dni: '',
    fullName: '',
    role: '',
    department: '',
    hourlyRate: '',
    defaultHours: '160',
    defaultBonus: '0',
    defaultDeduction: '0',
    email: '',
    hireDate: getTodayIso(),
    status: 'active',
    notes: '',
  };
}

function employeeToDraft(emp: Employee): EmployeeFormDraft {
  return {
    dni: emp.dni,
    fullName: emp.fullName,
    role: emp.role,
    department: emp.department,
    hourlyRate: String(emp.hourlyRate),
    defaultHours: String(emp.defaultHours),
    defaultBonus: String(emp.defaultBonus),
    defaultDeduction: String(emp.defaultDeduction),
    email: emp.email,
    hireDate: emp.hireDate,
    status: emp.status,
    notes: emp.notes,
  };
}

export function EmployeesView({
  uid,
  currencyCode,
  employees,
  loading,
  openCreateToken,
  onLiquidateEmployee,
  onNotify,
}: EmployeesViewProps) {
  const [queryText, setQueryText] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [draft, setDraft] = useState<EmployeeFormDraft>(emptyDraft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<Employee | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (openCreateToken > 0) {
      setEditing(null);
      setDraft(emptyDraft());
      setErrors({});
      setFormError(null);
      setModalOpen(true);
    }
  }, [openCreateToken]);

  const openEdit = (employee: Employee) => {
    setEditing(employee);
    setDraft(employeeToDraft(employee));
    setErrors({});
    setFormError(null);
    setModalOpen(true);
  };

  const openCreate = () => {
    setEditing(null);
    setDraft(emptyDraft());
    setErrors({});
    setFormError(null);
    setModalOpen(true);
  };

  const filteredEmployees = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return employees.filter((emp) => {
      if (statusFilter !== 'all' && emp.status !== statusFilter) return false;
      if (!q) return true;
      return (
        emp.fullName.toLowerCase().includes(q) ||
        emp.dni.toLowerCase().includes(q) ||
        emp.role.toLowerCase().includes(q) ||
        emp.department.toLowerCase().includes(q)
      );
    });
  }, [employees, queryText, statusFilter]);

  const counts = useMemo(() => {
    const active = employees.filter((e) => e.status === 'active').length;
    return { total: employees.length, active, inactive: employees.length - active };
  }, [employees]);

  const liveNumericFeedback = useMemo(() => {
    const rate = parseStrictNonNegativeNumber(draft.hourlyRate, 'El valor por hora', {
      max: LIMITS.hourlyRateMax,
    });
    const hours = parseStrictNonNegativeNumber(draft.defaultHours, 'Las horas base', {
      max: LIMITS.hoursMax,
      allowEmptyAsZero: true,
    });
    const bonus = parseStrictNonNegativeNumber(draft.defaultBonus, 'El bono habitual', {
      max: LIMITS.bonusMax,
      allowEmptyAsZero: true,
    });
    const deduction = parseStrictNonNegativeNumber(draft.defaultDeduction, 'El descuento habitual', {
      max: LIMITS.deductionMax,
      allowEmptyAsZero: true,
    });

    const preview =
      rate.ok && hours.ok && bonus.ok && deduction.ok
        ? calculatePayroll({
            hourlyRate: rate.value,
            regularHours: hours.value,
            overtimeHours: 0,
            overtimeMultiplier: 1.5,
            bonus: bonus.value,
            deduction: deduction.value,
          })
        : null;

    return {
      hourlyRate: draft.hourlyRate.trim() !== '' && !rate.ok ? rate.error : null,
      defaultHours: draft.defaultHours.trim() !== '' && !hours.ok ? hours.error : null,
      defaultBonus: draft.defaultBonus.trim() !== '' && !bonus.ok ? bonus.error : null,
      defaultDeduction:
        draft.defaultDeduction.trim() !== '' && !deduction.ok ? deduction.error : null,
      preview,
    };
  }, [draft.hourlyRate, draft.defaultHours, draft.defaultBonus, draft.defaultDeduction]);

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const validation = validateEmployeeDraft(draft, employees, editing?.id);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      if (editing) {
        await updateEmployee(uid, editing.id, validation.data);
        onNotify(`Se actualizaron los datos de ${validation.data.fullName}.`);
      } else {
        await createEmployee(uid, validation.data);
        onNotify(`Empleado ${validation.data.fullName} agregado correctamente.`);
      }
      setModalOpen(false);
    } catch (error) {
      setFormError(getReadableError(error));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (employee: Employee) => {
    setActionError(null);
    setRowBusyId(employee.id);
    const next = employee.status === 'active' ? 'inactive' : 'active';
    try {
      await setEmployeeStatus(uid, employee.id, next);
      onNotify(
        `${employee.fullName} pasó a estado ${next === 'active' ? 'activo' : 'inactivo'}.`,
      );
    } catch (error) {
      setActionError(getReadableError(error));
    } finally {
      setRowBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setActionError(null);
    setDeleting(true);
    try {
      await deleteEmployee(uid, confirmDelete.id);
      onNotify(`Se eliminó el legajo de ${confirmDelete.fullName}.`);
      setConfirmDelete(null);
    } catch (error) {
      setActionError(getReadableError(error));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Buscar por nombre, DNI, cargo o área..."
            aria-label="Buscar empleados"
            className="w-full rounded-md border border-[#CBD2DC] bg-white pl-9 pr-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-[#64748B] tabular-nums whitespace-nowrap">
            {filteredEmployees.length} de {counts.total}
          </span>
          <div className="flex items-center gap-1 p-1 bg-[#ECEFF3] rounded-md" role="group" aria-label="Filtrar por estado">
            {(
              [
                ['all', `Todos (${counts.total})`],
                ['active', `Activos (${counts.active})`],
                ['inactive', `Inactivos (${counts.inactive})`],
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
      </div>

      {actionError && (
        <div
          role="alert"
          className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          {actionError}
        </div>
      )}

      {/* Employees Table */}
      <div className="bg-white border border-[#E2E6EC] rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-[#E2E6EC]">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="px-6 py-3.5 flex items-center justify-between gap-4">
                <div className="h-4 w-44 bg-[#E2E6EC] rounded animate-pulse" />
                <div className="h-4 w-24 bg-[#F0F2F5] rounded animate-pulse" />
                <div className="h-4 w-32 bg-[#F0F2F5] rounded animate-pulse" />
                <div className="h-4 w-20 bg-[#E2E6EC] rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : employees.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <h3 className="text-base font-semibold text-[#0F172A]">Sin empleados registrados</h3>
            <p className="mt-1.5 text-sm text-[#64748B] max-w-md mx-auto">
              Agrega tu primer colaborador con DNI, cargo, valor por hora, bonos y descuentos
              habituales para comenzar a liquidar sueldos.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-5 px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] transition-colors cursor-pointer"
            >
              Agregar empleado
            </button>
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-[#475569]">
              Ningún empleado coincide con los filtros actuales.
            </p>
            <button
              type="button"
              onClick={() => {
                setQueryText('');
                setStatusFilter('all');
              }}
              className="mt-3 text-xs font-medium text-[#0F4C5C] hover:underline cursor-pointer"
            >
              Limpiar búsqueda
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E6EC] bg-[#FAFBFD] text-xs font-medium text-[#64748B]">
                  <th className="py-2.5 pl-6 pr-3 font-medium">Empleado</th>
                  <th className="py-2.5 px-3 font-medium">DNI</th>
                  <th className="py-2.5 px-3 font-medium">Cargo</th>
                  <th className="py-2.5 px-3 font-medium text-right">Valor / h</th>
                  <th className="py-2.5 px-3 font-medium text-right">Horas base</th>
                  <th className="py-2.5 px-3 font-medium text-right">Bono / Desc.</th>
                  <th className="py-2.5 px-3 font-medium">Estado</th>
                  <th className="py-2.5 pl-3 pr-6 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC] text-sm">
                {filteredEmployees.map((emp) => (
                  <tr key={emp.id} className="hover:bg-[#F6F7F9] transition-colors">
                    <td className="py-3 pl-6 pr-3 whitespace-nowrap">
                      <p className="font-medium text-[#0F172A]">{emp.fullName}</p>
                      {emp.email && <p className="text-xs text-[#64748B]">{emp.email}</p>}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-xs text-[#334155] whitespace-nowrap">
                      {emp.dni}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <p className="text-[#0F172A]">{emp.role}</p>
                      <p className="text-xs text-[#64748B]">{emp.department || 'General'}</p>
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-xs text-[#0F172A] text-right whitespace-nowrap">
                      {formatCurrency(emp.hourlyRate, currencyCode)}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-xs text-[#475569] text-right whitespace-nowrap">
                      {formatHours(emp.defaultHours)}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-xs text-right whitespace-nowrap">
                      <span className="text-[#15803D]">
                        +{formatCurrency(emp.defaultBonus, currencyCode)}
                      </span>
                      <span className="block text-[#B91C1C]">
                        -{formatCurrency(emp.defaultDeduction, currencyCode)}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={rowBusyId === emp.id}
                        onClick={() => void handleToggleStatus(emp)}
                        title="Cambiar estado"
                        className={`text-xs font-medium hover:underline cursor-pointer ${
                          emp.status === 'active' ? 'text-[#15803D]' : 'text-[#64748B]'
                        }`}
                      >
                        {emp.status === 'active' ? 'Activo' : 'Inactivo'}
                      </button>
                    </td>
                    <td className="py-3 pl-3 pr-6 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        {emp.status === 'active' && (
                          <button
                            type="button"
                            onClick={() => onLiquidateEmployee(emp.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0F4C5C] rounded hover:bg-[#EBF3F5] transition-colors cursor-pointer"
                            title="Liquidar sueldo"
                          >
                            <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Liquidar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(emp)}
                          aria-label={`Editar a ${emp.fullName}`}
                          className="p-2 text-[#475569] rounded hover:bg-[#ECEFF3] hover:text-[#0F172A] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(emp)}
                          aria-label={`Eliminar a ${emp.fullName}`}
                          className="p-2 text-[#475569] rounded hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Employee Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="employee-modal-title"
        >
          <div className="w-full max-w-2xl bg-white border border-[#E2E6EC] rounded-lg overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-[#E2E6EC] flex items-center justify-between gap-4">
              <h2 id="employee-modal-title" className="text-base font-bold text-[#0F172A]">
                {editing ? 'Editar empleado' : 'Nuevo empleado'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Cerrar ventana"
                className="p-1.5 text-[#64748B] hover:text-[#0F172A] rounded hover:bg-[#F0F2F5] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto" noValidate>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="emp-fullname" className="block text-xs font-medium text-[#0F172A]">
                    Nombre y apellido
                  </label>
                  <input
                    id="emp-fullname"
                    type="text"
                    maxLength={LIMITS.fullNameMax}
                    value={draft.fullName}
                    onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                    placeholder="Ej. Lucía Fernández"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {errors.fullName && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{errors.fullName}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="emp-dni" className="block text-xs font-medium text-[#0F172A]">
                    DNI / Documento
                  </label>
                  <input
                    id="emp-dni"
                    type="text"
                    maxLength={LIMITS.dniMax}
                    value={draft.dni}
                    onChange={(e) => setDraft({ ...draft, dni: e.target.value })}
                    placeholder="Ej. 34.812.450"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {errors.dni && <p className="mt-1 text-xs text-[#B91C1C]">{errors.dni}</p>}
                </div>

                <div>
                  <label htmlFor="emp-role" className="block text-xs font-medium text-[#0F172A]">
                    Cargo
                  </label>
                  <input
                    id="emp-role"
                    type="text"
                    maxLength={LIMITS.roleMax}
                    value={draft.role}
                    onChange={(e) => setDraft({ ...draft, role: e.target.value })}
                    placeholder="Ej. Contadora Senior"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {errors.role && <p className="mt-1 text-xs text-[#B91C1C]">{errors.role}</p>}
                </div>

                <div>
                  <label htmlFor="emp-dept" className="block text-xs font-medium text-[#0F172A]">
                    Departamento / Área <span className="text-[#64748B] font-normal">(opcional)</span>
                  </label>
                  <input
                    id="emp-dept"
                    type="text"
                    maxLength={LIMITS.departmentMax}
                    value={draft.department}
                    onChange={(e) => setDraft({ ...draft, department: e.target.value })}
                    placeholder="Ej. Finanzas"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {errors.department && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{errors.department}</p>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-[#E2E6EC]">
                <p className="text-xs font-semibold text-[#0F172A]">
                  Parámetros salariales ({currencyCode})
                </p>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Usa solo números positivos y punto o coma para decimales (sin separador de miles).
                </p>

                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div>
                    <label htmlFor="emp-rate" className="block text-xs font-medium text-[#0F172A]">
                      Valor por hora
                    </label>
                    <input
                      id="emp-rate"
                      type="text"
                      inputMode="decimal"
                      value={draft.hourlyRate}
                      onChange={(e) => setDraft({ ...draft, hourlyRate: e.target.value })}
                      placeholder="0.00"
                      className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                    />
                    {(errors.hourlyRate || liveNumericFeedback.hourlyRate) && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {errors.hourlyRate || liveNumericFeedback.hourlyRate}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="emp-hours" className="block text-xs font-medium text-[#0F172A]">
                      Horas base / mes
                    </label>
                    <input
                      id="emp-hours"
                      type="text"
                      inputMode="decimal"
                      value={draft.defaultHours}
                      onChange={(e) => setDraft({ ...draft, defaultHours: e.target.value })}
                      placeholder="160"
                      className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                    />
                    {(errors.defaultHours || liveNumericFeedback.defaultHours) && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {errors.defaultHours || liveNumericFeedback.defaultHours}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="emp-bonus" className="block text-xs font-medium text-[#0F172A]">
                      Bono habitual
                    </label>
                    <input
                      id="emp-bonus"
                      type="text"
                      inputMode="decimal"
                      value={draft.defaultBonus}
                      onChange={(e) => setDraft({ ...draft, defaultBonus: e.target.value })}
                      placeholder="0"
                      className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                    />
                    {(errors.defaultBonus || liveNumericFeedback.defaultBonus) && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {errors.defaultBonus || liveNumericFeedback.defaultBonus}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="emp-deduction" className="block text-xs font-medium text-[#0F172A]">
                      Descuento habitual
                    </label>
                    <input
                      id="emp-deduction"
                      type="text"
                      inputMode="decimal"
                      value={draft.defaultDeduction}
                      onChange={(e) => setDraft({ ...draft, defaultDeduction: e.target.value })}
                      placeholder="0"
                      className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                    />
                    {(errors.defaultDeduction || liveNumericFeedback.defaultDeduction) && (
                      <p className="mt-1 text-xs text-[#B91C1C]">
                        {errors.defaultDeduction || liveNumericFeedback.defaultDeduction}
                      </p>
                    )}
                  </div>
                </div>

                {liveNumericFeedback.preview && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 bg-[#F6F7F9] px-4 py-2.5 rounded-md text-xs">
                    <span className="text-[#475569]">
                      Referencia mensual base (sin horas extras):
                    </span>
                    {liveNumericFeedback.preview.isValid ? (
                      <span className="font-mono tabular-nums text-[#0F172A]">
                        Bruto {formatCurrency(liveNumericFeedback.preview.grossPay, currencyCode)}
                        {' · '}
                        <strong className="text-[#0F4C5C]">
                          Neto {formatCurrency(liveNumericFeedback.preview.netPay, currencyCode)}
                        </strong>
                      </span>
                    ) : (
                      <span className="text-[#B45309] font-medium">
                        {liveNumericFeedback.preview.error}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-[#E2E6EC] grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="emp-email" className="block text-xs font-medium text-[#0F172A]">
                    Correo <span className="text-[#64748B] font-normal">(opcional)</span>
                  </label>
                  <input
                    id="emp-email"
                    type="email"
                    maxLength={LIMITS.emailMax}
                    value={draft.email}
                    onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                    placeholder="empleado@empresa.com"
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {errors.email && <p className="mt-1 text-xs text-[#B91C1C]">{errors.email}</p>}
                </div>

                <div>
                  <label htmlFor="emp-hire" className="block text-xs font-medium text-[#0F172A]">
                    Fecha de ingreso
                  </label>
                  <input
                    id="emp-hire"
                    type="date"
                    value={draft.hireDate}
                    onChange={(e) => setDraft({ ...draft, hireDate: e.target.value })}
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  {errors.hireDate && (
                    <p className="mt-1 text-xs text-[#B91C1C]">{errors.hireDate}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="emp-status" className="block text-xs font-medium text-[#0F172A]">
                    Estado
                  </label>
                  <select
                    id="emp-status"
                    value={draft.status}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        status: e.target.value === 'inactive' ? 'inactive' : 'active',
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#CBD2DC] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  >
                    <option value="active">Activo</option>
                    <option value="inactive">Inactivo</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="emp-notes" className="block text-xs font-medium text-[#0F172A]">
                  Observaciones <span className="text-[#64748B] font-normal">(opcional)</span>
                </label>
                <textarea
                  id="emp-notes"
                  rows={2}
                  maxLength={LIMITS.notesMax}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  className="mt-1 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15 resize-none"
                />
                {errors.notes && <p className="mt-1 text-xs text-[#B91C1C]">{errors.notes}</p>}
              </div>

              {formError && (
                <p
                  role="alert"
                  className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
                >
                  {formError}
                </p>
              )}

              <div className="pt-4 border-t border-[#E2E6EC] flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Guardando...' : editing ? 'Guardar cambios' : 'Agregar empleado'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-emp-title"
        >
          <div className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-lg p-6">
            <h2 id="delete-emp-title" className="text-base font-bold text-[#0F172A]">
              Eliminar empleado
            </h2>
            <p className="mt-2 text-sm text-[#475569] leading-relaxed">
              ¿Deseas eliminar a <span className="font-medium text-[#0F172A]">{confirmDelete.fullName}</span>{' '}
              (DNI {confirmDelete.dni})? Los recibos ya emitidos conservarán su copia histórica. Si
              solo dejó de trabajar, puedes marcarlo como inactivo.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-md bg-[#B91C1C] text-sm font-medium text-white hover:bg-[#991B1B] disabled:opacity-60 cursor-pointer"
              >
                {deleting ? 'Eliminando...' : 'Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
