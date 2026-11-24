import type { PrismaClient } from '@mediagent/db';

import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';
import { createAppointmentsService } from '@/modules/appointments/service';
import { createAuditRepo } from '@/modules/audit/repo';
import { createAuditLogger } from '@/modules/audit/service';
import { createAvailabilityService } from '@/modules/availability/service';
import type { ConversationEvents } from '@/modules/conversations/events';
import { createConversationsService } from '@/modules/conversations/service';
import type { OutboxSignal } from '@/modules/notifications/queue';
import { createPatientsRepo } from '@/modules/patients/repo';
import { createPatientsService } from '@/modules/patients/service';
import { createPublicBookingRepo } from '@/modules/public-booking/repo';
import { createPublicBookingService } from '@/modules/public-booking/service';

import type { AgentServices } from './tools/context';

/**
 * The booking services the agent's tools call — the same ones behind the REST API, so a booking
 * made in chat follows exactly the rules of a booking made in the web form or at reception.
 */
export function createAgentServices(deps: {
  prisma: PrismaClient;
  clock: Clock;
  logger: Logger;
  signalOutbox: OutboxSignal;
  /** Where handoff flags are published for the live inbox (none in scripts and evals). */
  events?: ConversationEvents;
}): AgentServices {
  const { prisma, clock, logger, signalOutbox, events } = deps;
  const audit = createAuditLogger(createAuditRepo(prisma), logger);
  return {
    directory: createPublicBookingService({ repo: createPublicBookingRepo(prisma) }),
    availability: createAvailabilityService({ prisma, clock }),
    appointments: createAppointmentsService({ prisma, audit, clock, signalOutbox }),
    conversations: createConversationsService({ prisma, clock, events }),
    patients: createPatientsService({ repo: createPatientsRepo(prisma), audit }),
    clock,
  };
}
