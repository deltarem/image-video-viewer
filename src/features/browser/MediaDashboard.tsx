"use client";

import {
  ErrorCircle20Regular,
  FolderArrowRight20Regular,
  Warning20Regular,
} from "@fluentui/react-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { ActiveRoot, FolderResponse, SessionResponse } from "@/shared/api";
import { Banner, Button, Switch } from "../ui/controls";
import { apiGet } from "./api";
import { Breadcrumbs } from "./Breadcrumbs";
import { folderKey, FolderTree } from "./FolderTree";
import styles from "./MediaDashboard.module.css";
import { MediaGrid } from "./MediaGrid";
import { markFolderSelected } from "./perf";
import { ScanStatus, useScanStatus } from "./ScanStatus";
import { FOLDER_SKIP_TOOLTIP } from "./text";
import { canRetry, usePickRoot, type PickRootState } from "./usePickRoot";
import { Welcome } from "./Welcome";

const TREE_MIN = 200;
const TREE_MAX = 480;

/** Top-level screen: welcome before a root is chosen, the dashboard after (spec 5.1, 9). */
export function MediaDashboard() {
  const queryClient = useQueryClient();
  const session = useQuery({
    queryKey: ["session"],
    queryFn: ({ signal }) => apiGet<SessionResponse>("/api/session", signal),
    staleTime: Infinity,
  });
  const [picked, setPicked] = useState<ActiveRoot | null>(null);
  const activeRoot = picked ?? session.data?.activeRoot ?? null;
  // Starts on in every session and survives folder and root changes (spec 9.4).
  const [includeSubfolders, setIncludeSubfolders] = useState(true);

  const picker = usePickRoot(session.data?.csrfToken, (root) => {
    // A new root clears every cached query of the old one (spec 5.3, 6.6).
    const old = activeRoot?.rootId;
    if (old) queryClient.removeQueries({ predicate: (q) => q.queryKey[1] === old });
    setPicked(root);
  });

  if (session.isPending) return <div className={styles.loading} />;
  if (session.isError) {
    return (
      <div className={styles.fatal}>
        <Banner tone="danger" icon={<ErrorCircle20Regular />}>
          The app could not be reached. Check that it is still running, then reload the page.
        </Banner>
      </div>
    );
  }
  if (!activeRoot) return <Welcome picker={picker} />;
  return (
    <Dashboard
      key={activeRoot.rootId}
      root={activeRoot}
      picker={picker}
      includeSubfolders={includeSubfolders}
      setIncludeSubfolders={setIncludeSubfolders}
    />
  );
}

function Dashboard({
  root,
  picker,
  includeSubfolders,
  setIncludeSubfolders,
}: {
  root: ActiveRoot;
  picker: PickRootState;
  includeSubfolders: boolean;
  setIncludeSubfolders: (value: boolean) => void;
}) {
  const [selectedId, setSelectedId] = useState(root.rootFolderId);
  const [treeWidth, setTreeWidth] = useState(280);
  const queryClient = useQueryClient();
  const status = useScanStatus(root.rootId, root.generation);
  const scanState = status.data?.status;
  const scanning = scanState ? scanState === "scanning" : true;

  // Tree queries poll only while scanning. When the scan ends, refetch them once so a list read
  // just before the last batch (a small folder can finish within one poll) is not left stale.
  useEffect(() => {
    if (scanState !== "complete" && scanState !== "failed") return;
    void queryClient.invalidateQueries({ queryKey: ["children", root.rootId] });
    void queryClient.invalidateQueries({ queryKey: ["folder", root.rootId] });
  }, [scanState, queryClient, root.rootId]);

  const selectFolder = (id: string) => {
    if (id !== selectedId) markFolderSelected();
    setSelectedId(id);
  };

  const selected = useQuery({
    queryKey: folderKey(root.rootId, root.generation, selectedId),
    queryFn: ({ signal }) => apiGet<FolderResponse>(`/api/folders/${selectedId}`, signal),
  });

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
          <Switch
            checked={includeSubfolders}
            onChange={setIncludeSubfolders}
            label="Include subfolders"
          />
        </div>
        <ScanStatus status={status.data} />
      </header>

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
      {status.data?.status === "failed" ? (
        <Banner
          tone="danger"
          icon={<ErrorCircle20Regular />}
          actions={<Button onClick={picker.pick}>Change root</Button>}
        >
          The folder is no longer available. It may have been moved or the drive disconnected.
        </Banner>
      ) : null}

      <div
        className={styles.body}
        style={{ gridTemplateColumns: `${treeWidth}px 4px minmax(0, 1fr)` }}
      >
        <aside className={styles.treePanel}>
          <FolderTree
            rootId={root.rootId}
            generation={root.generation}
            rootFolderId={root.rootFolderId}
            rootName={root.displayName}
            scanning={scanning}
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
              key={`${selectedId}:${includeSubfolders}`}
              rootId={root.rootId}
              generation={root.generation}
              folderId={selectedId}
              recursive={includeSubfolders}
              scanning={scanning}
              ranksReady={status.data.ranksReady}
              discoveredCount={status.data.discoveredCount}
              onIncludeSubfolders={() => setIncludeSubfolders(true)}
              onChangeRoot={picker.pick}
            />
          ) : null}
        </main>
      </div>
    </div>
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
