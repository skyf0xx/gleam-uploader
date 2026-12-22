// {{TITLE}} saves: the current run and the best run per round, in this browser.
// Play needs no wallet; submitting a score is opt-in.
import { create } from "zustand";
import { persist } from "zustand/middleware";

export const useGame = create(
  persist(
    (set, get) => ({
      round: null,
      moves: "",
      best: {}, // round -> { moves, score }
      sound: false,
      begin: (round) => (get().round === round ? null : set({ round, moves: "" })),
      pick: (cell, max) => {
        const d = cell.toString(16);
        const { moves } = get();
        if (moves.includes(d) || moves.length >= max) return;
        set({ moves: moves + d });
      },
      undo: () => set({ moves: get().moves.slice(0, -1) }),
      record: (round, moves, score) => {
        const prev = get().best[round];
        if (!prev || score > prev.score) set({ best: { ...get().best, [round]: { moves, score } } });
      },
    }),
    { name: "{{feature}}" },
  ),
);
