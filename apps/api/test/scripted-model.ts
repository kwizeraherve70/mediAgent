import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { AIMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import type { ChatResult } from '@langchain/core/outputs';
import type { StructuredToolInterface } from '@langchain/core/tools';

/** One model reply: a fixed message, or one computed from what the model was sent. */
export type Step = AIMessage | ((messages: BaseMessage[]) => AIMessage) | Error;

let callCounter = 0;

/** A reply that only calls one tool. */
export const callTool = (name: string, args: Record<string, unknown> = {}) =>
  new AIMessage({
    content: '',
    tool_calls: [{ name, args, id: `call_${++callCounter}`, type: 'tool_call' }],
  });

export const say = (text: string) => new AIMessage(text);

/** The parsed JSON of the latest result of `toolName` in the messages the model was sent. */
export function lastToolResult(messages: BaseMessage[], toolName: string) {
  const found = [...messages]
    .reverse()
    .find((m) => ToolMessage.isInstance(m) && m.name === toolName);
  if (!found) throw new Error(`no ${toolName} result in history`);
  return JSON.parse(String(found.content)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * A chat model that plays back a script, for testing the graph without Groq. Records every
 * call so tests can check what the model was shown (system prompt, history, bound tools).
 */
export class ScriptedChatModel extends BaseChatModel {
  readonly calls: BaseMessage[][] = [];
  boundTools: string[] = [];

  constructor(private readonly steps: Step[] = []) {
    super({});
  }

  push(...steps: Step[]) {
    this.steps.push(...steps);
  }

  _llmType() {
    return 'scripted';
  }

  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.calls.push(messages);
    const step = this.steps.shift();
    if (!step) throw new Error('ScriptedChatModel: script exhausted');
    if (step instanceof Error) throw step;
    const message = typeof step === 'function' ? step(messages) : step;
    return {
      generations: [{ message, text: typeof message.content === 'string' ? message.content : '' }],
    };
  }

  override bindTools(tools: StructuredToolInterface[]) {
    this.boundTools = tools.map((t) => t.name);
    return this as unknown as ReturnType<NonNullable<BaseChatModel['bindTools']>>;
  }
}
