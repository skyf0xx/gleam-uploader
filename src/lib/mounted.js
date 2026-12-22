// True after the island has mounted. Render exactly the prerendered HTML until
// then (build snapshot, no persisted or browser-only values), or React throws
// error #418 on hydration.
import { useEffect, useState } from "react";

export function useMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}
