'use client';

import { useLocale } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  VISITOR_TOKEN_HEADER,
  type ChatConversationDto,
  type ChatHistoryResponse,
  type ChatLiveEvent,
  type ChatMessageDto,
  type ChatStreamEvent,
  type ChatUiDto,
  type StartChatResponse,
} from '@mediagent/shared';

import { api, ApiError, apiStream } from '@/lib/api/client';

interface Stored {
  conversationId: string;
  visitorToken: string;
}

/** The conversation survives a reload in this tab, never longer (sessionStorage). */
const storageKey = (slug: string) => `mediagent.chat.${slug}`;

function readStored(slug: string): Stored | null {
  try {
    const raw = sessionStorage.getItem(storageKey(slug));
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

/** `paused`: the hospital's subscription lapsed (Phase 12); patients are asked to call. */
export type ChatStatus = 'starting' | 'ready' | 'sending' | 'unavailable' | 'paused' | 'failed';

export interface ChatState {
  status: ChatStatus;
  conversation: ChatConversationDto | null;
  messages: ChatMessageDto[];
  /** The patient's message while the server has not accepted it yet. */
  pending: string | null;
  /** The tool the assistant is running, for "Checking free times…". */
  progress: string | null;
  /** Cards and prompts from the latest reply. */
  ui: ChatUiDto;
  /** Messages that are emergency guidance (shown as an alert). */
  emergencyIds: string[];
  error: unknown;
}

/** Adds messages not shown yet, in time order (the live stream and the reply can both carry one). */
function merge(current: ChatMessageDto[], incoming: ChatMessageDto[]): ChatMessageDto[] {
  const known = new Set(current.map((m) => m.id));
  const fresh = incoming.filter((m) => !known.has(m.id));
  if (fresh.length === 0) return current;
  return [...current, ...fresh].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const initial: ChatState = {
  status: 'starting',
  conversation: null,
  messages: [],
  pending: null,
  progress: null,
  ui: {},
  emergencyIds: [],
  error: null,
};

/** One web chat with the hospital's assistant: start or resume, send, follow the stream. */
export function useChat(slug: string) {
  const locale = useLocale();
  const [state, setState] = useState<ChatState>(initial);
  const stored = useRef<Stored | null>(null);
  const base = `/public/hospitals/${slug}/chat/conversations`;
  const conversationId = state.conversation?.id ?? null;
  const open = state.conversation !== null && state.conversation.state !== 'CLOSED';

  const startNew = useCallback(async () => {
    setState({ ...initial });
    try {
      const started = await api<StartChatResponse>(base, { method: 'POST', body: { locale } });
      stored.current = {
        conversationId: started.conversation.id,
        visitorToken: started.visitorToken,
      };
      sessionStorage.setItem(storageKey(slug), JSON.stringify(stored.current));
      setState({ ...initial, status: 'ready', conversation: started.conversation });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : null;
      const status =
        code === 'AGENT_UNAVAILABLE'
          ? 'unavailable'
          : code === 'ASSISTANT_PAUSED'
            ? 'paused'
            : 'failed';
      setState({ ...initial, status, error });
    }
  }, [base, locale, slug]);

  useEffect(() => {
    let cancelled = false;
    const saved = readStored(slug);
    if (!saved) {
      void startNew();
      return;
    }
    stored.current = saved;
    api<ChatHistoryResponse>(`${base}/${saved.conversationId}/messages`, {
      auth: false,
      headers: { [VISITOR_TOKEN_HEADER]: saved.visitorToken },
    })
      .then((history) => {
        if (cancelled) return;
        setState({
          ...initial,
          status: history.conversation.state === 'CLOSED' ? 'failed' : 'ready',
          conversation: history.conversation,
          messages: history.messages,
        });
      })
      .catch(() => {
        if (!cancelled) void startNew(); // expired or unknown: start afresh
      });
    return () => {
      cancelled = true;
    };
  }, [base, slug, startNew]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const current = stored.current;
      const trimmed = text.trim();
      if (!current || !trimmed) return false;
      setState((s) => ({ ...s, status: 'sending', pending: trimmed, progress: null, error: null }));

      const onEvent = (raw: unknown) => {
        const event = raw as ChatStreamEvent;
        setState((s) => {
          switch (event.type) {
            case 'accepted':
              return { ...s, pending: null, messages: merge(s.messages, [event.message]) };
            case 'progress':
              return { ...s, progress: event.tool };
            case 'reply':
              return {
                ...s,
                progress: null,
                conversation: event.conversation,
                messages: merge(s.messages, [event.message]),
                ui: event.ui,
                emergencyIds: event.emergency
                  ? [...s.emergencyIds, event.message.id]
                  : s.emergencyIds,
              };
            case 'waiting':
              return { ...s, progress: null, conversation: event.conversation, ui: {} };
            case 'error':
              return { ...s, progress: null, error: new ApiError(500, event.code, event.message) };
            case 'done':
              return { ...s, status: 'ready', pending: null, progress: null };
            default:
              return s;
          }
        });
      };

      try {
        await apiStream(
          `${base}/${current.conversationId}/messages`,
          { body: { text: trimmed }, headers: { [VISITOR_TOKEN_HEADER]: current.visitorToken } },
          onEvent,
        );
        setState((s) => ({ ...s, status: 'ready', pending: null, progress: null }));
        return true;
      } catch (error) {
        setState((s) => ({ ...s, status: 'ready', pending: null, progress: null, error }));
        return false;
      }
    },
    [base],
  );

  // Live: a receptionist's lines and state changes arrive without the patient writing. The
  // stream ends now and then; on every (re)connect the history is read again to fill any gap.
  useEffect(() => {
    const current = stored.current;
    if (!open || !conversationId || current?.conversationId !== conversationId) return;
    const controller = new AbortController();
    const headers = { [VISITOR_TOKEN_HEADER]: current.visitorToken };
    let failures = 0;

    const catchUp = () =>
      api<ChatHistoryResponse>(`${base}/${conversationId}/messages`, { auth: false, headers })
        .then((history) =>
          setState((s) => ({
            ...s,
            conversation: history.conversation,
            messages: merge(s.messages, history.messages),
          })),
        )
        .catch(() => undefined);

    const onEvent = (raw: unknown) => {
      const event = raw as ChatLiveEvent;
      if (event.type === 'ready') {
        failures = 0;
        void catchUp();
      } else if (event.type === 'message') {
        setState((s) => ({ ...s, messages: merge(s.messages, [event.message]) }));
      } else {
        setState((s) => ({ ...s, conversation: event.conversation }));
      }
    };

    void (async () => {
      while (!controller.signal.aborted) {
        try {
          await apiStream(
            `${base}/${conversationId}/events`,
            { method: 'GET', headers, signal: controller.signal },
            onEvent,
          );
        } catch (error) {
          // A conversation that no longer exists (or was closed and pruned): stop listening.
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return;
          failures += 1;
        }
        if (controller.signal.aborted) return;
        const pause = failures === 0 ? 500 : Math.min(30_000, 1000 * 2 ** failures);
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    })();
    return () => controller.abort();
  }, [base, conversationId, open]);

  return { state, send, startNew };
}
