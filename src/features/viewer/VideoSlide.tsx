"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import type { MediaItem } from "@/shared/api";
import { useThumbnail } from "../browser/useThumbnail";
import { Spinner } from "../ui/controls";
import { ORIGINAL_DELAY_MS, Preview, useDelayed, useSettledMark } from "./Preview";
import { contentUrl, findProblem, ProblemMessage, type Problem } from "./problems";
import { useKeepFocus } from "./useKeepFocus";
import styles from "./viewer.module.css";

/**
 * One video (spec 10.3, 10.7). Only the active slide has a <video> element, so there is never
 * more than one; neighbours are hidden and hold their thumbnail only.
 */
export function VideoSlide({
  item,
  active,
  unavailableActions,
}: {
  item: MediaItem;
  active: boolean;
  unavailableActions: ReactNode;
}) {
  const thumb = useThumbnail(item, false, active ? "active" : "neighbour");
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    setReady(false);
    setProblem(null);
  }

  const started = useDelayed(active, ORIGINAL_DELAY_MS);
  useSettledMark(active, previewLoaded);
  const slide = useRef<HTMLDivElement>(null);
  useKeepFocus(slide);

  return (
    <div ref={slide} className={styles.slide} data-active={active || undefined}>
      {problem ? (
        <ProblemMessage
          problem={problem}
          actions={problem === "unavailable" ? unavailableActions : null}
        />
      ) : (
        <div className={styles.videoBox}>
          {thumb.url && !ready ? (
            <Preview
              url={thumb.url}
              className={styles.contained}
              onSize={() => setPreviewLoaded(true)}
              onError={thumb.onError}
            />
          ) : null}
          {started ? (
            <Player
              item={item}
              poster={thumb.url ?? undefined}
              onReady={() => setReady(true)}
              onProblem={setProblem}
            />
          ) : null}
        </div>
      )}
      {active && !ready && !problem ? (
        <span className={styles.loading}>
          <Spinner large label="Loading" />
        </span>
      ) : null}
    </div>
  );
}

function Player({
  item,
  poster,
  onReady,
  onProblem,
}: {
  item: MediaItem;
  poster: string | undefined;
  onReady: () => void;
  onProblem: (problem: Problem) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const ready = useEffectEvent(onReady);
  const fail = useEffectEvent(onProblem);
  useEffect(() => {
    const video = ref.current!;
    let gone = false;
    const onMetadata = () => {
      if (video.videoWidth > 0) return ready();
      // The sound can be played but not the picture, and no error event follows (spike S4).
      video.pause();
      fail("unplayable");
    };
    const onError = async () => {
      const problem = await findProblem(item.id, "video");
      if (!gone) fail(problem);
    };
    video.addEventListener("loadedmetadata", onMetadata);
    video.addEventListener("error", onError);
    video.src = contentUrl(item.id);
    return () => {
      // Without all three steps the browser may keep playing and downloading (spec 10.7).
      gone = true;
      video.removeEventListener("loadedmetadata", onMetadata);
      video.removeEventListener("error", onError);
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [item.id]);
  return (
    <video
      ref={ref}
      className={styles.video}
      controls
      preload="metadata"
      poster={poster}
      aria-label={item.name}
    />
  );
}
