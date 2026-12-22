// Build-time values, injected by tools/lib/astro.mjs from the build target:
// the devnode for `pnpm dev` and local builds, arweave.net and the deployed
// process for a deploy. PID is null in an app without a process.
/* global __PW__ */
export const { node: NODE, pid: PID, module: MODULE, build: BUILD, dev: DEV_NODE, name: APP_NAME, og: OG_IMAGE_ID } = __PW__;
export const BASE = PID ? `${NODE}/${PID}~process@1.0/now/~lua@5.3a&module=${MODULE}` : null;
