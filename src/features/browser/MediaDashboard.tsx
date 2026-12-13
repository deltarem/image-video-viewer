"use client";

import {
  ArrowClockwise20Regular,
  ErrorCircle20Regular,
  FolderArrowRight20Regular,
  Info20Regular,
  Warning20Regular,
} from "../ui/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type {
  ActiveRoot,
  FolderResponse,
  RefreshRequest,
  RefreshResponse,
  StatusResponse,
} from "@/shared/api";
import { Banner, Button, Switch } from "../ui/controls";
import { apiGet, apiPost, errorMessage, isRootChanged } from "./api";
import { Breadcrumbs } from "./Breadcrumbs";
import { folderKey, FolderTree } from "./FolderTree";
import styles from "./MediaDashboard.module.css";
import { MediaGrid } from "./MediaGrid";
import { MoreMenu } from "./MoreMenu";
import { announceRoot, useOutdated, type Outdated } from "./openRoot";
import { markFolderSelected } from "./perf";
import { ScanStatus, useScanStatus } from "./ScanStatus";
import { sessionQuery, useSession } from "./session";
import { FOLDER_SKIP_TOOLTIP, formatCount } from "./text";
import { canRetry, usePickRoot, type PickRootState } from "./usePickRoot";
import { Welcome } from "./Welcome";

const TREE_MIN = 200;
const TREE_MAX = 480;

/** Top-level screen: welcome before a root is chosen, the dashboard after (spec 5.1, 9). */
export function MediaDashboard() {
  const queryClient = useQueryClient();
  const session = useSession();
  // Later answers of the session route may name another root, which another tab has opened. This
  // tab only moves there when it is told to (spec 9.8).
  const [root, setRoot] = useState<ActiveRoot | null | undefined>(undefined);
  if (root === undefined && session.data) setRoot(session.data.activeRoot);
  // Starts on in every session and survives folder and root changes (spec 9.4).
  const [includeSubfolders, setIncludeSubfolders] = useState(true);
  // Off in every session: folders are how the archive is organised (spec 9.9).
  const [sortByDate, setSortByDate] = useState(false);
  const outdated = useOutdated(root ?? null);

  const open = (next: ActiveRoot) => {
    setRoot(next);
    announceRoot(next);
  };
  const picker = usePickRoot(session.data?.csrfToken, open);

  // A new root or generation ends the requests and drops the answers of the old one (spec 6.6).
  const rootId = root?.rootId;
  const generation = root?.generation;
  useEffect(() => {
    queryClient.removeQueries({
      predicate: ({ queryKey: key }) =>
        key.length > 1 && (key[1] !== rootId || key[2] !== generation),
    });
  }, [queryClient, rootId, generation]);

  const loadIt = useMutation({
    mutationFn: () => queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 }),
    onSuccess: (now) => setRoot(now.activeRoot),
  });

  if (session.isPending) return <div className={styles.loading} />;
  if (session.isError && !session.data) {
    return (
      <div className={styles.fatal}>
        <Banner tone="danger" icon={<ErrorCircle20Regular />}>
          The app could not be reached. Check that it is still running, then reload the page.
        </Banner>
      </div>
    );
  }
  if (!root) return <Welcome picker={picker} />;
  return (
    <Dashboard
      root={root}
      csrfToken={session.data.csrfToken}
      onRefreshed={open}
      outdated={outdated}
      onLoadIt={loadIt.mutate}
      picker={picker}
      includeSubfolders={includeSubfolders}
      setIncludeSubfolders={setIncludeSubfolders}
      sortByDate={sortByDate}
      setSortByDate={setSortByDate}
    />
  );
}

/** What is selected in one generation of one root. */
type View = {
  rootId: string;
  generation: number;
  selectedId: string;
  /** After a refresh: the folder to select again once the scan finds it (spec 6.5). */
  restoring: string | null;
  /** That folder, if the scan ended without finding it. */
  missing: string | null;
};

const viewOf = (root: ActiveRoot, restoring: string | null = null): View => ({
  rootId: root.rootId,
  generation: root.generation,
  selectedId: root.rootFolderId,
  restoring,
  missing: null,
});

function Dashboard({
  root,
  csrfToken,
  onRefreshed,
  outdated,
  onLoadIt,
  picker,
  includeSubfolders,
  setIncludeSubfolders,
  sortByDate,
  setSortByDate,
}: {
  root: ActiveRoot;
  csrfToken: string;
  onRefreshed: (root: ActiveRoot) => void;
  outdated: Outdated;
  onLoadIt: () => void;
  picker: PickRootState;
  includeSubfolders: boolean;
  setIncludeSubfolders: (value: boolean) => void;
  sortByDate: boolean;
  setSortByDate: (value: boolean) => void;
}) {
  const [view, setView] = useState(() => viewOf(root));
  const { selectedId, restoring } = view;
  const current = view.rootId === root.rootId && view.generation === root.generation;
  if (!current) setView(viewOf(root));
  const [treeWidth, setTreeWidth] = useState(280);
  const treePanel = useRef<HTMLElement>(null);
  const queryClient = useQueryClient();

  const refresh = useMutation({
    mutationFn: () => {
      // While the last refresh still looks for a folder, this one goes on looking for it.
      const body: RefreshRequest = restoring === null ? { selectedFolderId: selectedId } : {};
      return apiPost<RefreshResponse>(`/api/roots/${root.rootId}/refresh`, csrfToken, body);
    },
    onSuccess: ({ generation, rootFolderId, restorePath }) => {
      const next = { ...root, generation, rootFolderId };
      setView(viewOf(next, restorePath));
      onRefreshed(next);
    },
  });
  const onRefresh = () => {
    // Not a disabled button: that would lose the keyboard focus.
    if (!refresh.isPending) refresh.mutate();
  };

  // This tab's own refresh or pick shows up in a status poll just before its answer arrives.
  const isOutdated = outdated !== null && !refresh.isPending && !picker.waiting;
  const status = useScanStatus(root.rootId, root.generation, outdated === null);
  const scanState = status.data?.status;
  const scanning = scanState ? scanState === "scanning" : true;

  if (current && restoring !== null && status.data) {
    const { restoreFolderId } = status.data;
    if (restoreFolderId) setView({ ...view, selectedId: restoreFolderId, restoring: null });
    else if (scanState === "complete") setView({ ...view, restoring: null, missing: restoring });
  }

  // Tree queries poll only while scanning. When the scan ends, refetch them once so a list read
  // just before the last batch (a small folder can finish within one poll) is not left stale.
  useEffect(() => {
    if (scanState !== "complete" && scanState !== "failed") return;
    void queryClient.invalidateQueries({ queryKey: ["children", root.rootId] });
    void queryClient.invalidateQueries({ queryKey: ["folder", root.rootId] });
  }, [scanState, queryClient, root.rootId]);

  // The button that loaded another root may have gone with it. Don't leave the keyboard nowhere.
  const firstRoot = useRef(true);
  useEffect(() => {
    if (firstRoot.current) firstRoot.current = false;
    // The banner goes just after the root has changed, so wait for that as well.
    else if (outdated === null && document.activeElement === document.body)
      treePanel.current!.querySelector<HTMLElement>("[role=tree]")?.focus();
  }, [root.rootId, root.generation, outdated]);

  const selectFolder = (id: string) => {
    if (id !== selectedId) markFolderSelected();
    setView({ ...view, selectedId: id, restoring: null, missing: null });
  };

  const selected = useQuery({
    queryKey: folderKey(root.rootId, root.generation, selectedId),
    queryFn: ({ signal }) => apiGet<FolderResponse>(`/api/folders/${selectedId}`, signal),
  });

  const tabBanner = isOutdated ? (
    <Banner
      tone="info"
      icon={<Info20Regular />}
      actions={
        <Button variant="primary" onClick={onLoadIt}>
          Load it
        </Button>
      }
    >
      {outdated === "changed"
        ? "The folder was changed in another tab."
        : "The folder was refreshed in another tab."}
    </Banner>
  ) : null;

  return (
    <div className={styles.app}>
      <header className={styles.toolbar}>
        <Breadcrumbs
          rootId={root.rootId}
          generation={root.generation}
          selectedId={selectedId}
          onSelect={selectFolder}
        />
        <div className={styles.actions}>
          <Button
            icon={<FolderArrowRight20Regular />}
            onClick={picker.pick}
            disabled={picker.waiting}
          >
            {picker.waiting ? "Waiting for folder selection…" : "Change root"}
          </Button>
          <Button icon={<ArrowClockwise20Regular />} onClick={onRefresh}>
            Refresh
          </Button>
          <Switch
            checked={includeSubfolders}
            onChange={setIncludeSubfolders}
            label="Include subfolders"
          />
          <Switch checked={sortByDate} onChange={setSortByDate} label="Sort by date" />
        </div>
        <div className={styles.statusArea}>
          {restoring !== null && scanning ? (
            <span className={styles.restoring} role="status" title={restoring}>
              Looking for {restoring}…
            </span>
          ) : null}
          {sortByDate && status.data ? <DatesStatus status={status.data} /> : null}
          <ScanStatus key={`${root.rootId}:${root.generation}`} status={status.data} />
          <MoreMenu />
        </div>
      </header>

      {tabBanner}
      {view.missing !== null ? (
        <Banner
          tone="warning"
          icon={<Warning20Regular />}
          actions={
            <Button variant="ghost" onClick={() => setView({ ...view, missing: null })}>
              Dismiss
            </Button>
          }
        >
          The folder {view.missing} no longer exists.
        </Banner>
      ) : null}
      {refresh.error && !isRootChanged(refresh.error) ? (
        <Banner
          tone="danger"
          icon={<ErrorCircle20Regular />}
          actions={
            <Button variant="ghost" onClick={refresh.reset}>
              Dismiss
            </Button>
          }
        >
          {errorMessage(refresh.error)}
        </Banner>
      ) : null}

      {picker.error ? (
        <Banner
          tone="danger"
          icon={<ErrorCircle20Regular />}
          actions={
            <>
              {canRetry(picker.error) ? <Button onClick={picker.retry}>Retry</Button> : null}
              <Button onClick={picker.pick}>Choose another folder</Button>
              <Button variant="ghost" onClick={picker.dismiss}>
                Dismiss
              </Button>
            </>
          }
        >
          {picker.error.message}
        </Banner>
      ) : null}
      {status.data && !status.data.workerAvailable ? (
        <Banner tone="warning" icon={<Warning20Regular />}>
          Indexing service stopped. Restart the app.
        </Banner>
      ) : null}
      {status.data?.failureCode === "root_unavailable" ? (
        <Banner
          tone="danger"
          icon={<ErrorCircle20Regular />}
          actions={
            <>
              <Button onClick={onRefresh}>Refresh</Button>
              <Button onClick={picker.pick}>Change root</Button>
            </>
          }
        >
          The folder is no longer available. It may have been moved or the drive disconnected.
        </Banner>
      ) : null}

      <div
        className={styles.body}
        style={{ gridTemplateColumns: `${treeWidth}px 4px minmax(0, 1fr)` }}
      >
        <aside className={styles.treePanel} ref={treePanel}>
          <FolderTree
            key={`${root.rootId}:${root.generation}`}
            rootId={root.rootId}
            generation={root.generation}
            rootFolderId={root.rootFolderId}
            rootName={root.displayName}
            scanning={scanning && outdated === null}
            selectedId={selectedId}
            onSelect={selectFolder}
          />
        </aside>
        <Splitter width={treeWidth} onChange={setTreeWidth} />
        <main className={styles.gridPanel} aria-label="Folder contents">
          {selected.data?.scanState === "skipped" ? (
            <div className={styles.empty}>
              <Warning20Regular className={styles.emptyIcon} aria-hidden="true" />
              <p className={styles.emptyTitle}>This folder couldn&apos;t be opened</p>
              {selected.data.skipReason ? (
                <p className={styles.emptyText}>{FOLDER_SKIP_TOOLTIP[selected.data.skipReason]}</p>
              ) : null}
            </div>
          ) : status.data ? (
            // Not before the first status: a finished root must open in natural order at once.
            <MediaGrid
              key={`${selectedId}:${includeSubfolders}:${sortByDate}`}
              rootId={root.rootId}
              generation={root.generation}
              folderId={selectedId}
              recursive={includeSubfolders}
              scanning={scanning}
              ranksReady={status.data.ranksReady}
              byDate={sortByDate && status.data.datesState === "ready"}
              discoveredCount={status.data.discoveredCount}
              onIncludeSubfolders={() => setIncludeSubfolders(true)}
              onRefresh={onRefresh}
              onChangeRoot={picker.pick}
              banner={tabBanner}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}

/** Why the newest items are not first yet (spec 9.9). */
function DatesStatus({ status }: { status: StatusResponse }) {
  if (status.status !== "complete" || status.datesState === "ready") return null;
  return (
    <span className={styles.restoring}>
      {status.datesState === "failed"
        ? "Dates couldn't be read. Refresh to try again."
        : `Reading dates · ${formatCount(status.datedCount)} of ${formatCount(status.discoveredCount)}`}
    </span>
  );
}

/** Drag handle between the tree and the grid; also adjustable with arrow keys (spec 9.1). */
function Splitter({ width, onChange }: { width: number; onChange: (w: number) => void }) {
  const clamp = (w: number) => Math.min(TREE_MAX, Math.max(TREE_MIN, Math.round(w)));
  const [drag, setDrag] = useState<{ x: number; w: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ x: e.clientX, w: width });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag) onChange(clamp(drag.w + e.clientX - drag.x));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
    if (step) onChange(clamp(width + step));
    else if (e.key === "Home") onChange(TREE_MIN);
    else if (e.key === "End") onChange(TREE_MAX);
    else return;
    e.preventDefault();
  };
  return (
    <div
      className={styles.splitter}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize folder panel"
      aria-valuemin={TREE_MIN}
      aria-valuemax={TREE_MAX}
      aria-valuenow={width}
      tabIndex={0}
      data-dragging={drag ? true : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDrag(null)}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={onKeyDown}
    />
  );
}
