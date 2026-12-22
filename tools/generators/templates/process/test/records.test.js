// {{TITLE}} (process/features/{{feature}}.lua), run in the local simulator.
import { describe, expect, it } from "vitest";
import { ADDR, createSim } from "../../tools/lib/lua-sim.mjs";

describe("{{feature}}", () => {
  it("adds, lists newest first, and keeps the author's address case", async () => {
    const sim = await createSim();
    const a = await sim.send(ADDR.alice, "{{Feature}}Add", { Text: "first" });
    await sim.send(ADDR.bob, "{{Feature}}Add", { Text: "second" });
    const list = await sim.read("{{Feature}}List");
    expect(list.items.map((i) => i.text)).toEqual(["second", "first"]);
    expect(list.items[1]).toMatchObject({ id: a.id, by: ADDR.alice, version: 1 });
  });

  it("rejects invalid input with a reason", async () => {
    const sim = await createSim();
    expect((await sim.send(ADDR.alice, "{{Feature}}Add", { Text: "" })).error).toMatch(/Text/);
    expect((await sim.send(ADDR.alice, "{{Feature}}Add", { Text: "x".repeat(281) })).error).toMatch(/at most/);
    expect((await sim.read("Rejected")).rejected).toHaveLength(2);
  });

  it("ignores a resend with the same Nonce", async () => {
    const sim = await createSim();
    await sim.send(ADDR.alice, "{{Feature}}Add", { Text: "hi", Nonce: "n1" });
    expect((await sim.send(ADDR.alice, "{{Feature}}Add", { Text: "hi", Nonce: "n1" })).duplicate).toBe(true);
    expect((await sim.read("{{Feature}}List")).count).toBe(1);
  });

  it("lets only the author edit, and detects a stale version", async () => {
    const sim = await createSim();
    const { id } = await sim.send(ADDR.alice, "{{Feature}}Add", { Text: "v1" });
    expect((await sim.send(ADDR.bob, "{{Feature}}Edit", { Id: id, Version: "1", Text: "x" })).error).toMatch(/author/);
    // Two edits in one block both claim version 1: exactly one wins, whatever the order.
    const r = await sim.commutes(
      [[ADDR.alice, "{{Feature}}Edit", { Id: id, Version: "1", Text: "a" }], [ADDR.alice, "{{Feature}}Edit", { Id: id, Version: "1", Text: "b" }]],
      (s) => s.read("{{Feature}}Get", { id }).then((g) => g.item.version),
    );
    expect(r.ok).toBe(true);
    expect(r.first).toBe(2);
  });

  it("shows a pending add in the optimistic list", async () => {
    const sim = await createSim();
    const pending = [[ADDR.carol, "{{Feature}}Add", { Text: "soon", Nonce: "n9" }]];
    const list = await sim.read("{{Feature}}List", {}, { pending });
    expect(list.items[0]).toMatchObject({ text: "soon", slot: "pending", nonce: "n9" });
  });
});
