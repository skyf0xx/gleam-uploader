// {{TITLE}} leaderboard as the process returns it.
import * as v from "valibot";
import { Address, list, parser, Slot } from "../../lib/schema.js";

const Row = v.object({ by: Address, score: v.pipe(v.number(), v.integer(), v.minValue(0)), slot: Slot });
export const parseBoard = parser(v.object({ round: v.nullish(v.number()), players: v.number(), entries: list(Row) }), "{{feature}} leaderboard");
