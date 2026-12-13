"use client";

// What the viewer says when a file cannot be shown (spec 10.8, wording from brand 10).
import {
  Cloud48Regular,
  ErrorCircle48Regular,
  ImageOff48Regular,
  VideoOff48Regular,
} from "@fluentui/react-icons";
import type { ReactNode } from "react";
import { ERRORS } from "@/shared/errors";
import type { MediaKind } from "@/shared/mediaTypes";
import styles from "./viewer.module.css";

export type Problem = "unavailable" | "online_only" | "unplayable" | "undecodable";

export const contentUrl = (mediaId: string) => `/api/media/${mediaId}/content`;

/**
 * <img> and <video> only report that something failed. Asking for the headers alone tells a
 * missing file from one the browser cannot show.
 */
export async function findProblem(mediaId: string, kind: MediaKind): Promise<Problem> {
  try {
    const res = await fetch(contentUrl(mediaId), {
      method: "HEAD",
      cache: "no-store",
      credentials: "same-origin",
    });
    if (res.status === 404) return "unavailable";
    if (res.status === 422) return "online_only";
  } catch {
    // The app itself cannot be reached.
    return "unavailable";
  }
  return kind === "video" ? "unplayable" : "undecodable";
}

const MESSAGES: Record<Problem, { icon: ReactNode; text: string }> = {
  unavailable: { icon: <ErrorCircle48Regular />, text: ERRORS.file_unavailable.message },
  online_only: { icon: <Cloud48Regular />, text: ERRORS.online_only.message },
  unplayable: { icon: <VideoOff48Regular />, text: "This browser cannot play this video" },
  undecodable: { icon: <ImageOff48Regular />, text: "This image couldn't be displayed" },
};

export function ProblemMessage({ problem, actions }: { problem: Problem; actions?: ReactNode }) {
  const { icon, text } = MESSAGES[problem];
  return (
    <StageMessage icon={icon} actions={actions}>
      {text}
    </StageMessage>
  );
}

export function StageMessage({
  icon,
  children,
  actions,
}: {
  icon: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className={styles.message} role="alert">
      <span className={styles.messageIcon} aria-hidden="true">
        {icon}
      </span>
      <p>{children}</p>
      {actions}
    </div>
  );
}
