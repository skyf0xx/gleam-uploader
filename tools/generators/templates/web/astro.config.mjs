import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import { permaweb } from "./tools/lib/astro.mjs";

// arweave.net hosting rules: flat pages (build.format "file") and relative
// asset URLs (assetsPrefix "."). The permaweb integration does the rest.
export default defineConfig({
  integrations: [react(), permaweb()],
  build: { format: "file", assetsPrefix: "." },
  vite: { worker: { format: "es" } },
  devToolbar: { enabled: false },
});
