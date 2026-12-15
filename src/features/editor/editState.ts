// The state of one editing session (spec 18.2). Every change is an action, and each action returns a
// new state, so undo and redo can later keep a list of past states.
import { useReducer } from "react";
import type { CutMode, ExportFormat } from "@/shared/editing/formats";
import {
  canCopy,
  hasChanges,
  MAX_SECTIONS,
  MIN_RESULT_MS,
  operation,
  PROJECT_VERSION,
  type Operation,
  type Project,
} from "@/shared/editing/project";
import { keptRanges, mergeRanges, totalMs, type TimeRange } from "@/shared/editing/ranges";

/** The tools of this release (spec 18.10). */
export type ToolId = "cut" | "compress";

/** A new section from "Remove a section" (spec 18.4). */
export const NEW_SECTION_MS = 5000;

export type EditState = {
  /** What is sent to the server. Everything else here belongs to the page or to one export. */
  project: Project;
  durationMs: number;
  /** A handle key moves by one frame: this long, or 1/30 s when the frame rate is not known. */
  frameMs: number;
  /** The container can be copied (spec 18.6). */
  copyable: boolean;
  /** Index into the removed sections. */
  selected: number | null;
  tool: ToolId;
  /** Playback jumps over the removed sections. */
  preview: boolean;
  cutMode: CutMode;
  format: ExportFormat;
};

export type EditAction =
  | { type: "add"; range: TimeRange }
  | { type: "move"; index: number; edge: "start" | "end"; ms: number; merge: boolean }
  | { type: "merge" }
  | { type: "restore"; index: number }
  | { type: "select"; index: number | null }
  | { type: "target"; bytes: number | null }
  | { type: "tool"; tool: ToolId }
  | { type: "preview"; on: boolean }
  | { type: "cutMode"; mode: CutMode }
  | { type: "format"; format: ExportFormat };

/** Why a change to the sections is refused. */
export type SectionProblem = "outside" | "order" | "nothing_left" | "too_many";

export function startEditing(
  mediaId: string,
  video: { durationMs: number; frameRate: number | null },
  copyable: boolean,
): EditState {
  const { durationMs, frameRate } = video;
  return {
    project: { version: PROJECT_VERSION, mediaId, operations: [] },
    durationMs,
    frameMs: frameRate && frameRate > 0 ? 1000 / frameRate : 1000 / 30,
    copyable,
    selected: null,
    tool: "cut",
    preview: true,
    cutMode: "exact",
    format: "mp4-h264",
  };
}

/** The removed sections as the project holds them: merged and in order, except while dragging. */
export const sectionsOf = (state: EditState): TimeRange[] =>
  operation(state.project, "cut")?.remove ?? [];

export const targetOf = (state: EditState): number | null =>
  operation(state.project, "compress")?.targetBytes ?? null;

export const changed = (state: EditState) => hasChanges(state.project);

/** "Keep original quality" can be chosen (spec 18.4). */
export const copyPossible = (state: EditState) =>
  state.copyable && canCopy(state.project, state.durationMs);

/** Checks sections against the video. Null when they can be kept. */
export function sectionProblem(sections: TimeRange[], durationMs: number): SectionProblem | null {
  if (sections.some((r) => r.startMs < 0 || r.endMs > durationMs)) return "outside";
  if (sections.some((r) => r.endMs <= r.startMs)) return "order";
  if (mergeRanges(sections).length > MAX_SECTIONS) return "too_many";
  if (totalMs(keptRanges(sections, durationMs)) < MIN_RESULT_MS) return "nothing_left";
  return null;
}

/** The sections after one edge moved, or why that is refused. */
export function movedSections(
  state: EditState,
  index: number,
  edge: "start" | "end",
  ms: number,
): TimeRange[] | SectionProblem {
  const sections = sectionsOf(state).map((r, i) =>
    i === index ? { ...r, [edge === "start" ? "startMs" : "endMs"]: ms } : r,
  );
  return sectionProblem(sections, state.durationMs) ?? sections;
}

/**
 * A section to add at a time: 5 seconds, or to the end of the video. At the very end, where that
 * would leave almost nothing, the last 5 seconds.
 */
export function newSectionAt(ms: number, durationMs: number): TimeRange {
  if (durationMs - ms < MIN_RESULT_MS)
    return { startMs: Math.max(0, durationMs - NEW_SECTION_MS), endMs: durationMs };
  return { startMs: Math.max(0, ms), endMs: Math.min(ms + NEW_SECTION_MS, durationMs) };
}

function withOperation(project: Project, type: Operation["type"], op: Operation | null): Project {
  const others = project.operations.filter((o) => o.type !== type);
  // The order is that of the registry (spec 18.2), so the same edits give the same project.
  const operations = op ? [...others, op].sort((a, b) => order(a) - order(b)) : others;
  return { ...project, operations };
}
const order = (op: Operation) => (op.type === "cut" ? 0 : 1);

/** The state with new sections, and the selection on the one that holds `follow`. */
function withSections(
  state: EditState,
  sections: TimeRange[],
  merge: boolean,
  follow: number | null,
): EditState {
  const kept = merge ? mergeRanges(sections) : sections;
  const project = withOperation(
    state.project,
    "cut",
    kept.length ? { type: "cut", remove: kept } : null,
  );
  const selected =
    follow === null ? null : kept.findIndex((r) => r.startMs <= follow && follow <= r.endMs);
  return settle({ ...state, project, selected: selected === -1 ? null : selected });
}

/** Choices that the edits no longer allow fall back to the defaults. */
function settle(state: EditState): EditState {
  if (state.cutMode === "copy" && !copyPossible(state))
    return { ...state, cutMode: "exact", format: "mp4-h264" };
  return state;
}

export function editReducer(state: EditState, action: EditAction): EditState {
  const sections = sectionsOf(state);
  switch (action.type) {
    case "add": {
      const next = [...sections, action.range];
      if (sectionProblem(next, state.durationMs)) return state;
      return withSections(state, next, true, action.range.startMs);
    }
    case "move": {
      const moved = movedSections(state, action.index, action.edge, action.ms);
      if (typeof moved === "string") return state;
      const range = moved[action.index]!;
      // While dragging, sections are merged only at the end, so the handle stays the same one.
      if (!action.merge)
        return { ...withSections(state, moved, false, null), selected: action.index };
      return withSections(state, moved, true, (range.startMs + range.endMs) / 2);
    }
    case "merge": {
      const at = state.selected === null ? null : sections[state.selected];
      return withSections(state, sections, true, at ? (at.startMs + at.endMs) / 2 : null);
    }
    case "restore":
      return withSections(
        state,
        sections.filter((_, i) => i !== action.index),
        true,
        null,
      );
    case "select":
      return { ...state, selected: action.index };
    case "target": {
      const op =
        action.bytes === null ? null : ({ type: "compress", targetBytes: action.bytes } as const);
      return settle({ ...state, project: withOperation(state.project, "compress", op) });
    }
    case "tool":
      return { ...state, tool: action.tool };
    case "preview":
      return { ...state, preview: action.on };
    case "cutMode":
      if (action.mode === "copy" && !copyPossible(state)) return state;
      return {
        ...state,
        cutMode: action.mode,
        format: action.mode === "copy" ? "original" : "mp4-h264",
      };
    case "format":
      // "Original format" is copying, and copying writes only that (spec 18.6).
      if ((action.format === "original") !== (state.cutMode === "copy")) return state;
      return { ...state, format: action.format };
  }
}

/** Null in View mode. */
export function useEditor() {
  return useReducer(
    (
      state: EditState | null,
      action: EditAction | { type: "start"; state: EditState } | { type: "end" },
    ) => {
      if (action.type === "start") return action.state;
      if (action.type === "end" || state === null) return null;
      return editReducer(state, action);
    },
    null,
  );
}
