'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type {
  CreateDepartmentInput,
  DepartmentDto,
  UpdateDepartmentInput,
} from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api } from '@/lib/api/client';

export function useDepartments(options: { includeInactive?: boolean } = {}) {
  const { base, hospitalId } = useHospitalApi();
  const includeInactive = options.includeInactive ?? false;
  return useQuery({
    queryKey: ['departments', hospitalId, includeInactive],
    queryFn: async () =>
      (
        await api<{ items: DepartmentDto[] }>(
          `${base}/departments${includeInactive ? '?includeInactive=true' : ''}`,
        )
      ).items,
  });
}

function useInvalidateDepartments() {
  const { hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['departments', hospitalId] });
}

export function useCreateDepartment() {
  const { base } = useHospitalApi();
  const invalidate = useInvalidateDepartments();
  return useMutation({
    mutationFn: (body: CreateDepartmentInput) =>
      api<DepartmentDto>(`${base}/departments`, { method: 'POST', body }),
    onSuccess: invalidate,
  });
}

export function useUpdateDepartment() {
  const { base } = useHospitalApi();
  const invalidate = useInvalidateDepartments();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateDepartmentInput }) =>
      api<DepartmentDto>(`${base}/departments/${id}`, { method: 'PATCH', body }),
    onSuccess: invalidate,
  });
}
