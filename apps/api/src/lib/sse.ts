import type { Response } from 'express';

/** Keeps proxies from closing a quiet stream. */
const HEARTBEAT_MS = 15_000;

export interface EventStream<E extends { type: string }> {
  send(event: E): void;
  /** Ends the response (idempotent). */
  close(): void;
  /** True once the response ended or the client went away. */
  readonly closed: boolean;
}

/**
 * Server-sent events over an Express response: one `event:` line with the type and the JSON in
 * `data:`. `onClose` runs once, whether the server or the client ends the stream.
 */
export function openEventStream<E extends { type: string }>(
  res: Response,
  options: { onClose?: () => void } = {},
): EventStream<E> {
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  let closed = false;
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, HEARTBEAT_MS);
  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    options.onClose?.();
  };
  res.on('close', finish);

  return {
    send(event) {
      if (!res.writableEnded) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    },
    close() {
      finish();
      if (!res.writableEnded) res.end();
    },
    get closed() {
      return closed;
    },
  };
}
