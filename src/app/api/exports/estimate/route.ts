// POST /api/exports/estimate: sizes, warnings and time for the Compress panel and the export
// dialog (spec 18.5, 18.9).
import { estimateExport } from "@/server/editing/estimate";
import { checkEdit, editableOriginal, hardwareFound } from "@/server/editing/requests";
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { EstimateBody } from "@/shared/editing/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleApi(request, { mutating: true }, async (api) => {
    const parsed = EstimateBody.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError("invalid_request");
    const { project, format, cutMode } = parsed.data;
    const { edit } = await editableOriginal(api, project.mediaId);
    checkEdit(project, { format, cutMode }, edit);
    return json(estimateExport(project, { format, cutMode }, edit, hardwareFound(api.db)));
  });
}
