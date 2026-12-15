// Which videos the browser plays as they are (spec 10.4). The browser is asked about each codec,
// because the answer differs: Edge plays AC-3 sound, Chrome plays the same file without sound.

export type VideoInfo = {
  /** FFprobe's name, for example "mov,mp4,m4a,3gp,3g2,mj2". */
  container: string;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Copy-protected. The app only says so. */
  protected: boolean;
  /** Frames per second, null when the file does not say. Edit mode steps by a frame (spec 18.3). */
  frameRate?: number | null;
};

export type PlaybackResponse = {
  /** Null when FFprobe is missing or cannot read the file. */
  info: VideoInfo | null;
  tools: boolean;
};

/** Containers that Edge and Chrome open: MP4, QuickTime, 3GP and F4V, and Matroska and WebM. */
const BROWSER_CONTAINERS = ["mp4", "matroska"];

const VIDEO_TYPES: Record<string, string> = {
  h264: 'video/mp4; codecs="avc1.640028"',
  hevc: 'video/mp4; codecs="hvc1.1.6.L120.B0"',
  av1: 'video/mp4; codecs="av01.0.08M.08"',
  vp8: 'video/webm; codecs="vp8"',
  vp9: 'video/webm; codecs="vp9"',
};

const AUDIO_TYPES: Record<string, string> = {
  aac: 'audio/mp4; codecs="mp4a.40.2"',
  mp3: "audio/mpeg",
  ac3: 'audio/mp4; codecs="ac-3"',
  eac3: 'audio/mp4; codecs="ec-3"',
  opus: 'audio/webm; codecs="opus"',
  vorbis: 'audio/webm; codecs="vorbis"',
  flac: "audio/flac",
  // Uncompressed sound, in the variants checked in both browsers.
  pcm_s16le: 'audio/wav; codecs="1"',
  pcm_s16be: 'audio/wav; codecs="1"',
  pcm_s24le: 'audio/wav; codecs="1"',
  pcm_f32le: 'audio/wav; codecs="1"',
  pcm_alaw: 'audio/wav; codecs="1"',
};

/** `canPlay` is `canPlayType` of a <video> element: "" means no. */
export function playsDirectly(info: VideoInfo, canPlay: (type: string) => string): boolean {
  const names = info.container.split(",");
  if (!BROWSER_CONTAINERS.some((c) => names.includes(c))) return false;
  const picture = VIDEO_TYPES[info.videoCodec ?? ""];
  const sound = info.audioCodec === null ? null : AUDIO_TYPES[info.audioCodec];
  return (
    picture !== undefined &&
    canPlay(picture) !== "" &&
    (sound === null || (sound !== undefined && canPlay(sound) !== ""))
  );
}
