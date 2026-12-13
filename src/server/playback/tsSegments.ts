// Cuts an MPEG transport stream into segments that start with a video keyframe (spec 12.3).
// FFmpeg writes one endless stream; every segment must begin with the tables a player needs.

const PACKET = 188;
const SYNC = 0x47;
const PAT_PID = 0;
/** FFmpeg's fixed numbers: the program table, and the first stream, which is the video. */
const PMT_PID = 0x1000;
const VIDEO_PID = 0x100;

function startsKeyframe(packet: Buffer): boolean {
  const payloadStart = (packet[1]! & 0x40) !== 0;
  const hasAdaptation = (packet[3]! & 0x20) !== 0;
  return payloadStart && hasAdaptation && packet[4]! > 0 && (packet[5]! & 0x40) !== 0;
}

export class TsSegmenter {
  private rest: Buffer = Buffer.alloc(0);
  private packets: Buffer[] = [];
  private pat: Buffer | null = null;
  private pmt: Buffer | null = null;
  private started = false;

  /** Returns the segments that are complete: those followed by another keyframe. */
  push(chunk: Buffer): Buffer[] {
    const data = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    const done: Buffer[] = [];
    let from = 0;
    let at = 0;
    for (; at + PACKET <= data.length; at += PACKET) {
      if (data[at] !== SYNC) throw new Error("Not a transport stream");
      const pid = ((data[at + 1]! & 0x1f) << 8) | data[at + 2]!;
      if (pid === PAT_PID) this.pat ??= Buffer.from(data.subarray(at, at + PACKET));
      else if (pid === PMT_PID) this.pmt ??= Buffer.from(data.subarray(at, at + PACKET));
      else if (pid === VIDEO_PID && startsKeyframe(data.subarray(at, at + PACKET))) {
        if (this.started) {
          this.packets.push(data.subarray(from, at));
          done.push(this.take());
          from = at;
          if (this.pat && this.pmt) this.packets.push(this.pat, this.pmt);
        }
        this.started = true;
      }
    }
    if (at > from) this.packets.push(data.subarray(from, at));
    // A copy: the rest must not keep the whole chunk in memory.
    this.rest = Buffer.from(data.subarray(at));
    return done;
  }

  /** What is left when the stream has ended, or null when it never had a picture. */
  end(): Buffer | null {
    return this.started && this.packets.length ? this.take() : null;
  }

  private take(): Buffer {
    const segment = Buffer.concat(this.packets);
    this.packets = [];
    return segment;
  }
}
