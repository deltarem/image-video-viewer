// Spike S3/S4: a bare <video> element pointed at a spike media route.
import { notFound } from "next/navigation";
import { spikesEnabled } from "../../api/spike/guard";

export const dynamic = "force-dynamic";

export default async function VideoSpikePage({
  searchParams,
}: {
  searchParams: Promise<{ src?: string }>;
}) {
  if (!spikesEnabled()) notFound();
  const { src } = await searchParams;
  return (
    <main style={{ padding: 24 }}>
      <h1>Video spike</h1>
      {src ? (
        <video id="v" controls preload="metadata" width={640} src={`/api/spike/s3/media/${src}`} />
      ) : null}
    </main>
  );
}
