import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { useSession } from '@/auth/session';
import { AppShell } from '@/components/AppShell';
import { Toaster } from '@/components/ui/sonner';
import { queryClient } from '@/lib/queryClient';
import { AdminPage } from '@/pages/AdminPage';
import { ApprovalsPage } from '@/pages/ApprovalsPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { FinancePage } from '@/pages/FinancePage';
import { ForgotPasswordPage } from '@/pages/ForgotPasswordPage';
import { NewReportPage } from '@/pages/NewReportPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { RegisterPage } from '@/pages/RegisterPage';
import { ReportPage } from '@/pages/ReportPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { SignInPage } from '@/pages/SignInPage';
import { VerifyEmailPage } from '@/pages/VerifyEmailPage';

const SIGNED_OUT_PATHS = [
  '/sign-in',
  '/register',
  '/register/verify',
  '/forgot-password',
  '/reset-password',
];

function SignedOutRoutes() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/register/verify" element={<VerifyEmailPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="*" element={<Navigate to="/sign-in" replace />} />
    </Routes>
  );
}

function SignedInRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="/reports/new" element={<NewReportPage />} />
        <Route path="/reports/:reportId" element={<ReportPage />} />
        <Route path="/approvals" element={<ApprovalsPage />} />
        <Route path="/finance" element={<FinancePage />} />
        <Route path="/admin" element={<AdminPage />} />
        {SIGNED_OUT_PATHS.map((path) => (
          <Route key={path} path={path} element={<Navigate to="/" replace />} />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function App() {
  const session = useSession();

  // Drop cached data on sign-out so the next person on this browser never sees it.
  useEffect(() => {
    if (!session) queryClient.clear();
  }, [session]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>{session ? <SignedInRoutes /> : <SignedOutRoutes />}</BrowserRouter>
      <Toaster position="bottom-right" richColors />
    </QueryClientProvider>
  );
}
