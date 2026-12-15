"use client";

// The Compress tool (spec 18.5): a target size, and the figures of the original and the result.
import { useId, useState } from "react";
import type { EstimateResponse, Figures } from "@/shared/editing/api";
import { errorMessage } from "../../../browser/api";
import { formatBytes } from "../../../browser/text";
import { ErrorCircle16Regular } from "../../../ui/icons";
import { useEstimate } from "../../api";
import { targetOf } from "../../editState";
import styles from "../../editor.module.css";
import { ErrorBanner, Warnings } from "../../Warnings";
import { formatBitrate, TARGET_HELP, TARGET_INVALID } from "../../wording";
import type { ToolProps } from "..";

/** Bytes from megabytes as typed ("25" or "7.5"), or null if it is not a size. */
function parseTarget(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const bytes = Math.round(Number(t) * 1e6);
  return bytes >= 1 && bytes <= 1e13 ? bytes : null;
}

export function CompressPanel({ state, dispatch }: ToolProps) {
  const target = targetOf(state);
  const [text, setText] = useState(target === null ? "" : String(target / 1e6));
  const [invalid, setInvalid] = useState(false);
  const fieldId = useId();
  const helpId = useId();
  const estimate = useEstimate(state.project, state.format, state.cutMode);
  const onChange = (value: string) => {
    setText(value);
    const bytes = value.trim() === "" ? null : parseTarget(value);
    const bad = value.trim() !== "" && bytes === null;
    setInvalid(bad);
    if (!bad) dispatch({ type: "target", bytes });
  };
  return (
    <div className={styles.panel}>
      <div className={styles.field}>
        <label className={styles.label} htmlFor={fieldId}>
          Target size
        </label>
        <span className={styles.unit}>
          <input
            id={fieldId}
            className={styles.input}
            inputMode="decimal"
            autoComplete="off"
            value={text}
            aria-invalid={invalid}
            aria-describedby={helpId}
            onChange={(e) => onChange(e.target.value)}
          />
          MB
        </span>
        {invalid ? (
          <p id={helpId} className={styles.problem} role="alert">
            <ErrorCircle16Regular aria-hidden="true" />
            {TARGET_INVALID}
          </p>
        ) : (
          <p id={helpId} className={styles.note}>
            {TARGET_HELP}
          </p>
        )}
        {estimate.data ? (
          <Warnings estimate={estimate.data} except={["long_export"]} />
        ) : estimate.error ? (
          <ErrorBanner>{errorMessage(estimate.error)}</ErrorBanner>
        ) : null}
      </div>
      <div className={styles.side}>
        {estimate.data ? <FiguresTable estimate={estimate.data} /> : null}
      </div>
    </div>
  );
}

const resolution = (f: Figures) => `${f.width} × ${f.height}`;

/** "94 % smaller" */
function compression(percent: number): string {
  const p = Math.round(percent);
  if (p === 0) return "About the same size";
  return p > 0 ? `${p} % smaller` : `${-p} % larger`;
}

function FiguresTable({ estimate }: { estimate: EstimateResponse }) {
  const { original, result } = estimate;
  const rows: [string, (f: Figures) => string][] = [
    ["File size", (f) => formatBytes(f.bytes)],
    ["Resolution", resolution],
    ["Video bitrate", (f) => formatBitrate(f.videoBitrate)],
    ["Sound bitrate", (f) => formatBitrate(f.audioBitrate)],
  ];
  return (
    <table className={styles.figures}>
      <thead>
        <tr>
          <td />
          <th scope="col">Original</th>
          <th scope="col">Result</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, show]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{show(original)}</td>
            <td>{show(result)}</td>
          </tr>
        ))}
        <tr>
          <th scope="row">Compression</th>
          <td />
          <td>{compression(estimate.compressionPercent)}</td>
        </tr>
      </tbody>
    </table>
  );
}
