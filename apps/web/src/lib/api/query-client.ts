import { QueryClient } from '@tanstack/react-query';

import { ApiError } from './client';

/** One QueryClient per provider tree (staff dashboard, patient pages). */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Don't retry auth/permission/validation errors — only transient ones.
        retry: (count, error) =>
          count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
    },
  });
}
