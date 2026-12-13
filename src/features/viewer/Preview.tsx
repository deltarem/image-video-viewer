"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { viewerSettled } from "../browser/perf";
import styles from "./viewer.module.css";
import type { Size } from "./zoom";

/** The thumbnail, stretched to the size its slide gives it. */
export function Preview({
  url,
  className,
  style,
  onSize,
  onError,
}: {
  url: string;
  className?: string;
  style?: CSSProperties;
  onSize: (size: Size) => void;
  onError?: () => void;
}) {
  // Set here so that it can be taken away again: an image that leaves the page would otherwise
  // finish downloading first.
  const attach = useCallback(
    (img: HTMLImageElement) => {
      img.src = url;
      return () => img.removeAttribute("src");
    },
    [url],
  );
  return (
    // Already small WebP from this machine: next/image has nothing to optimise.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={attach}
      className={`${styles.preview} ${className ?? ""}`}
      style={style}
      alt=""
      draggable={false}
      onLoad={(e) =>
        onSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })
      }
      onError={onError}
    />
  );
}

/** True once `on` has been true for `ms`. */
export function useDelayed(on: boolean, ms: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setDone(true), ms);
    return () => {
      clearTimeout(timer);
      setDone(false);
    };
  }, [on, ms]);
  return on && done;
}

/**
 * Pause before the original is requested. Someone who holds the arrow key down passes many slides
 * per second, and each would open a file only to drop it again.
 */
export const ORIGINAL_DELAY_MS = 120;

/** Marks the moment the active slide shows its preview (spec 14.3). */
export function useSettledMark(active: boolean, previewLoaded: boolean): void {
  useEffect(() => {
    if (active && previewLoaded) viewerSettled();
  }, [active, previewLoaded]);
}
