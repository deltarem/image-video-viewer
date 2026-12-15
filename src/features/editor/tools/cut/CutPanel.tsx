"use client";

// The Cut tool (spec 18.4): removed sections with typed times, the preview switch, the cut mode.
import { useId, useState, type KeyboardEvent } from "react";
import { MAX_SECTIONS } from "@/shared/editing/project";
import { mergeRanges, type TimeRange } from "@/shared/editing/ranges";
import { Button, Switch } from "../../../ui/controls";
import { Add20Regular, ArrowUndo16Regular, ErrorCircle16Regular } from "../../../ui/icons";
import {
  copyPossible,
  movedSections,
  newSectionAt,
  sectionProblem,
  sectionsOf,
  targetOf,
  type EditState,
} from "../../editState";
import styles from "../../editor.module.css";
import { formatEditTime, parseEditTime } from "../../timeText";
import {
  COPY_NOT_THIS_TYPE,
  COPY_NOT_WITH_TARGET,
  COPY_ONLY_TRIMS,
  sectionProblemText,
} from "../../wording";
import type { ToolProps } from "..";

export function CutPanel({ state, dispatch, timeMs }: ToolProps) {
  const sections = sectionsOf(state);
  const [problem, setProblem] = useState<string | null>(null);
  const full = mergeRanges(sections).length >= MAX_SECTIONS;
  const add = () => {
    const range = newSectionAt(Math.round(timeMs), state.durationMs);
    const refused = sectionProblem([...sections, range], state.durationMs);
    setProblem(refused ? sectionProblemText(refused, state.durationMs) : null);
    if (!refused) dispatch({ type: "add", range });
  };
  return (
    <div className={styles.panel}>
      <div className={styles.list}>
        <Button
          icon={<Add20Regular />}
          disabled={full}
          onClick={add}
          style={{ justifySelf: "start" }}
        >
          Remove a section
        </Button>
        {full || problem ? (
          <p className={styles.problem} role="alert">
            <ErrorCircle16Regular aria-hidden="true" />
            {full ? sectionProblemText("too_many", state.durationMs) : problem}
          </p>
        ) : null}
        {sections.length ? (
          <>
            <div className={styles.head} aria-hidden="true">
              <span>#</span>
              <span>Start</span>
              <span />
              <span>End</span>
              <span>Length</span>
            </div>
            <div className={styles.rows}>
              {sections.map((r, i) => (
                <SectionRow key={i} index={i} range={r} state={state} dispatch={dispatch} />
              ))}
            </div>
          </>
        ) : (
          <p className={styles.empty}>Nothing removed yet.</p>
        )}
      </div>
      <div className={styles.side}>
        <Switch
          checked={state.preview}
          onChange={(on) => dispatch({ type: "preview", on })}
          label="Preview result"
        />
        <CutMode state={state} dispatch={dispatch} />
      </div>
    </div>
  );
}

function SectionRow({
  index,
  range,
  state,
  dispatch,
}: {
  index: number;
  range: TimeRange;
  state: EditState;
  dispatch: ToolProps["dispatch"];
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const n = index + 1;
  const commit = (edge: "start" | "end") => (ms: number | null) => {
    const moved = ms === null ? "format" : movedSections(state, index, edge, ms);
    if (typeof moved === "string") {
      setProblem(sectionProblemText(moved, state.durationMs));
      return false;
    }
    setProblem(null);
    dispatch({ type: "move", index, edge, ms: ms!, merge: true });
    return true;
  };
  return (
    <>
      <div
        className={styles.row}
        role="group"
        aria-label={`Section ${n}`}
        aria-current={state.selected === index}
        onFocus={() => dispatch({ type: "select", index })}
        onClick={() => dispatch({ type: "select", index })}
      >
        <span className={styles.number}>{n}</span>
        <TimeInput
          label={`Start of section ${n}`}
          ms={range.startMs}
          invalid={problem !== null}
          describedBy={problem ? problemId : undefined}
          onCommit={commit("start")}
        />
        <span aria-hidden="true">–</span>
        <TimeInput
          label={`End of section ${n}`}
          ms={range.endMs}
          invalid={problem !== null}
          describedBy={problem ? problemId : undefined}
          onCommit={commit("end")}
        />
        <span className={styles.length}>{formatEditTime(range.endMs - range.startMs)}</span>
        <button
          type="button"
          className={styles.textButton}
          aria-label={`Restore section ${n}`}
          onClick={(e) => {
            e.stopPropagation();
            dispatch({ type: "restore", index });
          }}
        >
          <ArrowUndo16Regular aria-hidden="true" />
          Restore
        </button>
      </div>
      {problem ? (
        <p id={problemId} className={styles.problem} role="alert">
          <ErrorCircle16Regular aria-hidden="true" />
          {problem}
        </p>
      ) : null}
    </>
  );
}

/** A time typed as "1:20.5". It is taken on Enter or when the focus leaves. */
function TimeInput({
  label,
  ms,
  invalid,
  describedBy,
  onCommit,
}: {
  label: string;
  ms: number;
  invalid: boolean;
  describedBy: string | undefined;
  /** Null when the text is not a time. Returns whether it was taken. */
  onCommit: (ms: number | null) => boolean;
}) {
  const shown = formatEditTime(ms);
  // While typing, the text is the field's own; otherwise it follows the section.
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed === null || typed === shown) return setTyped(null);
    if (onCommit(parseEditTime(typed))) setTyped(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") commit();
    // Escape first takes back what was typed; only then does it leave Edit mode.
    if (e.key === "Escape" && typed !== null && typed !== shown) {
      e.preventDefault();
      setTyped(null);
      onCommit(ms);
    }
  };
  return (
    <input
      className={styles.input}
      aria-label={label}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      value={typed ?? shown}
      spellCheck={false}
      autoComplete="off"
      onChange={(e) => setTyped(e.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
}

function CutMode({ state, dispatch }: Pick<ToolProps, "state" | "dispatch">) {
  const name = useId();
  const possible = copyPossible(state);
  const reason = !state.copyable
    ? COPY_NOT_THIS_TYPE
    : targetOf(state) !== null
      ? COPY_NOT_WITH_TARGET
      : COPY_ONLY_TRIMS;
  return (
    <fieldset className={styles.choices}>
      <legend>Cut mode</legend>
      <label className={styles.choice}>
        <input
          type="radio"
          name={name}
          checked={state.cutMode === "exact"}
          onChange={() => dispatch({ type: "cutMode", mode: "exact" })}
        />
        Exact
      </label>
      <label className={styles.choice} data-disabled={!possible || undefined}>
        <input
          type="radio"
          name={name}
          checked={state.cutMode === "copy"}
          disabled={!possible}
          onChange={() => dispatch({ type: "cutMode", mode: "copy" })}
        />
        Keep original quality
        {possible ? null : <span className={styles.note}>{reason}</span>}
      </label>
    </fieldset>
  );
}
