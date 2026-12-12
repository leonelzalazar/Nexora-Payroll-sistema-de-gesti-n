import { useState } from 'react';
import { MailCheck } from 'lucide-react';
import {
  getAuthErrorMessage,
  refreshVerifiedSession,
  resendVerificationEmail,
  signOutUser,
} from '../modules/users/userService';
import { BrandMark } from './BrandMark';

interface VerifyEmailScreenProps {
  email: string;
  onVerified: () => void;
}

export function VerifyEmailScreen({ email, onVerified }: VerifyEmailScreenProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCheck = async () => {
    setBusy(true);
    setErrorMsg(null);
    setMessage(null);
    try {
      const verified = await refreshVerifiedSession();
      if (verified) {
        onVerified();
      } else {
        setMessage(
          'Tu correo todavía figura sin verificar. Revisa tu bandeja de entrada o la carpeta de correo no deseado.',
        );
      }
    } catch (error) {
      setErrorMsg(getAuthErrorMessage(error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async () => {
    setBusy(true);
    setErrorMsg(null);
    setMessage(null);
    try {
      await resendVerificationEmail();
      setMessage('Enviamos un nuevo enlace de verificación a tu correo electrónico.');
    } catch (error) {
      setErrorMsg(getAuthErrorMessage(error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex flex-col justify-center items-center px-6 py-12">
      <div className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-lg p-8">
        <div className="flex items-center gap-2.5">
          <BrandMark size={24} />
          <span className="font-[var(--font-display)] text-sm font-bold text-[#0F172A]">
            Nexora Payroll
          </span>
        </div>

        <div className="mt-7">
          <MailCheck className="w-7 h-7 text-[#0F4C5C]" aria-hidden="true" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#0F172A]">
            Verifica tu correo electrónico
          </h1>
          <p className="mt-2.5 text-sm text-[#475569] leading-relaxed">
            Para proteger la privacidad de tu nómina, enviamos un enlace de confirmación a{' '}
            <span className="font-medium text-[#0F172A]">{email}</span>. Ábrelo y luego confirma
            aquí.
          </p>
        </div>

        {message && (
          <p className="mt-5 rounded-md border border-[#E2E6EC] bg-[#F6F7F9] p-3 text-xs text-[#334155]">
            {message}
          </p>
        )}

        {errorMsg && (
          <p className="mt-5 rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            {errorMsg}
          </p>
        )}

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleCheck}
            className="w-full py-2.5 px-4 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {busy ? 'Comprobando...' : 'Ya verifiqué mi correo'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleResend}
            className="w-full py-2.5 px-4 rounded-md border border-[#CBD2DC] bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] disabled:opacity-60 transition-colors cursor-pointer"
          >
            Reenviar correo de verificación
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void signOutUser()}
            className="w-full py-2 px-4 text-sm text-[#64748B] hover:text-[#0F172A] transition-colors cursor-pointer"
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  );
}
