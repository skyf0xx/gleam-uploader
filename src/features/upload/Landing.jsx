// The uploader a visitor sees on the landing page. A connected wallet or a share link gets the files instead.
import { useMounted } from "../../lib/mounted.js";
import { usePlace } from "../files/place.js";
import Upload from "./Upload.jsx";
import { useWallet } from "./wallet.js";

export default function Landing() {
  const mounted = useMounted();
  const connected = useWallet((w) => w.status === "connected" && !!w.address);
  const { share } = usePlace();
  return mounted && (connected || share) ? null : <Upload />;
}
