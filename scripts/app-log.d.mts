export const KEEP_DAYS: number;
export function withoutPaths(line: string, known?: Record<string, string>): string;
export function createLog(
  dir: string,
  known?: Record<string, string>,
  now?: () => Date,
): (source: string, message: unknown) => void;
