"use client";

import { useLayoutEffect, type RefObject } from "react";

/**
 * A focused button that becomes disabled or disappears drops the focus out of the viewer, and key
 * presses no longer reach it. The dialog itself takes over, so a repeated Enter does nothing.
 * Use it in every component whose own updates can do that; an update only runs its own effects.
 */
export function useKeepFocus(inside: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if ((focused instanceof HTMLButtonElement && focused.disabled) || focused === document.body)
      inside.current?.closest("dialog")?.focus();
  });
}
