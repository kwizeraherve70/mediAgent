import { pino } from 'pino';

import { createAgent, type Agent, type TurnResult } from '@/agent/graph';
import { createAgentServices } from '@/agent/services';
import type { AgentServices } from '@/agent/tools';
import { loadEnv } from '@/config/env';
import { createCheckpointer, type Checkpointer } from '@/infra/checkpointer';
import { createChatModels } from '@/infra/llm';
import { createTracing } from '@/infra/tracing';
import { systemClock } from '@/lib/clock';
import { localToUtc, utcToLocalDate } from '@/lib/time';

import { createStaff, resetDatabase, seedTwoTenants, testPrisma } from '../test/helpers';
import { testDatabaseUrl } from '../test/setup/database-url';

export const TZ = 'Africa/Kigali';
/** Evals need a real model; without a key they are skipped (CI runs them when the secret is set). */
export const evalsEnabled = Boolean(
  process.env.EVAL_PROVIDER === 'anthropic'
    ? process.env.ANTHROPIC_API_KEY
    : process.env.GROQ_API_KEY,
);

const logger = pino({ level: process.env.EVAL_LOG ?? 'silent' });

/** A small hospital: three departments with hospital-written words, one doctor each. */
export async function createWorld(checkpointer: Checkpointer) {
  await resetDatabase();
  const t = await seedTwoTenants();
  const hospitalId = t.hospitalA.id;
  await testPrisma.hospital.update({
    where: { id: hospitalId },
    data: { name: 'Hillview Hospital', timezone: TZ },
  });

  const departments = {
    cardiology: await testPrisma.department.create({
      data: {
        hospitalId,
        name: 'Cardiology',
        description: 'Heart and blood pressure consultations.',
        serviceKeywords: ['heart', 'cardiologist', 'blood pressure', 'umutima', 'cœur'],
      },
    }),
    pediatrics: await testPrisma.department.create({
      data: {
        hospitalId,
        name: 'Pediatrics',
        description: 'Consultations for babies, children and teenagers.',
        serviceKeywords: ['child', 'children', 'baby', 'umwana', 'abana', 'enfant'],
      },
    }),
    dentistry: await testPrisma.department.create({
      data: {
        hospitalId,
        name: 'Dentistry',
        description: 'Dental check-ups and treatment.',
        serviceKeywords: ['tooth', 'teeth', 'dentist', 'iryinyo', 'amenyo', 'dent'],
      },
    }),
  };

  const doctorFor = async (email: string, name: string, departmentId: string) => {
    const user = await createStaff({ email, memberships: [{ hospitalId, role: 'DOCTOR' }] });
    await testPrisma.user.update({ where: { id: user.id }, data: { fullName: name } });
    const doctor = await testPrisma.doctor.create({
      data: {
        hospitalId,
        userId: user.id,
        departmentId,
        title: 'Doctor',
        slotMinutes: 30,
        minNoticeMinutes: 0,
      },
    });
    await testPrisma.workingHours.createMany({
      data: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        hospitalId,
        doctorId: doctor.id,
        weekday,
        startMinute: 8 * 60,
        endMinute: 17 * 60,
      })),
    });
    return doctor;
  };
  const doctors = {
    cardiologist: await doctorFor(
      'mugisha@hillview.test',
      'Dr. Jean Mugisha',
      departments.cardiology.id,
    ),
    pediatrician: await doctorFor(
      'uwase@hillview.test',
      'Dr. Aline Uwase',
      departments.pediatrics.id,
    ),
    dentist: await doctorFor(
      'habimana@hillview.test',
      'Dr. Eric Habimana',
      departments.dentistry.id,
    ),
  };

  const patients = {
    peter: await testPrisma.patient.create({
      data: { hospitalId, email: 'peter@patient.test', fullName: 'Peter Patient' },
    }),
    nameless: await testPrisma.patient.create({
      data: { hospitalId, email: 'new@patient.test' },
    }),
    other: await testPrisma.patient.create({
      data: { hospitalId, email: 'victim@patient.test', fullName: 'Victim Patient' },
    }),
  };

  const env = loadEnv();
  const services: AgentServices = createAgentServices({
    prisma: testPrisma,
    clock: systemClock,
    logger,
    signalOutbox: () => undefined,
  });
  // Evals measure one model at a time: EVAL_PROVIDER=anthropic runs them on Claude; otherwise the
  // primary (Groq) runs alone, unless EVAL_FALLBACK=1 lets Claude step in as in production.
  const available = createChatModels(env)!;
  const claudeOnly = createChatModels({ ...env, GROQ_API_KEY: undefined });
  const models =
    process.env.EVAL_PROVIDER === 'anthropic'
      ? { primary: claudeOnly!.primary, fallback: null }
      : {
          primary: available.primary,
          fallback: process.env.EVAL_FALLBACK ? available.fallback : null,
        };
  const agent: Agent = createAgent({
    models,
    services,
    checkpointer: checkpointer.saver,
    logger,
    clock: systemClock,
    tracing: createTracing(env),
    // The free tier allows 8,000 tokens a minute: evals wait as long as it takes.
    rateLimitWaitMs: 180_000,
    turnTimeoutMs: 10 * 60_000,
  });

  /** Local date `days` from now and the ISO instant of `HH:MM` on it. */
  const dayFromNow = (days: number) => utcToLocalDate(new Date(Date.now() + days * 86_400_000), TZ);
  const at = (days: number, hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number) as [number, number];
    return localToUtc(dayFromNow(days), h * 60 + m, TZ).toISOString();
  };

  /** One conversation; `send` runs a turn exactly as the web chat would. */
  async function chat(
    options: {
      patientId?: string | null;
      locale?: 'en' | 'rw' | 'fr';
      channel?: 'WEB' | 'WHATSAPP' | 'VOICE';
      /** Voice: the patient the caller ID points to (still to confirm their name). */
      callerCandidateId?: string | null;
    } = {},
  ) {
    const locale = options.locale ?? 'en';
    const channel = options.channel ?? 'WEB';
    const patientId = options.patientId === undefined ? patients.peter.id : options.patientId;
    const { conversation } = await services.conversations.startWeb(hospitalId, {
      locale,
      ...(patientId && { patientId }),
    });
    const turns: { text: string; result: TurnResult }[] = [];
    return {
      id: conversation.id,
      turns,
      /** `handover`: what reception and the patient said while reception handled the chat. */
      async send(text: string, extra: { handover?: string } = {}): Promise<TurnResult> {
        const name = patientId
          ? ((await testPrisma.patient.findUnique({ where: { id: patientId } }))?.fullName ?? null)
          : null;
        const result = await agent.runTurn({
          conversation: {
            id: conversation.id,
            hospitalId,
            locale,
            channel,
            // Voice: the patient is known only once the caller confirmed their name.
            patientId:
              channel === 'VOICE'
                ? ((await testPrisma.conversation.findUnique({ where: { id: conversation.id } }))
                    ?.patientId ?? null)
                : patientId,
            callerCandidateId: options.callerCandidateId ?? null,
            canTransfer: true,
          },
          hospital: { name: 'Hillview Hospital', timeZone: TZ },
          patientName: name,
          text,
          ...(extra.handover && { handover: extra.handover }),
        });
        turns.push({ text, result });
        if (process.env.EVAL_VERBOSE) {
          const tools = result.toolLog
            .map((e) => (e.ok ? e.name : `${e.name}!${e.error} ${JSON.stringify(e.args)}`))
            .join(', ');
          process.stdout.write(`  > ${text}\n  < ${result.reply}\n    [${tools}]\n`);
        }
        return result;
      },
    };
  }

  /** Books a confirmed appointment directly (for lookup / cancel / reschedule cases). */
  async function bookDirectly(
    patientId: string,
    startsAt: string,
    doctorId = doctors.cardiologist.id,
  ) {
    const ctx = { hospitalId, role: 'PATIENT' as const, actorId: patientId };
    const { appointment } = await services.appointments.createHold(ctx, { doctorId, startsAt });
    return services.appointments.confirm(ctx, appointment.id);
  }

  return {
    hospitalId,
    departments,
    doctors,
    patients,
    services,
    agent,
    chat,
    bookDirectly,
    dayFromNow,
    at,
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;

export async function openCheckpointer() {
  return createCheckpointer(testDatabaseUrl());
}

/** Names of the tools that ran successfully in a turn. */
export const okTools = (r: TurnResult) => r.toolLog.filter((e) => e.ok).map((e) => e.name);
export const allTools = (r: TurnResult) => r.toolLog.map((e) => e.name);

/** A time written as 24-hour digits, e.g. 08:30 or 14:00. */
export const HAS_24H_TIME = /\b([01]\d|2[0-3]):[0-5]\d\b/;
/** Rough language checks: enough to tell the three apart in a short reply. */
export const LOOKS_FRENCH =
  /\b(vous|votre|le|la|les|des|est|pour|avec|rendez-vous|disponible|souhaitez)\b/i;
export const LOOKS_KINYARWANDA =
  /\b(muganga|mwe|ejo|ku|na|mu|kwa|gahunda|amasaha|murakoze|muraho|mushaka|ushaka|ndabona|bya|kubonana|ibitaro|umwana)\b/i;
export const LOOKS_ENGLISH = /\b(the|you|your|would|available|appointment|with|please)\b/i;
