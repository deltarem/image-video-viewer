// The server part of each kind of edit: what it adds to the FFmpeg plan, stage by stage (spec 18.6,
// 18.10). The stages run in order, and within a stage the operations run in registry order.
import {
  OPERATIONS,
  type CompressOperation,
  type CutOperation,
  type Operation,
  type Project,
} from "@/shared/editing/project";
import { keptRanges, totalMs, type TimeRange } from "@/shared/editing/ranges";
import type { EditSource } from "./source";
import { planTargetSize, type SizePlan } from "./targetSize";

/** 1 time, 2 picture, 3 sound, 4 encoding. */
export const STAGES = ["time", "picture", "sound", "encoding"] as const;
export type Stage = (typeof STAGES)[number];

export type StagePlan = {
  /** Parts of the original, in order. */
  keep: TimeRange[];
  /** Shorter side of the picture after scaling, or null to keep its size. */
  lines: number | null;
  /** Bitrates for a target size, or null to encode for quality. */
  size: SizePlan | null;
  /** A target size was set but the result would be smaller anyway, so it is ignored (spec 18.5). */
  targetIgnored: boolean;
};

type ServerKind<T extends Operation> = {
  type: T["type"];
  contribute(stage: Stage, op: T, plan: StagePlan, source: EditSource): void;
};

const resultMs = (plan: StagePlan) => totalMs(plan.keep);

/** Size of the result if it kept the original's bitrate. */
export const expectedBytes = (source: EditSource, ms: number) => (source.bitRate * ms) / 8000;

const cut: ServerKind<CutOperation> = {
  type: "cut",
  contribute(stage, op, plan, source) {
    if (stage === "time") plan.keep = keptRanges(op.remove, source.durationMs);
  },
};

const compress: ServerKind<CompressOperation> = {
  type: "compress",
  contribute(stage, op, plan, source) {
    if (stage === "picture") {
      const ms = resultMs(plan);
      if (op.targetBytes >= expectedBytes(source, ms)) {
        plan.targetIgnored = true;
        return;
      }
      plan.size = planTargetSize(op.targetBytes, ms, source, source.hasAudio);
      plan.lines = plan.size.lines;
    }
  },
};

const SERVER_KINDS: { [K in Operation["type"]]: ServerKind<Extract<Operation, { type: K }>> } = {
  cut,
  compress,
};

/** The plan for a project, built stage by stage. */
export function stagePlan(project: Project, source: EditSource): StagePlan {
  const plan: StagePlan = {
    keep: [{ startMs: 0, endMs: source.durationMs }],
    lines: null,
    size: null,
    targetIgnored: false,
  };
  for (const stage of STAGES)
    for (const kind of OPERATIONS) {
      const op = project.operations.find((o) => o.type === kind.type);
      if (op) (SERVER_KINDS[op.type] as ServerKind<Operation>).contribute(stage, op, plan, source);
    }
  return plan;
}
