"use client";

import { ErrorCircle20Regular } from "@fluentui/react-icons";
import { Button } from "../ui/controls";
import { AppIcon } from "./AppIcon";
import { canRetry, type PickRootState } from "./usePickRoot";
import styles from "./Welcome.module.css";

/** First visit: no root chosen yet (spec 5.1, brand 8.1). */
export function Welcome({ picker }: { picker: PickRootState }) {
  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="welcome-title">
        <AppIcon className={styles.icon} />
        <h1 id="welcome-title" className={styles.title}>
          Local Media Viewer
        </h1>
        <p className={styles.text}>
          Browse your photos and videos where they already are. The app scans the folder you pick
          and all its subfolders. Your files are never changed.
        </p>
        <Button variant="primary" onClick={picker.pick} disabled={picker.waiting} autoFocus>
          {picker.waiting ? "Waiting for folder selection…" : "Choose root folder"}
        </Button>
        {picker.error ? (
          <div className={styles.error} role="alert">
            <ErrorCircle20Regular className={styles.errorIcon} aria-hidden="true" />
            <p className={styles.errorText}>{picker.error.message}</p>
            <div className={styles.errorActions}>
              {canRetry(picker.error) ? (
                <Button onClick={picker.retry} disabled={picker.waiting}>
                  Retry
                </Button>
              ) : null}
              <Button onClick={picker.pick} disabled={picker.waiting}>
                Choose another folder
              </Button>
            </div>
          </div>
        ) : null}
      </section>
    </main>
  );
}
