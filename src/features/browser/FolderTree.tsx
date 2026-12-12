"use client";

import {
  ChevronDown16Regular,
  ChevronRight16Regular,
  Folder16Regular,
  FolderOpen16Regular,
  Warning16Regular,
} from "@fluentui/react-icons";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ChildrenResponse, FolderResponse, FolderSummary } from "@/shared/api";
import { apiGet } from "./api";
import styles from "./FolderTree.module.css";
import { FOLDER_SKIP_TOOLTIP } from "./text";

const ROW_HEIGHT = 28;

export type TreeProps = {
  rootId: string;
  generation: number;
  rootFolderId: string;
  rootName: string;
  scanning: boolean;
  selectedId: string;
  onSelect: (folderId: string) => void;
};

type Row = FolderSummary & { depth: number; parentId: string | null };

export const childrenKey = (rootId: string, generation: number, folderId: string) =>
  ["children", rootId, generation, folderId] as const;
export const folderKey = (rootId: string, generation: number, folderId: string) =>
  ["folder", rootId, generation, folderId] as const;

function expandable(row: FolderSummary): boolean {
  return row.hasChildren || row.scanState === "pending";
}

/** Folder tree (spec 9.3): virtualised, lazy, keyboard navigable. Expanding never changes the selection. */
export function FolderTree({
  rootId,
  generation,
  rootFolderId,
  rootName,
  scanning,
  selectedId,
  onSelect,
}: TreeProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([rootFolderId]));
  const [activeId, setActiveId] = useState(rootFolderId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const poll = scanning ? 1000 : false;

  const rootInfo = useQuery({
    queryKey: folderKey(rootId, generation, rootFolderId),
    queryFn: ({ signal }) => apiGet<FolderResponse>(`/api/folders/${rootFolderId}`, signal),
    refetchInterval: poll,
  });

  // Reveal the selected folder: expand its ancestors when it was chosen elsewhere (breadcrumb).
  const selectedInfo = useQuery({
    queryKey: folderKey(rootId, generation, selectedId),
    queryFn: ({ signal }) => apiGet<FolderResponse>(`/api/folders/${selectedId}`, signal),
  });
  const selectedAncestors = selectedInfo.data?.ancestors;
  useEffect(() => {
    if (!selectedAncestors?.length) return;
    setExpanded((prev) => {
      if (selectedAncestors.every((a) => prev.has(a.id))) return prev;
      const next = new Set(prev);
      for (const a of selectedAncestors) next.add(a.id);
      return next;
    });
  }, [selectedAncestors]);

  const expandedIds = useMemo(() => [...expanded], [expanded]);
  const childQueries = useQueries({
    queries: expandedIds.map((id) => ({
      queryKey: childrenKey(rootId, generation, id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiGet<ChildrenResponse>(`/api/folders/${id}/children`, signal),
      refetchInterval: poll,
    })),
  });

  const rows = useMemo(() => {
    const children = new Map<string, FolderSummary[] | undefined>();
    expandedIds.forEach((id, i) => children.set(id, childQueries[i]?.data?.folders));
    const root: Row = {
      id: rootFolderId,
      name: rootInfo.data?.name ?? rootName,
      relativePath: "",
      hasChildren: rootInfo.data?.hasChildren ?? true,
      scanState: rootInfo.data?.scanState ?? "pending",
      skipReason: rootInfo.data?.skipReason ?? null,
      depth: 0,
      parentId: null,
    };
    const out: Row[] = [];
    const visit = (row: Row) => {
      out.push(row);
      if (!expanded.has(row.id)) return;
      for (const child of children.get(row.id) ?? [])
        visit({ ...child, depth: row.depth + 1, parentId: row.id });
    };
    visit(root);
    return out;
  }, [expandedIds, childQueries, expanded, rootFolderId, rootInfo.data, rootName]);

  // The React Compiler is not enabled; TanStack Virtual is the virtualiser the spec chose (9.3).
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    initialRect: { width: 280, height: 600 },
  });

  const activeIndex = Math.max(
    0,
    rows.findIndex((r) => r.id === activeId),
  );
  const activeRow = rows[activeIndex];

  const toggle = (id: string, open?: boolean) => {
    setExpanded((prev) => {
      const isOpen = prev.has(id);
      const want = open ?? !isOpen;
      if (want === isOpen) return prev;
      const next = new Set(prev);
      if (want) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const moveTo = (index: number) => {
    const row = rows[Math.min(Math.max(index, 0), rows.length - 1)];
    if (!row) return;
    setActiveId(row.id);
    virtualizer.scrollToIndex(rows.indexOf(row), { align: "auto" });
  };

  const select = (row: Row) => {
    setActiveId(row.id);
    onSelect(row.id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const row = activeRow;
    if (!row) return;
    let handled = true;
    switch (e.key) {
      case "ArrowDown":
        moveTo(activeIndex + 1);
        break;
      case "ArrowUp":
        moveTo(activeIndex - 1);
        break;
      case "Home":
        moveTo(0);
        break;
      case "End":
        moveTo(rows.length - 1);
        break;
      case "ArrowRight":
        if (expandable(row) && !expanded.has(row.id)) toggle(row.id, true);
        else if (rows[activeIndex + 1]?.parentId === row.id) moveTo(activeIndex + 1);
        break;
      case "ArrowLeft":
        if (expanded.has(row.id)) toggle(row.id, false);
        else if (row.parentId) moveTo(rows.findIndex((r) => r.id === row.parentId));
        break;
      case "Enter":
      case " ":
        select(row);
        break;
      default:
        handled = false;
    }
    if (handled) e.preventDefault();
  };

  return (
    <div
      ref={scrollRef}
      className={styles.tree}
      role="tree"
      aria-label="Folders"
      tabIndex={0}
      aria-activedescendant={activeRow ? `tree-${activeRow.id}` : undefined}
      onKeyDown={onKeyDown}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((item) => {
          const row = rows[item.index]!;
          const isOpen = expanded.has(row.id);
          const canExpand = expandable(row);
          const skipped = row.scanState === "skipped";
          return (
            <div
              key={row.id}
              id={`tree-${row.id}`}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={canExpand ? isOpen : undefined}
              aria-selected={row.id === selectedId}
              data-skipped={skipped || undefined}
              data-active={row.id === activeRow?.id || undefined}
              className={styles.row}
              style={{ transform: `translateY(${item.start}px)`, paddingLeft: 4 + row.depth * 16 }}
              title={skipped && row.skipReason ? FOLDER_SKIP_TOOLTIP[row.skipReason] : undefined}
            >
              {canExpand ? (
                <button
                  type="button"
                  tabIndex={-1}
                  className={styles.chevron}
                  aria-label={isOpen ? `Collapse ${row.name}` : `Expand ${row.name}`}
                  onClick={() => {
                    setActiveId(row.id);
                    toggle(row.id);
                    scrollRef.current?.focus();
                  }}
                >
                  {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                </button>
              ) : (
                <span className={styles.chevronSpacer} />
              )}
              <button
                type="button"
                tabIndex={-1}
                className={`${styles.name} ${skipped ? styles.skipped : ""}`}
                onClick={() => {
                  select(row);
                  scrollRef.current?.focus();
                }}
              >
                {skipped ? (
                  <Warning16Regular className={styles.warning} aria-hidden="true" />
                ) : isOpen ? (
                  <FolderOpen16Regular aria-hidden="true" />
                ) : (
                  <Folder16Regular aria-hidden="true" />
                )}
                <span className={styles.label}>{row.name}</span>
                {skipped ? <span className={styles.srOnly}> (couldn&apos;t be opened)</span> : null}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
