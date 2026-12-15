"use client";

// The tools of the editor (spec 18.10). The tool bar shows what is listed here; a new tool is a panel
// and one more entry.
import type { ReactNode } from "react";
import { ArrowMinimize20Regular, Cut20Regular } from "../../ui/icons";
import type { EditAction, EditState, ToolId } from "../editState";
import { CompressPanel } from "./compress/CompressPanel";
import { CutPanel } from "./cut/CutPanel";

export type ToolProps = {
  state: EditState;
  dispatch: (action: EditAction) => void;
  /** The playhead. */
  timeMs: number;
};

export type Tool = {
  id: ToolId;
  label: string;
  icon: ReactNode;
  Panel: (props: ToolProps) => ReactNode;
};

export const TOOLS: Tool[] = [
  { id: "cut", label: "Cut", icon: <Cut20Regular />, Panel: CutPanel },
  { id: "compress", label: "Compress", icon: <ArrowMinimize20Regular />, Panel: CompressPanel },
];
