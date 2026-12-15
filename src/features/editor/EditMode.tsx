"use client";

// Edit mode inside the viewer (spec 18.1, brand 8.7): the area under the video controls, and the
// question before changes are thrown away.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, type Ref } from "react";
import { removedRanges, resultRanges } from "@/shared/editing/project";
import { Button } from "../ui/controls";
import { seekTo, skipRemoved, usePlayback } from "../viewer/playerActions";
import { keyframeNear, useSettled } from "./api";
import type { EditAction, EditState } from "./editState";
import styles from "./editor.module.css";
import { Modal } from "./Modal";
import { Timeline } from "./Timeline";
import { ToolBar } from "./ToolBar";

export function EditArea({
  mediaId,
  video,
  state,
  dispatch,
  firstTab,
}: {
  mediaId: string;
  video: HTMLVideoElement;
  state: EditState;
  dispatch: (action: EditAction) => void;
  firstTab: Ref<HTMLButtonElement>;
}) {
  const playback = usePlayback(video);
  const timeMs = (playback?.time ?? video.currentTime) * 1000;
  usePreview(video, state);
  const keyframeMs = useCopyStart(mediaId, state);
  return (
    <section className={styles.area} aria-label="Editing">
      <ToolBar state={state} dispatch={dispatch} timeMs={timeMs} firstTab={firstTab} />
      <Timeline
        mediaId={mediaId}
        state={state}
        dispatch={dispatch}
        timeMs={timeMs}
        keyframeMs={keyframeMs}
        onSeek={(ms) => seekTo(video, ms / 1000)}
      />
    </section>
  );
}

/** **Preview result**: playback jumps over the removed sections (spec 18.4). */
function usePreview(video: HTMLVideoElement, state: EditState) {
  const removed = JSON.stringify(state.preview ? removedRanges(state.project) : []);
  useEffect(() => {
    const ranges = JSON.parse(removed) as ReturnType<typeof removedRanges>;
    return ranges.length ? skipRemoved(video, ranges) : undefined;
  }, [video, removed]);
}

/** Where a copied part starts: the keyframe nearest to the first time kept (spec 18.4). */
function useCopyStart(mediaId: string, state: EditState): number | null {
  const copy = state.cutMode === "copy";
  const first = copy ? (resultRanges(state.project, state.durationMs)[0]?.startMs ?? 0) : 0;
  const near = useSettled(first);
  const keyframe = useQuery({
    queryKey: ["keyframe", mediaId, near],
    queryFn: ({ signal }) => keyframeNear(mediaId, near, signal),
    enabled: copy && near > 0,
    staleTime: Infinity,
  });
  return copy && near > 0 ? (keyframe.data?.ms ?? null) : null;
}

/** The top bar's buttons in Edit mode. */
export function EditActions({
  exportButton,
  onCancel,
  onExport,
}: {
  exportButton: Ref<HTMLButtonElement>;
  onCancel: () => void;
  onExport: () => void;
}) {
  return (
    <div className={styles.actions}>
      <Button onClick={onCancel}>Cancel</Button>
      <Button ref={exportButton} variant="primary" onClick={onExport}>
        Save as…
      </Button>
    </div>
  );
}

export function DiscardDialog({
  onDiscard,
  onKeep,
}: {
  onDiscard: () => void;
  onKeep: () => void;
}) {
  const titleId = useId();
  return (
    <Modal labelledBy={titleId} small onCancel={onKeep}>
      <h3 id={titleId}>Discard your changes?</h3>
      <div className={styles.foot}>
        <Button onClick={onDiscard}>Discard</Button>
        <Button variant="primary" data-autofocus onClick={onKeep}>
          Keep editing
        </Button>
      </div>
    </Modal>
  );
}

/** Leaving or reloading the page asks first (spec 18.1). */
export function useLeaveWarning(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [on]);
}
