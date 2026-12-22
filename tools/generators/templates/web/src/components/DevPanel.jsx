// Development only (rendered when the build targets the devnode): pick who
// you are, how fast the simulated chain confirms, mine a block, reset.
import { useEffect, useState } from "react";
import { queryClient } from "../lib/query.js";
import { NODE } from "../lib/site.js";
import { DEV_KEY } from "../lib/wallet.js";

const call = (path, body) =>
  fetch(`${NODE}/~dev/${path}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined).then((r) => r.json());

export default function DevPanel() {
  const [who, setWho] = useState("alice");
  const [chain, setChain] = useState(null);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    setWho(localStorage.getItem(DEV_KEY) ?? "alice");
    const tick = () => call("chain").then(setChain).catch(() => setChain({ down: true }));
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
  }, []);
  const pick = (v) => {
    localStorage.setItem(DEV_KEY, v);
    setWho(v);
  };
  const act = async (path, body) => {
    setChain(await call(path, body));
    queryClient.invalidateQueries();
  };
  if (!open) return <button type="button" className="devpanel-open" onClick={() => setOpen(true)}>dev</button>;
  return (
    <aside className="devpanel" aria-label="Development controls">
      <strong>devnode</strong> <button type="button" className="link" onClick={() => setOpen(false)}>hide</button>
      {chain?.down ? (
        <p>Not running: start it with <code>pnpm dev</code>.</p>
      ) : (
        <>
          <label>
            You are{" "}
            <select value={who} onChange={(e) => pick(e.target.value)}>
              {["alice", "bob", "carol", "owner"].map((n) => <option key={n}>{n}</option>)}
              <option value="wallet">my browser wallet</option>
            </select>
          </label>
          <label>
            Chain{" "}
            <select value={chain?.mode ?? "quick"} onChange={(e) => act("mode", { mode: e.target.value })}>
              <option value="instant">instant</option>
              <option value="quick">quick (block 3 s, depth 2)</option>
              <option value="realistic">realistic (block 2 min, depth 10)</option>
            </select>
          </label>
          <p>
            Block {chain?.height ?? "…"} · slot {chain?.slot ?? "…"} · {chain?.mempool ?? 0} in mempool, {chain?.unconfirmed ?? 0} unconfirmed
          </p>
          <div className="row">
            <button type="button" onClick={() => act("mine", {})}>Mine a block</button>
            <button type="button" onClick={() => confirm("Clear every message on the devnode?") && act("reset", {})}>Reset</button>
          </div>
        </>
      )}
    </aside>
  );
}
