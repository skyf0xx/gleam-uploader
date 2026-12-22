// {{TITLE}} (process/features/{{feature}}.lua), run in the local simulator.
import { describe, expect, it } from "vitest";
import { ADDR, createSim } from "../../tools/lib/lua-sim.mjs";

describe("{{feature}}", () => {
  it("answers its read", async () => {
    const sim = await createSim();
    expect(await sim.read("{{Feature}}Get")).toBeDefined();
  });

  it.todo("{{Feature}}Do: the happy path, each rejection, a Nonce resend, and same-block order (sim.commutes)");
});
