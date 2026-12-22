// useWrite: one process write, as stages the user can follow.
//   idle → checking → review (every tag, the fee, the balance) → wallet → sent
//   → mined (k of N confirmations) → confirmed
// Failures say whether AR was spent: refused or unaffordable (nothing charged),
// rejected by the process (fee spent), dropped after 50 blocks unmined (not charged).
//
//   const w = useWrite("GuestbookAdd", { validate: (tags) => errorOrNull });
//   w.check({ Text })   then render <Review write={w} /> and <StatusLine text={w.message} />
import { useCallback, useEffect, useRef, useState } from "react";
import { ao } from "./process.js";
import { ar, balanceWinston, depth, height, priceWinston, txStatus } from "./net.js";
import { queryClient } from "./query.js";
import { connect } from "./wallet.js";

const TAG_LIMIT = 2048;
const DROP_AFTER = 50; // blocks: an unmined message's anchor expires
const bytes = (s) => new TextEncoder().encode(String(s)).length;
export const tagBytes = (action, tags) =>
  Object.entries({ "Assign-To": "x".repeat(43), "Data-Protocol": "ao", Variant: "ao.N.1", Type: "Message", Action: action, ...tags }).reduce(
    (n, [k, v]) => n + bytes(k) + bytes(v),
    0,
  );

export function useWrite(action, { validate = () => null } = {}) {
  const [s, setS] = useState({ stage: "idle" });
  const busy = useRef(false);

  const check = useCallback(
    async (tags) => {
      if (busy.current) return;
      busy.current = true;
      try {
        setS({ stage: "checking" });
        const clean = Object.fromEntries(Object.entries(tags).filter(([, v]) => v !== undefined && v !== null && v !== ""));
        const invalid = validate(clean);
        if (invalid) return setS({ stage: "invalid", error: invalid });
        const n = tagBytes(action, clean);
        if (n > TAG_LIMIT) return setS({ stage: "invalid", error: `Too long: ${n} bytes of tags; a message carries about ${TAG_LIMIT}.` });
        const { wallet, address } = await connect();
        const [fee, balance] = await Promise.all([priceWinston(), balanceWinston(address)]);
        if (balance < fee) return setS({ stage: "failed", error: `Not sent: balance ${ar(balance)} AR, needs ${ar(fee)} AR. Nothing was charged.` });
        // Run the real handler on the node first: a doomed message is never signed.
        const reply = await ao.preview(action, clean, address).catch(() => null);
        if (reply?.error) return setS({ stage: "invalid", error: `The process would reject this: ${reply.error}` });
        setS({ stage: "review", review: { action, tags: clean, fee, balance, address, dev: !!wallet.dev }, wallet });
      } catch (e) {
        setS({ stage: "failed", error: `Not sent: ${e.message}. Nothing was charged.` });
      } finally {
        busy.current = false;
      }
    },
    [action, validate],
  );

  const confirm = useCallback(async () => {
    if (busy.current || s.stage !== "review") return;
    busy.current = true;
    const { review, wallet } = s;
    try {
      setS({ ...s, stage: "wallet" });
      const sentAt = await height().catch(() => null);
      const out = await ao.send(review.action, review.tags, { wallet });
      setS({ stage: "sent", id: out.id, sentAt, review });
      // Show it at once: the pending list feeds every optimistic read.
      queryClient.setQueryData(["pending"], (list = []) => [...list, { id: out.id, action: review.action, tags: review.tags, from: review.address, local: true }]);
      queryClient.invalidateQueries({ queryKey: ["pending"] });
    } catch (e) {
      const refused = /cancel|reject|denied|declin|closed/i.test(e.message);
      setS({ stage: "failed", error: refused ? "Not sent: you rejected the signature. Nothing was charged." : `Not sent: ${e.message}. Nothing was charged.` });
    } finally {
      busy.current = false;
    }
  }, [s]);

  // Follow a sent message: its handler reply on the node, then block depth.
  useEffect(() => {
    if (!["sent", "mined"].includes(s.stage)) return;
    let stop = false;
    const tick = async () => {
      try {
        const st = await txStatus(s.id);
        const need = await depth();
        if (stop) return;
        if (s.stage === "sent" && !s.checked) {
          const pending = queryClient.getQueryData(["pending"]) ?? [];
          const reply = await ao.preview(s.review.action, s.review.tags, s.review.address, { pending: pending.filter((m) => m.id !== s.id) }).catch(() => null);
          if (reply?.error) return setS({ ...s, stage: "rejected", error: `Sent, but the process rejected it: ${reply.error}. The fee was spent.` });
          setS((x) => ({ ...x, checked: true }));
        }
        if (st.state === "mined") {
          setS((x) => ({ ...x, stage: st.confirmations >= need ? "confirmed" : "mined", block: st.height, confirmations: st.confirmations, need }));
          if (st.confirmations >= need) queryClient.invalidateQueries();
        } else if (st.state === "unknown" && s.sentAt) {
          const h = await height();
          if (h - s.sentAt > DROP_AFTER) setS((x) => ({ ...x, stage: "dropped" }));
        }
      } catch {
        /* the next tick retries */
      }
    };
    tick();
    const t = setInterval(tick, s.review?.dev ? 2_000 : 30_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [s.stage, s.id, s.checked]);

  const reset = useCallback(() => setS({ stage: "idle" }), []);
  return { ...s, check, confirm, reset, busy: ["checking", "wallet"].includes(s.stage), message: message(s) };
}

const short = (id) => `${id.slice(0, 6)}…${id.slice(-4)}`;

export function message(s) {
  switch (s.stage) {
    case "checking": return "Checking…";
    case "review": return "Check what you will sign, then sign it.";
    case "wallet": return "Waiting for your wallet…";
    case "sent": return `Sent · pending (${short(s.id)}). Usually confirmed in about 20 minutes, sometimes 45.`;
    case "mined": return `In block ${s.block.toLocaleString("en")} · ${s.confirmations} of ${s.need} confirmations`;
    case "confirmed": return `Confirmed in block ${s.block.toLocaleString("en")}.`;
    case "dropped": return "Dropped: not mined within 50 blocks. The fee was not charged. You can send it again.";
    case "invalid":
    case "failed":
    case "rejected": return s.error;
    default: return "";
  }
}
