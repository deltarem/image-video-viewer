"use client";

import {
  Cloud20Regular,
  ImageOff20Regular,
  Play12Filled,
  Video20Regular,
} from "@fluentui/react-icons";
import { memo, useCallback, useEffect, useMemo } from "react";
import type { MediaItem } from "@/shared/api";
import styles from "./MediaCard.module.css";
import { formatDuration, splitName } from "./text";
import { useThumbnail } from "./useThumbnail";

type Props = {
  item: MediaItem;
  index: number;
  showFolder: boolean;
  scrolling: boolean;
  /** The card has its final picture or placeholder (performance marks). */
  onSettled?: (index: number, hasPicture: boolean) => void;
};

/** One photo or video (spec 9.5, brand 8.3). Its size never depends on what it shows. */
export const MediaCard = memo(
  function MediaCard({ item, index, showFolder, scrolling, onSettled }: Props) {
    const thumb = useThumbnail(item, scrolling);
    const [head, tail] = useMemo(() => splitName(item.name), [item.name]);
    const video = item.kind === "video";

    const placeholder = thumb.state !== "pending" && thumb.state !== "ready";
    useEffect(() => {
      if (placeholder) onSettled?.(index, false);
    }, [placeholder, index, onSettled]);

    return (
      <div className={styles.card} data-media-id={item.id} data-state={thumb.state}>
        <div className={`${styles.box} ${thumb.state === "pending" ? styles.pending : ""}`}>
          {thumb.url ? (
            <Picture
              key={thumb.url}
              url={thumb.url}
              onLoad={() => onSettled?.(index, true)}
              onError={thumb.onError}
            />
          ) : null}
          {thumb.state === "online_only" ? (
            <Placeholder icon={<Cloud20Regular />} label="Online only" />
          ) : thumb.state === "unavailable" ? (
            <Placeholder icon={<Video20Regular />} />
          ) : thumb.state === "failed" ? (
            <Placeholder icon={<ImageOff20Regular />} label="Preview unavailable" />
          ) : null}
          {video ? (
            <span className={styles.badge}>
              <Play12Filled aria-hidden="true" />
              {thumb.durationMs === null ? "Video" : formatDuration(thumb.durationMs)}
            </span>
          ) : null}
        </div>
        <div className={styles.name} title={item.name}>
          <span className={styles.head}>{head}</span>
          {tail ? <span className={styles.tail}>{tail}</span> : null}
        </div>
        {showFolder ? (
          <div className={styles.folder} title={item.relativeFolder || undefined}>
            {item.relativeFolder}
          </div>
        ) : null}
      </div>
    );
  },
  // `scrolling` only matters at the moment a card appears; later changes must not render it again.
  (a, b) =>
    a.item === b.item &&
    a.index === b.index &&
    a.showFolder === b.showFolder &&
    a.onSettled === b.onSettled,
);

function Picture({
  url,
  onLoad,
  onError,
}: {
  url: string;
  onLoad: () => void;
  onError: (() => void) | undefined;
}) {
  // The address is set here so it can be taken away again: an image that leaves the page keeps
  // downloading otherwise, and holds up the ones now in view.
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
      className={styles.image}
      alt=""
      decoding="async"
      draggable={false}
      onLoad={onLoad}
      onError={onError}
    />
  );
}

function Placeholder({ icon, label }: { icon: React.ReactNode; label?: string }) {
  return (
    <span className={styles.placeholder}>
      <span className={styles.placeholderIcon} aria-hidden="true">
        {icon}
      </span>
      {label}
    </span>
  );
}

/** Holds the place of an item whose page is not loaded yet. */
export function EmptyCard({ showFolder }: { showFolder: boolean }) {
  return (
    <div className={styles.card} aria-hidden="true">
      <div className={`${styles.box} ${styles.pending}`} />
      <div className={styles.name} />
      {showFolder ? <div className={styles.folder} /> : null}
    </div>
  );
}
