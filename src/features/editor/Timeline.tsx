"use client";

// The strip under the tool panel (spec 18.3, brand 8.7): pictures, removed sections with their
// handles, the playhead, and where a copied part would start.
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { resultRanges } from "@/shared/editing/project";
import { totalMs, type TimeRange } from "@/shared/editing/ranges";
import { formatDuration } from "../browser/text";
import { FrameLoader, frameStep } from "../viewer/frameLoader";
import { sectionsOf, type EditAction, type EditState } from "./editState";
import styles from "./editor.module.css";
import { formatEditTime } from "./timeText";
import { lengthSummary } from "./wording";

/** Pictures are 48 px high at 16:9. */
const PICTURE_WIDTH = (48 * 16) / 9;
/** A press that moves less than this is a click, which moves the playhead. */
const DRAG_PX = 4;
/** The two handles of a section stay this far apart. */
const MIN_SECTION_MS = 100;
/** "Removed" is shown on sections at least this wide. */
const LABEL_PX = 72;

/** Full seconds, as in the video controls. */
const clock = (ms: number) => formatDuration(Math.floor(ms / 1000) * 1000);
const percent = (ms: number, durationMs: number) => `${(ms / durationMs) * 100}%`;

export function Timeline({
  mediaId,
  state,
  dispatch,
  timeMs,
  keyframeMs,
  onSeek,
}: {
  mediaId: string;
  state: EditState;
  dispatch: (action: EditAction) => void;
  /** The playhead. */
  timeMs: number;
  /** Where a copied part starts, when that is not the start of the video. */
  keyframeMs: number | null;
  onSeek: (ms: number) => void;
}) {
  const { durationMs, selected } = state;
  const sections = sectionsOf(state);
  const strip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = strip.current!;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pictures = usePictures(mediaId, durationMs, width);

  const toMs = (clientX: number) => {
    const { left, width: w } = strip.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (clientX - left) / w)) * durationMs);
  };
  const [pointed, setPointed] = useState<number | null>(null);
  const press = useRef<{ x: number; ms: number } | null>(null);
  const [creating, setCreating] = useState<TimeRange | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { x: e.clientX, ms: toMs(e.clientX) };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const ms = toMs(e.clientX);
    setPointed(ms);
    const from = press.current;
    if (from && (creating || Math.abs(e.clientX - from.x) > DRAG_PX))
      setCreating({ startMs: Math.min(from.ms, ms), endMs: Math.max(from.ms, ms) });
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const from = press.current;
    if (!from) return;
    press.current = null;
    setCreating(null);
    if (creating) {
      // Dragging across the strip removes what it covered (spec 18.4).
      if (creating.endMs > creating.startMs) dispatch({ type: "add", range: creating });
      return;
    }
    const ms = toMs(e.clientX);
    const at = sections.findIndex((r) => r.startMs <= ms && ms < r.endMs);
    dispatch({ type: "select", index: at === -1 ? null : at });
    onSeek(ms);
  };

  const resultMs = totalMs(resultRanges(state.project, durationMs));
  return (
    <div className={styles.timeline}>
      <div
        ref={strip}
        className={styles.strip}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          press.current = null;
          setCreating(null);
        }}
        onPointerLeave={() => setPointed(null)}
      >
        <div className={styles.pictures} aria-hidden="true">
          {pictures.map((url, i) => (
            <span key={i}>
              {url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt="" draggable={false} />
              ) : null}
            </span>
          ))}
        </div>
        {sections.map((r, i) => (
          <div
            key={i}
            className={styles.removed}
            style={{
              left: percent(r.startMs, durationMs),
              width: percent(r.endMs - r.startMs, durationMs),
            }}
            aria-current={selected === i}
            aria-hidden="true"
          >
            {((r.endMs - r.startMs) / durationMs) * width >= LABEL_PX ? (
              <span className={styles.removedLabel}>Removed</span>
            ) : null}
          </div>
        ))}
        {creating ? (
          <div
            className={styles.creating}
            style={{
              left: percent(creating.startMs, durationMs),
              width: percent(creating.endMs - creating.startMs, durationMs),
            }}
          />
        ) : null}
        {keyframeMs !== null ? (
          <div className={styles.keyframe} style={{ left: percent(keyframeMs, durationMs) }} />
        ) : null}
        <div
          className={styles.playhead}
          style={{ left: percent(Math.min(timeMs, durationMs), durationMs) }}
        />
        {sections.flatMap((r, i) =>
          (["start", "end"] as const).map((edge) => (
            <Handle
              key={`${i}${edge}`}
              index={i}
              edge={edge}
              range={r}
              durationMs={durationMs}
              frameMs={state.frameMs}
              toMs={toMs}
              dispatch={dispatch}
            />
          )),
        )}
        {pointed !== null ? (
          <span
            className={styles.pointed}
            style={{ left: percent(pointed, durationMs) }}
            aria-hidden="true"
          >
            {clock(pointed)}
          </span>
        ) : null}
      </div>
      <div className={styles.summary}>
        <span>{lengthSummary(durationMs, resultMs)}</span>
        <span>{clock(timeMs)}</span>
      </div>
    </div>
  );
}

/** One end of a removed section: a slider for the pointer and the keys (spec 18.3). */
function Handle({
  index,
  edge,
  range,
  durationMs,
  frameMs,
  toMs,
  dispatch,
}: {
  index: number;
  edge: "start" | "end";
  range: TimeRange;
  durationMs: number;
  frameMs: number;
  toMs: (clientX: number) => number;
  dispatch: (action: EditAction) => void;
}) {
  const ms = edge === "start" ? range.startMs : range.endMs;
  const dragging = useRef(false);
  // The other handle of the section is never passed.
  const limit = (to: number) =>
    edge === "start"
      ? Math.max(0, Math.min(to, range.endMs - MIN_SECTION_MS))
      : Math.min(durationMs, Math.max(to, range.startMs + MIN_SECTION_MS));
  const move = (to: number, merge: boolean) =>
    dispatch({ type: "move", index, edge, ms: Math.round(limit(to)), merge });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = e.shiftKey ? 1000 : frameMs;
    move(ms + (e.key === "ArrowRight" ? step : -step), true);
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      className={styles.handle}
      style={{ left: percent(ms, durationMs) }}
      aria-label={`${edge === "start" ? "Start" : "End"} of section ${index + 1}`}
      aria-valuemin={0}
      aria-valuemax={durationMs / 1000}
      aria-valuenow={ms / 1000}
      aria-valuetext={formatEditTime(ms)}
      onFocus={() => dispatch({ type: "select", index })}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // Not a press on the strip under it.
        e.stopPropagation();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        dragging.current = true;
        dispatch({ type: "select", index });
      }}
      onPointerMove={(e) => {
        if (dragging.current) move(toMs(e.clientX), false);
      }}
      onPointerUp={(e) => {
        if (!dragging.current) return;
        e.stopPropagation();
        dragging.current = false;
        // Sections that now touch become one once the handle is let go.
        dispatch({ type: "merge" });
      }}
    />
  );
}

/**
 * The strip's pictures, from the seek bar route (spec 12.4): as many as fit, at evenly spaced
 * times, asked for one at a time and kept until Edit mode ends. Null where none has arrived.
 */
function usePictures(mediaId: string, durationMs: number, width: number): (string | null)[] {
  // Nothing is asked for until the strip has a width.
  const count = width ? Math.max(1, Math.round(width / PICTURE_WIDTH)) : 0;
  const times = useMemo(
    () => Array.from({ length: count }, (_, i) => ((i + 0.5) * durationMs) / count / 1000),
    [count, durationMs],
  );
  const loader = useRef<FrameLoader | null>(null);
  const [pictures, setPictures] = useState<(string | null)[]>([]);
  // Called after every answer: shows what is there and asks for the next one missing.
  const next = useEffectEvent(() => {
    const frames = loader.current;
    if (!frames) return;
    const urls = times.map((t) => frames.exactly(t));
    setPictures(urls.map((u) => (u === "loading" ? null : u)));
    const missing = urls.indexOf("loading");
    frames.want(missing === -1 ? null : times[missing]!);
  });
  useEffect(() => {
    const frames = new FrameLoader(mediaId, frameStep(durationMs / 1000), () => next());
    loader.current = frames;
    next();
    return () => {
      loader.current = null;
      frames.close();
    };
  }, [mediaId, durationMs]);
  useEffect(() => next(), [times]);
  return width ? pictures : [];
}
