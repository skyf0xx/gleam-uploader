// {{TITLE}}: a tool whose data stays in this browser. Nothing is sent anywhere.
import { useState } from "react";
import { useMounted } from "../../lib/mounted.js";
import { utc } from "../../lib/ui.jsx";
import { use{{Feature}} } from "./store.js";

export default function {{Feature}}() {
  const mounted = useMounted();
  const { items, add, remove } = use{{Feature}}();
  const [text, setText] = useState("");
  const shown = mounted ? items : [];
  return (
    <section aria-labelledby="{{feature}}-h">
      <h2 id="{{feature}}-h">{{TITLE}}</h2>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) { add(text.trim()); setText(""); } }}>
        <label>Add <input value={text} onChange={(e) => setText(e.target.value)} /></label>
        <button type="submit" className="primary">Add</button>
      </form>
      <ul className="items">
        {shown.map((i) => (
          <li key={i.id}>
            {i.text} <small className="muted">{utc(i.at)}</small>{" "}
            <button type="button" className="link" onClick={() => remove(i.id)}>remove</button>
          </li>
        ))}
      </ul>
      <p className="muted">Saved in this browser only.</p>
    </section>
  );
}
