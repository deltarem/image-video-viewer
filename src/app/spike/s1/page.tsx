import { notFound } from "next/navigation";
import { spikesEnabled } from "../../api/spike/guard";
import { PickerButton } from "./PickerButton";

export const dynamic = "force-dynamic";

export default function S1Page() {
  if (!spikesEnabled()) notFound();
  return (
    <main style={{ padding: 24 }}>
      <h1>S1 picker spike</h1>
      <PickerButton />
    </main>
  );
}
