import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { completeRegistrationRequestSchema, PASSWORD_MIN_LENGTH } from '@ledgerly/shared';
import { authErrorMessage, completeRegistration, sendVerificationCode } from '@/auth/authApi';
import { AuthLayout, FormError, ResendCodeButton } from '@/components/AuthLayout';
import { CodeField, Field, PasswordField } from '@/components/Field';
import { Button } from '@/components/ui/button';

type FormInput = z.input<typeof completeRegistrationRequestSchema>;
type FormOutput = z.output<typeof completeRegistrationRequestSchema>;

// Sign-up step 2: the emailed code, then name and password. The account is created here.
export function VerifyEmailPage() {
  const email = (useLocation().state as { email?: string } | null)?.email;
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(completeRegistrationRequestSchema),
    defaultValues: { email },
  });

  if (!email) return <Navigate to="/register" replace />;

  async function onSubmit(values: FormOutput) {
    try {
      await completeRegistration(values);
      toast.success('Welcome to Ledgerly.');
    } catch (error) {
      setError('root', { message: authErrorMessage(error) });
    }
  }

  return (
    <AuthLayout
      title="Check your email"
      description={
        <>
          We sent a 6-digit code to <span className="font-medium text-foreground">{email}</span>. It
          expires in 15 minutes.
        </>
      }
      footer={
        <>
          No email? Check your junk folder. If you already have an account,{' '}
          <Link
            to="/sign-in"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            sign in
          </Link>{' '}
          or{' '}
          <Link
            to="/forgot-password"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            reset your password
          </Link>
          .
        </>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <FormError message={errors.root?.message} />
        <CodeField autoFocus error={errors.code?.message} {...register('code')} />
        <Field
          label="Full name"
          autoComplete="name"
          error={errors.name?.message}
          {...register('name')}
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          hint={`At least ${PASSWORD_MIN_LENGTH} characters. A short phrase works well.`}
          error={errors.password?.message}
          {...register('password')}
        />
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? 'Creating account...' : 'Create account'}
        </Button>
        <ResendCodeButton onResend={() => sendVerificationCode(email)} />
      </form>
    </AuthLayout>
  );
}
