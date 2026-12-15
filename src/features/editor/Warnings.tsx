"use client";

// The warnings of spec 18.5 and 18.6 as dark banners (brand 8.7).
import type { ReactNode } from "react";
import type { EstimateResponse, EstimateWarning } from "@/shared/editing/api";
import { ErrorCircle20Regular, Warning20Regular } from "../ui/icons";
import styles from "./editor.module.css";
import { warningText } from "./wording";

export function Warnings({
  estimate,
  except = [],
}: {
  estimate: EstimateResponse;
  except?: EstimateWarning[];
}) {
  const shown = estimate.warnings.filter((w) => !except.includes(w));
  return shown.map((w) => (
    <div key={w} className={styles.warning} role="status">
      <Warning20Regular aria-hidden="true" />
      <span>{warningText(w, estimate)}</span>
    </div>
  ));
}

export function ErrorBanner({ children }: { children: ReactNode }) {
  return (
    <div className={styles.error} role="alert">
      <ErrorCircle20Regular aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}
