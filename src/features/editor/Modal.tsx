"use client";

import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import styles from "./editor.module.css";

/**
 * A modal dialog over Edit mode (brand 8.7). Escape, and any other way the browser closes it, goes
 * to `onCancel`, which decides what happens. The element marked `data-autofocus` gets the focus.
 */
export function Modal({
  labelledBy,
  small = false,
  onCancel,
  children,
}: {
  labelledBy: string;
  small?: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    open.current = true;
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      open.current = false;
      dialog.close();
    };
  }, []);
  // Each step of the dialog has its own button to focus.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const focus = dialog.querySelector<HTMLElement>("[data-autofocus]");
    if (focus && !dialog.contains(document.activeElement)) focus.focus();
  });
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    // Handled here, so the viewer around it does not see the key.
    e.preventDefault();
    onCancel();
  };
  return (
    <dialog
      ref={ref}
      className={`${styles.dialog} ${small ? styles.small : ""}`}
      aria-labelledby={labelledBy}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClose={(e) => {
        // Browsers may close a dialog without a cancelable event, after Escape twice. A close
        // this component made itself is reported later, and the dialog may be open again by
        // then: `next dev` removes and adds every component once. That one is not the browser's.
        const dialog = ref.current!;
        if (e.target !== e.currentTarget || !open.current || dialog.open) return;
        dialog.showModal();
        onCancel();
      }}
    >
      {children}
    </dialog>
  );
}
