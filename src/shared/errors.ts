// Stable API error codes (spec 8) with their HTTP status and user-facing message (brand 10).
// Messages never contain paths.

export const ERRORS = {
  invalid_request: { status: 400, message: "The request was not valid." },
  unauthorized: { status: 401, message: "Your session has ended. Reload the page." },
  bad_host: { status: 403, message: "This address is not allowed." },
  csrf_failed: { status: 403, message: "The request was blocked. Reload the page and try again." },
  not_found: { status: 404, message: "This item is no longer available." },
  file_unavailable: {
    status: 404,
    message: "This file is unavailable. It may have been moved or the drive disconnected.",
  },
  picker_busy: {
    status: 409,
    message: "A folder window is already open. Look behind other windows or on another screen.",
  },
  root_changed: { status: 409, message: "The folder was changed in another tab." },
  stale_cursor: { status: 409, message: "This list changed. Reloading." },
  order_not_ready: { status: 409, message: "The final order is not ready yet." },
  unsupported_media: { status: 415, message: "This file type can't be shown." },
  root_not_found: {
    status: 422,
    message: "This folder can't be found. It may have been moved or deleted.",
  },
  root_not_directory: { status: 422, message: "This is not a folder. Choose a folder instead." },
  root_not_local: {
    status: 422,
    message:
      "Network folders aren't supported yet. Choose a folder on this PC or an attached drive.",
  },
  root_unreadable: {
    status: 422,
    message: "This folder can't be opened. Check that it still exists and that you have access.",
  },
  root_is_app_data: {
    status: 422,
    message: "This folder holds the app's own data. Choose another folder.",
  },
  online_only: {
    status: 422,
    message: "This file is stored online only. Make it available offline in OneDrive to view it.",
  },
  thumbnail_failed: { status: 422, message: "Preview unavailable" },
  conversion_failed: { status: 422, message: "This video can't be converted for playback." },
  video_tools_unavailable: { status: 422, message: "Video previews need FFmpeg." },
  export_busy: {
    status: 409,
    message: "Another video is being saved. Wait until it is done, then try again.",
  },
  file_exists: { status: 409, message: "A file with this name already exists." },
  edit_invalid: { status: 422, message: "These changes can't be saved. Check the sections." },
  invalid_name: {
    status: 422,
    message: 'Use a name without \\ / : * ? " < > | and not ending in a dot or space.',
  },
  destination_unavailable: {
    status: 422,
    message: "The video can't be saved in this folder. Choose a folder on this PC.",
  },
  not_enough_space: { status: 422, message: "There isn't enough free space on this drive." },
  target_too_small: { status: 422, message: "This size is too small for a video of this length." },
  not_editable: { status: 422, message: "This video can't be edited." },
  picker_unavailable: {
    status: 500,
    message: "The folder picker couldn't start. Check that PowerShell is available.",
  },
  internal_error: { status: 500, message: "Something went wrong. Try again." },
} as const;

export type ErrorCode = keyof typeof ERRORS;

export type ApiErrorBody = {
  error: { code: ErrorCode; message: string } & Record<string, unknown>;
};

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && value in ERRORS;
}
