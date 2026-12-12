"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A small "?" that explains an unfamiliar term. Works with mouse, keyboard, and touch:
 * tap or press Enter/Space to open, Escape or a tap elsewhere to close.
 * Place it beside a heading or sentence, never inside a <label>, where its button would hijack the field's label.
 */
export function Hint({ term, children }: { term: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  // A mouse hover already opened it; the click that follows should keep it open, not toggle it shut.
  const openedByHover = useRef(false);

  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent | MouseEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", close);
    document.addEventListener("mousedown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("mousedown", close); };
  }, [open]);

  return <span className="hint" ref={root} onPointerEnter={event => { if (event.pointerType === "mouse") { openedByHover.current = true; setOpen(true); } }}
    onPointerLeave={event => { if (event.pointerType === "mouse") { openedByHover.current = false; setOpen(false); } }}>
    <button type="button" className="hint-trigger" aria-expanded={open} aria-describedby={open ? id : undefined}
      aria-label={`What does “${term}” mean?`} onClick={() => { if (openedByHover.current) { openedByHover.current = false; setOpen(true); } else setOpen(value => !value); }}>?</button>
    {open && <span role="tooltip" id={id} className="hint-bubble">{children}</span>}
  </span>;
}
