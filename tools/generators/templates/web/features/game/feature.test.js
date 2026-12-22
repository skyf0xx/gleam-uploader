// {{TITLE}} rules: deterministic, self-consistent{{#process}}, and identical to the
// process's replay (process/features/{{feature}}.lua){{/process}}.
import { describe, expect, it } from "vitest";
{{#process}}import { ADDR, createSim } from "../../../tools/lib/lua-sim.mjs";
{{/process}}import { board, PICKS, replay, rng, SIZE } from "./rules.js";

describe("{{feature}} rules", () => {
  it("is seeded: the same round gives the same board", () => {
    expect(board(2861)).toEqual(board(2861));
    expect(board(2861)).not.toEqual(board(2862));
    expect(board(7)).toHaveLength(SIZE);
  });

  it("keeps mulberry32 in 32-bit unsigned range", () => {
    const next = rng(123);
    for (let i = 0; i < 100; i++) expect(next()).toBeLessThan(2 ** 32);
  });

  it("scores valid runs and explains invalid ones", () => {
    const cells = board(5);
    expect(replay(5, "01")).toEqual({ score: cells[0] + cells[1] });
    expect(replay(5, "00").error).toMatch(/repeats/);
    expect(replay(5, "z").error).toMatch(/not a cell/);
    expect(replay(5, "0".repeat(PICKS + 1)).error).toMatch(/picks/);
  });
{{#process}}
  it("matches the process's replay on every input, valid and invalid", async () => {
    const sim = await createSim();
    for (const round of [0, 1, 7, 2861, 99999, 4294967])
      for (const moves of ["0", "01", "b", "0123", "ab98", "00", "c", "012345", "zz"])
        expect(await sim.read("{{Feature}}Check", { round, moves }), `round ${round} "${moves}"`).toEqual(replay(round, moves));
  });
  it("keeps the player's address case on the leaderboard", async () => {
    const sim = await createSim({ height: 2861 * 720 });
    await sim.send(ADDR.alice, "{{Feature}}Score", { Round: "2861", Moves: "0" });
    expect((await sim.read("{{Feature}}Board", { round: 2861 })).entries[0].by).toBe(ADDR.alice);
  });
{{/process}}});
