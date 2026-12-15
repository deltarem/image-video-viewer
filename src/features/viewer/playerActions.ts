// What the controls and keys of a video do (spec 10.10), and the jumps of the edit preview (18.4).
import { useEffect, useState } from "react";
import type { TimeRange } from "@/shared/editing/ranges";

const SEEK_STEP_S = 5;
const VOLUME_STEP = 0.1;

/** The speeds on offer, as on YouTube and in the browsers' own menu. */
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
/** The speed chosen last. It holds for the next videos as well, until the page is loaded again. */
let chosenSpeed = 1;

/** "1.5×" */
export const speedText = (speed: number) => `${speed}×`;

/** A copy of the video's state that React can draw. */
export type Playback = {
  time: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  volume: number;
  muted: boolean;
  /** The picture stands still until more has arrived. */
  waiting: boolean;
  speed: number;
};

const STATE_EVENTS = [
  ...["loadedmetadata", "durationchange", "timeupdate", "play", "pause", "ended", "volumechange"],
  ...["waiting", "seeking", "seeked", "playing", "canplay", "ratechange"],
];

export const isPlaying = (p: Pick<Playback, "paused" | "ended">) => !p.paused && !p.ended;

export function usePlayback(video: HTMLVideoElement | null): Playback | null {
  const [playback, setPlayback] = useState<Playback | null>(null);
  useEffect(() => {
    if (!video) return;
    let waiting = false;
    const update = (e: Event) => {
      if (e.type === "waiting" || e.type === "seeking") waiting = true;
      if (e.type === "seeked" || e.type === "playing" || e.type === "canplay") waiting = false;
      const { currentTime: time, duration, paused, ended, volume, muted } = video;
      const speed = video.playbackRate;
      setPlayback(
        Number.isFinite(duration) && duration > 0
          ? { time, duration, paused, ended, volume, muted, waiting, speed }
          : null,
      );
    };
    for (const type of STATE_EVENTS) video.addEventListener(type, update);
    return () => {
      for (const type of STATE_EVENTS) video.removeEventListener(type, update);
      setPlayback(null);
    };
  }, [video]);
  return playback;
}

export function togglePlay(video: HTMLVideoElement): void {
  // A refusal is followed by an error event, which is handled where the source is chosen.
  if (isPlaying(video)) video.pause();
  else void video.play().catch(() => {});
}

export function setVolume(video: HTMLVideoElement, volume: number): void {
  video.volume = Math.min(1, Math.max(0, volume));
  video.muted = false;
}

export function toggleSound(video: HTMLVideoElement): void {
  if (video.volume === 0) setVolume(video, 1);
  else video.muted = !video.muted;
}

/** Plays at a speed, and remembers it for the next videos. The pitch of the sound stays. */
export function setSpeed(video: HTMLVideoElement, speed: number): void {
  chosenSpeed = speed;
  // A new source starts at the default speed.
  video.defaultPlaybackRate = speed;
  video.playbackRate = speed;
}

/** Gives a new video the speed chosen last. */
export function applyChosenSpeed(video: HTMLVideoElement): void {
  video.defaultPlaybackRate = chosenSpeed;
  video.playbackRate = chosenSpeed;
}

/** The next speed up or down from the current one, or null at the end. */
export function nextSpeed(current: number, step: 1 | -1): number | null {
  const at = SPEEDS.findIndex((s) => s >= current);
  const index =
    (at < 0 ? SPEEDS.length : at) + (step === 1 ? (SPEEDS[at] === current ? 1 : 0) : -1);
  return SPEEDS[index] ?? null;
}

export function seekTo(video: HTMLVideoElement, seconds: number): void {
  video.currentTime = Math.min(video.duration, Math.max(0, seconds));
}

/**
 * Plays the video without the removed sections: on every frame, a time inside one jumps to its end,
 * and so does seeking into one. One or two frames of a section can show (spikes.md S9). Returns a
 * function that stops it.
 */
export function skipRemoved(video: HTMLVideoElement, removed: readonly TimeRange[]): () => void {
  const jump = () => {
    const ms = video.currentTime * 1000;
    const section = removed.find((r) => ms >= r.startMs && ms < r.endMs);
    if (section) video.currentTime = Math.min(section.endMs / 1000, video.duration);
  };
  let frame: number | null = null;
  const onFrame = () => {
    jump();
    frame = video.requestVideoFrameCallback(onFrame);
  };
  if ("requestVideoFrameCallback" in video) frame = video.requestVideoFrameCallback(onFrame);
  // Seeking while paused shows no new frame until it is done. `timeupdate` covers what else changes the time.
  for (const type of ["seeked", "timeupdate"]) video.addEventListener(type, jump);
  return () => {
    if (frame !== null) video.cancelVideoFrameCallback(frame);
    for (const type of ["seeked", "timeupdate"]) video.removeEventListener(type, jump);
  };
}

/** Keys while the focus is in the player. Returns whether the key was used. */
export function playerKey(key: string, target: HTMLElement, video: HTMLVideoElement): boolean {
  const slider = target.closest("input");
  switch (key) {
    case " ":
      // A focused button does what it says.
      if (target.closest("button")) return false;
      togglePlay(video);
      return true;
    case "ArrowLeft":
    case "ArrowRight":
      if (slider && slider.getAttribute("aria-label") !== "Seek") return false;
      seekTo(video, video.currentTime + (key === "ArrowRight" ? SEEK_STEP_S : -SEEK_STEP_S));
      return true;
    case "ArrowUp":
    case "ArrowDown": {
      if (slider) return false;
      setVolume(video, video.volume + (key === "ArrowUp" ? VOLUME_STEP : -VOLUME_STEP));
      return true;
    }
    case ">":
    case "<": {
      const speed = nextSpeed(video.playbackRate, key === ">" ? 1 : -1);
      if (speed !== null) setSpeed(video, speed);
      return true;
    }
    default:
      return false;
  }
}
