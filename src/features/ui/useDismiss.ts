"use client";

import { useEffect, useEffectEvent, type RefObject } from "react";

/** Closes a menu or popover on Escape and on a press anywhere outside of `inside`. */
export function useDismiss(
  open: boolean,
  inside: RefObject<HTMLElement | null>,
  onClose: (reason: "escape" | "outside") => void,
): void {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!inside.current?.contains(e.target as Node)) close("outside");
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close("escape");
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, inside]);
}
