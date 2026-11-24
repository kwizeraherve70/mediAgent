import { z } from 'zod';

import { availabilityQuerySchema } from '@mediagent/shared';

import { addDays } from '@/lib/time';

import {
  dateArg,
  defineTool,
  idArg,
  localTime,
  ToolRefusal,
  type AgentServices,
  type AgentSession,
} from './context';

/** Enough to choose from without flooding the model's context. */
const MAX_SLOTS = 8;

/** Free times for a department or one doctor, as hospital-local 24-hour times. */
export const getAvailableSlots = (services: AgentServices, session: AgentSession) =>
  defineTool(
    session,
    {
      name: 'getAvailableSlots',
      description:
        "Free times for one department or one doctor (give exactly one), from a date to an optional end date at most 7 days later, optionally only from a time of day (fromTime, HH:MM). Offer only these times; pass a slot's exact doctorId and startsAt to holdSlot.",
      schema: z.object({
        departmentId: idArg('departmentId').optional(),
        doctorId: idArg('doctorId').optional(),
        from: dateArg('first day, YYYY-MM-DD'),
        to: dateArg('last day, YYYY-MM-DD').optional(),
        fromTime: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, 24-hour')
          .optional()
          .describe('only times at or after this time of day, HH:MM'),
      }),
    },
    async ({ departmentId, doctorId, from, to, fromTime }) => {
      if (!departmentId === !doctorId) {
        throw new ToolRefusal('INVALID_ARGUMENTS', 'Give exactly one of departmentId or doctorId.');
      }
      const range = availabilityQuerySchema.safeParse({ from, to: to ?? from });
      if (!range.success || (to && to > addDays(from, 6))) {
        throw new ToolRefusal('INVALID_DATES', 'Use a range of at most 7 days, from before to.');
      }
      const { doctors } = await services.directory.directory(session.hospitalId);
      const names = new Map(doctors.map((d) => [d.id, d.fullName]));

      let slots: { doctorId: string; startsAt: string }[];
      if (doctorId) {
        await services.directory.assertListedDoctor(session.hospitalId, doctorId);
        slots = (await services.availability.forDoctor(session.hospitalId, doctorId, range.data))
          .slots;
      } else {
        slots = (
          await services.availability.forDepartment(session.hospitalId, departmentId!, range.data)
        ).slots.filter((s) => names.has(s.doctorId));
      }
      const local = (iso: string) => localTime(iso, session.timeZone);
      if (fromTime) slots = slots.filter((s) => local(s.startsAt).slice(-5) >= fromTime);
      return {
        timeZone: session.timeZone,
        totalFree: slots.length,
        ...(slots.length > MAX_SLOTS && {
          more: `Only the first ${MAX_SLOTS} are listed. For later times, call again with fromTime or another day.`,
        }),
        slots: slots.slice(0, MAX_SLOTS).map((s) => ({
          doctorId: s.doctorId,
          doctor: names.get(s.doctorId) ?? null,
          startsAt: s.startsAt,
          local: local(s.startsAt),
        })),
      };
    },
  );
