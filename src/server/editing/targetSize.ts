// Bitrates and picture size for a target file size (spec 18.5).

/** Share of the file left for video and sound; the rest is the container. Measured 1.5 to 2.7 % under. */
export const CONTAINER_SHARE = 0.97;
/** Fewer bits per pixel than this, and a lower resolution looks better (spikes.md S8, H.264). */
export const MIN_BITS_PER_PIXEL = 0.035;
/** At the lowest step, fewer than this looks noticeably worse. */
export const LOW_BITS_PER_PIXEL = 0.05;
/** Below this video bitrate an export is refused. */
export const MIN_VIDEO_BPS = 150_000;
/** Steps down, by the shorter side of the picture. */
export const LINES = [2160, 1440, 1080, 720, 540, 480, 360];

const SOUND_BPS = 128_000;
const LOW_SOUND_BPS = 96_000;
/** Below this total bitrate the sound gets the lower rate. */
const LOW_TOTAL_BPS = 1_000_000;

/** The picture as shown: rotation and pixel shape applied. */
export type Picture = { width: number; height: number; frameRate: number | null };

export type SizePlan = {
  videoBps: number;
  audioBps: number;
  /** Shorter side after scaling, or null to keep the original size. */
  lines: number | null;
  width: number;
  height: number;
  bitsPerPixel: number;
  /** The video bitrate is too low to be useful: the export is refused. */
  tooSmall: boolean;
  /** Much lower resolution, or very few bits at the lowest step. */
  qualityLow: boolean;
  /** The smallest target that is not refused, in bytes. */
  smallestUsefulBytes: number;
};

/** Frames per second when the file does not say. */
const DEFAULT_FPS = 30;

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));

/** Width and height with the shorter side at `lines`, keeping the aspect ratio. */
export function scaledSize(picture: Picture, lines: number | null) {
  const shorter = Math.min(picture.width, picture.height);
  if (lines === null || lines >= shorter) return { width: picture.width, height: picture.height };
  const f = lines / shorter;
  return { width: even(picture.width * f), height: even(picture.height * f) };
}

const soundFor = (totalBps: number, hasAudio: boolean) =>
  !hasAudio ? 0 : totalBps < LOW_TOTAL_BPS ? LOW_SOUND_BPS : SOUND_BPS;

export function planTargetSize(
  targetBytes: number,
  resultMs: number,
  picture: Picture,
  hasAudio: boolean,
): SizePlan {
  const seconds = resultMs / 1000;
  const totalBps = (targetBytes * 8 * CONTAINER_SHARE) / seconds;
  const audioBps = soundFor(totalBps, hasAudio);
  const videoBps = Math.max(0, totalBps - audioBps);
  const fps = picture.frameRate ?? DEFAULT_FPS;
  const shorter = Math.min(picture.width, picture.height);
  const bpp = (lines: number | null) => {
    const { width, height } = scaledSize(picture, lines);
    return videoBps / (width * height * fps);
  };

  let lines: number | null = null;
  if (bpp(null) < MIN_BITS_PER_PIXEL) {
    const steps = LINES.filter((l) => l < shorter);
    lines = steps.find((l) => bpp(l) >= MIN_BITS_PER_PIXEL) ?? steps.at(-1) ?? null;
  }
  const size = scaledSize(picture, lines);
  const bitsPerPixel = bpp(lines);
  const lowest = LINES.at(-1)!;
  // The smallest useful size has a low total bitrate, so its sound is the lower rate.
  const usefulAudio = hasAudio ? LOW_SOUND_BPS : 0;
  return {
    videoBps,
    audioBps,
    lines,
    ...size,
    bitsPerPixel,
    tooSmall: videoBps < MIN_VIDEO_BPS,
    qualityLow:
      (lines !== null && lines < shorter / 2) ||
      (Math.min(size.width, size.height) <= lowest && bitsPerPixel < LOW_BITS_PER_PIXEL),
    smallestUsefulBytes: Math.ceil(((MIN_VIDEO_BPS + usefulAudio) * seconds) / 8 / CONTAINER_SHARE),
  };
}
