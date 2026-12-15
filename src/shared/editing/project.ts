// The edits made to one video, sent from the editor to the server (spec 18.2, 18.10).
//
// Every kind of edit is an operation. Each one lives in the registry below with its schema, its
// checks against the video, and a short description. The editor, the estimate and the export only
// go through the registry, so a new kind of edit is one more entry here, a server part in
// `src/server/editing/operations.ts`, and a tool panel.
import { z } from "zod";
import { MediaId } from "../schemas";
import { isTrimOnly, keptRanges, mergeRanges, totalMs, type TimeRange } from "./ranges";

export const PROJECT_VERSION = 1;
export const MAX_SECTIONS = 100;
/** A result shorter than this is refused (spec 18.4). */
export const MIN_RESULT_MS = 1000;

const ms = z.number().int().min(0).max(1e9);
const Range = z
  .object({ startMs: ms, endMs: ms })
  .strict()
  .refine((r) => r.endMs > r.startMs);

export const CutOperation = z
  .object({ type: z.literal("cut"), remove: z.array(Range).min(1).max(MAX_SECTIONS) })
  .strict();

export const CompressOperation = z
  .object({ type: z.literal("compress"), targetBytes: z.number().int().min(1).max(1e13) })
  .strict();

export const Operation = z.discriminatedUnion("type", [CutOperation, CompressOperation]);

export type CutOperation = z.infer<typeof CutOperation>;
export type CompressOperation = z.infer<typeof CompressOperation>;
export type Operation = z.infer<typeof Operation>;
export type OperationType = Operation["type"];

export const Project = z
  .object({
    version: z.literal(PROJECT_VERSION),
    mediaId: MediaId,
    operations: z.array(Operation).max(10),
  })
  .strict()
  .refine((p) => new Set(p.operations.map((o) => o.type)).size === p.operations.length, {
    message: "Each kind of edit appears at most once",
  });

export type Project = z.infer<typeof Project>;

/** What the checks need to know about the video. */
export type EditInfo = { durationMs: number };

export type EditProblem = { code: "section_outside"; section: number } | { code: "nothing_left" };

/** One kind of edit (spec 18.10). */
export type OperationKind<T extends Operation> = {
  type: T["type"];
  schema: z.ZodType<T>;
  /** Problems that stop an export, in the order the user should see them. */
  validate(op: T, info: EditInfo): EditProblem[];
  /** One line for the export summary. */
  describe(op: T): string;
};

/** "0:45", "12:05" or "1:02:03". */
const clock = (ms: number) => {
  const total = Math.round(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
};

const cut: OperationKind<CutOperation> = {
  type: "cut",
  schema: CutOperation,
  validate(op, { durationMs }) {
    const problems: EditProblem[] = [];
    op.remove.forEach((r, section) => {
      if (r.endMs > durationMs) problems.push({ code: "section_outside", section });
    });
    if (totalMs(keptRanges(op.remove, durationMs)) < MIN_RESULT_MS)
      problems.push({ code: "nothing_left" });
    return problems;
  },
  describe(op) {
    const sections = mergeRanges(op.remove);
    const n = sections.length;
    return `Removes ${n} ${n === 1 ? "section" : "sections"} (${clock(totalMs(sections))})`;
  },
};

const compress: OperationKind<CompressOperation> = {
  type: "compress",
  schema: CompressOperation,
  validate: () => [],
  describe: (op) => `Compresses to ${Math.round(op.targetBytes / 1e6)} MB`,
};

/** Every kind of edit, in the order the pipeline applies them (spec 18.6). */
export const OPERATIONS = [cut, compress] as const;

type KindOf<T extends OperationType> = OperationKind<Extract<Operation, { type: T }>>;

export function kindOf<T extends OperationType>(type: T): KindOf<T> {
  return OPERATIONS.find((k) => k.type === type) as unknown as KindOf<T>;
}

export function operation<T extends OperationType>(
  project: Project,
  type: T,
): Extract<Operation, { type: T }> | undefined {
  return project.operations.find((o) => o.type === type) as Extract<Operation, { type: T }>;
}

export function validateProject(project: Project, info: EditInfo): EditProblem[] {
  return project.operations.flatMap((op) =>
    (kindOf(op.type) as OperationKind<Operation>).validate(op, info),
  );
}

/** The sections taken out, merged and in time order. */
export const removedRanges = (project: Project): TimeRange[] =>
  mergeRanges(operation(project, "cut")?.remove ?? []);

/** The parts of the original that make up the result. */
export const resultRanges = (project: Project, durationMs: number): TimeRange[] =>
  keptRanges(removedRanges(project), durationMs);

export const hasChanges = (project: Project) => project.operations.length > 0;

/** "Keep original quality" is possible: no target size, and only the start or end removed. */
export const canCopy = (project: Project, durationMs: number) =>
  !operation(project, "compress") && isTrimOnly(removedRanges(project), durationMs);
