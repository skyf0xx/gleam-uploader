// {{TITLE}} leaderboard (process/features/{{feature}}.lua), run in the local
// simulator. JS/Lua rule parity is tested with the UI (src/features/{{feature}}).
import { describe, expect, it } from "vitest";
import { ADDR, createSim } from "../../tools/lib/lua-sim.mjs";

const ROUND_BLOCKS = 720;

describe("{{feature}} leaderboard", () => {
  it("keeps each player's best, sorted, and rejects a closed round", async () => {
    const sim = await createSim({ height: 2861 * ROUND_BLOCKS + 5 });
    const best = (await sim.read("{{Feature}}Check", { round: 2861, moves: "01234" })).score;
    await sim.send(ADDR.alice, "{{Feature}}Score", { Round: "2861", Moves: "0" });
    await sim.send(ADDR.alice, "{{Feature}}Score", { Round: "2861", Moves: "01234" });
    await sim.send(ADDR.bob, "{{Feature}}Score", { Round: "2861", Moves: "1" });
    expect((await sim.send(ADDR.bob, "{{Feature}}Score", { Round: "2850", Moves: "1" })).error).toMatch(/closed/);
    expect((await sim.send(ADDR.bob, "{{Feature}}Score", { Round: "2861", Moves: "00" })).error).toMatch(/repeats/);
    const board = await sim.read("{{Feature}}Board", { round: 2861 });
    expect(board.players).toBe(2);
    expect(board.entries[0]).toMatchObject({ by: ADDR.alice, score: best });
  });
});
