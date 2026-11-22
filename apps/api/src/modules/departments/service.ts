import type {
  CreateDepartmentInput,
  DepartmentDto,
  UpdateDepartmentInput,
} from '@mediagent/shared';
import { createDepartmentSchema, updateDepartmentSchema } from '@mediagent/shared';

import { AppError } from '@/lib/errors';
import type { AuditLogger } from '@/modules/audit/service';
import type { TenantContext } from '@/types/auth';

import type { DepartmentsRepo } from './repo';

type Row = NonNullable<Awaited<ReturnType<DepartmentsRepo['findById']>>>;

const toDto = (d: Row): DepartmentDto => ({
  id: d.id,
  name: d.name,
  description: d.description,
  serviceKeywords: d.serviceKeywords,
  sortOrder: d.sortOrder,
  isActive: d.isActive,
  doctorCount: d._count.doctors,
});

const notFound = () => new AppError('DEPARTMENT_NOT_FOUND', 404, 'Department not found');

export function createDepartmentsService(deps: { repo: DepartmentsRepo; audit: AuditLogger }) {
  const { repo, audit } = deps;
  const record = (ctx: TenantContext, action: string, id: string) =>
    audit.record({
      action,
      actorType: 'USER',
      actorId: ctx.actorId,
      hospitalId: ctx.hospitalId,
      entityType: 'department',
      entityId: id,
    });

  return {
    async list(ctx: TenantContext, options: { includeInactive: boolean }) {
      return (await repo.list(ctx.hospitalId, options.includeInactive)).map(toDto);
    },

    async create(ctx: TenantContext, raw: CreateDepartmentInput): Promise<DepartmentDto> {
      const input = createDepartmentSchema.parse(raw);
      const created = await repo.create(ctx.hospitalId, input);
      await record(ctx, 'department.created', created.id);
      return toDto(created);
    },

    async update(ctx: TenantContext, id: string, raw: UpdateDepartmentInput) {
      const input = updateDepartmentSchema.parse(raw);
      if ((await repo.update(ctx.hospitalId, id, input)) === 0) throw notFound();
      await record(ctx, 'department.updated', id);
      const updated = await repo.findById(ctx.hospitalId, id);
      if (!updated) throw notFound();
      return toDto(updated);
    },
  };
}

export type DepartmentsService = ReturnType<typeof createDepartmentsService>;
