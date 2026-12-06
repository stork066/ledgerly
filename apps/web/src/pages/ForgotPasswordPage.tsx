import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import type { z } from 'zod';
import { emailRequestSchema } from '@ledgerly/shared';
import { authErrorMessage, sendPasswordResetCode } from '@/auth/authApi';
import { AuthLayout, FormError } from '@/components/AuthLayout';
import { Field } from '@/components/Field';
import { Button } from '@/components/ui/button';

type FormInput = z.input<typeof emailRequestSchema>;
type FormOutput = z.output<typeof emailRequestSchema>;

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({ resolver: zodResolver(emailRequestSchema) });

  async function onSubmit({ email }: FormOutput) {
    try {
      await sendPasswordResetCode(email);
      await navigate('/reset-password', { state: { email } });
    } catch (error) {
      setError('root', { message: authErrorMessage(error) });
    }
  }

  return (
    <AuthLayout
      title="Reset your password"
      description="Enter your email and we will send you a code to choose a new password."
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
        <Field
          label="Work email"
          type="email"
          autoComplete="email"
          autoFocus
          error={errors.email?.message}
          {...register('email')}
        />
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? 'Sending code...' : 'Send reset code'}
        </Button>
      </form>
    </AuthLayout>
  );
}
