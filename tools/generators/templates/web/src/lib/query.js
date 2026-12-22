// One QueryClient per page, shared by every island (they import this module),
// persisted to localStorage so a repeat visit paints the last state at once.
import { QueryClient } from "@tanstack/react-query";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { persistQueryClient } from "@tanstack/react-query-persist-client";
import { BUILD, PID, APP_NAME } from "./site.js";

const DAY = 24 * 3600_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: DAY, // at least the persister's maxAge
      staleTime: 30_000,
      // The client already retries inside each read; retry the query twice
      // more, never on a 4xx (a wrong request, or 425: not indexed yet).
      retry: (n, err) => n < 2 && !(err?.status >= 400 && err?.status < 500),
      refetchOnWindowFocus: true,
    },
    mutations: { retry: 0 }, // a retried write is a second paid message
  },
});

let persisted = false;
export function persist() {
  if (persisted || typeof window === "undefined") return;
  persisted = true;
  persistQueryClient({
    queryClient,
    persister: createSyncStoragePersister({ storage: window.localStorage, key: `pw:${PID ?? APP_NAME}` }),
    maxAge: DAY,
    buster: BUILD, // a new build drops caches written by the old one
    dehydrateOptions: { shouldDehydrateQuery: (q) => q.state.status === "success" },
  });
}

// How often each kind of data can change (skills/permaweb-frontend, "Data fetching").
export const POLL = {
  confirmed: { staleTime: 30_000, refetchInterval: 60_000 }, // at most once a block
  pending: { staleTime: 5_000, refetchInterval: (q) => (q.state.data?.length ? 10_000 : 60_000) },
  optimistic: { staleTime: 5_000 },
  config: { staleTime: 5 * 60_000 },
  immutable: { staleTime: Infinity }, // Arweave content never changes
  tx: { staleTime: 0, refetchInterval: 30_000 },
};
