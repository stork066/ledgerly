import { useQuery } from '@tanstack/react-query';
import { meResponseSchema } from '@ledgerly/shared';
import { api } from '@/lib/api';

// The signed-in user's profile and roles, as the API sees them (the server is the source of truth).
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: () => api('/api/me', { schema: meResponseSchema }),
    staleTime: 5 * 60_000,
  });
}
