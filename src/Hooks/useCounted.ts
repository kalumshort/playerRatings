"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { SETTLE_MAX_MS, SETTLE_MS } from "@/lib/live/pulse";

/**
 * Which of the fan's own picks the published totals already include.
 *
 * The totals trail a tap by up to 15 seconds, so each change to `current` is
 * held back here until a summary published late enough to contain it arrives,
 * or until SETTLE_MAX_MS. Paint `current` over the totals as a difference from
 * this and the fan's own tap shows at once and is never counted twice.
 *
 * @param current - The fan's picks now, unsaved ones included.
 * @param publishedAt - The latest summary's stamp; any change means a new one.
 * @returns the counted picks, and a reset for when picks load from the server
 *   (those are already in the totals).
 */
export default function useCounted<V>(
  current: Record<string, V>,
  publishedAt: number,
  same: (a: V | undefined, b: V | undefined) => boolean = Object.is,
) {
  const [counted, setCounted] = useState<Record<string, V>>({});
  const changedAt = useRef<Record<string, number>>({});
  const latest = useRef({ current, same });
  latest.current = { current, same };

  const settle = useCallback((olderThan: number) => {
    const due = Object.keys(changedAt.current).filter(
      (key) => Date.now() - changedAt.current[key] >= olderThan,
    );
    if (due.length === 0) return;
    due.forEach((key) => delete changedAt.current[key]);
    setCounted((prev) => {
      const next = { ...prev };
      due.forEach((key) => {
        const value = latest.current.current[key];
        if (value === undefined) delete next[key];
        else next[key] = value;
      });
      return next;
    });
  }, []);

  useEffect(() => {
    settle(SETTLE_MS);
  }, [publishedAt, settle]);

  useEffect(() => {
    const keys = new Set([...Object.keys(current), ...Object.keys(counted)]);
    keys.forEach((key) => {
      if (latest.current.same(current[key], counted[key])) delete changedAt.current[key];
      else changedAt.current[key] ??= Date.now();
    });
    if (Object.keys(changedAt.current).length === 0) return;
    const timer = setTimeout(() => settle(SETTLE_MAX_MS), SETTLE_MAX_MS + 50);
    return () => clearTimeout(timer);
  }, [current, counted, settle]);

  const reset = useCallback((picks: Record<string, V>) => {
    changedAt.current = {};
    setCounted(picks);
  }, []);

  return { counted, reset };
}
