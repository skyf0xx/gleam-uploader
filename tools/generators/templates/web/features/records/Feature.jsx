// {{TITLE}}: the list in three tiers (confirmed, pending on the node, sending
// from this browser) and an add form that walks the write lifecycle inline.
import { useEffect, useState } from "react";
import { useProcess } from "../../lib/process.js";
import { Addr, freshness, Review, StatusLine, utc } from "../../lib/ui.jsx";
import { useWrite } from "../../lib/write.js";
import { MAX_TEXT, parseList, validateAdd } from "./schema.js";

export default function {{Feature}}({ snapshot, builtAt }) {
  const list = useProcess("{{Feature}}List", {}, { snapshot, parse: parseList });
  const write = useWrite("{{Feature}}Add", { validate: validateAdd });
  const [text, setText] = useState("");
  const items = list.data?.items ?? [];
  const seen = new Set(items.map((i) => i.nonce).filter(Boolean));
  // Sent from this browser, not yet replayed by the node.
  const sending = list.pending.filter((m) => m.local && m.action === "{{Feature}}Add" && !seen.has(m.tags?.Nonce));

  const submit = (e) => {
    e.preventDefault();
    write.check({ Text: text.trim(), Nonce: crypto.randomUUID().slice(0, 8) });
  };
  useEffect(() => {
    if (write.stage === "sent") setText("");
  }, [write.stage]);

  return (
    <section aria-labelledby="{{feature}}-h">
      <h2 id="{{feature}}-h">{{TITLE}}</h2>
      <form onSubmit={submit}>
        <label>
          Add
          <textarea value={text} maxLength={MAX_TEXT} rows={3} onChange={(e) => setText(e.target.value)} aria-describedby="{{feature}}-write" />
        </label>
        <button type="submit" className="primary" disabled={write.busy || ["review", "wallet"].includes(write.stage)}>
          Post
        </button>
      </form>
      <Review write={write} />
      <StatusLine id="{{feature}}-write" text={write.message} tone={["failed", "rejected", "invalid"].includes(write.stage) ? "bad" : ""} />

      <StatusLine text={list.status === "snapshot" && builtAt ? `Showing entries as of ${utc(builtAt)}.` : freshness(list, "entries")} />
      <ul className="items">
        {sending.map((m) => (
          <li key={m.id} className="pending">
            {m.tags?.Text}
            <span className="tier">sending</span>
          </li>
        ))}
        {items.map((i) => (
          <li key={i.id} className={i.slot === "pending" ? "pending" : ""}>
            <p>{i.text}</p>
            <small className="muted">
              <Addr value={i.by} /> · {i.slot === "pending" ? <span className="tier">pending</span> : `slot ${i.slot}`}
            </small>
          </li>
        ))}
      </ul>
      {!items.length && !sending.length && <p className="muted">Nothing here yet.</p>}
    </section>
  );
}
