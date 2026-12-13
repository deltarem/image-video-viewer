"use client";

import { MoreHorizontal20Regular } from "../ui/icons";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type KeyboardEvent } from "react";
import { useDismiss } from "../ui/useDismiss";
import { apiPost, errorMessage } from "./api";
import styles from "./MoreMenu.module.css";
import { useSession } from "./session";
import { formatBytes } from "./text";

/** The [...] menu at the end of the toolbar (spec 9.1, brand 8.2). */
export function MoreMenu() {
  const queryClient = useQueryClient();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    clear.reset();
    if (returnFocus) button.current?.focus();
  };
  const clear = useMutation({
    mutationFn: () => apiPost<null>("/api/cache/clear", session.data?.csrfToken ?? ""),
    onSuccess: () => {
      // The cards on screen ask for their previews again, which makes them again.
      queryClient.removeQueries({ queryKey: ["media"], type: "inactive" });
      void queryClient.invalidateQueries({ queryKey: ["media"] });
      close(true);
    },
  });
  useDismiss(open, area, (reason) => close(reason === "escape"));

  const toggle = () => {
    if (open) return close(false);
    setOpen(true);
    void session.refetch(); // for the size as it is now
  };
  // There is only one item, so the arrow keys have nowhere to go.
  const onMenuKey = (e: KeyboardEvent) => {
    if (e.key === "Tab") close(false);
  };

  const size = session.data ? ` (${formatBytes(session.data.thumbnailCacheBytes)})` : "";
  return (
    <div className={styles.area} ref={area}>
      <button
        ref={button}
        type="button"
        className={styles.button}
        aria-label="More"
        title="More"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
      >
        <MoreHorizontal20Regular aria-hidden="true" />
      </button>
      {open ? (
        <div className={styles.popover}>
          <div role="menu" aria-label="More" onKeyDown={onMenuKey}>
            <button
              type="button"
              role="menuitem"
              className={styles.item}
              autoFocus
              aria-disabled={clear.isPending}
              onClick={() => {
                if (!clear.isPending) clear.mutate();
              }}
            >
              {clear.isPending ? "Clearing thumbnail cache…" : `Clear thumbnail cache${size}`}
            </button>
          </div>
          {clear.error ? (
            <p role="alert" className={styles.error}>
              {errorMessage(clear.error)}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
