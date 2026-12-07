import { CheckCircle2, FileUp, Loader2, Paperclip, Sparkles, TriangleAlert } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Controller, useForm, useWatch, type FieldErrors, type Resolver } from 'react-hook-form';
import { toast } from 'sonner';
import {
  centsToInput,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  GROUND_MODES,
  lineItemDetailsSchemas,
  lineItemInputSchema,
  MAX_RECEIPT_BYTES,
  MEAL_TYPES,
  parseMoneyToCents,
  RECEIPT_CONTENT_TYPES,
  RENTAL_SIZES,
  TRAVEL_CLASSES,
  type ExpenseCategory,
  type LineItem,
  type LineItemInput,
  type Receipt,
} from '@ledgerly/shared';
import { Field } from '@/components/Field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { cn } from '@/lib/utils';
import { uploadReceipt, useSaveLineItem } from '@/reports/reportsApi';

// Everything is a string (or boolean) while editing; toInput() converts it for the API.
interface FormValues {
  category: ExpenseCategory;
  merchant: string;
  expenseDate: string;
  amount: string;
  tax: string;
  description: string;
  engagementCode: string;
  preApproved: boolean;
  city: string;
  nights: string;
  mealType: string;
  attendees: string;
  clientName: string;
  travelClass: string;
  flightHours: string;
  bookedViaPortal: boolean;
  mode: string;
  rentalSize: string;
  miles: string;
}

type DetailKey = keyof FormValues & string;

const label = (value: string) =>
  value
    .toLowerCase()
    .split('_')
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(' ');

// The user's local calendar date (toISOString alone would give the UTC date).
function localToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function emptyValues(): FormValues {
  return {
    category: 'MEALS',
    merchant: '',
    expenseDate: localToday(),
    amount: '',
    tax: '',
    description: '',
    engagementCode: '',
    preApproved: false,
    city: '',
    nights: '',
    mealType: '',
    attendees: '',
    clientName: '',
    travelClass: '',
    flightHours: '',
    bookedViaPortal: false,
    mode: '',
    rentalSize: '',
    miles: '',
  };
}

function valuesFrom(item: LineItem): FormValues {
  const d = item.details;
  const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
  return {
    ...emptyValues(),
    category: item.category,
    merchant: item.merchant,
    expenseDate: item.expenseDate,
    amount: centsToInput(item.amountCents),
    tax: item.taxCents === null ? '' : centsToInput(item.taxCents),
    description: item.description ?? '',
    engagementCode: text(d.engagementCode),
    preApproved: d.preApproved ?? false,
    city: text(d.city),
    nights: text(d.nights),
    mealType: text(d.mealType),
    attendees: d.attendees?.join(', ') ?? '',
    clientName: text(d.clientName),
    travelClass: text(d.travelClass),
    flightHours: text(d.flightHours),
    bookedViaPortal: d.bookedViaPortal ?? false,
    mode: text(d.mode),
    rentalSize: text(d.rentalSize),
    miles: text(d.miles),
  };
}

const NUMERIC_DETAILS = new Set(['nights', 'flightHours', 'miles']);

// Builds the API request. Only the detail fields that belong to the category are sent.
function toInput(values: FormValues, receiptId: string | null): LineItemInput {
  const details: Record<string, unknown> = {};
  for (const key of Object.keys(lineItemDetailsSchemas[values.category].shape)) {
    const value = values[key as DetailKey];
    if (typeof value === 'boolean') {
      if (value) details[key] = true;
    } else if (key === 'attendees') {
      const names = value
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
      if (names.length) details[key] = names;
    } else if (value.trim()) {
      details[key] = NUMERIC_DETAILS.has(key) ? Number(value) : value.trim();
    }
  }
  const tax = values.tax.trim() ? parseMoneyToCents(values.tax) : null;
  return {
    category: values.category,
    merchant: values.merchant,
    expenseDate: values.expenseDate,
    amountCents: parseMoneyToCents(values.amount) ?? Number.NaN,
    taxCents: tax ?? (values.tax.trim() ? Number.NaN : null),
    description: values.description.trim() || null,
    receiptId,
    details,
  } as LineItemInput;
}

// Maps API schema paths back to form fields.
const FIELD_FOR_PATH: Record<string, DetailKey> = { amountCents: 'amount', taxCents: 'tax' };

// Validation is the same shared schema the API enforces. The receipt is not user input,
// so it is left out here and added on submit.
const resolver: Resolver<FormValues> = (values) => {
  const result = lineItemInputSchema.safeParse(toInput(values, null));
  if (result.success) return { values, errors: {} };

  const errors: FieldErrors<FormValues> = {};
  for (const issue of result.error.issues) {
    const key = String(issue.path.at(-1) ?? 'root');
    const field = FIELD_FOR_PATH[key] ?? (key as DetailKey);
    if (errors[field]) continue;
    const message =
      field === 'amount' && issue.code === 'invalid_type'
        ? 'Enter an amount like 42.50'
        : field === 'tax' && issue.code === 'invalid_type'
          ? 'Enter tax like 3.50, or leave it empty'
          : NUMERIC_DETAILS.has(field) && issue.code === 'invalid_type'
            ? 'Enter a number'
            : issue.message;
    errors[field] = { type: issue.code, message };
  }
  return { values: {}, errors };
};

interface SelectFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly string[];
  labels?: Record<string, string>;
  placeholder?: string;
}

function SelectField({
  label: text,
  value,
  onChange,
  options,
  labels,
  placeholder,
}: SelectFieldProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{text}</Label>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={placeholder ?? 'Select'} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {labels?.[option] ?? label(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type UploadState =
  | { kind: 'idle' }
  | { kind: 'uploading'; fileName: string }
  | { kind: 'done'; receipt: Receipt }
  | { kind: 'error'; message: string };

interface LineItemDialogProps {
  reportId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Present when editing an existing line item.
  item?: LineItem;
}

// The form lives inside DialogContent, which unmounts on close, so every open starts fresh.
export function LineItemDialog({ reportId, open, onOpenChange, item }: LineItemDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{item ? 'Edit expense' : 'Add expense'}</DialogTitle>
          <DialogDescription>
            Upload the receipt first: Ledgerly reads the merchant, date, total and tax for you.
          </DialogDescription>
        </DialogHeader>
        <LineItemForm reportId={reportId} item={item} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function LineItemForm({
  reportId,
  item,
  onDone,
}: {
  reportId: string;
  item?: LineItem;
  onDone: () => void;
}) {
  const [upload, setUpload] = useState<UploadState>({ kind: 'idle' });
  const [autoFilled, setAutoFilled] = useState<Set<DetailKey>>(new Set());
  const fileInput = useRef<HTMLInputElement>(null);
  const save = useSaveLineItem(reportId);
  const receipt = upload.kind === 'done' ? upload.receipt : (item?.receipt ?? null);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: item ? valuesFrom(item) : emptyValues(),
    resolver,
  });

  const category = useWatch({ control, name: 'category' });
  const showsDetail = (key: string) => key in lineItemDetailsSchemas[category].shape;

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!(RECEIPT_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      setUpload({ kind: 'error', message: 'Receipts must be a JPEG, PNG or PDF file.' });
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setUpload({ kind: 'error', message: 'Receipts can be at most 10 MB.' });
      return;
    }

    setUpload({ kind: 'uploading', fileName: file.name });
    try {
      const saved = await uploadReceipt(reportId, file);
      setUpload({ kind: 'done', receipt: saved });

      // Prefill what OCR read. The user reviews every value before saving.
      const filled = new Set<DetailKey>();
      const fill = (field: DetailKey, value: string | null) => {
        if (value === null) return;
        setValue(field, value, { shouldDirty: true });
        filled.add(field);
      };
      if (saved.ocr) {
        fill('merchant', saved.ocr.merchant);
        fill('expenseDate', saved.ocr.date);
        fill('amount', saved.ocr.totalCents === null ? null : centsToInput(saved.ocr.totalCents));
        fill('tax', saved.ocr.taxCents === null ? null : centsToInput(saved.ocr.taxCents));
      }
      setAutoFilled(filled);
    } catch (error) {
      setUpload({
        kind: 'error',
        message: error instanceof Error ? error.message : 'The upload failed. Please try again.',
      });
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function onSubmit(values: FormValues) {
    try {
      await save.mutateAsync({ lineItemId: item?.id, input: toInput(values, receipt?.id ?? null) });
      toast.success(item ? 'Expense updated' : 'Expense added');
      onDone();
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Could not save the expense');
    }
  }

  const highlight = (field: DetailKey) =>
    autoFilled.has(field) ? 'border-violet-400 bg-violet-50/60 dark:bg-violet-950/30' : undefined;
  const ocr = upload.kind === 'done' ? upload.receipt.ocr : null;

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
      {/* Receipt */}
      <div className="flex flex-col gap-2">
        <input
          ref={fileInput}
          type="file"
          accept={RECEIPT_CONTENT_TYPES.join(',')}
          className="sr-only"
          aria-label="Receipt file"
          onChange={(event) => void onFile(event.target.files?.[0])}
        />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={upload.kind === 'uploading'}
          className="flex items-center gap-3 rounded-lg border border-dashed px-4 py-4 text-left text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-70"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
            {upload.kind === 'uploading' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : receipt ? (
              <Paperclip className="size-4" aria-hidden="true" />
            ) : (
              <FileUp className="size-4" aria-hidden="true" />
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium">
              {upload.kind === 'uploading'
                ? `Uploading and reading ${upload.fileName}...`
                : receipt
                  ? receipt.fileName
                  : 'Upload receipt'}
            </span>
            <span className="block text-xs text-muted-foreground">
              {receipt ? 'Click to replace' : 'JPEG, PNG or PDF, up to 10 MB'}
            </span>
          </span>
        </button>
        {upload.kind === 'error' && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertDescription>{upload.message}</AlertDescription>
          </Alert>
        )}
        {upload.kind === 'done' &&
          (ocr && autoFilled.size > 0 ? (
            <p className="flex items-center gap-2 text-xs text-violet-700 dark:text-violet-300">
              <Sparkles className="size-3.5" aria-hidden="true" />
              Auto-filled from the receipt
              {ocr.confidence !== null && ` (${Math.round(ocr.confidence * 100)}% confidence)`}.
              Check the highlighted values.
            </p>
          ) : (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              Receipt attached. We could not read it automatically, so please enter the details.
            </p>
          ))}
      </div>

      {/* Core fields */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Controller
          control={control}
          name="category"
          render={({ field }) => (
            <SelectField
              label="Category"
              value={field.value}
              onChange={field.onChange}
              options={EXPENSE_CATEGORIES}
              labels={EXPENSE_CATEGORY_LABELS}
            />
          )}
        />
        <Field
          label="Date"
          type="date"
          className={highlight('expenseDate')}
          error={errors.expenseDate?.message}
          {...register('expenseDate')}
        />
        <Field
          label="Merchant"
          className={highlight('merchant')}
          error={errors.merchant?.message}
          {...register('merchant')}
        />
        <div className="grid grid-cols-2 gap-4">
          <Field
            label="Amount"
            inputMode="decimal"
            placeholder="0.00"
            className={highlight('amount')}
            error={errors.amount?.message}
            {...register('amount')}
          />
          <Field
            label="Tax"
            inputMode="decimal"
            placeholder="Optional"
            className={highlight('tax')}
            error={errors.tax?.message}
            {...register('tax')}
          />
        </div>
      </div>

      {/* Category-specific fields the policy check uses */}
      <div className="grid gap-4 rounded-lg bg-muted/40 p-4 sm:grid-cols-2">
        <Field
          label="Engagement code"
          placeholder="ENG-1234"
          hint="Client engagement or internal code"
          error={errors.engagementCode?.message}
          {...register('engagementCode')}
        />
        {showsDetail('city') && (
          <Field label="City" error={errors.city?.message} {...register('city')} />
        )}
        {showsDetail('nights') && (
          <Field
            label="Nights"
            inputMode="numeric"
            error={errors.nights?.message}
            {...register('nights')}
          />
        )}
        {showsDetail('mealType') && (
          <Controller
            control={control}
            name="mealType"
            render={({ field }) => (
              <SelectField
                label="Meal"
                value={field.value}
                onChange={field.onChange}
                options={MEAL_TYPES}
              />
            )}
          />
        )}
        {showsDetail('clientName') && (
          <Field
            label="Client name"
            error={errors.clientName?.message}
            {...register('clientName')}
          />
        )}
        {showsDetail('attendees') && (
          <Field
            label="Attendees"
            placeholder="Names, separated by commas"
            error={errors.attendees?.message}
            {...register('attendees')}
          />
        )}
        {showsDetail('travelClass') && (
          <Controller
            control={control}
            name="travelClass"
            render={({ field }) => (
              <SelectField
                label="Travel class"
                value={field.value}
                onChange={field.onChange}
                options={TRAVEL_CLASSES}
              />
            )}
          />
        )}
        {showsDetail('flightHours') && (
          <Field
            label="Flight hours"
            inputMode="decimal"
            error={errors.flightHours?.message}
            {...register('flightHours')}
          />
        )}
        {showsDetail('mode') && (
          <Controller
            control={control}
            name="mode"
            render={({ field }) => (
              <SelectField
                label="Type"
                value={field.value}
                onChange={field.onChange}
                options={GROUND_MODES}
              />
            )}
          />
        )}
        {showsDetail('rentalSize') && (
          <Controller
            control={control}
            name="rentalSize"
            render={({ field }) => (
              <SelectField
                label="Rental car size"
                value={field.value}
                onChange={field.onChange}
                options={RENTAL_SIZES}
              />
            )}
          />
        )}
        {showsDetail('miles') && (
          <Field
            label="Miles (personal car)"
            inputMode="decimal"
            error={errors.miles?.message}
            {...register('miles')}
          />
        )}
        <div className="flex flex-col gap-3 sm:col-span-2">
          <CheckboxField control={control} name="preApproved" label="Pre-approved by my manager" />
          {showsDetail('bookedViaPortal') && (
            <CheckboxField
              control={control}
              name="bookedViaPortal"
              label="Booked through the company travel portal"
            />
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="line-item-description">Description</Label>
        <Textarea
          id="line-item-description"
          rows={2}
          placeholder="What was this for?"
          aria-invalid={errors.description ? true : undefined}
          {...register('description')}
        />
        {errors.description && (
          <p role="alert" className="text-xs text-destructive">
            {errors.description.message}
          </p>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting || upload.kind === 'uploading'}>
          {isSubmitting ? 'Saving...' : item ? 'Save changes' : 'Add expense'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function CheckboxField({
  control,
  name,
  label: text,
}: {
  control: ReturnType<typeof useForm<FormValues>>['control'];
  name: 'preApproved' | 'bookedViaPortal';
  label: string;
}) {
  const id = useId();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className={cn('flex items-center gap-2')}>
          <Checkbox
            id={id}
            checked={field.value}
            onCheckedChange={(checked) => field.onChange(checked === true)}
          />
          <Label htmlFor={id} className="font-normal">
            {text}
          </Label>
        </div>
      )}
    />
  );
}
