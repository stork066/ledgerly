import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  adminUserListSchema,
  adminUserSchema,
  policySchema,
  type UpdatePolicyRequest,
  type UpdateUserRequest,
} from '@ledgerly/shared';
import { api } from '@/lib/api';

export function useAdminUsers() {
  return useQuery({
    queryKey: ['admin', 'users'],
    queryFn: async () => (await api('/api/admin/users', { schema: adminUserListSchema })).users,
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateUserRequest }) =>
      api(`/api/admin/users/${id}`, { method: 'PATCH', body, schema: adminUserSchema }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    },
  });
}

export function usePolicy() {
  return useQuery({
    queryKey: ['admin', 'policy'],
    queryFn: () => api('/api/admin/policy', { schema: policySchema }),
  });
}

export function useSavePolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdatePolicyRequest) =>
      api('/api/admin/policy', { method: 'PUT', body, schema: policySchema }),
    onSuccess: (policy) => queryClient.setQueryData(['admin', 'policy'], policy),
  });
}
