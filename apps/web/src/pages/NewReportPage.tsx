import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft } from 'lucide-react';
import { Controller, useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { createReportRequestSchema, CURRENCIES } from '@ledgerly/shared';
import { FormError } from '@/components/AuthLayout';
import { Field } from '@/components/Field';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiRequestError } from '@/lib/api';
import { useCreateReport } from '@/reports/reportsApi';

type FormInput = z.input<typeof createReportRequestSchema>;
type FormOutput = z.output<typeof createReportRequestSchema>;

export function NewReportPage() {
  const navigate = useNavigate();
  const create = useCreateReport();
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(createReportRequestSchema),
    defaultValues: { title: '', businessPurpose: '', currency: 'USD' },
  });

  async function onSubmit(values: FormOutput) {
    try {
      const report = await create.mutateAsync(values);
      toast.success('Report created. Now add your expenses.');
      void navigate(`/reports/${report.id}`, { replace: true });
    } catch (error) {
      setError('root', {
        message: error instanceof ApiRequestError ? error.message : 'Could not create the report',
      });
    }
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <Link
        to="/"
        className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to dashboard
      </Link>
      <Card>
        <CardHeader>
          <CardTitle>New expense report</CardTitle>
          <CardDescription>
            Group the expenses from one trip or project. You can add line items next.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-4">
            <FormError message={errors.root?.message} />
            <Field
              label="Title"
              placeholder="Chicago client visit, November"
              autoFocus
              error={errors.title?.message}
              {...register('title')}
            />
            <div className="flex flex-col gap-2">
              <Label htmlFor="business-purpose">Business purpose</Label>
              <Textarea
                id="business-purpose"
                rows={3}
                placeholder="Why were these expenses needed?"
                aria-invalid={errors.businessPurpose ? true : undefined}
                {...register('businessPurpose')}
              />
              {errors.businessPurpose && (
                <p role="alert" className="text-xs text-destructive">
                  {errors.businessPurpose.message}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2 sm:w-40">
              <Label htmlFor="currency">Currency</Label>
              <Controller
                control={control}
                name="currency"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="currency" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CURRENCIES.map((currency) => (
                        <SelectItem key={currency} value={currency}>
                          {currency}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" asChild>
                <Link to="/">Cancel</Link>
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Creating...' : 'Create report'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
