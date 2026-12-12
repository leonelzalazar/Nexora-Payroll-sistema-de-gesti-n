/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { type ComponentType, useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Calculator,
  FileText,
  LayoutGrid,
  LogOut,
  Menu,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { auth, getReadableError } from './firebase';
import { subscribeEmployees } from './modules/employees/employeeService';
import { loadSamplePayrollData } from './modules/files/backupService';
import { subscribePayrolls } from './modules/payroll/payrollService';
import { getUserProfile, signOutUser } from './modules/users/userService';
import type { Employee, NavSection, PayrollReceipt, UserProfile } from './types/payroll';
import { AuthScreen } from './components/AuthScreen';
import { BrandMark } from './components/BrandMark';
import { CompanyOnboarding } from './components/CompanyOnboarding';
import { EmployeesView } from './components/EmployeesView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { PayrollView } from './components/PayrollView';
import { ReceiptsView } from './components/ReceiptsView';
import { ReportsAndFilesView } from './components/ReportsAndFilesView';
import { VerifyEmailScreen } from './components/VerifyEmailScreen';

const NAV_ITEMS: { id: NavSection; label: string; icon: ComponentType<{ className?: string }> }[] =
  [
    { id: 'overview', label: 'Resumen', icon: LayoutGrid },
    { id: 'employees', label: 'Empleados', icon: Users },
    { id: 'payroll', label: 'Nómina', icon: Calculator },
    { id: 'receipts', label: 'Recibos', icon: FileText },
    { id: 'reports', label: 'Reportes', icon: BarChart3 },
  ];

const SECTION_TITLES: Record<NavSection, string> = {
  overview: 'Resumen',
  employees: 'Empleados',
  payroll: 'Nómina',
  receipts: 'Recibos de sueldo',
  reports: 'Reportes y archivos',
};

function PayrollWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [verificationTick, setVerificationTick] = useState(0);

  const [profileLoading, setProfileLoading] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [payrolls, setPayrolls] = useState<PayrollReceipt[]>([]);
  const [employeesLoaded, setEmployeesLoaded] = useState(false);
  const [payrollsLoaded, setPayrollsLoaded] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openCreateEmployeeToken, setOpenCreateEmployeeToken] = useState(0);
  const [preselectedEmployeeId, setPreselectedEmployeeId] = useState<string | null>(null);
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setEmployees([]);
        setPayrolls([]);
        setEmployeesLoaded(false);
        setPayrollsLoaded(false);
        setProfileError(null);
        setSyncError(null);
        setActiveSection('overview');
      }
    });
    return unsubscribe;
  }, []);

  const uid = user?.uid ?? null;
  const emailVerified = Boolean(user?.emailVerified);

  useEffect(() => {
    if (!authReady || !uid || !emailVerified) return;
    let cancelled = false;
    setProfileLoading(true);
    setProfileError(null);

    getUserProfile(uid)
      .then((found) => {
        if (!cancelled) {
          setProfile(found);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setProfileError(getReadableError(error));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setProfileLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, uid, emailVerified, verificationTick]);

  const hasProfile = Boolean(profile);

  useEffect(() => {
    if (!authReady || !uid || !emailVerified || !hasProfile) return;
    setSyncError(null);
    setEmployeesLoaded(false);
    setPayrollsLoaded(false);

    const unsubEmployees = subscribeEmployees(
      uid,
      (list) => {
        setEmployees(list);
        setEmployeesLoaded(true);
      },
      (error) => {
        setSyncError(getReadableError(error));
        setEmployeesLoaded(true);
      },
    );

    const unsubPayrolls = subscribePayrolls(
      uid,
      (list) => {
        setPayrolls(list);
        setPayrollsLoaded(true);
      },
      (error) => {
        setSyncError(getReadableError(error));
        setPayrollsLoaded(true);
      },
    );

    return () => {
      unsubEmployees();
      unsubPayrolls();
    };
  }, [authReady, uid, emailVerified, hasProfile]);

  const handleOpenNewEmployee = () => {
    setActiveSection('employees');
    setMobileMenuOpen(false);
    setOpenCreateEmployeeToken((prev) => prev + 1);
  };

  const handleLiquidateEmployee = (employeeId: string) => {
    setPreselectedEmployeeId(employeeId);
    setActiveSection('payroll');
  };

  const handleOpenReceipt = (receiptId: string) => {
    setSelectedReceiptId(receiptId);
    setActiveSection('receipts');
  };

  const handleLoadSampleData = async () => {
    if (!uid || !profile) return;
    try {
      await loadSamplePayrollData(uid, profile);
      notify('Se cargaron 4 empleados y 6 recibos de ejemplo.');
    } catch (error) {
      setSyncError(getReadableError(error));
    }
  };

  if (!authReady || (user && emailVerified && profileLoading)) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-[#475569]">
          <BrandMark size={24} />
          <span>Cargando Nexora Payroll...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  if (!user.emailVerified) {
    return (
      <VerifyEmailScreen
        email={user.email || ''}
        onVerified={() => setVerificationTick((prev) => prev + 1)}
      />
    );
  }

  if (profileError) {
    return (
      <div className="min-h-screen bg-[#F6F7F9] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-[#E2E6EC] rounded-lg p-8">
          <h1 className="text-lg font-bold text-[#0F172A]">No pudimos abrir tu espacio</h1>
          <p className="mt-2 text-sm text-[#475569] leading-relaxed">{profileError}</p>
          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={() => setVerificationTick((prev) => prev + 1)}
              className="px-4 py-2 rounded-md bg-[#0F4C5C] text-sm font-medium text-white hover:bg-[#0A3844] cursor-pointer"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2 rounded-md border border-[#CBD2DC] text-sm font-medium text-[#0F172A] hover:bg-[#F6F7F9] cursor-pointer"
            >
              Cerrar sesión
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <CompanyOnboarding
        uid={user.uid}
        email={user.email || ''}
        initialName={user.displayName || ''}
        onComplete={(created) => {
          setProfile(created);
          notify('Espacio privado configurado correctamente.');
        }}
      />
    );
  }

  const dataLoading = !employeesLoaded || !payrollsLoaded;

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between bg-white">
      <div>
        <div className="h-14 px-5 border-b border-[#E2E6EC] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveSection('overview');
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2.5 text-left cursor-pointer"
          >
            <BrandMark size={24} />
            <span className="font-[var(--font-display)] text-sm font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0">
              Nexora Payroll
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Cerrar menú"
            className="lg:hidden p-1.5 text-[#64748B] hover:text-[#0F172A] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="p-3 space-y-0.5" aria-label="Navegación principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveSection(item.id);
                  setMobileMenuOpen(false);
                }}
                aria-current={active ? 'page' : undefined}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#EBF3F5] text-[#0F4C5C] font-semibold'
                    : 'text-[#475569] font-medium hover:bg-[#F6F7F9] hover:text-[#0F172A]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-4 border-t border-[#E2E6EC] space-y-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#0F172A] truncate">{profile.companyName}</p>
          <p className="text-xs text-[#64748B] truncate">{profile.email}</p>
        </div>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#475569] hover:bg-[#F6F7F9] hover:text-[#0F172A] transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Cerrar sesión</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F7F9] flex">
      {/* Desktop sidebar */}
      <aside className="no-print hidden lg:block lg:w-60 lg:shrink-0 border-r border-[#E2E6EC] sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[82vw] h-full border-r border-[#E2E6EC] bg-white">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main content shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 h-14 bg-white border-b border-[#E2E6EC] px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menú de navegación"
              className="lg:hidden p-2 -ml-2 text-[#475569] hover:text-[#0F172A] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#64748B] truncate max-w-[180px]">
                {profile.companyName}
              </span>
              <span className="hidden sm:inline text-[#CBD2DC]" aria-hidden="true">
                /
              </span>
              <h1 className="font-[var(--font-display)] text-sm font-semibold text-[#0F172A] truncate">
                {SECTION_TITLES[activeSection]}
              </h1>
            </div>
          </div>

          <div className="shrink-0">
            {activeSection === 'receipts' ? (
              <button
                type="button"
                onClick={() => setActiveSection('payroll')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0F4C5C] text-xs font-medium text-white hover:bg-[#0A3844] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Nueva liquidación</span>
              </button>
            ) : activeSection !== 'payroll' ? (
              <button
                type="button"
                onClick={handleOpenNewEmployee}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0F4C5C] text-xs font-medium text-white hover:bg-[#0A3844] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Agregar empleado</span>
              </button>
            ) : null}
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-8 py-7">
          {syncError && (
            <div
              role="alert"
              className="no-print mb-6 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B] flex items-center justify-between gap-3"
            >
              <span>{syncError}</span>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="underline shrink-0 cursor-pointer"
              >
                Ocultar
              </button>
            </div>
          )}

          {activeSection === 'overview' && (
            <OverviewView
              profile={profile}
              employees={employees}
              payrolls={payrolls}
              loading={dataLoading}
              onNavigate={setActiveSection}
              onOpenNewEmployee={handleOpenNewEmployee}
              onSelectReceipt={handleOpenReceipt}
              onLoadSampleData={handleLoadSampleData}
            />
          )}

          {activeSection === 'employees' && (
            <EmployeesView
              uid={user.uid}
              currencyCode={profile.currencyCode}
              employees={employees}
              loading={dataLoading}
              openCreateToken={openCreateEmployeeToken}
              onLiquidateEmployee={handleLiquidateEmployee}
              onNotify={notify}
            />
          )}

          {activeSection === 'payroll' && (
            <PayrollView
              uid={user.uid}
              profile={profile}
              employees={employees}
              payrolls={payrolls}
              preselectedEmployeeId={preselectedEmployeeId}
              onClearPreselected={() => setPreselectedEmployeeId(null)}
              onOpenNewEmployee={handleOpenNewEmployee}
              onReceiptCreated={handleOpenReceipt}
              onNotify={notify}
            />
          )}

          {activeSection === 'receipts' && (
            <ReceiptsView
              uid={user.uid}
              profile={profile}
              payrolls={payrolls}
              loading={dataLoading}
              selectedReceiptId={selectedReceiptId}
              onSelectReceipt={setSelectedReceiptId}
              onGoToPayroll={() => setActiveSection('payroll')}
              onNotify={notify}
            />
          )}

          {activeSection === 'reports' && (
            <ReportsAndFilesView
              user={user}
              profile={profile}
              employees={employees}
              payrolls={payrolls}
              onProfileUpdated={setProfile}
              onLoadSampleData={handleLoadSampleData}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Subtle status toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-5 right-5 z-50 max-w-sm bg-[#0F172A] text-white text-xs px-4 py-3 rounded-md flex items-center justify-between gap-3"
        >
          <span className="leading-relaxed">{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Cerrar aviso"
            className="text-white/70 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PayrollWorkspace />
    </ErrorBoundary>
  );
}
