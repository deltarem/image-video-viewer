// POST /api/exports/check: the folder's label and a free name, or a typed name checked (spec 18.8).
import { appDataDir } from "@/server/config";
import { freeName, validName } from "@/server/editing/destination";
import { defaultName, editableOriginal, exportFolder } from "@/server/editing/requests";
import { handleApi, readJson } from "@/server/http/guard";
import { ApiError, json } from "@/server/http/respond";
import { CheckBody, type CheckResponse } from "@/shared/editing/api";
import { exportExtension } from "@/shared/editing/formats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(request: Request): Promise<Response> {
  return handleApi(request, { mutating: true }, async (api) => {
    const parsed = CheckBody.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError("invalid_request");
    const { mediaId, format, destinationId, name } = parsed.data;
    const { file } = await editableOriginal(api, mediaId);
    const folder = await exportFolder(api, file, destinationId, appDataDir());
    const extension = exportExtension(format, file.name);

    let fileName: string;
    if (name === undefined) {
      fileName = (await freeName(folder.path, defaultName(file.name), extension)) + extension;
    } else {
      if (!validName(name)) throw new ApiError("invalid_name");
      const free = await freeName(folder.path, name, extension);
      if (free !== name) throw new ApiError("file_exists", { fileName: free + extension });
      fileName = name + extension;
    }
    const body: CheckResponse = { fileName, label: folder.label, insideRoot: folder.insideRoot };
    return json(body);
  });
}
