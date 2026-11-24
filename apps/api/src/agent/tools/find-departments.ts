import { z } from 'zod';

import { defineTool, type AgentServices, type AgentSession } from './context';

/**
 * The hospital's departments with the descriptions and keywords the hospital wrote. Routing uses
 * only these words, never medical reasoning (Invariant 5).
 */
export const findDepartments = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'findDepartments',
      description:
        "List this hospital's departments with the hospital's own description and keywords for each. Use it to pick the department whose words match what the patient asked for. Never guess a department from symptoms.",
      schema: z.object({}),
    },
    async () => {
      const { departments } = await services.directory.directory(session.hospitalId);
      return {
        departments: departments.map((d) => ({
          departmentId: d.id,
          name: d.name,
          description: d.description,
          keywords: d.serviceKeywords,
        })),
      };
    },
  );
