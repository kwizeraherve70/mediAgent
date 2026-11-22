'use client';

import { useEffect, useState } from 'react';

/** Seconds until `iso` (0 once passed), re-rendering every second while counting down. */
export function useSecondsLeft(iso: string | null): number {
  const compute = () =>
    iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)) : 0;
  const [seconds, setSeconds] = useState(compute);

  useEffect(() => {
    if (!iso) return;
    const tick = () =>
      setSeconds(Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [iso]);

  return seconds;
}
