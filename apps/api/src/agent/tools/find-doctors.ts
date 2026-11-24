import { z } from 'zod';

import { defineTool, idArg, type AgentServices, type AgentSession } from './context';

/** Bookable doctors, optionally in one department. */
export const findDoctors = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'findDoctors',
      description:
        'List the doctors patients can book, optionally only those in one department (departmentId from findDepartments).',
      schema: z.object({ departmentId: idArg('departmentId').optional() }),
    },
    async ({ departmentId }) => {
      const { doctors, departments } = await services.directory.directory(session.hospitalId);
      const departmentName = new Map(departments.map((d) => [d.id, d.name]));
      return {
        doctors: doctors
          .filter((d) => !departmentId || d.departmentId === departmentId)
          .map((d) => ({
            doctorId: d.id,
            name: d.fullName,
            title: d.title,
            department: d.departmentId ? (departmentName.get(d.departmentId) ?? null) : null,
            requiresApproval: d.requiresApproval,
          })),
      };
    },
  );
