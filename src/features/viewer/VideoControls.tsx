"use client";

// The bar under a video (spec 10.10). The browser's own controls do not tell the page where the
// pointer is on their timeline, so a preview picture there needs a bar of our own.
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { formatDuration } from "../browser/text";
import {
  Checkmark16Regular,
  FullScreenMaximize20Regular,
  FullScreenMinimize20Regular,
  Pause20Filled,
  Play20Filled,
  Speaker220Regular,
  SpeakerMute20Regular,
} from "../ui/icons";
import { useDismiss } from "../ui/useDismiss";
import { FrameLoader, frameStep } from "./frameLoader";
import {
  isPlaying,
  seekTo,
  setSpeed,
  setVolume,
  SPEEDS,
  speedText,
  togglePlay,
  toggleSound,
  type Playback,
} from "./playerActions";
import styles from "./VideoControls.module.css";

/** Largest size of the preview picture on screen. */
const PREVIEW = { width: 240, height: 180 };

/** Full seconds, so that the time never runs ahead of the video. */
const clock = (seconds: number) => formatDuration(Math.floor(seconds) * 1000);

export function VideoControls({
  mediaId,
  video,
  playback,
  fullscreen,
  onFullscreen,
}: {
  mediaId: string;
  video: HTMLVideoElement | null;
  /** Null until the video can be played. */
  playback: Playback | null;
  fullscreen: boolean;
  onFullscreen: () => void;
}) {
  const disabled = !video || !playback;
  const { time, duration, volume, muted, speed } = playback ?? {
    time: 0,
    duration: 0,
    volume: 1,
    muted: false,
    speed: 1,
  };
  const playing = playback !== null && isPlaying(playback);
  const silent = muted || volume === 0;
  return (
    <div className={styles.bar} role="group" aria-label="Video controls">
      <button
        type="button"
        className={styles.button}
        aria-label={playing ? "Pause" : "Play"}
        title={`${playing ? "Pause" : "Play"} (Space)`}
        disabled={disabled}
        onClick={() => togglePlay(video!)}
      >
        {playing ? <Pause20Filled /> : <Play20Filled />}
      </button>
      <SeekBar
        key={duration}
        mediaId={mediaId}
        time={time}
        duration={duration}
        shape={video && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9}
        disabled={disabled}
        onSeek={(to) => seekTo(video!, to)}
      />
      <span className={styles.time}>
        {clock(time)} / {formatDuration(duration * 1000)}
      </span>
      <button
        type="button"
        className={styles.button}
        aria-label={silent ? "Unmute" : "Mute"}
        title={silent ? "Unmute" : "Mute"}
        disabled={disabled}
        onClick={() => toggleSound(video!)}
      >
        {silent ? <SpeakerMute20Regular /> : <Speaker220Regular />}
      </button>
      <div className={styles.volume}>
        <Slider
          label="Volume"
          value={muted ? 0 : volume}
          max={1}
          valueText={`${Math.round((muted ? 0 : volume) * 100)}%`}
          disabled={disabled}
          onInput={(to) => setVolume(video!, to)}
        />
      </div>
      <SpeedMenu speed={speed} disabled={disabled} onChoose={(to) => setSpeed(video!, to)} />
      <button
        type="button"
        className={styles.button}
        aria-label={fullscreen ? "Exit full screen" : "Full screen"}
        title={fullscreen ? "Exit full screen (Esc)" : "Full screen"}
        disabled={disabled}
        onClick={onFullscreen}
      >
        {fullscreen ? <FullScreenMinimize20Regular /> : <FullScreenMaximize20Regular />}
      </button>
    </div>
  );
}

/** The speed button and its menu, which opens upwards. */
function SpeedMenu({
  speed,
  disabled,
  onChoose,
}: {
  speed: number;
  disabled: boolean;
  onChoose: (speed: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };
  useDismiss(open, area, (reason) => close(reason === "escape"));
  // The menu opens on the speed in use.
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  }, [open]);

  // The menu keeps its keys from the player and the viewer: no seeking, no other slide.
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") return close(false);
    e.stopPropagation();
    const items = [...menu.current!.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const focus = (i: number) => items[(i + items.length) % items.length]!.focus();
    switch (e.key) {
      case "Escape":
        // Without this the viewer closes as well.
        e.preventDefault();
        return close(true);
      case "ArrowDown":
        e.preventDefault();
        return focus(at + 1);
      case "ArrowUp":
        e.preventDefault();
        return focus(at - 1);
      case "Home":
      case "End":
        e.preventDefault();
        return focus(e.key === "Home" ? 0 : items.length - 1);
    }
  };
  return (
    <div className={styles.speed} ref={area}>
      <button
        ref={button}
        type="button"
        className={styles.speedButton}
        // The text that is shown is part of the name, for voice control.
        aria-label={`Playback speed ${speedText(speed)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Playback speed (< >)"
        disabled={disabled}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        {speedText(speed)}
      </button>
      {open ? (
        <div
          ref={menu}
          role="menu"
          aria-label="Playback speed"
          className={styles.menu}
          onKeyDown={onMenuKey}
        >
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              role="menuitemradio"
              aria-checked={s === speed}
              className={styles.item}
              onClick={() => {
                onChoose(s);
                close(true);
              }}
            >
              <span className={styles.check}>
                {s === speed ? <Checkmark16Regular aria-hidden="true" /> : null}
              </span>
              {s === 1 ? "Normal" : speedText(s)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SeekBar({
  mediaId,
  time,
  duration,
  shape,
  disabled,
  onSeek,
}: {
  mediaId: string;
  time: number;
  duration: number;
  /** Width of the picture divided by its height. */
  shape: number;
  disabled: boolean;
  onSeek: (seconds: number) => void;
}) {
  // The video jumps when the knob is let go. A converted video would start again at every place on
  // the way, and the preview shows what is there.
  const [dragged, setDragged] = useState<number | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const shown = dragged ?? pointed;

  const loader = useRef<FrameLoader | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const refresh = useEffectEvent(() =>
    setPicture(shown === null ? null : (loader.current?.at(shown) ?? null)),
  );
  useEffect(() => {
    if (disabled) return;
    const frames = new FrameLoader(mediaId, frameStep(duration), () => refresh());
    loader.current = frames;
    return () => {
      loader.current = null;
      frames.close();
    };
  }, [mediaId, duration, disabled]);
  useEffect(() => {
    loader.current?.want(shown);
    refresh();
  }, [shown]);

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const { left, width } = e.currentTarget.getBoundingClientRect();
    setPointed(Math.min(1, Math.max(0, (e.clientX - left) / width)) * duration);
  };
  const size =
    shape > PREVIEW.width / PREVIEW.height
      ? { width: PREVIEW.width, height: Math.round(PREVIEW.width / shape) }
      : { width: Math.round(PREVIEW.height * shape), height: PREVIEW.height };
  return (
    <div
      className={styles.seek}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setPointed(null)}
    >
      <Slider
        label="Seek"
        value={dragged ?? time}
        max={duration}
        valueText={`${clock(dragged ?? time)} of ${formatDuration(duration * 1000)}`}
        disabled={disabled}
        onInput={setDragged}
        onCommit={(to) => {
          setDragged(null);
          onSeek(to);
        }}
      >
        {pointed !== null ? (
          <span className={styles.pointed} style={{ width: `${(pointed / duration) * 100}%` }} />
        ) : null}
      </Slider>
      {shown !== null ? (
        <div
          className={styles.preview}
          data-picture={picture === null ? undefined : picture === "loading" ? "loading" : "ready"}
          style={{
            // Stays inside the bar at both ends.
            left: `clamp(${size.width / 2}px, ${(shown / duration) * 100}%, calc(100% - ${size.width / 2}px))`,
          }}
          aria-hidden="true"
        >
          {picture !== null ? (
            <div className={styles.frame} style={size}>
              {picture === "loading" ? null : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={picture} alt="" draggable={false} />
              )}
            </div>
          ) : null}
          <span className={styles.label}>{clock(shown)}</span>
        </div>
      ) : null}
    </div>
  );
}

/** A range input does the work and stays invisible; the parts under it show the value. */
function Slider({
  label,
  value,
  max,
  valueText,
  disabled,
  onInput,
  onCommit,
  children,
}: {
  label: string;
  value: number;
  max: number;
  valueText: string;
  disabled: boolean;
  onInput: (value: number) => void;
  /** Called once a drag ends, and after each key. */
  onCommit?: (value: number) => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const commit = useEffectEvent((to: number) => onCommit?.(to));
  // React's onChange is the browser's "input" event. Its "change" event comes at the end.
  useEffect(() => {
    const el = input.current!;
    const listener = () => commit(Number(el.value));
    el.addEventListener("change", listener);
    return () => el.removeEventListener("change", listener);
  }, []);
  const part = `${max > 0 ? Math.min(1, value / max) * 100 : 0}%`;
  return (
    <div className={styles.slider} data-disabled={disabled || undefined}>
      <span className={styles.rail}>
        {children}
        <span className={styles.filled} style={{ width: part }} />
      </span>
      <span className={styles.knob} style={{ left: part }} />
      <input
        ref={input}
        type="range"
        min={0}
        max={max || 1}
        step="any"
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={valueText}
        onChange={(e) => onInput(Number(e.target.value))}
      />
    </div>
  );
}
