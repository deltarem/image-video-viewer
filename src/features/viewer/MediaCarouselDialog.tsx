"use client";

import {
  ChevronLeft24Regular,
  ChevronRight24Regular,
  Dismiss20Regular,
  Edit20Regular,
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
import type { ExportStatus } from "@/shared/editing/api";
import { isCopyable } from "@/shared/editing/formats";
import { ERRORS } from "@/shared/errors";
import { errorMessage, isRootChanged } from "../browser/api";
import type { MediaSelection } from "../browser/mediaPages";
import { markViewer } from "../browser/perf";
import { formatCount } from "../browser/text";
import { DiscardDialog, EditActions, EditArea, useLeaveWarning } from "../editor/EditMode";
import { ExportDialog } from "../editor/ExportDialog";
import { changed, startEditing, useEditor } from "../editor/editState";
import { NEEDS_TOOLS } from "../editor/wording";
import { Button, Spinner } from "../ui/controls";
import { ImageSlide, type SlideKeys } from "./ImageSlide";
import { ProblemMessage, problemText, StageMessage } from "./problems";
import { useCarousel } from "./useCarousel";
import { useKeepFocus } from "./useKeepFocus";
import { useViewerLease } from "./useViewerLease";
import { VideoSlide, type PlayerReport } from "./VideoSlide";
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
  const [player, setPlayer] = useState<PlayerReport | null>(null);
  // Edit mode (spec 18.1): null while viewing.
  const [edit, editDispatch] = useEditor();
  const [asking, setAsking] = useState<"discard" | "export" | null>(null);
  const [exporting, setExporting] = useState(false);
  /** An export was saved inside the root: Refresh once the viewer has closed (spec 18.8). */
  const refreshOnClose = useRef(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const firstTab = useRef<HTMLButtonElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);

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
  const current = item && player?.mediaId === item.id ? player : null;
  const editing = edit !== null;
  const blocked = item ? editBlock(item, current) : null;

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
  useLeaveWarning((edit !== null && changed(edit)) || exporting);

  // Entering Edit mode puts the focus on the tools, and leaving it back on **Edit**.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (editing) firstTab.current?.focus();
    else if (wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const startEdit = () => {
    if (!item || !current?.durationMs || blocked !== false) return;
    editDispatch({
      type: "start",
      state: startEditing(
        item.id,
        { durationMs: current.durationMs, frameRate: current.frameRate },
        isCopyable(item.name),
      ),
    });
  };
  const endEdit = () => {
    setAsking(null);
    editDispatch({ type: "end" });
  };
  /** **Cancel**, Escape: ask first if something has changed. */
  const leaveEdit = () => {
    if (edit && changed(edit)) setAsking("discard");
    else endEdit();
  };
  const closeExport = () => {
    setAsking(null);
    exportButton.current?.focus();
  };
  const exported = (status: ExportStatus) => {
    if (status.insideRoot) refreshOnClose.current = true;
    endEdit();
  };

  const go = (step: 1 | -1) => {
    if (step === 1 ? atEnd : atStart) return;
    markViewer("slide");
    carousel.go(step);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
    // The dialogs of Edit mode handle their own keys.
    if ((e.target as HTMLElement).closest("dialog") !== e.currentTarget) return;
    // Browsers leave fullscreen on Escape without telling the page. Should the key arrive here
    // after all, it must not close the viewer as well.
    if (e.key === "Escape" && document.fullscreenElement) {
      e.preventDefault();
      void document.exitFullscreen();
      return;
    }
    if (e.key === "Escape" && editing) {
      // Leaves Edit mode, not the viewer.
      e.preventDefault();
      leaveEdit();
      return;
    }
    // Where the player has no use for an arrow key, as in the volume slider, the key is not ours.
    if ((e.target as HTMLElement).closest("video, input, select, textarea")) return;
    if (keys.current?.onKey(e.key)) e.preventDefault();
    else if (!editing && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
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
      data-editing={editing || undefined}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        // Escape that did not come through onKeyDown: Edit mode is left, not the viewer.
        if (!editing || e.target !== e.currentTarget) return;
        e.preventDefault();
        leaveEdit();
      }}
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        onClose(last.current);
        if (refreshOnClose.current) onRefresh();
      }}
    >
      <div className={styles.top}>
        <header className={styles.bar}>
          <div className={styles.title}>
            <h2 id={titleId} title={item?.name}>
              {item?.name ?? "Loading"}
            </h2>
            {editing ? (
              <p>Editing</p>
            ) : item?.relativeFolder ? (
              <p title={item.relativeFolder}>{item.relativeFolder}</p>
            ) : null}
          </div>
          {editing ? <span /> : <p className={styles.position}>{position}</p>}
          {editing ? (
            <EditActions
              exportButton={exportButton}
              onCancel={leaveEdit}
              onExport={() => setAsking("export")}
            />
          ) : (
            <div className={styles.barActions}>
              {item?.kind === "video" ? (
                <Button
                  ref={editButton}
                  icon={<Edit20Regular />}
                  disabled={blocked !== false}
                  title={typeof blocked === "string" ? blocked : "Edit"}
                  onClick={startEdit}
                >
                  Edit
                </Button>
              ) : null}
              <button
                ref={close}
                type="button"
                className={styles.iconButton}
                aria-label="Close"
                title="Close (Esc)"
                onClick={() => dialog.current!.close()}
              >
                <Dismiss20Regular />
              </button>
            </div>
          )}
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
                  onPlayer={setPlayer}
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
        {editing ? null : (
          <>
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
          </>
        )}
      </div>

      {edit && item && current?.video ? (
        <EditArea
          mediaId={item.id}
          video={current.video}
          state={edit}
          dispatch={editDispatch}
          firstTab={firstTab}
        />
      ) : null}
      {edit && asking === "discard" ? (
        <DiscardDialog onDiscard={endEdit} onKeep={() => setAsking(null)} />
      ) : null}
      {edit && item && asking === "export" ? (
        <ExportDialog
          item={item}
          state={edit}
          dispatch={editDispatch}
          onClose={closeExport}
          onDone={exported}
          onRunning={setExporting}
        />
      ) : null}

      <p className={styles.srOnly} role="status" aria-live="polite">
        {announced}
      </p>
    </dialog>
  );
}

/**
 * Why **Edit** cannot be used: a reason for its title, true while the video is not ready, or false
 * when it can (spec 18.1).
 */
function editBlock(item: MediaItem, player: PlayerReport | null): string | boolean {
  if (item.availability === "online_only") return ERRORS.online_only.message;
  if (!player) return true;
  if (player.problem)
    return player.problem === "needs_tools" ? NEEDS_TOOLS : problemText(player.problem);
  if (player.tools === false) return NEEDS_TOOLS;
  return !player.ready || !player.video || !player.durationMs;
}

function Slide({
  item: latest,
  onPlayer,
  ...rest
}: {
  item: MediaItem;
  active: boolean;
  stage: Size;
  keys: Ref<SlideKeys> | undefined;
  unavailableActions: ReactNode;
  onPlayer: (report: PlayerReport) => void;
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
    <VideoSlide
      item={item}
      active={rest.active}
      unavailableActions={rest.unavailableActions}
      onPlayer={onPlayer}
    />
  ) : (
    <ImageSlide item={item} {...rest} />
  );
}
