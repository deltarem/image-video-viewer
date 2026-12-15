"use client";

// The export dialog (spec 18.6, 18.8, brand 8.7): format, folder and name; then progress, and
// what came of it.
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useEffectEvent, useId, useState, type ReactNode } from "react";
import type { MediaItem } from "@/shared/api";
import type { ExportFailure, ExportStatus } from "@/shared/editing/api";
import { exportExtension, FORMAT_LABELS, ExportFormat } from "@/shared/editing/formats";
import { resultRanges } from "@/shared/editing/project";
import { totalMs } from "@/shared/editing/ranges";
import { ERRORS } from "@/shared/errors";
import { ClientApiError, errorMessage } from "../browser/api";
import { formatBytes, formatDuration } from "../browser/text";
import { Button, Spinner } from "../ui/controls";
import { CheckmarkCircle20Regular, ErrorCircle16Regular, Folder20Regular } from "../ui/icons";
import {
  cancelExport,
  checkName,
  chooseFolder,
  readExport,
  startExport,
  STATUS_MS,
  useCsrfToken,
  useEstimate,
} from "./api";
import type { EditAction, EditState } from "./editState";
import styles from "./editor.module.css";
import { Modal } from "./Modal";
import { ErrorBanner, Warnings } from "./Warnings";
import { exportTime, FAILURE_TEXT, progressText } from "./wording";

type Folder = { destinationId?: string; label: string; insideRoot: boolean };

type Step =
  | { kind: "form" }
  | { kind: "running"; exportId: string; fileName: string; asking: boolean; stopping: boolean }
  | { kind: "done"; status: ExportStatus }
  | { kind: "failed"; code: ExportFailure };

export function ExportDialog({
  item,
  state,
  dispatch,
  onClose,
  onDone,
  onRunning,
}: {
  item: MediaItem;
  state: EditState;
  dispatch: (action: EditAction) => void;
  /** Back to Edit mode. */
  onClose: () => void;
  /** **Done**: Edit mode ends without asking. */
  onDone: (status: ExportStatus) => void;
  /** An export runs: leaving the page asks first (spec 18.1). */
  onRunning: (running: boolean) => void;
}) {
  const titleId = useId();
  const [step, setStep] = useState<Step>({ kind: "form" });
  const running = step.kind === "running";
  useEffect(() => onRunning(running), [running, onRunning]);

  const exportId = running ? step.exportId : null;
  const status = useQuery({
    queryKey: ["export", exportId],
    queryFn: async () => {
      const s = await readExport(exportId!);
      // Each answer can end the export.
      if (s.state === "done") setStep({ kind: "done", status: s });
      else if (s.state === "failed")
        setStep({ kind: "failed", code: s.errorCode ?? "export_failed" });
      else if (s.state === "cancelled") onClose();
      return s;
    },
    enabled: exportId !== null,
    refetchInterval: STATUS_MS,
    gcTime: 0,
  });
  const csrf = useCsrfToken();

  const stop = async () => {
    if (!running) return;
    setStep({ ...step, asking: false, stopping: true });
    // The dialog closes when the worker has cleaned up (spec 18.7), which the next reads show.
    await cancelExport(csrf, step.exportId).catch(() => {});
  };
  const onCancel = () => {
    if (step.kind === "running") {
      if (!step.stopping) setStep({ ...step, asking: !step.asking });
    } else if (step.kind === "done") onDone(step.status);
    else onClose();
  };

  return (
    <Modal labelledBy={titleId} onCancel={onCancel}>
      {/* Each step has new elements, so the focus moves to its own button. */}
      <Fragment key={step.kind === "running" && step.asking ? "asking" : step.kind}>
        {step.kind === "form" ? (
          <ExportForm
            titleId={titleId}
            item={item}
            state={state}
            dispatch={dispatch}
            onCancel={onClose}
            onStarted={(exportId, fileName) =>
              setStep({ kind: "running", exportId, fileName, asking: false, stopping: false })
            }
          />
        ) : step.kind === "running" && step.asking ? (
          <>
            <h3 id={titleId}>Stop the export?</h3>
            <p>The unfinished file is deleted.</p>
            <div className={styles.foot}>
              <Button onClick={() => void stop()}>Stop export</Button>
              <Button
                variant="primary"
                data-autofocus
                onClick={() => setStep({ ...step, asking: false })}
              >
                Keep exporting
              </Button>
            </div>
          </>
        ) : step.kind === "running" ? (
          <>
            <h3 id={titleId}>Exporting {status.data?.fileName ?? step.fileName}</h3>
            <Progress status={status.data} />
            <div className={styles.foot}>
              {step.stopping ? (
                <Spinner label="Stopping the export" />
              ) : (
                <Button data-autofocus onClick={() => setStep({ ...step, asking: true })}>
                  Cancel export
                </Button>
              )}
            </div>
          </>
        ) : step.kind === "done" ? (
          <>
            <div className={styles.saved}>
              <CheckmarkCircle20Regular aria-hidden="true" />
              <h3 id={titleId}>
                Saved as {step.status.fileName} in {step.status.label}
              </h3>
            </div>
            <div className={styles.foot}>
              <Button variant="primary" data-autofocus onClick={() => onDone(step.status)}>
                Done
              </Button>
            </div>
          </>
        ) : (
          <>
            <h3 id={titleId}>The export failed</h3>
            <ErrorBanner>{FAILURE_TEXT[step.code]}</ErrorBanner>
            <div className={styles.foot}>
              <Button onClick={onClose}>Close</Button>
              <Button variant="primary" data-autofocus onClick={() => setStep({ kind: "form" })}>
                Try again
              </Button>
            </div>
          </>
        )}
      </Fragment>
    </Modal>
  );
}

function Progress({ status }: { status: ExportStatus | undefined }) {
  const percent = Math.floor(status?.percent ?? 0);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div
        className={styles.progress}
        role="progressbar"
        aria-label="Export progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className={styles.status}>
        <span>{progressText(status?.elapsedMs ?? 0, status?.remainingMs ?? null)}</span>
        <span>{percent} %</span>
      </div>
    </div>
  );
}

/** The name without the extension that the format adds. */
const stemOf = (fileName: string, ext: string) =>
  ext && fileName.toLowerCase().endsWith(ext) ? fileName.slice(0, -ext.length) : fileName;

function ExportForm({
  titleId,
  item,
  state,
  dispatch,
  onCancel,
  onStarted,
}: {
  titleId: string;
  item: MediaItem;
  state: EditState;
  dispatch: (action: EditAction) => void;
  onCancel: () => void;
  onStarted: (exportId: string, fileName: string) => void;
}) {
  const csrf = useCsrfToken();
  const ids = { format: useId(), folder: useId(), name: useId(), nameProblem: useId() };
  const { format, cutMode, project } = state;
  const ext = exportExtension(format, item.name);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [name, setName] = useState("");
  /** The name was typed: a new format or folder no longer picks a free default. */
  const [typed, setTyped] = useState(false);
  const [problems, setProblems] = useState<{
    name?: string;
    suggestion?: string;
    folder?: string;
    other?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const estimate = useEstimate(project, format, cutMode);

  // The first free default name, in the folder chosen (spec 18.9 `check`).
  const destinationId = folder?.destinationId;
  const fillDefault = useEffectEvent(async () => {
    try {
      const found = await checkName(csrf, { mediaId: item.id, format, destinationId });
      setFolder((f) => ({
        destinationId: f?.destinationId,
        label: found.label,
        insideRoot: found.insideRoot,
      }));
      if (!typed) setName(stemOf(found.fileName, ext));
    } catch (err) {
      setProblems((p) => ({ ...p, folder: errorMessage(err) }));
    }
  });
  useEffect(() => {
    void fillDefault();
  }, [format, destinationId]);

  const changeFolder = async () => {
    setProblems((p) => ({ ...p, folder: undefined }));
    try {
      const chosen = await chooseFolder(csrf, item.id, destinationId);
      if (chosen) setFolder(chosen);
    } catch (err) {
      setProblems((p) => ({ ...p, folder: errorMessage(err) }));
    }
  };

  const submit = async () => {
    setBusy(true);
    setProblems({});
    try {
      const created = await startExport(csrf, { project, format, cutMode, destinationId, name });
      onStarted(created.exportId, created.fileName);
    } catch (err) {
      setBusy(false);
      const code = err instanceof ClientApiError ? err.code : null;
      if (code === "file_exists") {
        const next = (err as ClientApiError).detail.fileName;
        setProblems({
          name: ERRORS.file_exists.message,
          suggestion: typeof next === "string" ? stemOf(next, ext) : undefined,
        });
      } else if (code === "invalid_name") setProblems({ name: errorMessage(err) });
      else if (code === "destination_unavailable") setProblems({ folder: errorMessage(err) });
      else setProblems({ other: errorMessage(err) });
    }
  };

  const result = estimate.data?.result;
  const tooSmall = estimate.data?.warnings.includes("too_small") ?? false;
  const resultMs = totalMs(resultRanges(project, state.durationMs));
  return (
    <>
      <h3 id={titleId}>Export video</h3>
      <div className={styles.field}>
        <label htmlFor={ids.format}>Format</label>
        <select
          id={ids.format}
          className={styles.select}
          value={format}
          onChange={(e) => dispatch({ type: "format", format: ExportFormat.parse(e.target.value) })}
        >
          {ExportFormat.options.map((f) => (
            <option key={f} value={f} disabled={(f === "original") !== (cutMode === "copy")}>
              {FORMAT_LABELS[f]}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.field}>
        <span id={ids.folder}>Folder</span>
        <div className={styles.folder} role="group" aria-labelledby={ids.folder}>
          <Folder20Regular aria-hidden="true" />
          <span title={folder?.label}>{folder?.label ?? ""}</span>
          <Button onClick={() => void changeFolder()}>Change folder</Button>
        </div>
        {problems.folder ? <FieldProblem>{problems.folder}</FieldProblem> : null}
      </div>
      <div className={styles.field}>
        <label htmlFor={ids.name}>Name</label>
        <span className={styles.name}>
          <input
            id={ids.name}
            className={styles.input}
            value={name}
            maxLength={200}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={problems.name !== undefined}
            aria-describedby={problems.name ? ids.nameProblem : undefined}
            onChange={(e) => {
              setTyped(true);
              setName(e.target.value);
            }}
          />
          {ext}
        </span>
        {problems.name ? (
          <FieldProblem id={ids.nameProblem}>
            {problems.name}
            {problems.suggestion ? (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => {
                  setName(problems.suggestion!);
                  setProblems({});
                }}
              >
                Use “{problems.suggestion}
                {ext}”
              </button>
            ) : null}
          </FieldProblem>
        ) : null}
      </div>
      <p className={styles.note} style={{ fontVariantNumeric: "tabular-nums" }}>
        {[
          `Result ${formatDuration(resultMs)}`,
          result ? `About ${formatBytes(result.bytes)}` : null,
          estimate.data ? exportTime(estimate.data.seconds) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {estimate.data ? <Warnings estimate={estimate.data} /> : null}
      {estimate.error ? <ErrorBanner>{errorMessage(estimate.error)}</ErrorBanner> : null}
      {problems.other ? <ErrorBanner>{problems.other}</ErrorBanner> : null}
      <div className={styles.foot}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant="primary"
          disabled={busy || folder === null || name.trim() === "" || tooSmall}
          onClick={() => void submit()}
        >
          Export
        </Button>
      </div>
    </>
  );
}

function FieldProblem({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className={styles.problem} role="alert">
      <ErrorCircle16Regular aria-hidden="true" />
      {children}
    </p>
  );
}
