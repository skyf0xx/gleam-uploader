// useProcess: one process read, in three tiers of truth.
//   confirmed   the read on confirmed state (about 20 min behind)
//   optimistic  the same read with every pending message applied by the node
//   pending     messages sent and not yet scheduled (this browser's, plus GraphQL's hint)
// Until the island has mounted it returns the build-time snapshot, so the
// first render matches the prerendered HTML (anything else is React error #418).
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useMounted as useMountedBase } from "./mounted.js";
import { createClient } from "./aolua.js";
import { MODULE, NODE, PID } from "./site.js";
import { persist, POLL, queryClient } from "./query.js";

export const ao = PID ? createClient({ pid: PID, module: MODULE, node: NODE, storage: globalThis.localStorage }) : null;

// Also starts the persisted query cache once the page is live.
export function useMounted() {
  useEffect(() => persist(), []);
  return useMountedBase();
}

export function usePending(enabled = true) {
  return useQuery({ queryKey: ["pending"], queryFn: () => ao.pending(), enabled: enabled && !!ao, ...POLL.pending }, queryClient);
}

// parse: a Valibot-backed parser (schema.js); it throws on data that doesn't fit.
export function useProcess(action, params = {}, { snapshot = null, parse = (x) => x, enabled = true } = {}) {
  const mounted = useMounted();
  const on = mounted && enabled && !!ao;
  const confirmed = useQuery(
    { queryKey: ["read", action, params], queryFn: async ({ signal }) => parse(await ao.read(action, params, { signal })), enabled: on, ...POLL.confirmed },
    queryClient,
  );
  const pending = usePending(on);
  const list = pending.data ?? [];
  const optimistic = useQuery(
    {
      queryKey: ["optimistic", action, params, list.map((m) => m.id)],
      queryFn: async ({ signal }) => parse(await ao.read(action, params, { pending: list, signal })),
      enabled: on && list.length > 0,
      placeholderData: (prev) => prev,
      ...POLL.optimistic,
    },
    queryClient,
  );
  // A message leaving pending has been scheduled: refetch confirmed reads now,
  // and keep the optimistic view until that refetch lands, so it never blinks out.
  const ids = list.map((m) => m.id);
  const prev = useRef(ids);
  const [leftAt, setLeftAt] = useState(0);
  useEffect(() => {
    if (prev.current.some((id) => !ids.includes(id))) {
      setLeftAt(Date.now());
      queryClient.invalidateQueries({ queryKey: ["read"] });
    }
    prev.current = ids;
  }, [ids.join()]);
  const catchingUp = leftAt > 0 && confirmed.dataUpdatedAt < leftAt && !!optimistic.data;
  if (!mounted) return { data: snapshot, tier: "snapshot", pending: [], status: snapshot ? "snapshot" : "loading", error: null, at: null };
  const showOptimistic = (list.length > 0 || catchingUp) && !!optimistic.data;
  const data = (showOptimistic && optimistic.data) || confirmed.data || snapshot;
  const error = confirmed.error ?? null;
  return {
    data,
    tier: showOptimistic ? "optimistic" : confirmed.data ? "confirmed" : "snapshot",
    confirmed: confirmed.data ?? null,
    pending: list,
    status: error ? (confirmed.data ? "stale" : "error") : confirmed.data ? "live" : "loading",
    error,
    at: confirmed.dataUpdatedAt ? new Date(confirmed.dataUpdatedAt) : null,
    refetch: () => Promise.all([confirmed.refetch(), pending.refetch()]),
  };
}
