// Service worker: this site's own files from the cache, with no request to
// arweave.net (it sends no cache headers and answers in about a second).
// Process reads go to arweave.net (another origin) and are never cached here.
//
// Each build has its own cache, filled at install with every file in dist/
// (the build fills PRECACHE and BUILD). A version link serves one manifest, so
// its sw.js never changes and its cache never needs checking. The share link,
// the stable link and a linked name move to each new deploy: on a visit the
// browser fetches sw.js in the background, finds the new build's, installs it
// and fills its cache, and the next visit shows the new deploy. Pages always
// come from one build's cache, so files from two deploys never mix.
const PRECACHE = [/* PRECACHE */];
const BUILD = "/* BUILD */";
const CACHE = `site-${BUILD}`;

// The sandbox host serves the manifest at / and at /<id>/, so /<id>/x and /x
// are the same file: cache under the path without the id.
const key = (input) => {
  const u = new URL(typeof input === "string" ? input : input.url, self.location.href);
  u.search = "";
  u.hash = "";
  u.pathname = u.pathname.replace(/^\/[A-Za-z0-9_-]{43}(?=\/|$)/, "") || "/";
  return u.href;
};

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.allSettled(PRECACHE.map((p) => fetch(p, { cache: "reload" }).then((res) => res.ok && c.put(key(p), res)))))
      .then(() => self.skipWaiting())
  );
});

// Keeps the previous build's cache too: a page still open from it can load
// its own hashed chunks. Older build caches and an unversioned "site" cache go.
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches.keys()
      .then((names) => {
        const builds = names.filter((n) => n.startsWith("site-") && n !== CACHE).sort();
        const drop = [...builds.slice(0, -1), ...names.filter((n) => n === "site")];
        return Promise.all(drop.map((n) => caches.delete(n)));
      })
      .then(() => self.clients.claim())
  )
);

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  const k = key(e.request);
  const hashed = /\/_astro\//.test(new URL(k).pathname);
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = (await c.match(k)) || (hashed && (await caches.match(k)));
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) c.put(k, res.clone());
      return res;
    })
  );
});
