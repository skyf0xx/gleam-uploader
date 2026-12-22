// {{TITLE}}: what the process returns, and the same input rules its handler
// checks (process/features/{{feature}}.lua), so a doomed message is never signed.
import * as v from "valibot";
import { Address, bytes, list, parser, Slot } from "../../lib/schema.js";

export const MAX_TEXT = 280; // App.limits.{{feature}}.text

const Item = v.object({
  id: v.string(),
  by: Address,
  text: v.string(),
  version: v.number(),
  slot: Slot,
  nonce: v.optional(v.string()),
});

export const parseList = parser(v.object({ items: list(Item), next: v.optional(v.string()), count: v.number() }), "{{feature}} list");

export function validateAdd({ Text }) {
  if (!Text) return "Write something first.";
  if (bytes(Text) > MAX_TEXT) return `At most ${MAX_TEXT} characters.`;
  return null;
}
