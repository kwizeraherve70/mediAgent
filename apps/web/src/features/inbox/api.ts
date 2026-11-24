'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type {
  InboxConversationDetailDto,
  InboxConversationDto,
  InboxMessageDto,
  InboxStreamEvent,
  InboxView,
} from '@mediagent/shared';

import { useHospitalApi } from '@/features/auth/useHospitalApi';
import { api, apiStream } from '@/lib/api/client';

const inboxKey = (hospitalId: string) => ['inbox', hospitalId] as const;

/** One inbox view. Live updates come from `useInboxLive`; the poll is only a safety net. */
export function useInboxList(view: InboxView) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: [...inboxKey(hospitalId), 'list', view],
    queryFn: async () =>
      (await api<{ items: InboxConversationDto[] }>(`${base}/conversations?view=${view}`)).items,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

export function useInboxConversation(id: string | null) {
  const { base, hospitalId } = useHospitalApi();
  return useQuery({
    queryKey: [...inboxKey(hospitalId), 'detail', id],
    queryFn: () => api<InboxConversationDetailDto>(`${base}/conversations/${id}`),
    enabled: id !== null,
  });
}

type Action = 'takeover' | 'handback' | 'close' | 'review';

/** Take over, hand back, close, or mark reviewed. */
export function useInboxAction(id: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (action: Action) =>
      api<InboxConversationDetailDto>(`${base}/conversations/${id}/${action}`, { method: 'POST' }),
    onSuccess: (detail) => {
      qc.setQueryData([...inboxKey(hospitalId), 'detail', id], detail);
      void qc.invalidateQueries({ queryKey: [...inboxKey(hospitalId), 'list'] });
    },
  });
}

/** Links the conversation to the patient reception confirmed (shared number, WhatsApp username). */
export function useLinkPatient(id: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patientId: string) =>
      api<InboxConversationDetailDto>(`${base}/conversations/${id}/patient`, {
        method: 'POST',
        body: { patientId },
      }),
    onSuccess: (detail) => {
      qc.setQueryData([...inboxKey(hospitalId), 'detail', id], detail);
      void qc.invalidateQueries({ queryKey: [...inboxKey(hospitalId), 'list'] });
    },
  });
}

export function useSendStaffMessage(id: string) {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (text: string) =>
      api<InboxMessageDto>(`${base}/conversations/${id}/messages`, {
        method: 'POST',
        body: { text },
      }),
    onSuccess: (message) => appendMessage(qc, hospitalId, id, message),
  });
}

function appendMessage(
  qc: ReturnType<typeof useQueryClient>,
  hospitalId: string,
  conversationId: string,
  message: InboxMessageDto,
) {
  qc.setQueryData<InboxConversationDetailDto>(
    [...inboxKey(hospitalId), 'detail', conversationId],
    (detail) => {
      if (!detail) return detail;
      // A line comes again when its delivery result is known (WhatsApp): replace it.
      const known = detail.messages.some((m) => m.id === message.id);
      return {
        ...detail,
        messages: known
          ? detail.messages.map((m) => (m.id === message.id ? message : m))
          : [...detail.messages, message],
      };
    },
  );
}

export type LiveStatus = 'connecting' | 'live' | 'offline';

/**
 * Keeps the inbox live: one server-sent-events stream per hospital. New lines are appended to an
 * open conversation; list views are refetched (they decide what belongs in them). Reconnects
 * after the server ends the stream, with a growing pause after errors, and refetches on every
 * reconnect so nothing missed in between is lost.
 */
export function useInboxLive(): LiveStatus {
  const { base, hospitalId } = useHospitalApi();
  const qc = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>('connecting');

  useEffect(() => {
    const controller = new AbortController();
    let failures = 0;
    let listTimer: ReturnType<typeof setTimeout> | undefined;
    // Many changes at once (a busy morning) refetch the lists once.
    const refreshLists = () => {
      clearTimeout(listTimer);
      listTimer = setTimeout(
        () => void qc.invalidateQueries({ queryKey: [...inboxKey(hospitalId), 'list'] }),
        300,
      );
    };

    const onEvent = (raw: unknown) => {
      const event = raw as InboxStreamEvent;
      if (event.type === 'ready') {
        failures = 0;
        setStatus('live');
        void qc.invalidateQueries({ queryKey: inboxKey(hospitalId) });
        return;
      }
      if (event.type === 'message') {
        appendMessage(qc, hospitalId, event.conversationId, event.message);
        return;
      }
      qc.setQueryData<InboxConversationDetailDto>(
        [...inboxKey(hospitalId), 'detail', event.conversation.id],
        (detail) => (detail ? { ...detail, conversation: event.conversation } : detail),
      );
      refreshLists();
    };

    void (async () => {
      while (!controller.signal.aborted) {
        try {
          await apiStream(
            `${base}/conversations/events`,
            { method: 'GET', signal: controller.signal },
            onEvent,
          );
        } catch {
          failures += 1;
          setStatus('offline');
        }
        if (controller.signal.aborted) break;
        const pause = failures === 0 ? 500 : Math.min(30_000, 1000 * 2 ** failures);
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    })();

    return () => {
      controller.abort();
      clearTimeout(listTimer);
    };
  }, [base, hospitalId, qc]);

  return status;
}
