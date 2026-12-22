// {{TITLE}} rules. Pure, seeded and integer-only, so the process can replay a
// run exactly (process/features/{{feature}}.lua mirrors this file; the parity
// test runs both). Placeholder rules: a board of SIZE numbers from the round's
// seed; a run picks up to PICKS distinct cells (one hex digit each); score = sum.
export const SIZE = 12;
export const PICKS = 5;
export const ROUND_BLOCKS = 720; // about a day of Arweave blocks

const M = 0xffffffff;

// mulberry32 with Math.imul, matching the Lua's 64-bit-then-mask arithmetic.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t = (t ^ ((t + (Math.imul(t ^ (t >>> 7), t | 61) >>> 0)) >>> 0)) >>> 0;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

const seedOf = (round) => Number((BigInt(round) * 2654435761n + 12345n) & BigInt(M));

export function board(round) {
  const next = rng(seedOf(round));
  return Array.from({ length: SIZE }, () => next() % 10);
}

export const roundAt = (height) => Math.floor(height / ROUND_BLOCKS);

// { score } or { error }, with the same messages as the Lua.
export function replay(round, moves) {
  if (typeof moves !== "string" || moves.length < 1 || moves.length > PICKS) return { error: `moves must be 1-${PICKS} picks` };
  const cells = board(round);
  const seen = new Set();
  let score = 0;
  for (let i = 0; i < moves.length; i++) {
    const c = /^[0-9a-fA-F]$/.test(moves[i]) ? parseInt(moves[i], 16) : NaN;
    if (Number.isNaN(c) || c >= SIZE) return { error: `move ${i + 1} is not a cell` };
    if (seen.has(c)) return { error: `move ${i + 1} repeats a cell` };
    seen.add(c);
    score += cells[c];
  }
  return { score };
}
