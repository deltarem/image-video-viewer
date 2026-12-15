"use client";

// What the viewer says when a file cannot be shown (spec 10.8, wording from brand 10).
import {
  Cloud48Regular,
  ErrorCircle48Regular,
  ImageOff48Regular,
  VideoOff48Regular,
} from "../ui/icons";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { ERRORS } from "@/shared/errors";
import type { MediaKind } from "@/shared/mediaTypes";
import { isOutdated } from "../browser/openRoot";
import styles from "./viewer.module.css";

export type Problem =
  | "unavailable"
  | "online_only"
  | "unplayable"
  | "needs_tools"
  | "protected"
  | "no_picture"
  | "damaged"
  | "undecodable"
  | "outdated";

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
    if (res.status === 404) return (await isOutdated()) ? "outdated" : "unavailable";
    if (res.status === 422) return "online_only";
  } catch {
    // The app itself cannot be reached.
    return "unavailable";
  }
  return kind === "video" ? "unplayable" : "undecodable";
}

const MESSAGES: Record<Exclude<Problem, "outdated">, { icon: ReactNode; text: string }> = {
  unavailable: { icon: <ErrorCircle48Regular />, text: ERRORS.file_unavailable.message },
  online_only: { icon: <Cloud48Regular />, text: ERRORS.online_only.message },
  unplayable: { icon: <VideoOff48Regular />, text: "This browser cannot play this video" },
  needs_tools: {
    icon: <VideoOff48Regular />,
    text: "This browser cannot play this video. Install FFmpeg to watch it here.",
  },
  protected: {
    icon: <VideoOff48Regular />,
    text: "This video is copy-protected and can't be played here.",
  },
  no_picture: { icon: <VideoOff48Regular />, text: "This file has sound but no picture." },
  damaged: {
    icon: <VideoOff48Regular />,
    text: "This video can't be played. The file may be damaged.",
  },
  undecodable: { icon: <ImageOff48Regular />, text: "This image couldn't be displayed" },
};

/** What the viewer says about a problem, for the title of a disabled button. */
export const problemText = (problem: Problem) =>
  problem === "outdated" ? ERRORS.root_changed.message : MESSAGES[problem].text;

export function ProblemMessage({ problem, actions }: { problem: Problem; actions?: ReactNode }) {
  const queryClient = useQueryClient();
  useEffect(() => {
    // The whole drive may be gone. The server has just found out; the dashboard should know too.
    if (problem === "unavailable") void queryClient.invalidateQueries({ queryKey: ["status"] });
  }, [problem, queryClient]);
  // Nothing is wrong with the file: the banner above says what happened (spec 9.8).
  if (problem === "outdated") return null;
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
