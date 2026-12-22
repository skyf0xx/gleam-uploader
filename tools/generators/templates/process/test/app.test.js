// The controls every app carries (process/app.lua), run in the local simulator.
import { describe, expect, it } from "vitest";
import { ADDR, createSim } from "../../tools/lib/lua-sim.mjs";

describe("app controls", () => {
  it("records the spawner as owner and exposes Config", async () => {
    const sim = await createSim();
    const config = await sim.read("Config");
    expect(config.owner).toBe(ADDR.owner);
    expect(config.paused).toBe(false);
  });

  it("lets only the owner set the front end", async () => {
    const sim = await createSim();
    expect((await sim.send(ADDR.alice, "SetFrontend", { Id: "f".repeat(43) })).error).toMatch(/only the owner/);
    await sim.send(ADDR.owner, "SetFrontend", { Id: "f".repeat(43) });
    expect((await sim.read("Config")).frontend.id).toBe("f".repeat(43));
    await sim.send(ADDR.owner, "SetFrontend", { Id: "g".repeat(43), Reference: "r".repeat(43) });
    expect((await sim.read("Config")).frontend).toMatchObject({ id: "g".repeat(43), reference: "r".repeat(43) });
    expect((await sim.send(ADDR.owner, "SetFrontend", { Id: "g".repeat(43), Reference: "short" })).error).toMatch(/Reference must be/);
  });

  it("pause stops writes until unpaused, and rejections are recorded", async () => {
    const sim = await createSim();
    await sim.send(ADDR.owner, "Pause", { Reason: "maintenance" });
    expect((await sim.send(ADDR.alice, "Nope")).error).toBeDefined();
    expect((await sim.read("Config")).paused).toBe("maintenance");
    await sim.send(ADDR.owner, "Unpause");
    expect((await sim.read("Config")).paused).toBe(false);
    const { rejected } = await sim.read("Rejected");
    expect(rejected[0].error).toMatch(/unknown action|paused/);
  });
});
