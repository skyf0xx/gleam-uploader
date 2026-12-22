// {{TITLE}}: the front end's rules agree with the process handler, and the
// schema accepts what the process returns.
import { describe, expect, it } from "vitest";
import { ADDR, createSim } from "../../../tools/lib/lua-sim.mjs";
import { parseList, validateAdd } from "./schema.js";

describe("{{feature}} schema and rules", () => {
  it("rejects exactly what the process rejects", async () => {
    const sim = await createSim();
    for (const Text of ["", "hi", "x".repeat(280), "x".repeat(281), "é".repeat(141)]) {
      const lua = await sim.preview(ADDR.alice, "{{Feature}}Add", Text ? { Text } : {});
      expect(!!validateAdd({ Text }), JSON.stringify(Text.slice(0, 12))).toBe(!!lua.error);
    }
  });

  it("parses the process's list, empty and full", async () => {
    const sim = await createSim();
    expect(parseList(await sim.read("{{Feature}}List")).items).toEqual([]);
    await sim.send(ADDR.alice, "{{Feature}}Add", { Text: "hi", Nonce: "n1" });
    expect(parseList(await sim.read("{{Feature}}List")).items[0]).toMatchObject({ text: "hi", by: ADDR.alice });
  });
});
