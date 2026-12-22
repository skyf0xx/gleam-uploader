// Every publish is a new permanent id, so a link to one build keeps that build.
// The process stores the newest front end and the stable link (SetFrontend); a
// build opened at its own id says a newer one exists and links to the stable
// link, which always serves the latest.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { sandboxUrl, selfId } from "../lib/net.js";
import { ao } from "../lib/process.js";
import { POLL, queryClient } from "../lib/query.js";

export default function NewerVersion() {
  const [self, setSelf] = useState(null);
  useEffect(() => setSelf(selfId()), []);
  const config = useQuery({ queryKey: ["read", "Config", {}], queryFn: () => ao.read("Config"), enabled: !!self && !!ao, ...POLL.config }, queryClient);
  const { id: latest, reference } = config.data?.frontend ?? {};
  if (!self || !latest || latest === self || reference === self) return null;
  return (
    <p className="notice" role="status">
      A newer version of this app is published. <a href={sandboxUrl(reference ?? latest)}>Open it</a>
    </p>
  );
}
