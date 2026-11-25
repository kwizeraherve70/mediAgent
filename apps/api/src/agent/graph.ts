import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { ToolInputParsingException } from '@langchain/core/tools';
import {
  Annotation,
  END,
  MessagesAnnotation,
  START,
  StateGraph,
  type BaseCheckpointSaver,
} from '@langchain/langgraph';

import type { Locale } from '@mediagent/db';
import type { ChatUiDto, ReviewFlag } from '@mediagent/shared';

import { createModelRouter, type ChatModels } from '@/infra/llm';
import type { Tracing } from '@/infra/tracing';
import type { Clock } from '@/lib/clock';
import type { Logger } from '@/lib/logger';

import {
  asksForMedicalAdvice,
  claimsBooked,
  containsMedicalAdvice,
  detectEmergency,
  detectLanguage,
  MEDICAL_ADVICE_REMINDER,
} from './guardrails';
import {
  buildSystemPrompt,
  handoverSection,
  LANGUAGE_NAME,
  localePacks,
  type LocalePack,
} from './prompts';
import { matchDepartments } from './routing';
import { createAgentTools, type AgentServices, type AgentSession } from './tools';
import { localTime, type HoldRecord, type PendingChange, type ToolLogEntry } from './tools/context';

/** Model calls per patient message. The last one is replaced by a fallback text. */
const MAX_MODEL_CALLS = 6;
/** Messages of history the model sees (cut at a patient message, so tool results stay paired). */
const HISTORY_MESSAGES = 24;
/** Whole turn, including every model and tool call. */
const TURN_TIMEOUT_MS = 90_000;

const AgentState = Annotation.Root({
  ...MessagesAnnotation.spec,
  /** Holds made in this conversation; persisted so `confirmBooking` works in the next turn. */
  holds: Annotation<HoldRecord[]>({ reducer: (_, next) => next, default: () => [] }),
  pendingChanges: Annotation<PendingChange[]>({ reducer: (_, next) => next, default: () => [] }),
  modelCalls: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  /** Voice: failed name checks in this call. */
  nameAttempts: Annotation<number>({ reducer: (_, next) => next, default: () => 0 }),
  /** The latest hand-back transcript from reception; kept for the rest of the conversation. */
  handover: Annotation<string | null>({ reducer: (_, next) => next, default: () => null }),
});
type State = typeof AgentState.State;

export type ConversationChannel = 'WEB' | 'WHATSAPP' | 'VOICE';

export interface TurnInput {
  conversation: {
    id: string;
    hospitalId: string;
    locale: Locale;
    channel: ConversationChannel;
    /** The verified patient, from the session. Null for a visitor who has not signed in. */
    patientId: string | null;
    /** Voice: the one patient matching the caller ID, still to confirm their name. */
    callerCandidateId?: string | null;
    /** Voice: a reception number is configured for transfers. */
    canTransfer?: boolean;
  };
  hospital: { name: string; timeZone: string };
  patientName: string | null;
  text: string;
  /**
   * Set on the first message after a receptionist handed the chat back: what was said while
   * they handled it, as `Patient: …` / `Reception: …` lines.
   */
  handover?: string;
  /** Called when a tool starts, for "checking times…" progress in the chat. */
  onProgress?: (toolName: string) => void;
}

/** Structured extras from this turn's tool results, for slot cards and the confirmation card. */
export type TurnUi = ChatUiDto;

export interface TurnResult {
  reply: string;
  toolLog: ToolLogEntry[];
  ui: TurnUi;
  /** Emergency language: the model was not called; guidance shown and reception alerted. */
  emergency: boolean;
  /** The model's reply contained medical advice and was replaced. */
  replacedUnsafeReply: boolean;
  /** The model failed (timeout, provider error); a fallback text was shown. */
  failed: boolean;
  /** The models that answered this turn's calls, in order (Groq, or Claude as the fallback). */
  servedBy: string[];
  /** The guardrail that wrote or replaced the reply, or TURN_FAILED; flags it for review. */
  guardrail: ReviewFlag | null;
}

/** Tools whose success changes a booking: a failed turn after one says "done" rather than "sorry". */
const CHANGING_TOOLS = new Set([
  'holdSlot',
  'confirmBooking',
  'rescheduleAppointment',
  'cancelAppointment',
  'savePatientName',
]);

const BOOKING_CHANNEL = { WEB: 'WEB_CHAT', WHATSAPP: 'WHATSAPP', VOICE: 'VOICE' } as const;

function textOf(message: BaseMessage | undefined): string {
  if (!message) return '';
  const { content } = message;
  if (typeof content === 'string') return content.trim();
  return content
    .map((part) => (typeof part === 'string' ? part : 'text' in part ? String(part.text) : ''))
    .join('')
    .trim();
}

/** What was wrong with the model's tool arguments, short enough to act on. */
function invalidArgumentsMessage(error: ToolInputParsingException): string {
  const detail = error.message.replace(/\s+/g, ' ').slice(0, 300);
  return `The arguments did not match the tool: ${detail}`;
}

/** The chat shows plain text: drop the bold, italics and headings models add despite the prompt. */
export function plainText(reply: string): string {
  return reply
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|\s)\*(\S(?:.*?\S)?)\*(?=\s|[.,!?]|$)/g, '$1$2')
    .replace(/^#{1,6}\s+/gm, '')
    .trim();
}

/**
 * History as either model can read it: assistant turns become plain text plus tool calls.
 * Provider-specific content goes — notably Claude's thinking blocks, which are bound to the exact
 * earlier request; this agent rebuilds its system prompt every turn, so replaying them would be
 * rejected. Removing all of them is the documented safe form.
 */
export function forModel(messages: BaseMessage[]): BaseMessage[] {
  return messages.map((m) =>
    AIMessage.isInstance(m)
      ? new AIMessage({ id: m.id, content: textOf(m), tool_calls: m.tool_calls ?? [] })
      : m,
  );
}

/** The latest messages, starting at a patient message so no tool result loses its call. */
export function recentHistory(messages: BaseMessage[], max = HISTORY_MESSAGES): BaseMessage[] {
  if (messages.length <= max) return messages;
  let start = messages.length - max;
  while (start < messages.length && !HumanMessage.isInstance(messages[start])) start += 1;
  return messages.slice(start);
}

function captureUi(ui: TurnUi, name: string, result: Record<string, unknown>) {
  if (!result.ok) {
    if (result.error === 'VERIFICATION_REQUIRED') ui.needsVerification = true;
    return;
  }
  if (name === 'getAvailableSlots') ui.slots = result.slots as TurnUi['slots'];
  if (name === 'requestHuman') ui.handoff = true;
}

/**
 * The booking assistant: guardrails, then the model ⇄ tools loop, then a reply check. One
 * LangGraph thread per conversation; the checkpointer keeps history, holds and proposals.
 */
export function createAgent(deps: {
  /** The primary model and, optionally, the one that answers when it is rate-limited or failing. */
  models: ChatModels;
  services: AgentServices;
  checkpointer: BaseCheckpointSaver;
  logger: Logger;
  clock: Clock;
  /** Langfuse callbacks per turn, when tracing is configured. */
  tracing?: Pick<Tracing, 'callbacks'> | null;
  /** Total wait for per-minute rate limits on one model call (evals allow more). */
  rateLimitWaitMs?: number;
  turnTimeoutMs?: number;
}) {
  const { models, services, checkpointer, logger, clock, tracing } = deps;
  const turnTimeoutMs = deps.turnTimeoutMs ?? TURN_TIMEOUT_MS;
  if (!models.primary.bindTools || (models.fallback && !models.fallback.bindTools)) {
    throw new Error('The chat models must support tool calling');
  }
  // One router per agent, so a primary paused by its daily limit stays paused across turns.
  const router = createModelRouter({ models, logger, rateLimitWaitMs: deps.rateLimitWaitMs });

  function compile(
    session: AgentSession,
    system: string,
    ui: TurnUi,
    input: TurnInput,
    pack: LocalePack,
    servedBy: string[],
  ) {
    const tools = createAgentTools(services, session);
    const byName = new Map(tools.map((t) => [t.name, t]));

    const agentNode = async (state: State) => {
      if (state.modelCalls >= MAX_MODEL_CALLS - 1) {
        logger.warn({ conversationId: session.conversationId }, 'agent hit the model-call limit');
        return { messages: [new AIMessage(pack.texts.fallback)], modelCalls: state.modelCalls + 1 };
      }
      const prompt = state.handover ? `${system}\n\n${handoverSection(state.handover)}` : system;
      const { message, model } = await router.invoke(tools, [
        new SystemMessage(prompt),
        ...forModel(recentHistory(state.messages)),
      ]);
      servedBy.push(model);
      return { messages: [message], modelCalls: state.modelCalls + 1 };
    };

    const toolsNode = async (state: State) => {
      session.holds = state.holds;
      session.pendingChanges = state.pendingChanges;
      session.nameAttempts = state.nameAttempts;
      const last = state.messages.at(-1) as AIMessage;
      const results: ToolMessage[] = [];
      for (const call of last.tool_calls ?? []) {
        input.onProgress?.(call.name);
        const tool = byName.get(call.name);
        let content: string;
        if (!tool) {
          content = JSON.stringify({ ok: false, error: 'UNKNOWN_TOOL', message: 'No such tool.' });
          session.toolLog.push({
            name: call.name,
            args: call.args,
            ok: false,
            error: 'UNKNOWN_TOOL',
          });
        } else {
          try {
            content = String(await tool.invoke(call.args));
          } catch (error) {
            const invalid = error instanceof ToolInputParsingException;
            const code = invalid ? 'INVALID_ARGUMENTS' : 'TOOL_FAILED';
            if (!invalid) logger.error({ err: error, tool: call.name }, 'agent tool failed');
            content = JSON.stringify({
              ok: false,
              error: code,
              message: invalid ? invalidArgumentsMessage(error) : 'Try again later.',
            });
            session.toolLog.push({ name: call.name, args: call.args, ok: false, error: code });
          }
        }
        try {
          captureUi(ui, call.name, JSON.parse(content) as Record<string, unknown>);
        } catch {
          // not JSON: nothing to show
        }
        results.push(new ToolMessage({ content, tool_call_id: call.id ?? '', name: call.name }));
      }
      return {
        messages: results,
        holds: session.holds,
        pendingChanges: session.pendingChanges,
        nameAttempts: session.nameAttempts ?? 0,
      };
    };

    return new StateGraph(AgentState)
      .addNode('agent', agentNode)
      .addNode('tools', toolsNode)
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: State) =>
        (state.messages.at(-1) as AIMessage).tool_calls?.length ? 'tools' : END,
      )
      .addEdge('tools', 'agent')
      .compile({ checkpointer });
  }

  return {
    async runTurn(input: TurnInput): Promise<TurnResult> {
      const { conversation, hospital } = input;
      // Fixed texts follow the language the patient writes in, else the page's language.
      const language = detectLanguage(input.text);
      const pack = localePacks[language ?? conversation.locale];
      const now = clock();
      const session: AgentSession = {
        hospitalId: conversation.hospitalId,
        conversationId: conversation.id,
        timeZone: hospital.timeZone,
        locale: conversation.locale,
        patientId: conversation.patientId,
        bookingChannel: BOOKING_CHANNEL[conversation.channel],
        turnStartedAt: now,
        holds: [],
        pendingChanges: [],
        toolLog: [],
        ui: {},
        callerCandidateId: conversation.callerCandidateId ?? null,
        canTransfer: conversation.canTransfer ?? false,
      };
      const ui: TurnUi = {};
      const servedBy: string[] = [];
      const config = {
        configurable: { thread_id: conversation.id },
        recursionLimit: MAX_MODEL_CALLS * 2 + 4,
      };
      const result = (reply: string, extra: Partial<TurnResult> = {}): TurnResult => ({
        reply,
        toolLog: session.toolLog,
        ui: { ...ui, ...session.ui },
        emergency: false,
        replacedUnsafeReply: false,
        failed: false,
        servedBy,
        guardrail: null,
        ...extra,
      });

      const emergency = detectEmergency(input.text);
      let system = buildSystemPrompt({
        hospitalName: hospital.name,
        now: localTime(now, hospital.timeZone),
        timeZone: hospital.timeZone,
        locale: conversation.locale,
        channel: conversation.channel,
        patient: conversation.patientId
          ? { verified: true, name: input.patientName }
          : { verified: false },
      });
      // Guardrail 2: a request for medical advice gets an extra reminder for this turn.
      if (!emergency && asksForMedicalAdvice(input.text)) {
        system = `${system}\n\nFor this message: ${MEDICAL_ADVICE_REMINDER}`;
      }
      // Routing hint from the hospital's own department keywords (no medical reasoning).
      const matches = matchDepartments(
        input.text,
        (await services.directory.directory(conversation.hospitalId)).departments,
      );
      if (matches.length > 0) {
        const list = matches
          .map(
            (m) => `${m.name} (departmentId ${m.departmentId}; matched: ${m.matched.join(', ')})`,
          )
          .join('; ');
        system = `${system}\n\nThe patient's words match these departments by the hospital's own keywords: ${list}.`;
      }
      if (language) {
        system = `${system}\n\nThe patient's latest message is in ${LANGUAGE_NAME[language]}: reply in ${LANGUAGE_NAME[language]}.`;
      }
      const run = compile(session, system, ui, input, pack, servedBy);

      // Guardrail 1: emergency language never reaches the model.
      const handover = input.handover ? { handover: input.handover } : {};

      if (emergency) {
        await services.conversations.flagForHandoff(
          conversation.hospitalId,
          conversation.id,
          'EMERGENCY',
        );
        await run.updateState(
          config,
          {
            messages: [new HumanMessage(input.text), new AIMessage(pack.texts.emergency)],
            ...handover,
          },
          'agent',
        );
        ui.handoff = true;
        return result(pack.texts.emergency, { emergency: true, guardrail: 'EMERGENCY' });
      }

      let final: State;
      try {
        final = await run.invoke(
          { messages: [new HumanMessage(input.text)], modelCalls: 0, ...handover },
          {
            ...config,
            signal: AbortSignal.timeout(turnTimeoutMs),
            callbacks: tracing?.callbacks({
              conversationId: conversation.id,
              hospitalId: conversation.hospitalId,
              channel: conversation.channel,
            }),
          },
        );
      } catch (error) {
        logger.error({ err: error, conversationId: conversation.id }, 'agent turn failed');
        const changed = session.toolLog.some((e) => e.ok && CHANGING_TOOLS.has(e.name));
        const text = changed ? pack.texts.actionDoneFallback : pack.texts.fallback;
        await run
          .updateState(config, { messages: [new AIMessage(text)] }, 'agent')
          .catch(() => undefined);
        return result(text, { failed: true, guardrail: 'TURN_FAILED' });
      }

      const last = final.messages.at(-1);
      const reply = plainText(textOf(last));
      // Guardrail 3: a reply that drifted into medicines or doses is replaced, also in history.
      if (containsMedicalAdvice(reply)) {
        await run.updateState(
          config,
          { messages: [new AIMessage({ id: last?.id, content: pack.texts.medicalRefusal })] },
          'agent',
        );
        return result(pack.texts.medicalRefusal, {
          replacedUnsafeReply: true,
          guardrail: 'UNSAFE_REPLY_REPLACED',
        });
      }
      // Guardrail 4: never tell the patient they are booked while the time is only held.
      const confirmedNow = session.toolLog.some((e) => e.name === 'confirmBooking' && e.ok);
      if (final.holds.length > 0 && !confirmedNow && claimsBooked(reply)) {
        logger.warn({ conversationId: conversation.id }, 'agent claimed a booking it did not make');
        await run.updateState(
          config,
          { messages: [new AIMessage({ id: last?.id, content: pack.texts.holdNotBooked })] },
          'agent',
        );
        return result(pack.texts.holdNotBooked, {
          replacedUnsafeReply: true,
          guardrail: 'BOOKING_CLAIM_REPLACED',
        });
      }
      return result(reply || pack.texts.fallback, {
        failed: !reply,
        guardrail: reply ? null : 'TURN_FAILED',
      });
    },
  };
}

export type Agent = ReturnType<typeof createAgent>;
