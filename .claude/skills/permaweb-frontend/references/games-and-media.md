# Games and media

## Games

- **Keep the game out of React.** A canvas loop with
  `requestAnimationFrame` and a fixed timestep (60 Hz updates,
  interpolated render). React handles menus, the HUD and the leaderboard.
- **Page shape**: one `client:load` island renders the leaderboard from
  the snapshot and a Play button; the engine loads with `import()` on
  Play. The rules and leaderboard stay readable HTML.
- **Engine by need**: plain Canvas 2D for small 2D; Kaplay or Phaser for
  scenes and physics; PixiJS for fast 2D rendering; Three.js for 3D;
  matter.js or Rapier for physics. A big engine exceeds the free 100 KB
  per file; an upload of about 0.003 AR is fine, loaded on Play.
- **Local state**: Zustand `persist` for settings and saves, behind the
  mounted guard; `idb-keyval` beyond about 5 MB.
- **Verified leaderboards** (full apps): a seeded PRNG (mulberry32,
  integer math only, so JS and Lua 5.3 agree); the player submits the
  seed and a compact move list in tags (about 2 KB in total); the process
  replays the moves and computes the score. For non-deterministic games,
  accept scores as claims and label them so.
- **Leaderboard UX**: play needs no wallet; "Submit your best score" is
  opt-in and shows the fee; the entry appears at once as pending; a daily
  puzzle derives its seed from the date or a block height.
- **Turn-based games**: one handler per move, which checks legality; turn
  deadlines in blocks; design for turns of minutes to hours.
- **Input and audio**: pointer events plus keyboard, controls listed on
  the page; Web Audio or Howler.js, started after a user gesture, with a
  persisted mute toggle.
- **Courtesy**: pause on `visibilitychange`; respect
  `prefers-reduced-motion`; no flashing faster than 3 Hz; scale the canvas
  by `devicePixelRatio`.
- **Workers** for solvers and generation: `new Worker(new URL('./w.js',
  import.meta.url), { type: 'module' })`. The build fixes the worker URL.

## Images

| Content | Format |
|---|---|
| Photos, painted art | WebP at quality 75–80 (AVIF as an extra `<source>`) |
| Logos, icons, illustrations | SVG, minified |
| Pixel art | Lossless WebP or PNG, `image-rendering: pixelated` |
| Animation | Animated WebP or a short muted `<video>`; never GIF |
| Audio | Opus in WebM, MP3 fallback |

- Astro `<Image>` / `<Picture>` with `fallbackFormat="webp"`; the build
  rewrites their absolute URLs to relative.
- Assets under 4 KB are inlined as `data:` URLs; the CSP allows
  `img-src data:`.
- Each file 100 KB or less, so it publishes free. `loading="lazy"` below
  the fold; `fetchpriority="high"` on the hero; `width` and `height` on
  every image.
- Game sprites go in a texture atlas (one image plus a JSON map).

## Images uploaded by users (unverified in the browser)

Compress in the browser to 100 KB or less (canvas `toBlob('image/webp',
0.8)`), which also strips metadata; upload as its own data item to
`up.arweave.net`; store only the 43-character id in the process. Render
with `<img src>` only. Browser `signDataItem` plus upload is not yet
verified: test it before relying on it, and file the result as a Hedgehog
issue (`hedgehog-permaweb-loop`).

## Icons and share previews

- `public/favicon.svg` (generated with the app's initials); add
  `apple-touch-icon.png` (180×180) and a `manifest.webmanifest` only if
  the app should be installable. All `href`s relative.
- Share previews: the `ship` layer of a frontend or full app makes a
  1200×630 PNG at `og/og.png`, and `check ship` fails without one. Match
  the site: its colors, its name in large type, one line on what it does,
  readable when the card is shown about 500 px wide. Keep it at 100 KB or
  less so it publishes free (over that it goes on L1, about 0.003 AR).
  Make it without a new dependency: a 1200×630 page screenshotted in a
  browser, or an image tool already on the machine (`sips`, ImageMagick).
  Deploy publishes it first and sets `og:image` to its sandbox URL, since
  crawlers need an absolute URL and the site's own id doesn't exist until
  it is published. An image added after launch needs a redeploy at a new
  id, so the first shared link would have no preview.

## Fonts

System font stack by default. Otherwise one variable font, self-hosted
in the `shell` layer; never Google Fonts or any font CDN, and no new
dependency (`package.json` is tool-owned).

1. Take the woff2 from its Fontsource package without installing it:
   `npm pack @fontsource-variable/<name>` in a temporary folder, then
   unpack it and copy the latin file
   (`files/<name>-latin-wght-normal.woff2`) and its `LICENSE` into
   `src/styles/fonts/`.
2. Declare it in `src/styles/global.css`:
   `@font-face { font-family: "<Name>"; src: url("./fonts/<file>.woff2")
   format("woff2"); font-weight: 100 900; font-display: swap; }`, then
   put `"<Name>"` first in the font stack.

The build hashes the file into `_astro/`, and `check shell` fails if a
built stylesheet points at a path that won't resolve.

## Library picks

| Need | Pick | Avoid |
|---|---|---|
| Server data | TanStack Query (in the template) | SWR, Redux for server data |
| Local state | Zustand `persist`, `useReducer` | Redux |
| Validation | Valibot (in the template) | Zod (larger) |
| Styling | Plain or scoped CSS; Tailwind v4 if wanted | Runtime CSS-in-JS |
| Icons | lucide-react | Icon fonts |
| Markdown | `marked` plus DOMPurify, loaded late | Rendering raw HTML |
| Dates | `Intl.DateTimeFormat` in UTC | Moment |
| Charts | uPlot; Observable Plot | Chart libraries over 100 KB |
| Notifications | Inline status lines | Toasts |

Adding a dependency is a `package.json` change, outside every layer's
scope: raise it with the user, and as a suggestion issue if the core
should ship it.
