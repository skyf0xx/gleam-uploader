// The page's place, followed from the URL's hash.
import { useEffect, useState } from "react";
import { parseHash } from "./logic.js";

export function usePlace() {
  const [at, setAt] = useState(() => parseHash(typeof location === "undefined" ? "" : location.hash));
  useEffect(() => {
    const read = () => setAt(parseHash(location.hash));
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, []);
  return at;
}
