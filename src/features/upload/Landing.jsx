// The uploader on the landing page. A connected wallet with nothing waiting here goes to its files.
import { useEffect } from "react";
import { useHeader } from "./header.js";
import { goesToFiles } from "./logic.js";
import { useUpload } from "./store.js";
import Upload from "./Upload.jsx";
import { useWallet } from "./wallet.js";

export default function Landing() {
  const connected = useWallet((w) => w.status === "connected");
  useHeader({ canDisconnect: () => !useUpload.getState().rows.some((r) => r.status === "signing" || r.status === "uploading") });
  useEffect(() => {
    if (goesToFiles({ connected, rows: useUpload.getState().rows })) location.replace(new URL("files", document.baseURI));
  }, [connected]);
  return <Upload />;
}
