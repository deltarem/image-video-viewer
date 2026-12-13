"use client";

import {
  ChevronLeft24Regular,
  ChevronRight24Regular,
  Dismiss20Regular,
  ErrorCircle48Regular,
} from "../ui/icons";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import type { MediaItem, MediaOrder } from "@/shared/api";
import { errorMessage, isRootChanged } from "../browser/api";
import type { MediaSelection } from "../browser/mediaPages";
import { markViewer } from "../browser/perf";
import { formatCount } from "../browser/text";
import { Button, Spinner } from "../ui/controls";
import { ImageSlide, type SlideKeys } from "./ImageSlide";
import { ProblemMessage, StageMessage } from "./problems";
import { useCarousel } from "./useCarousel";
import { useKeepFocus } from "./useKeepFocus";
import { useViewerLease } from "./useViewerLease";
import { VideoSlide } from "./VideoSlide";
import styles from "./viewer.module.css";
import type { Size } from "./zoom";

/** Slides passed faster than this are not read out one by one. */
const ANNOUNCE_MS = 200;

export type Viewed = { index: number; item: MediaItem };

export type MediaCarouselDialogProps = {
  selection: MediaSelection;
  /** The grid's order when the viewer opened. It stays as it is until the viewer closes. */
  order: MediaOrder;
  opener: Viewed;
  gridTotal: number;
  scanning: boolean;
  discoveredCount: number;
  /** Receives the last item that was on screen. */
  onClose: (last: Viewed) => void;
  onRefresh: () => void;
  onChangeRoot: () => void;
  /** Shown under the top bar: the rest of the page cannot be seen or used meanwhile. */
  banner?: ReactNode;
};

/** The full-size viewer (spec 10, brand 8.4). */
export function MediaCarouselDialog({
  selection,
  order,
  opener,
  gridTotal,
  scanning,
  discoveredCount,
  onClose,
  onRefresh,
  onChangeRoot,
  banner,
}: MediaCarouselDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const keys = useRef<SlideKeys>(null);
  const titleId = useId();
  const [size, setSize] = useState<Size | null>(null);
  const [announced, setAnnounced] = useState("");

  const carousel = useCarousel({
    selection,
    order,
    startIndex: opener.index,
    gridTotal,
    scanning,
    discoveredCount,
  });
  const { index, total, itemAt } = carousel;
  const itemFor = (i: number) => itemAt(i) ?? (i === opener.index ? opener.item : undefined);
  const item = itemFor(index);
  const atStart = index === 0;
  const atEnd = index >= total - 1;
  const position = `${formatCount(index + 1)} of ${formatCount(total)}${scanning ? " found so far" : ""}`;

  useViewerLease();

  useLayoutEffect(() => {
    const el = dialog.current!;
    if (!el.open) el.showModal();
    close.current!.focus();
    const area = stage.current!;
    const update = () => setSize({ width: area.clientWidth, height: area.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  const last = useRef(opener);
  useEffect(() => {
    if (item) last.current = { index, item };
  }, [index, item]);

  // Read out on every slide, but not when only the total grows during a scan.
  const announce = useEffectEvent(() => {
    if (item) setAnnounced(`${item.name}, ${position}`);
  });
  const itemId = item?.id;
  useEffect(() => {
    if (!itemId) return;
    const timer = setTimeout(announce, ANNOUNCE_MS);
    return () => clearTimeout(timer);
  }, [itemId, index]);

  useKeepFocus(dialog);

  const go = (step: 1 | -1) => {
    if (step === 1 ? atEnd : atStart) return;
    markViewer("slide");
    carousel.go(step);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    // Browsers leave fullscreen on Escape without telling the page. Should the key arrive here
    // after all, it must not close the viewer as well.
    if (e.key === "Escape" && document.fullscreenElement) {
      e.preventDefault();
      void document.exitFullscreen();
      return;
    }
    // Where the player has no use for an arrow key, as in the volume slider, the key is not ours.
    if ((e.target as HTMLElement).closest("video, input, select, textarea")) return;
    if (keys.current?.onKey(e.key)) e.preventDefault();
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      go(e.key === "ArrowRight" ? 1 : -1);
    }
  };

  const leaveFor = (action: () => void) => () => {
    dialog.current!.close();
    action();
  };
  const unavailableActions = (
    <div className={styles.messageActions}>
      <Button onClick={leaveFor(onRefresh)}>Refresh</Button>
      <Button onClick={leaveFor(onChangeRoot)}>Change root</Button>
    </div>
  );

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose(last.current);
      }}
    >
      <div className={styles.top}>
        <header className={styles.bar}>
          <div className={styles.title}>
            <h2 id={titleId} title={item?.name}>
              {item?.name ?? "Loading"}
            </h2>
            {item?.relativeFolder ? <p title={item.relativeFolder}>{item.relativeFolder}</p> : null}
          </div>
          <p className={styles.position}>{position}</p>
          <button
            ref={close}
            type="button"
            className={`${styles.iconButton} ${styles.close}`}
            aria-label="Close"
            title="Close (Esc)"
            onClick={() => dialog.current!.close()}
          >
            <Dismiss20Regular />
          </button>
        </header>
        {banner}
      </div>

      <div className={styles.body}>
        <div ref={stage} className={styles.stage} />
        {size
          ? [index - 1, index, index + 1].map((i) => {
              const at = itemFor(i);
              return at ? (
                <Slide
                  key={at.id}
                  item={at}
                  active={i === index}
                  stage={size}
                  keys={i === index ? keys : undefined}
                  unavailableActions={unavailableActions}
                />
              ) : null;
            })
          : null}
        {item || isRootChanged(carousel.error) ? null : carousel.error ? (
          <div className={styles.slide} data-active>
            <StageMessage
              icon={<ErrorCircle48Regular />}
              actions={<Button onClick={carousel.retry}>Retry</Button>}
            >
              {errorMessage(carousel.error)}
            </StageMessage>
          </div>
        ) : (
          <div className={styles.slide} data-active>
            <span className={styles.loading}>
              <Spinner large label="Loading" />
            </span>
          </div>
        )}
        <button
          type="button"
          className={`${styles.nav} ${styles.previous}`}
          aria-label="Previous"
          title="Previous (Left arrow)"
          disabled={atStart}
          onClick={() => go(-1)}
        >
          <ChevronLeft24Regular />
        </button>
        <button
          type="button"
          className={`${styles.nav} ${styles.next}`}
          aria-label="Next"
          title="Next (Right arrow)"
          disabled={atEnd}
          onClick={() => go(1)}
        >
          <ChevronRight24Regular />
        </button>
      </div>

      <p className={styles.srOnly} role="status" aria-live="polite">
        {announced}
      </p>
    </dialog>
  );
}

function Slide({
  item: latest,
  ...rest
}: {
  item: MediaItem;
  active: boolean;
  stage: Size;
  keys: Ref<SlideKeys> | undefined;
  unavailableActions: ReactNode;
}) {
  // A page read again during a scan brings new item objects with the same id. The slide keeps the
  // first one, so the picture on screen is never loaded a second time.
  const [item] = useState(latest);
  if (item.availability === "online_only")
    return rest.active ? (
      <div className={styles.slide} data-active>
        <ProblemMessage problem="online_only" />
      </div>
    ) : null;
  return item.kind === "video" ? (
    <VideoSlide item={item} active={rest.active} unavailableActions={rest.unavailableActions} />
  ) : (
    <ImageSlide item={item} {...rest} />
  );
}
