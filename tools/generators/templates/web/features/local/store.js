// {{TITLE}}: data that stays in this browser (localStorage). Move to
// idb-keyval (IndexedDB) beyond a few MB.
import { create } from "zustand";
import { persist } from "zustand/middleware";

export const use{{Feature}} = create(
  persist(
    (set, get) => ({
      items: [],
      add: (text) => set({ items: [...get().items, { id: crypto.randomUUID(), text, at: new Date().toISOString() }] }),
      remove: (id) => set({ items: get().items.filter((i) => i.id !== id) }),
    }),
    { name: "{{feature}}" },
  ),
);
