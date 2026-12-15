// POST /api/exports: checks an export and queues it for the worker (spec 18.6, 18.8, 18.9).
import { appDataDir } from "@/server/config";
import { bytesNeeded, freeBytes, freeName, validName } from "@/server/editing/destination";
import { estimateExport } from "@/server/editing/estimate";
import { addExport, type ExportSourceRecord } from "@/server/editing/exports";
import {
  checkEdit,
  checkTargetSize,
  editableOriginal,
  exportFolder,
  hardwareFound,
} from "@/server/editing/requests";
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { ExportBody, type ExportCreated } from "@/shared/editing/api";
import { exportExtension } from "@/shared/editing/formats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleApi(request, { mutating: true }, async (api) => {
    const parsed = ExportBody.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError("invalid_request");
    const { project, format, cutMode, destinationId, name } = parsed.data;
    const settings = { format, cutMode };

    const original = await editableOriginal(api, project.mediaId);
    checkEdit(project, settings, original.edit);
    checkTargetSize(project, original.edit);
    if (!validName(name)) throw new ApiError("invalid_name");
    const folder = await exportFolder(api, original.file, destinationId, appDataDir());
    const extension = exportExtension(format, original.file.name);
    const free = await freeName(folder.path, name, extension);
    if (free !== name) throw new ApiError("file_exists", { fileName: free + extension });

    const estimate = estimateExport(project, settings, original.edit, hardwareFound(api.db));
    if ((await freeBytes(folder.path)) < bytesNeeded(estimate.result.bytes))
      throw new ApiError("not_enough_space");

    const source: ExportSourceRecord = { file: original.file, edit: original.edit };
    const fileName = name + extension;
    const exportId = addExport(api.db, {
      sessionId: api.session.id,
      mediaId: original.mediaId,
      project: JSON.stringify(project),
      settings: JSON.stringify(settings),
      source: JSON.stringify(source),
      destinationPath: folder.path,
      label: folder.label,
      insideRoot: folder.insideRoot ? 1 : 0,
      fileName,
    });
    if (!exportId) throw new ApiError("export_busy");
    const body: ExportCreated = { exportId, fileName };
    return json(body, 202);
  });
}
