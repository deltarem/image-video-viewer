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
