import { type FormEvent, useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Lock } from 'lucide-react';
import { FIREBASE_CONSOLE_AUTH_URL, FIREBASE_PROJECT_ID } from '../firebase';
import {
  evaluatePasswordStrength,
  getAuthErrorMessage,
  registerWithEmailPassword,
  requestPasswordReset,
  signInWithEmailPassword,
  signInWithGoogle,
} from '../modules/users/userService';
import { LIMITS } from '../types/payroll';
import { BrandMark } from './BrandMark';

type AuthMode = 'login' | 'register' | 'reset';

const AUTH_IMAGE_SRC = '/src/assets/images/auth_architecture_ledger_1797045673656.jpg';

export function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [providerDisabled, setProviderDisabled] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  const strength = useMemo(() => evaluatePasswordStrength(password), [password]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setErrorMsg(null);
    setProviderDisabled(false);
    setInfoMsg(null);
    setPassword('');
    setConfirmPassword('');
  };

  const handleGoogle = async () => {
    setBusy(true);
    setErrorMsg(null);
    setProviderDisabled(false);
    setInfoMsg(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      const feedback = getAuthErrorMessage(error);
      setErrorMsg(feedback.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMsg(null);
    setProviderDisabled(false);
    setInfoMsg(null);

    if (mode === 'register') {
      if (!strength.valid) {
        setErrorMsg(
          'La contraseña debe cumplir todos los requisitos mínimos antes de crear la cuenta.',
        );
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Las contraseñas no coinciden.');
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === 'login') {
        await signInWithEmailPassword(email, password);
      } else if (mode === 'register') {
        await registerWithEmailPassword(email, password, displayName);
      } else {
        await requestPasswordReset(email);
        setInfoMsg(
          'Si existe una cuenta asociada a ese correo, enviamos un enlace seguro para restablecer tu contraseña.',
        );
      }
    } catch (error) {
      const feedback = getAuthErrorMessage(error);
      setErrorMsg(feedback.message);
      setProviderDisabled(feedback.isProviderDisabled);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyConsoleUrl = async () => {
    try {
      await navigator.clipboard.writeText(FIREBASE_CONSOLE_AUTH_URL);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setCopiedUrl(false);
    }
  };

  const strengthBarColors = [
    'bg-[#E2E6EC]',
    'bg-[#B91C1C]',
    'bg-[#B45309]',
    'bg-[#0F4C5C]',
    'bg-[#15803D]',
  ];

  return (
    <div className="min-h-screen w-full bg-white grid grid-cols-1 lg:grid-cols-12 items-stretch">
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between px-6 py-8 sm:px-12 lg:px-16">
        <div className="flex items-center gap-2.5">
          <BrandMark size={26} />
          <span className="font-[var(--font-display)] text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0">
            Nexora Payroll
          </span>
        </div>

        <div className="w-full max-w-md mx-auto my-10">
          <h1 className="text-3xl font-bold tracking-tight text-[#0F172A] leading-tight">
            {mode === 'login'
              ? 'Accede a tu nómina privada'
              : mode === 'register'
                ? 'Crea tu espacio de nómina'
                : 'Restablecer contraseña'}
          </h1>
          <p className="mt-2.5 text-sm text-[#475569] leading-relaxed">
            {mode === 'login'
              ? 'Cada cuenta mantiene sus empleados, liquidaciones y recibos completamente aislados y guardados en la nube.'
              : mode === 'register'
                ? 'Registra tu cuenta con contraseña protegida mediante cifrado seguro en el servidor de autenticación.'
                : 'Ingresa tu correo registrado para recibir instrucciones de recuperación.'}
          </p>

          {mode !== 'reset' && (
            <>
              <div
                className="mt-7 grid grid-cols-2 gap-1 p-1 bg-[#F0F2F5] rounded-lg"
                role="tablist"
                aria-label="Tipo de acceso"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => switchMode('login')}
                  className={`py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'login'
                      ? 'bg-white text-[#0F172A] border border-[#E2E6EC]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  Iniciar sesión
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  onClick={() => switchMode('register')}
                  className={`py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'register'
                      ? 'bg-white text-[#0F172A] border border-[#E2E6EC]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  Crear cuenta
                </button>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleGoogle}
                className="mt-5 w-full flex items-center justify-center gap-3 py-2.5 px-4 border border-[#CBD2DC] rounded-md bg-white text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F4C5C] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.29A7.22 7.22 0 0 1 4.9 12c0-.79.14-1.56.38-2.29v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.76c1.76 0 3.34.61 4.59 1.79l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76Z"
                  />
                </svg>
                <span>Continuar con Google</span>
              </button>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-[#E2E6EC]" />
                <span className="text-xs text-[#64748B]">o con correo y contraseña</span>
                <div className="h-px flex-1 bg-[#E2E6EC]" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {mode === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-sm font-medium text-[#0F172A]">
                  Nombre completo
                </label>
                <input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  maxLength={LIMITS.displayNameMax}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ej. Carolina Méndez"
                  required
                  className="mt-1.5 w-full rounded-md border border-[#CBD2DC] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium text-[#0F172A]">
                Correo electrónico
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                maxLength={LIMITS.emailMax}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nombre@empresa.com"
                required
                className="mt-1.5 w-full rounded-md border border-[#CBD2DC] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className="block text-sm font-medium text-[#0F172A]"
                  >
                    Contraseña
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      className="text-xs font-medium text-[#0F4C5C] hover:underline cursor-pointer"
                    >
                      Olvidé mi contraseña
                    </button>
                  )}
                </div>
                <div className="relative mt-1.5">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    maxLength={LIMITS.passwordMax}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'login' ? 'Tu contraseña' : 'Mínimo 8 caracteres'}
                    required
                    className="w-full rounded-md border border-[#CBD2DC] bg-white pl-3.5 pr-10 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {mode === 'register' && password.length > 0 && (
                  <div className="mt-2.5 space-y-2">
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`h-1 flex-1 rounded-sm transition-colors ${
                            strength.score >= step
                              ? strengthBarColors[strength.score]
                              : 'bg-[#E2E6EC]'
                          }`}
                        />
                      ))}
                      <span className="ml-2 text-xs font-medium text-[#475569]">
                        {strength.label}
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B]">
                      <span className={strength.checks.length ? 'text-[#15803D]' : ''}>
                        8+ caracteres
                      </span>
                      {' · '}
                      <span className={strength.checks.uppercase ? 'text-[#15803D]' : ''}>
                        1 mayúscula
                      </span>
                      {' · '}
                      <span className={strength.checks.lowercase ? 'text-[#15803D]' : ''}>
                        1 minúscula
                      </span>
                      {' · '}
                      <span className={strength.checks.digit ? 'text-[#15803D]' : ''}>
                        1 número
                      </span>
                    </p>
                  </div>
                )}
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-sm font-medium text-[#0F172A]"
                >
                  Confirmar contraseña
                </label>
                <input
                  id="auth-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  maxLength={LIMITS.passwordMax}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repite tu contraseña"
                  required
                  className="mt-1.5 w-full rounded-md border border-[#CBD2DC] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#0F4C5C] focus:outline-none focus:ring-2 focus:ring-[#0F4C5C]/15"
                />
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="rounded-md border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#991B1B] space-y-2"
              >
                <p className="font-medium leading-relaxed">{errorMsg}</p>
                {providerDisabled && (
                  <div className="pt-1 border-t border-[#FECACA] text-[#7F1D1D] space-y-1.5">
                    <p>
                      Para habilitarlo en Firebase ({FIREBASE_PROJECT_ID}): abre Authentication, ve
                      a Sign-in method, selecciona Correo electrónico/contraseña y actívalo.
                      También puedes ingresar de inmediato con Google arriba.
                    </p>
                    <button
                      type="button"
                      onClick={handleCopyConsoleUrl}
                      className="inline-flex items-center gap-1.5 font-medium underline cursor-pointer"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          Enlace copiado al portapapeles
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar enlace de configuración de Firebase
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            {infoMsg && (
              <div
                role="status"
                className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] p-3.5 text-xs text-[#166534] leading-relaxed"
              >
                {infoMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F4C5C] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {busy
                ? 'Verificando...'
                : mode === 'login'
                  ? 'Iniciar sesión'
                  : mode === 'register'
                    ? 'Crear cuenta'
                    : 'Enviar enlace'}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="w-full py-2 px-4 text-sm font-medium text-[#475569] hover:text-[#0F172A] transition-colors cursor-pointer"
              >
                Volver al inicio de sesión
              </button>
            )}
          </form>
        </div>

        <div className="flex items-start gap-2 text-xs text-[#64748B] leading-relaxed max-w-md mx-auto w-full">
          <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#475569]" aria-hidden="true" />
          <span>
            Las contraseñas nunca se almacenan en texto plano ni en tu base de datos de nómina; se
            protegen con hash criptográfico con sal única en el servidor de autenticación.
          </span>
        </div>
      </div>

      <div className="hidden lg:block lg:col-span-6 xl:col-span-7 relative bg-[#1E293B] overflow-hidden">
        {!imageFailed ? (
          <img
            src={AUTH_IMAGE_SRC}
            alt="Oficina financiera minimalista con libro contable sobre escritorio de pizarra"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-br from-[#0F2C36] via-[#173A46] to-[#0F172A]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0F172A]/85 via-[#0F172A]/25 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-12 xl:p-16 text-white">
          <p className="text-2xl xl:text-3xl font-[var(--font-display)] font-semibold tracking-tight max-w-lg leading-snug">
            Cálculo exacto al centavo, comprobantes oficiales y respaldo privado en un solo lugar.
          </p>
          <div className="mt-8 pt-6 border-t border-white/20 grid grid-cols-3 gap-6 max-w-xl text-sm">
            <div>
              <p className="font-semibold text-white">Aislamiento total</p>
              <p className="mt-1 text-xs text-white/75">
                Acceso exclusivo a los registros de tu propia cuenta.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">Horas y recargos</p>
              <p className="mt-1 text-xs text-white/75">
                Validación numérica estricta para evitar errores salariales.
              </p>
            </div>
            <div>
              <p className="font-semibold text-white">PDF y respaldos</p>
              <p className="mt-1 text-xs text-white/75">
                Recibos listos para entregar y copias cifradas en JSON.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
