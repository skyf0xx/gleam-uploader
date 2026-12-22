// Permaweb Names: <name>.arweave.net. arweave.net's last name resolver is one
// fixed arweave/paths manifest (the namespace) mapping each name to an id of
// one of two kinds:
//   reference  a reference@1.0 item; its authority moves it with a free data item
//   carrier    a carrier@1.0 process holding one unit; its holder moves it with
//              an L1 transaction whose native target is the process
// Nobody can add a name to the namespace today: a name is held already, or
// received from its holder. permaweb-update watches for that to change.
import { current } from "./reference.mjs";
import { ARWEAVE } from "./target.mjs";

export const NAMESPACE_BASELINE = "fQXYPE9MAcfI1wV2CwJ3sJIhgT9btBOlYFOKFDGhAs0~manifest@1.0";
export const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

const json = async (url, headers = {}) => {
  let last;
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(30_000) });
      if (res.ok) return JSON.parse(await res.text());
      last = new Error(`${url}: HTTP ${res.status}`);
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw last;
};

// The node's name resolvers, in order; the last is the namespace.
export async function resolvers() {
  const r = await json(`${ARWEAVE}/~meta@1.0/info/name-resolvers`);
  return Object.keys(r).sort((a, b) => Number(a) - Number(b)).map((k) => r[k]);
}

export async function lookup(name) {
  const ns = (await resolvers()).at(-1);
  const id = ns?.match(/^([A-Za-z0-9_-]{43})~manifest@1\.0$/)?.[1];
  if (!id) throw new Error(`arweave.net's last name resolver is ${ns}, not a names manifest: the namespace has changed shape. Run the permaweb-update skill.`);
  // With accept: application/json the node wraps the body in a message; ask for the raw bytes.
  const manifest = await json(`${ARWEAVE}/raw/${id}`, { accept: "*/*" });
  return { namespace: ns, id: manifest.paths?.[name]?.id ?? null };
}

async function tagsOf(id) {
  const res = await fetch(`${ARWEAVE}/graphql`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: `query($ids: [ID!]) { transactions(ids: $ids) { edges { node { tags { name value } } } } }`, variables: { ids: [id] } }),
    signal: AbortSignal.timeout(20_000),
  });
  const node = (await res.json()).data?.transactions?.edges?.[0]?.node;
  return Object.fromEntries((node?.tags ?? []).map((t) => [t.name, t.value]));
}

function unwrap(v) {
  for (let i = 0; i < 3; i++) {
    if (typeof v === "string") v = JSON.parse(v);
    else if (v && typeof v === "object" && "body" in v && Object.keys(v).length <= 4) v = v.body;
    else break;
  }
  return v;
}

export async function readCarrier(pid) {
  let last;
  for (const path of ["now", "compute"])
    for (const codec of ["json@1.0", "application/json"]) {
      try {
        const raw = unwrap(await json(`${ARWEAVE}/${pid}~process@1.0/${path}&max-age=60?require-codec=${encodeURIComponent(codec)}&accept-bundle=true`, { "require-codec": codec, "accept-bundle": "true" }));
        const balances = raw?.balances;
        if (!balances || typeof balances !== "object") throw new Error("no balances in the carrier's state");
        const holder = Object.entries(balances).find(([, b]) => String(b) === "1")?.[0] ?? null;
        const value = raw.value ?? raw["initial-value"];
        return { holder, value: typeof value === "string" ? value : null };
      } catch (e) {
        last = e;
      }
    }
  throw new Error(`couldn't read carrier ${pid}: ${last.message}`);
}

// A namespace entry's kind, who may move it, and where it points now.
export async function inspect(id) {
  const tags = await tagsOf(id);
  if (tags.device === "reference@1.0") {
    const ref = await current(id);
    return { kind: "reference", id, holder: ref?.authority ?? null, value: ref?.value ?? null };
  }
  if ((tags["execution-device"] ?? tags.device) === "carrier@1.0") {
    const c = await readCarrier(id);
    return { kind: "carrier", id, holder: c.holder, value: c.value };
  }
  throw new Error(`${id} is neither a reference@1.0 item nor a carrier@1.0 process`);
}

// Resolves a name to its entry; throws with what to tell the user when it can't be used.
export async function resolveName(name, { wallet } = {}) {
  if (!NAME.test(name ?? "")) throw new Error(`"${name}" is not a valid name: lowercase letters, digits and hyphens`);
  const { id } = await lookup(name);
  if (!id)
    throw new Error(
      `${name}.arweave.net is not in arweave.net's namespace. New names can't be created on arweave.net today: a name is held already, or received from its holder. The permaweb-update skill checks whether that has changed.`,
    );
  const entry = await inspect(id);
  if (!entry.holder) throw new Error(`${name} (${entry.kind} ${id}) has no holder in its current state`);
  if (wallet && wallet !== entry.holder) throw new Error(`${name} is held by ${entry.holder}, not ${wallet}. Link it with the wallet that holds it.`);
  return { name, ...entry };
}
