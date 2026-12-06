import { z } from 'zod';
import { roleSchema } from './roles.ts';

export const meResponseSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  department: z.string().nullable(),
  roles: z.array(roleSchema),
  manager: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;
