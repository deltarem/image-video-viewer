import { StubFolderPicker } from "./stubPicker";
import type { FolderPicker } from "./types";
import { WindowsFolderPicker } from "./windowsPicker";

export type { FolderPicker, PickPurpose, PickResult } from "./types";

export function getPicker(): FolderPicker {
  return process.env.MEDIA_VIEWER_PICKER === "stub"
    ? new StubFolderPicker()
    : new WindowsFolderPicker();
}
