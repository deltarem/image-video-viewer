"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { FolderResponse } from "@/shared/api";
import { apiGet } from "./api";
import styles from "./Breadcrumbs.module.css";
import { folderKey } from "./FolderTree";

type Props = {
  rootId: string;
  generation: number;
  selectedId: string;
  onSelect: (folderId: string) => void;
};

type Segment = { id: string; name: string };

/** Path of the selected folder; every segment but the last selects that folder (spec 9.1, brand 9). */
export function Breadcrumbs({ rootId, generation, selectedId, onSelect }: Props) {
  const { data } = useQuery({
    queryKey: folderKey(rootId, generation, selectedId),
    queryFn: ({ signal }) => apiGet<FolderResponse>(`/api/folders/${selectedId}`, signal),
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof MouseEvent && menuRef.current?.contains(e.target as Node)) return;
      setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  if (!data) return <nav className={styles.crumbs} aria-label="Folder path" />;

  const all: Segment[] = [...data.ancestors, { id: data.id, name: data.name }];
  // Long paths keep the first segment and the last two; the middle collapses into a menu.
  const collapse = all.length > 4;
  const head = collapse ? all.slice(0, 1) : all.slice(0, -1);
  const hidden = collapse ? all.slice(1, -2) : [];
  const tail = collapse ? all.slice(-2, -1) : [];
  const current = all[all.length - 1]!;

  const crumb = (s: Segment) => (
    <li key={s.id} className={styles.item}>
      <button type="button" className={styles.link} onClick={() => onSelect(s.id)}>
        {s.name}
      </button>
      <span className={styles.sep} aria-hidden="true">
        /
      </span>
    </li>
  );

  return (
    <nav className={styles.crumbs} aria-label="Folder path">
      <ol className={styles.list}>
        {head.map(crumb)}
        {hidden.length ? (
          <li className={styles.item}>
            <div className={styles.more} ref={menuRef}>
              <button
                type="button"
                className={styles.link}
                aria-haspopup="true"
                aria-expanded={menuOpen}
                aria-label={`${hidden.length} more folders`}
                onClick={() => setMenuOpen((v) => !v)}
              >
                …
              </button>
              {menuOpen ? (
                <ul className={styles.menu}>
                  {hidden.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className={styles.menuItem}
                        onClick={() => {
                          setMenuOpen(false);
                          onSelect(s.id);
                        }}
                      >
                        {s.name}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <span className={styles.sep} aria-hidden="true">
              /
            </span>
          </li>
        ) : null}
        {tail.map(crumb)}
        <li className={styles.item}>
          <span className={styles.current} aria-current="page" title={current.name}>
            {current.name}
          </span>
        </li>
      </ol>
    </nav>
  );
}
