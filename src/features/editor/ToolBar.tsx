"use client";

// One tab per registered tool, and the panel of the chosen one (brand 8.7).
import { useId, useRef, type KeyboardEvent, type Ref } from "react";
import styles from "./editor.module.css";
import { TOOLS, type ToolProps } from "./tools";
import { SAVE_HINT } from "./wording";

export function ToolBar({ firstTab, ...props }: ToolProps & { firstTab?: Ref<HTMLButtonElement> }) {
  const { state, dispatch } = props;
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const tool = TOOLS.find((t) => t.id === state.tool) ?? TOOLS[0]!;

  // Arrow keys move between the tabs (ARIA tabs pattern), and a tab opens as it gets the focus.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = TOOLS.indexOf(tool);
    const to = (
      { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 } as Record<string, number>
    )[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = TOOLS.at(to % TOOLS.length)!;
    dispatch({ type: "tool", tool: next.id });
    list.current!.querySelector<HTMLElement>(`[data-tool=${next.id}]`)!.focus();
  };
  return (
    <>
      <div className={styles.toolRow}>
        <div
          ref={list}
          role="tablist"
          aria-label="Tools"
          className={styles.tabs}
          onKeyDown={onKeyDown}
        >
          {TOOLS.map((t, i) => (
            <button
              key={t.id}
              ref={i === 0 ? firstTab : undefined}
              type="button"
              role="tab"
              id={`${id}-${t.id}`}
              data-tool={t.id}
              aria-selected={t === tool}
              aria-controls={`${id}-panel`}
              tabIndex={t === tool ? 0 : -1}
              className={styles.tab}
              onClick={() => dispatch({ type: "tool", tool: t.id })}
            >
              <span aria-hidden="true">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
        <p className={styles.hint}>{SAVE_HINT}</p>
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tool.id}`}>
        <tool.Panel {...props} />
      </div>
    </>
  );
}
