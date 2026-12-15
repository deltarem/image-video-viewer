"use client";

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { MediaItem, SessionResponse } from "@/shared/api";
import { apiSend } from "../browser/api";
import { useThumbnail } from "../browser/useThumbnail";
import { Spinner } from "../ui/controls";
import { ORIGINAL_DELAY_MS, Preview, useDelayed, useSettledMark } from "./Preview";
import { applyChosenSpeed, playerKey, togglePlay, usePlayback } from "./playerActions";
import { planPlayback, streamUrl, type Plan, type Source } from "./playbackPlan";
import { contentUrl, findProblem, ProblemMessage, type Problem } from "./problems";
import { useFullscreen } from "./useFullscreen";
import { useKeepFocus } from "./useKeepFocus";
import { VideoControls } from "./VideoControls";
import styles from "./viewer.module.css";

/**
 * One video with its controls (spec 10.3, 10.7, 10.10). Only the active slide has a <video> element, so there is never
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
  const player = useRef<HTMLDivElement>(null);
  useKeepFocus(player);

  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const playback = usePlayback(video);
  const usable = ready ? playback : null;
  const { fullscreen, idle, toggle, onActivity } = useFullscreen(player);
  const toggleFullscreen = () => {
    toggle();
    // So that Space plays and pauses, and does not press the button again.
    video!.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    onActivity();
    if (!video || !usable || e.ctrlKey || e.altKey || e.metaKey) return;
    if (playerKey(e.key, e.target as HTMLElement, video)) e.preventDefault();
  };

  return (
    // The picture and its controls go to full screen together.
    <div
      ref={player}
      className={styles.player}
      data-idle={(idle && !usable?.paused) || undefined}
      onKeyDown={onKeyDown}
      onPointerMove={onActivity}
    >
      <div className={styles.slide} data-active={active || undefined}>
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
                onElement={setVideo}
                onReady={() => setReady(true)}
                onProblem={setProblem}
                onClick={() => usable && togglePlay(video!)}
                onDoubleClick={() => usable && toggleFullscreen()}
              />
            ) : null}
          </div>
        )}
        {active && !problem && (!ready || playback?.waiting) ? (
          <span className={styles.loading}>
            <Spinner large label="Loading" />
          </span>
        ) : null}
      </div>
      {active && !problem ? (
        <VideoControls
          mediaId={item.id}
          video={video}
          playback={usable}
          fullscreen={fullscreen}
          onFullscreen={toggleFullscreen}
        />
      ) : null}
    </div>
  );
}

function Player({
  item,
  poster,
  onElement,
  onReady,
  onProblem,
  onClick,
  onDoubleClick,
}: {
  item: MediaItem;
  poster: string | undefined;
  onElement: (video: HTMLVideoElement | null) => void;
  onReady: () => void;
  onProblem: (problem: Problem) => void;
  onClick: () => void;
  onDoubleClick: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    onElement(ref.current);
    return () => onElement(null);
  }, [onElement]);
  const csrfToken = useQueryClient().getQueryData<SessionResponse>(["session"])?.csrfToken;
  const ready = useEffectEvent(onReady);
  const fail = useEffectEvent(onProblem);
  const leaveStream = useEffectEvent(() => {
    // Only a hint: the server also stops by itself after a while.
    if (csrfToken)
      void apiSend("DELETE", `/api/media/${item.id}/stream`, csrfToken, {}).catch(() => {});
  });
  useEffect(() => {
    const video = ref.current!;
    applyChosenSpeed(video);
    const abort = new AbortController();
    let plan: Plan = { sources: [], problem: "unplayable" };
    let current: Source | undefined;
    let converted = false;

    const playNext = () => {
      current = plan.sources.shift();
      if (!current) return fail(plan.problem);
      converted ||= current === "converted";
      video.src = current === "original" ? contentUrl(item.id) : streamUrl(item.id);
    };
    const onMetadata = () => {
      if (video.videoWidth > 0) return ready();
      // The sound can be played but not the picture, and no error event follows (spike S4).
      video.pause();
      playNext();
    };
    const onError = async () => {
      // The file itself may be gone, which no other source can help with.
      const problem = await findProblem(item.id, "video");
      if (abort.signal.aborted) return;
      if (problem === "unplayable") playNext();
      else fail(problem);
    };
    video.addEventListener("loadedmetadata", onMetadata);
    video.addEventListener("error", onError);
    void planPlayback(item.id, video, abort.signal).then((found) => {
      if (abort.signal.aborted) return;
      plan = found;
      playNext();
    });
    return () => {
      // Without all three steps the browser may keep playing and downloading (spec 10.7).
      abort.abort();
      video.removeEventListener("loadedmetadata", onMetadata);
      video.removeEventListener("error", onError);
      video.pause();
      video.removeAttribute("src");
      video.load();
      if (converted) leaveStream();
    };
  }, [item.id]);
  return (
    <video
      ref={ref}
      className={styles.video}
      preload="metadata"
      poster={poster}
      aria-label={item.name}
      // A click gives it the focus, and with that the arrow keys.
      tabIndex={-1}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    />
  );
}
