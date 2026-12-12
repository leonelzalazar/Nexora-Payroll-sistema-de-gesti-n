import { type FormEvent, useState } from 'react';
import { getReadableError } from '../firebase';
import {
  createUserProfile,
  signOutUser,
  validateCompanyDraft,
  type CompanyFormDraft,
} from '../modules/users/userService';
import { CURRENCY_OPTIONS, LIMITS, type CurrencyCode, type UserProfile } from '../types/payroll';
import { BrandMark } from './BrandMark';

interface CompanyOnboardingProps {
  uid: string;
  email: string;
  initialName: string;
  onComplete: (profile: UserProfile) => void;
}

export function CompanyOnboarding({
  uid,
  email,
  initialName,
  onComplete,
}: CompanyOnboardingProps) {
  const [draft, setDraft] = useState<CompanyFormDraft>({
    displayName: initialName || email.split('@')[0] || '',
    companyName: '',
    companyTaxId: '',
    companyAddress: '',
    currencyCode: 'ARS',
    defaultOvertimeRate: '1.5',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError(null);
    const result = validateCompanyDraft(draft);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const profile = await createUserProfile(uid, email, result.data);
      onComplete(profile);
    } catch (error) {
      setSubmitError(getReadableError(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-xl bg-white border border-[#E2E6EC] rounded-lg p-8 sm:p-10">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <BrandMark size={24} />
            <span className="font-[var(--font-display)] text-sm font-bold text-[#0F172A]">
              Nexora Payroll
            </span>
          </div>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer"
          >
            Cerrar sesión
          </button>
        </div>

        <h1 className="mt-7 text-2xl font-bold tracking-tight text-[#0F172A]">
          Configura tu empresa
        </h1>
        <p className="mt-2 text-sm text-[#475569] leading-relaxed">
          Estos datos se mostrarán en el encabezado de tus recibos de sueldo y podrás modificarlos
          cuando necesites. Cuenta privada: <span className="text-[#0F172A]">{email}</span>.
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-5" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ob-display-name" className="block text-sm font-medium text-[#0F172A]">
                Tu nombre
              </label>
              <input
                id="ob-display-name"
                type="text"
                maxLength={LIMITS.displayNameMax}
                value={draft.displayName}
                onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
              />
              {errors.displayName && (
                <p className="mt-1 text-xs text-[#B91C1C]">{errors.displayName}</p>
              )}
            </div>

            <div>
              <label htmlFor="ob-company-name" className="block text-sm font-medium text-[#0F172A]">
                Razón social o empresa
              </label>
              <input
                id="ob-company-name"
                type="text"
                maxLength={LIMITS.companyNameMax}
                value={draft.companyName}
                onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
                placeholder="Ej. Estudio Sur S.R.L."
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
              />
              {errors.companyName && (
                <p className="mt-1 text-xs text-[#B91C1C]">{errors.companyName}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ob-tax-id" className="block text-sm font-medium text-[#0F172A]">
                CUIT / ID fiscal <span className="text-[#64748B] font-normal">(opcional)</span>
              </label>
              <input
                id="ob-tax-id"
                type="text"
                maxLength={LIMITS.companyTaxIdMax}
                value={draft.companyTaxId}
                onChange={(e) => setDraft({ ...draft, companyTaxId: e.target.value })}
                placeholder="30-71234567-9"
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
              />
              {errors.companyTaxId && (
                <p className="mt-1 text-xs text-[#B91C1C]">{errors.companyTaxId}</p>
              )}
            </div>

            <div>
              <label htmlFor="ob-address" className="block text-sm font-medium text-[#0F172A]">
                Domicilio <span className="text-[#64748B] font-normal">(opcional)</span>
              </label>
              <input
                id="ob-address"
                type="text"
                maxLength={LIMITS.companyAddressMax}
                value={draft.companyAddress}
                onChange={(e) => setDraft({ ...draft, companyAddress: e.target.value })}
                placeholder="Av. Corrientes 1240, CABA"
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
              />
              {errors.companyAddress && (
                <p className="mt-1 text-xs text-[#B91C1C]">{errors.companyAddress}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ob-currency" className="block text-sm font-medium text-[#0F172A]">
                Moneda principal
              </label>
              <select
                id="ob-currency"
                value={draft.currencyCode}
                onChange={(e) =>
                  setDraft({ ...draft, currencyCode: e.target.value as CurrencyCode })
                }
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
              >
                {CURRENCY_OPTIONS.map((currency) => (
                  <option key={currency.code} value={currency.code}>
                    {currency.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="ob-overtime" className="block text-sm font-medium text-[#0F172A]">
                Recargo horas extras (multiplicador)
              </label>
              <input
                id="ob-overtime"
                type="text"
                inputMode="decimal"
                value={draft.defaultOvertimeRate}
                onChange={(e) => setDraft({ ...draft, defaultOvertimeRate: e.target.value })}
                placeholder="1.5"
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] px-3 py-2 text-sm font-mono tabular-nums text-[#0F172A] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
              />
              {errors.defaultOvertimeRate ? (
                <p className="mt-1 text-xs text-[#B91C1C]">{errors.defaultOvertimeRate}</p>
              ) : (
                <p className="mt-1 text-xs text-[#64748B]">Ejemplo: 1.5 equivale a +50%.</p>
              )}
            </div>
          </div>

          {submitError && (
            <p
              role="alert"
              className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
            >
              {submitError}
            </p>
          )}

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {saving ? 'Creando espacio...' : 'Guardar y continuar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
