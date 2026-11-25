import { tool, type StructuredToolInterface } from '@langchain/core/tools';
import { z } from 'zod';

import type { Locale } from '@mediagent/db';
import type { AppointmentDto } from '@mediagent/shared';

import type { Clock } from '@/lib/clock';
import { AppError } from '@/lib/errors';
import { localToUtc } from '@/lib/time';
import type { AppointmentsService } from '@/modules/appointments/service';
import type { AvailabilityService } from '@/modules/availability/service';
import type { ConversationsService } from '@/modules/conversations/service';
import type { PatientsService } from '@/modules/patients/service';
import type { PublicBookingService } from '@/modules/public-booking/service';
import type { TenantContext } from '@/types/auth';

/** A slot hold the assistant created in this conversation. */
export interface HoldRecord {
  appointmentId: string;
  createdAt: string;
}

/** A cancel or reschedule the assistant proposed and is waiting for the patient to approve. */
export interface PendingChange {
  key: string;
  proposedAt: string;
}

/** One tool run, kept on the assistant's message for the audit view. */
export interface ToolLogEntry {
  name: string;
  args: unknown;
  ok: boolean;
  error?: string;
}

/**
 * Everything a tool may know about who it acts for. Built by the server from the conversation
 * and the signed-in session — never from anything the model writes (Invariant 2).
 * `holds` and `pendingChanges` persist across turns (the graph keeps them in its checkpoint).
 */
export interface AgentSession {
  hospitalId: string;
  conversationId: string;
  timeZone: string;
  locale: Locale;
  /** The verified patient, or null while the visitor has not confirmed their email. */
  patientId: string | null;
  /** How bookings made here are labelled (WEB_CHAT, WHATSAPP, VOICE). */
  bookingChannel: 'WEB_CHAT' | 'WHATSAPP' | 'VOICE';
  /** When the patient's current message arrived. Approvals must come from a later message. */
  turnStartedAt: Date;
  holds: HoldRecord[];
  pendingChanges: PendingChange[];
  toolLog: ToolLogEntry[];
  /** Full records for the chat's cards (never sent to the model). */
  ui: { hold?: AppointmentDto; booked?: AppointmentDto };
  /**
   * Voice: the one patient whose phone matches the caller ID, not confirmed yet (the caller
   * must say their name). Never shown to the model.
   */
  callerCandidateId?: string | null;
  /** Voice: failed name checks so far in this call (persisted across turns). */
  nameAttempts?: number;
  /** Voice: a reception number is set, so a person can take the call now. */
  canTransfer?: boolean;
}

export interface AgentServices {
  directory: PublicBookingService;
  availability: AvailabilityService;
  appointments: AppointmentsService;
  conversations: ConversationsService;
  patients: Pick<PatientsService, 'saveOwnName'>;
  clock: Clock;
}

/** What a tool returns to the model: data, or a stable error code it can explain. */
export type ToolResult = Record<string, unknown> & { ok: boolean };

/** Raised inside a tool to return a specific error code to the model. */
export class ToolRefusal extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

// Validators whose JSON schema stays tiny: Zod's uuid/datetime formats add long regex patterns
// to every tool definition, and the model pays for them on each call (free tier: 8,000 tokens
// a minute). The checks still run on every call.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const idArg = (what: string) =>
  z
    .string()
    .refine((v) => UUID.test(v), `Not a valid ${what}`)
    .describe(what);
/** An exact instant, or a hospital-local `YYYY-MM-DD HH:MM` (models often write the latter). */
export const whenArg = (what: string) =>
  z
    .string()
    .refine(
      (v) =>
        /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(v) ||
        (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v) &&
          !Number.isNaN(Date.parse(v))),
      'Use the startsAt from getAvailableSlots, or YYYY-MM-DD HH:MM in hospital time',
    )
    .describe(what);

/** Turns a `whenArg` value into an ISO instant, reading local times in the hospital's zone. */
export function resolveWhen(value: string, timeZone: string): string {
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})$/.exec(value);
  if (!local) return new Date(value).toISOString();
  return localToUtc(local[1]!, Number(local[2]) * 60 + Number(local[3]), timeZone).toISOString();
}

export const dateArg = (what: string) =>
  z
    .string()
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)), 'Use YYYY-MM-DD')
    .describe(what);

/** A proposed change older than this needs proposing again. */
const PENDING_CHANGE_TTL_MS = 15 * 60_000;

/**
 * The approval rule for changes, enforced in code rather than by the prompt: the first call
 * records the proposal and refuses; only a call in a *later* turn (after the patient answered)
 * goes ahead. Returns normally when approved, throws `PATIENT_APPROVAL_NEEDED` otherwise.
 */
export function requirePatientApproval(
  session: AgentSession,
  now: Date,
  key: string,
  proposal: Record<string, unknown>,
): void {
  session.pendingChanges = session.pendingChanges.filter(
    (p) => now.getTime() - Date.parse(p.proposedAt) < PENDING_CHANGE_TTL_MS,
  );
  const pending = session.pendingChanges.find((p) => p.key === key);
  if (pending && Date.parse(pending.proposedAt) < session.turnStartedAt.getTime()) {
    session.pendingChanges = session.pendingChanges.filter((p) => p !== pending);
    return;
  }
  if (!pending) session.pendingChanges.push({ key, proposedAt: now.toISOString() });
  throw new ToolRefusal(
    'PATIENT_APPROVAL_NEEDED',
    'Nothing has changed yet. Describe this change to the patient and ask them to agree; call this tool again with the same arguments only after they say yes.',
    { proposal },
  );
}

/** What the model is told when it needs a patient it does not know, per channel. */
const WHO_IS_IT: Record<AgentSession['bookingChannel'], string> = {
  WEB_CHAT:
    'The patient must confirm their email address first. Ask them to use the sign-in box in the chat.',
  // On WhatsApp the number is the identity; this only happens for a shared number or a username.
  WHATSAPP:
    'We cannot tell yet which patient is writing from this WhatsApp account. A receptionist has already been told and will confirm who they are in this chat. Tell the patient that; do not ask for an email address or a code.',
  VOICE: 'We do not know yet which patient is calling.',
};

/** Voice: what to do when the caller is not confirmed yet. */
function voiceWhoIsIt(session: AgentSession): string {
  if (session.callerCandidateId && (session.nameAttempts ?? 0) < MAX_NAME_ATTEMPTS) {
    return 'We do not know yet which patient is calling. If the caller already said their full name in this call, call confirmCallerName with it now; otherwise ask for their full name as registered at the hospital, then call confirmCallerName.';
  }
  return 'We cannot confirm who is calling from this number. Do not ask for an email or a code. Offer to connect them with reception (call requestHuman if they agree).';
}

/** Voice: wrong names before the assistant stops asking and reception takes over. */
export const MAX_NAME_ATTEMPTS = 2;

export const patientContext = (session: AgentSession): TenantContext => {
  if (!session.patientId) {
    throw new ToolRefusal(
      'VERIFICATION_REQUIRED',
      session.bookingChannel === 'VOICE'
        ? voiceWhoIsIt(session)
        : WHO_IS_IT[session.bookingChannel],
    );
  }
  return { hospitalId: session.hospitalId, role: 'PATIENT', actorId: session.patientId };
};

/**
 * Wraps a tool body: validates arguments with its Zod schema (LangChain does), turns service and
 * tool errors into `{ ok: false, error }` the model can explain, and logs every call.
 */
export function defineTool<S extends z.ZodObject>(
  session: AgentSession,
  config: { name: string; description: string; schema: S },
  run: (input: z.infer<S>) => Promise<Record<string, unknown>>,
): StructuredToolInterface {
  return tool(
    async (input: z.infer<S>) => {
      let result: ToolResult;
      try {
        result = { ok: true, ...(await run(input)) };
      } catch (error) {
        if (error instanceof ToolRefusal || error instanceof AppError) {
          result = {
            ok: false,
            error: error.code,
            message: error.message,
            ...(error instanceof ToolRefusal && error.details),
          };
        } else {
          throw error; // unexpected: let the graph fail the turn and log it
        }
      }
      session.toolLog.push({
        name: config.name,
        args: input,
        ok: result.ok,
        ...(!result.ok && { error: String(result.error) }),
      });
      return JSON.stringify(result);
    },
    { name: config.name, description: config.description, schema: config.schema },
  );
}

const dateTime = (timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
const weekday = (timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short' });

/**
 * Hospital-local time as `Tue 2026-11-24 09:00`. Always 24-hour digits: the model mistranslates
 * times into Kinyarwanda clock words otherwise (2026-11-23 model comparison).
 */
export function localTime(iso: string | Date, timeZone: string): string {
  const instant = typeof iso === 'string' ? new Date(iso) : iso;
  const parts = Object.fromEntries(
    dateTime(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return `${weekday(timeZone).format(instant)} ${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** The appointment as the model sees it: no contact details, local times. */
export function appointmentForModel(a: AppointmentDto, timeZone: string) {
  return {
    appointmentId: a.id,
    status: a.status,
    doctorId: a.doctorId,
    doctor: a.doctorName,
    department: a.departmentName,
    starts: localTime(a.startsAt, timeZone),
    ends: localTime(a.endsAt, timeZone),
  };
}
