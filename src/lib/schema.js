// Process state is written by anyone who can sign a message: validate it where
// it enters the app, so the query cache only ever holds data that fits.
import * as v from "valibot";

export const Address = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/));
export const Slot = v.union([v.number(), v.literal("pending")]);
// The process encodes an empty table as []; accept either form as a list.
export const list = (item) => v.pipe(v.union([v.array(item), v.record(v.string(), v.unknown())]), v.transform((x) => (Array.isArray(x) ? x : [])));
export const bytes = (s) => new TextEncoder().encode(String(s ?? "")).length;

export function parser(schema, what) {
  return (raw) => {
    if (raw?.error) throw new Error(`${what}: ${raw.error}`);
    const r = v.safeParse(schema, raw);
    if (!r.success) throw new Error(`unexpected ${what}: ${r.issues[0]?.message ?? "invalid"}`);
    return r.output;
  };
}
