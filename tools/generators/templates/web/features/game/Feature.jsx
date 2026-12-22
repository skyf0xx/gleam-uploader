// {{TITLE}}: the landing island. The leaderboard and the Play button render
// from the build snapshot; the canvas engine loads only on Play.
import { useEffect, useRef, useState } from "react";
{{#process}}import { useQuery } from "@tanstack/react-query";
import { height } from "../../lib/net.js";
import { useProcess } from "../../lib/process.js";
import { queryClient } from "../../lib/query.js";
import { Addr, freshness, Review, StatusLine } from "../../lib/ui.jsx";
import { useWrite } from "../../lib/write.js";
import { parseBoard } from "./schema.js";
{{/process}}{{^process}}import { StatusLine } from "../../lib/ui.jsx";
{{/process}}import { useMounted } from "../../lib/mounted.js";
import { board, PICKS, replay, roundAt } from "./rules.js";
import { useGame } from "./store.js";

export default function {{Feature}}({ snapshot }) {
  const mounted = useMounted();
{{#process}}  const tip = useQuery({ queryKey: ["height"], queryFn: () => height(), enabled: mounted, staleTime: 60_000, refetchInterval: 120_000 }, queryClient);
  const round = tip.data != null ? roundAt(tip.data) : snapshot?.round ?? null;
  const top = useProcess("{{Feature}}Board", { round }, { snapshot: snapshot?.board ?? null, parse: parseBoard, enabled: round != null });
  const write = useWrite("{{Feature}}Score", { validate: ({ Round, Moves }) => replay(Number(Round), Moves).error ?? null });
{{/process}}{{^process}}  // A front-end-only game: the round is the UTC day.
  const round = mounted ? Math.floor(Date.now() / 86_400_000) : null;
{{/process}}  const game = useGame();
  const canvas = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (round != null) game.begin(round);
  }, [round]);

  useEffect(() => {
    if (!playing || round == null) return;
    let stop = () => {};
    const t = performance.now();
    import("./engine.js").then(({ start }) => {
      stop = start(canvas.current, {
        cells: board(round),
        picked: () => [...useGame.getState().moves].map((d) => parseInt(d, 16)),
        onPick: (i) => useGame.getState().pick(i, PICKS),
      });
      canvas.current.focus();
      setNote(`Engine loaded in ${Math.round(performance.now() - t)} ms. Click or use the arrow keys and Enter.`);
    });
    return () => stop();
  }, [playing, round]);

  const moves = mounted ? game.moves : "";
  const result = moves ? replay(round, game.moves) : null;
  useEffect(() => {
    if (result?.score != null) game.record(round, game.moves, result.score);
  }, [game.moves]);

  return (
    <section aria-labelledby="{{feature}}-h">
      <h2 id="{{feature}}-h">Round {round ?? "…"}</h2>
      {playing ? (
        <>
          <canvas ref={canvas} className="stage" tabIndex={0} aria-label="Game board" style={{ width: "100%", aspectRatio: "4 / 3" }} />
          <p className="row">
            Picks {game.moves.length}/{PICKS} · score {result?.score ?? 0}
            <button type="button" onClick={game.undo} disabled={!game.moves}>Undo</button>
{{#process}}            <button type="button" className="primary" disabled={!result?.score || write.busy} onClick={() => write.check({ Round: String(round), Moves: game.moves })}>
              Submit score
            </button>
{{/process}}          </p>
          <StatusLine text={note} />
{{#process}}          <Review write={write} />
          <StatusLine text={write.message} tone={["failed", "rejected", "invalid"].includes(write.stage) ? "bad" : ""} />
{{/process}}        </>
      ) : (
        <button type="button" className="primary" onClick={() => setPlaying(true)} disabled={round == null}>
          {moves ? "Continue" : "Play"}
        </button>
      )}
{{#process}}
      <h2>Leaderboard</h2>
      <StatusLine text={freshness(top, "the leaderboard")} />
      <table>
        <thead><tr><th>#</th><th>Player</th><th>Score</th></tr></thead>
        <tbody>
          {(top.data?.entries ?? []).map((e, i) => (
            <tr key={e.by} className={e.slot === "pending" ? "pending" : ""}>
              <td>{i + 1}</td>
              <td><Addr value={e.by} /></td>
              <td>{e.score}{e.slot === "pending" && <span className="tier">pending</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
{{/process}}    </section>
  );
}
