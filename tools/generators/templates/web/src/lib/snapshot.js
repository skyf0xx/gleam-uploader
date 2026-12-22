// Build-time reads, so the HTML carries real content for crawlers, link
// previews, agents and the first paint. Null when the process can't be read
// (not deployed yet, not indexed yet, or the devnode isn't running).
import { BASE } from "./site.js";

export async function snapshot(action, params = {}) {
  if (!BASE) return null;
  const q = Object.entries(params).map(([k, v]) => `&${encodeURIComponent(k.toLowerCase())}=${encodeURIComponent(v)}`).join("");
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${BASE}/read&action=${encodeURIComponent(action)}${q}/body`, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) return await res.json();
      if (res.status === 425 || res.status === 404) return null;
    } catch {
      if (i === 2) return null;
    }
    await new Promise((r) => setTimeout(r, 800 * (i + 1)));
  }
  return null;
}
