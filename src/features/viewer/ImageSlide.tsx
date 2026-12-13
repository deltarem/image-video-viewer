"use client";

import { Add20Regular, Subtract20Regular } from "@fluentui/react-icons";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import type { MediaItem } from "@/shared/api";
import { useThumbnail } from "../browser/useThumbnail";
import { Button, Spinner } from "../ui/controls";
import { ORIGINAL_DELAY_MS, Preview, useDelayed, useSettledMark } from "./Preview";
import { contentUrl, findProblem, ProblemMessage, type Problem } from "./problems";
import { useKeepFocus } from "./useKeepFocus";
import styles from "./viewer.module.css";
import {
  clampView,
  fill,
  fit,
  FIT,
  MAX_ZOOM,
  panByKey,
  ZOOM_STEP,
  zoomAt,
  type Size,
  type View,
} from "./zoom";

/** Thumbnails are at most this wide and high, and never enlarged. */
const THUMBNAIL_SIZE = 360;
/** Width kept free on both sides of a fitted picture for Previous and Next. */
export const GUTTER = 72;

/** Lets the dialog offer a key press to the slide first. Returns whether the slide used it. */
export type SlideKeys = { onKey: (key: string) => boolean };

/**
 * One photo (spec 10.3). Neighbours are mounted too, hidden and with their thumbnail only, so a
 * slide change shows a picture in the next frame.
 */
export function ImageSlide({
  item,
  active,
  stage,
  keys,
  unavailableActions,
}: {
  item: MediaItem;
  active: boolean;
  stage: Size;
  keys: Ref<SlideKeys> | undefined;
  unavailableActions: ReactNode;
}) {
  const thumb = useThumbnail(item, false, active ? "active" : "neighbour");
  const [thumbSize, setThumbSize] = useState<Size | null>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [decoded, setDecoded] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [view, setView] = useState<View>(FIT);
  const [dragging, setDragging] = useState(false);
  const pointer = useRef({ x: 0, y: 0 });

  // Leaving a slide gives back the original and the zoom.
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    setNatural(null);
    setDecoded(false);
    setProblem(null);
    setView(FIT);
    setDragging(false);
  }

  const started = useDelayed(active, ORIGINAL_DELAY_MS);
  useSettledMark(active, thumbSize !== null);

  const box = { width: Math.max(1, stage.width - GUTTER * 2), height: Math.max(1, stage.height) };
  // A thumbnail at its full size stands for a larger original, so it may fill the box. A smaller
  // one has the size of the original.
  const small = thumbSize && Math.max(thumbSize.width, thumbSize.height) < THUMBNAIL_SIZE;
  const fitted = natural
    ? fit(natural, box)
    : thumbSize
      ? small
        ? fit(thumbSize, box)
        : fill(thumbSize, box)
      : null;
  const shown = fitted ? clampView(view, fitted, stage) : FIT;

  const zoom = (factor: number, point = { x: 0, y: 0 }) => {
    if (fitted) setView((v) => zoomAt(clampView(v, fitted, stage), factor, point, fitted, stage));
  };
  useImperativeHandle(keys, () => ({
    onKey: (key) => {
      if (problem) return false;
      if (key === "+" || key === "=") zoom(ZOOM_STEP);
      else if (key === "-") zoom(1 / ZOOM_STEP);
      else if (key === "0") setView(FIT);
      else {
        // Arrow keys move around in an enlarged picture and change slides otherwise (spec 10.4).
        const next = shown.scale > 1 && fitted ? panByKey(key, shown, fitted, stage) : null;
        if (!next) return false;
        setView(next);
      }
      return true;
    },
  }));

  // React's own wheel listeners are passive, and Ctrl with the wheel would zoom the whole page.
  const surface = useRef<HTMLDivElement>(null);
  useKeepFocus(surface);
  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault();
    const r = surface.current!.getBoundingClientRect();
    const pixels = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1);
    zoom(Math.exp(-pixels * (e.ctrlKey ? 0.01 : 0.002)), {
      x: e.clientX - r.left - r.width / 2,
      y: e.clientY - r.top - r.height / 2,
    });
  });
  useEffect(() => {
    if (!active) return;
    const el = surface.current!;
    const listener = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", listener, { passive: false });
    return () => el.removeEventListener("wheel", listener);
  }, [active]);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || shown.scale <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointer.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging || !fitted) return;
    const moved = { x: e.clientX - pointer.current.x, y: e.clientY - pointer.current.y };
    pointer.current = { x: e.clientX, y: e.clientY };
    setView((v) => clampView({ ...v, x: v.x + moved.x, y: v.y + moved.y }, fitted, stage));
  };

  const loading = active && !decoded && !problem;
  return (
    <>
      <div
        ref={surface}
        className={styles.slide}
        data-active={active || undefined}
        data-zoomed={shown.scale > 1 || undefined}
        data-dragging={dragging || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
      >
        {problem ? (
          <ProblemMessage
            problem={problem}
            actions={problem === "unavailable" ? unavailableActions : null}
          />
        ) : (
          <div
            className={styles.picture}
            style={{
              width: fitted?.width ?? 0,
              height: fitted?.height ?? 0,
              transform: `translate(-50%, -50%) translate(${shown.x}px, ${shown.y}px) scale(${shown.scale})`,
            }}
          >
            {thumb.url && !decoded ? (
              <Preview url={thumb.url} onSize={setThumbSize} onError={thumb.onError} />
            ) : null}
            {started ? (
              <Original
                item={item}
                visible={decoded}
                onSize={setNatural}
                onDecoded={() => setDecoded(true)}
                onProblem={setProblem}
              />
            ) : null}
          </div>
        )}
        {loading ? (
          <span className={styles.loading}>
            <Spinner large label="Loading" />
          </span>
        ) : null}
      </div>
      {active && !problem ? (
        <div className={styles.zoomBar} role="group" aria-label="Zoom">
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Zoom out"
            title="Zoom out (-)"
            disabled={!fitted || shown.scale <= 1}
            onClick={() => zoom(1 / ZOOM_STEP)}
          >
            <Subtract20Regular />
          </button>
          <span className={styles.zoomLevel}>{Math.round(shown.scale * 100)}%</span>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={!fitted || shown.scale >= MAX_ZOOM}
            onClick={() => zoom(ZOOM_STEP)}
          >
            <Add20Regular />
          </button>
          <Button
            variant="ghost"
            title="Reset zoom (0)"
            disabled={shown.scale <= 1}
            onClick={() => setView(FIT)}
          >
            Reset
          </Button>
        </div>
      ) : null}
    </>
  );
}

/** The original file. It stays invisible until it is decoded, then replaces the thumbnail. */
function Original({
  item,
  visible,
  onSize,
  onDecoded,
  onProblem,
}: {
  item: MediaItem;
  visible: boolean;
  onSize: (size: Size) => void;
  onDecoded: () => void;
  onProblem: (problem: Problem) => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const report = useEffectEvent((what: Size | "decoded" | Problem) => {
    if (what === "decoded") onDecoded();
    else if (typeof what === "string") onProblem(what);
    else onSize(what);
  });
  useEffect(() => {
    const img = ref.current!;
    let gone = false;
    let frame = 0;
    const size = () => ({ width: img.naturalWidth, height: img.naturalHeight });
    img.src = contentUrl(item.id);
    // The size is known from the first bytes, long before the picture is complete.
    const watchSize = () => {
      if (img.naturalWidth) report(size());
      else frame = requestAnimationFrame(watchSize);
    };
    frame = requestAnimationFrame(watchSize);
    img.decode().then(
      () => {
        if (gone) return;
        report(size());
        report("decoded");
      },
      async () => {
        if (gone) return;
        const problem = await findProblem(item.id, "image");
        if (!gone) report(problem);
      },
    );
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      img.removeAttribute("src");
    };
  }, [item.id]);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={ref}
      className={styles.original}
      data-visible={visible || undefined}
      alt={item.name}
      draggable={false}
    />
  );
}
