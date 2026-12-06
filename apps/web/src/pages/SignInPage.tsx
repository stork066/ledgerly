import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import type { z } from 'zod';
import { loginRequestSchema } from '@ledgerly/shared';
import { authErrorMessage, signIn } from '@/auth/authApi';
import { AuthLayout, FormError } from '@/components/AuthLayout';
import { Field, PasswordField } from '@/components/Field';
import { Button } from '@/components/ui/button';

type FormInput = z.input<typeof loginRequestSchema>;
type FormOutput = z.output<typeof loginRequestSchema>;

export function SignInPage() {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({ resolver: zodResolver(loginRequestSchema) });

  async function onSubmit(values: FormOutput) {
    try {
      await signIn(values);
    } catch (error) {
      setError('root', { message: authErrorMessage(error) });
    }
  }

  return (
    <AuthLayout
      title="Sign in to Ledgerly"
      description="Expense reports with AI-assisted policy review."
      footer={
        <>
          New to Ledgerly?{' '}
          <Link
            to="/register"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
        <FormError message={errors.root?.message} />
        <Field
          label="Work email"
          type="email"
          autoComplete="username"
          autoFocus
          error={errors.email?.message}
          {...register('email')}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          labelAction={
            <Link
              to="/forgot-password"
              className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Forgot password?
            </Link>
          }
          {...register('password')}
        />
        <Button type="submit" size="lg" disabled={isSubmitting}>
          {isSubmitting ? 'Signing in...' : 'Sign in'}
        </Button>
      </form>
    </AuthLayout>
  );
}
