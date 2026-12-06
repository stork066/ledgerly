import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { PASSWORD_MIN_LENGTH, resetPasswordRequestSchema } from '@ledgerly/shared';
import { authErrorMessage, resetPassword, sendPasswordResetCode } from '@/auth/authApi';
import { AuthLayout, FormError, ResendCodeButton } from '@/components/AuthLayout';
import { CodeField, PasswordField } from '@/components/Field';
import { Button } from '@/components/ui/button';

type FormInput = z.input<typeof resetPasswordRequestSchema>;
type FormOutput = z.output<typeof resetPasswordRequestSchema>;

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const email = (useLocation().state as { email?: string } | null)?.email;
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(resetPasswordRequestSchema),
    defaultValues: { email },
  });

  if (!email) return <Navigate to="/forgot-password" replace />;

  async function onSubmit(values: FormOutput) {
    try {
      await resetPassword(values);
      toast.success('Password updated. Sign in with your new password.');
      await navigate('/sign-in');
    } catch (error) {
      setError('root', { message: authErrorMessage(error) });
    }
  }

  return (
    <AuthLayout
      title="Choose a new password"
      description={
        <>
          If <span className="font-medium text-foreground">{email}</span> has a Ledgerly account, we
          sent it a 6-digit code. It expires in 15 minutes.
        </>
      }
      footer={
        <Link
          to="/sign-in"
          className="font-medium text-foreground underline-offset-4 hover:underline"
        >
          Back to sign in
        </Link>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <FormError message={errors.root?.message} />
        <CodeField autoFocus error={errors.code?.message} {...register('code')} />
        <PasswordField
          label="New password"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters. A short phrase works well.`}
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? 'Updating password...' : 'Update password'}
        </Button>
        <ResendCodeButton onResend={() => sendPasswordResetCode(email)} />
      </form>
    </AuthLayout>
  );
}
