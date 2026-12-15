# Video formats

Which videos the app shows, how it plays them, and what has been checked. The rules are in [spec.md](./spec.md), sections 6.1, 10.8, 11.4, 11.5 and 12.3.

## How a video is played

The file extension only decides whether a file is looked at. What counts after that is what is inside: the container, the video codec and the sound codec.

1. **As it is**, if the browser can play the container and both codecs. This is the normal case for phones and most cameras.
2. **Converted while you watch**, if it cannot. FFmpeg turns the part you are watching into H.264 and AAC, at most 1920 pixels on the longest side. The original is only read, and nothing is written to disk. Play, pause, seek, volume and fullscreen work as usual.
3. **With a message**, if neither is possible. **Previous** and **Next** keep working.

If a file that should play as it is fails, the app tries the conversion before it gives up. Conversion and previews need FFmpeg and FFprobe. Without them, videos that the browser plays by itself still work.

## Compatibility

Checked on Windows 11 with Edge 159, Chrome 159 and FFmpeg 9.1 (Gyan.FFmpeg, full build), on 2026-12-13.

- **Full**: found, preview, length, playback with sound, seeking.
- **Partial**: works with the limit stated.
- **Unverified**: no file to test with. It may work.
- **No**: shown with a message.

The files for **Full** are short ones generated with FFmpeg, not files from real cameras or programs. `npm run fixtures:formats` creates them, and the browser test E21 plays each one in both browsers.

| Container | Extensions | Video codec | Played | Support |
| --- | --- | --- | --- | --- |
| MP4 | `.mp4 .m4v .m4p` | H.264, H.265, AV1 | As it is | Full. H.265 depends on the PC's graphics hardware; without it, it is converted |
| | | MPEG-4 Part 2 | Converted | Full |
| QuickTime | `.mov .qt` | H.264 | As it is | Full |
| | | ProRes, DNxHD, DNxHR, MJPEG, DV, uncompressed YUV (v210) and RGB | Converted | Full |
| WebM | `.webm` | VP8, VP9, AV1 | As it is | Full |
| Matroska | `.mkv .mk3d` | H.264, H.265 | As it is | Full. 3D is shown as it is stored, both pictures included |
| | | MPEG-2 | Converted | Full |
| MXF | `.mxf` | MPEG-2, DNxHD, H.264 | Converted | Full |
| AVCHD, MPEG-TS | `.mts .m2ts .ts` | H.264, H.265, MPEG-2 | Converted | Full |
| 3GP | `.3gp .3g2` | H.264 | As it is | Full |
| | `.3gp` | H.263 | Converted | Full |
| AVI | `.avi` | Xvid, H.264, MJPEG, DV, uncompressed YUV | Converted | Full |
| Windows Media | `.wmv .asf` | WMV 1, WMV 2 | Converted | Full |
| | | WMV 3, VC-1 (most `.wmv` files since 2003) | Converted | Unverified: FFmpeg can read them but not create them |
| MPEG | `.mpg .mpeg .vob` | MPEG-1, MPEG-2 | Converted | Full |
| | `.vob` | MPEG-2, with a clock that starts again in the middle | Converted | Partial: plays through, but a jump to a point after that restart lands in the wrong place |
| | `.m2v` | MPEG-2 without a container | Converted | Partial: a jump can be a few frames off |
| Flash | `.flv` | Sorenson (FLV1), H.264 | Converted | Full |
| | `.flv` | VP6 | Converted | Unverified |
| | `.f4v` | H.264 | As it is | Full |
| Ogg | `.ogv .ogg` | Theora | Converted | Full |

Other codecs that FFmpeg can read should convert as well, but are unverified.

| Sound codec | Played |
| --- | --- |
| AAC, MP3, Opus, Vorbis, FLAC, PCM (16, 24 and 32-bit, A-law) | As it is |
| AC-3, E-AC-3 | As it is in Edge. Converted in Chrome, which would play the film without sound |
| MP2, WMA 2, AMR, DTS, ALAC | Converted |
| TrueHD, ADPCM | Converted. Checked: both browsers stay silent on the original. Not checked: the converted sound |

| File | What happens |
| --- | --- |
| Copy-protected MP4 (Common Encryption) | No. "This video is copy-protected and can't be played here." Nothing is decrypted |
| Bought iTunes videos (`.m4p`, `.m4v`), protected Windows Media, encrypted DVDs | Unverified. iTunes and Windows Media protection should be recognised (tested only with files built from the documented structure); DVD encryption is not |
| Sound only, in a video container | No. "This file has sound but no picture." |
| Damaged beyond reading | No. "This video can't be played. The file may be damaged." |
| Cut off, for example by an interrupted copy | Plays as far as it goes |
| `.ts` source code, `.ogg` music | Not listed. The first bytes of these two are checked during the scan. Online-only ones are not listed either, because checking them would download them |

## Known limits

- The picture is converted as it arrives, so the PC has to keep up. On the reference PC (Intel Core i7-1065G7), 1080p ran at 2 to 4 times playing speed, and 4K ProRes and DNxHR at 1.0 to 1.4 times. Heavier files will stall.
- The first picture of a converted video takes 0.5 to 4 seconds, and so does a jump.
- One video is converted at a time. Two tabs with converted videos take turns and both become slow.
- HDR videos that are converted lose their HDR information, and their colours look flat. Unverified.
- A converted video waits now and then when it is played faster than the PC converts it.
- Converted sound is stereo. Only the first sound track is played, and there are no subtitles.
- MPEG-TS and MPEG files have no index. If their keyframes are more than 12 seconds apart, the picture can be missing right after a jump.
- Files without a usable clock (`.m2v`, some DVD files) are read from start to end once to find their length. If that takes more than 30 seconds, the file keeps its preview but is not converted.
- H.264 in AVI, FLV or MPEG-TS is converted although its codec would play. Repackaging it needs the place of every keyframe, and finding those means reading the whole file first: 10 seconds for 10 minutes of camera video (1.3 GB) on the internal SSD.
