// Spike S2: koffi (GetFileAttributesW) and Sharp inside a Route Handler.
import path from "node:path";
import sharp from "sharp";
import { getFileAttributes, isOnlineOnly } from "@/shared/fileAttributes";
import { spikeGuard } from "../../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const blocked = spikeGuard();
  if (blocked) return blocked;
  const target = path.join(process.cwd(), "package.json");
  const attrs = getFileAttributes(target);
  const png = await sharp({
    create: { width: 800, height: 600, channels: 3, background: "#2f6bea" },
  })
    .png()
    .toBuffer();
  const thumb = await sharp(png)
    .resize(360, 360, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer();
  const meta = await sharp(thumb).metadata();
  return Response.json({
    koffi: { attrs, onlineOnly: isOnlineOnly(target) },
    sharp: {
      vips: sharp.versions.vips,
      format: meta.format,
      width: meta.width,
      height: meta.height,
      bytes: thumb.length,
    },
  });
}
