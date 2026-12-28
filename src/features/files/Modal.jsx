// A dialog above the page. The browser's own <dialog> keeps focus inside, closes on Escape and returns focus after.
// While `busy`, nothing closes it.
import { useEffect, useRef } from "react";

export default function Modal({ label, onClose, busy = false, className = "modal", children }) {
  const ref = useRef(null);
  useEffect(() => {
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
      onMouseDown={(e) => { if (e.target === ref.current && !busy) onClose(); }}
    >
      <div className="modal-in">{children}</div>
    </dialog>
  );
}
