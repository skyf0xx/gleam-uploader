// A dialog above the page. The browser's own <dialog> keeps focus inside, closes on Escape and returns focus after.
// While `busy`, nothing closes it.
import { useLayoutEffect, useRef } from "react";

export default function Modal({ label, onClose, busy = false, className = "modal", children }) {
  const ref = useRef(null);
  // A layout effect closes the dialog while it's still on the page, so the browser can hand focus back.
  useLayoutEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}
      // A browser can close a dialog without asking (a second Escape, Back on Android): it reopens while busy.
      onClose={(e) => { if (e.target !== ref.current) return; if (busy) ref.current.showModal(); else onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current && !busy) onClose(); }}
    >
      <div className="modal-in">{children}</div>
    </dialog>
  );
}
