// The app's log (spec 4.1, 13): one file per day, 7 days kept, and never an absolute path.
import { appendFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

export const KEEP_DAYS = 7;
const FILE = /^app-(\d{8})\.log$/;

const two = (n) => String(n).padStart(2, "0");
const dayOf = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`;

/**
 * Takes absolute paths out of a line. The app's own code never logs one, but an error message from
 * Windows, Node.js or Next.js can. `known` gives names to folders whose remaining path is useful,
 * such as the app's own. Anything else goes up to the end of the line: names may contain spaces,
 * brackets and quotes, so there is no telling where a path stops.
 */
export function withoutPaths(line, known = {}) {
  let text = line;
  for (const [name, folder] of Object.entries(known)) {
    // As it is, as in JSON (double backslashes) and as in a URL (forward slashes).
    for (const form of [folder.replaceAll("\\", "\\\\"), folder, folder.replaceAll("\\", "/")]) {
      const pattern = form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp(`${pattern}(?=[\\\\/"':)\\s]|$)`, "gi"), name);
    }
  }
  return text.replace(/(?<![a-z])[a-z]:[\\/].*|\\\\[^\\\s]+\\.*/i, "<path>");
}

/** Returns print(source, message), which writes to the terminal and to the file of the day. */
export function createLog(dir, known = {}, now = () => new Date()) {
  let today = "";

  const startDay = (day, date) => {
    today = day;
    mkdirSync(dir, { recursive: true });
    const first = new Date(date);
    first.setDate(first.getDate() - (KEEP_DAYS - 1));
    const oldest = dayOf(first);
    for (const name of readdirSync(dir)) {
      const match = FILE.exec(name);
      if (match && match[1] < oldest) rmSync(path.join(dir, name), { force: true });
    }
  };

  return (source, message) => {
    const line = `[${source}] ${withoutPaths(String(message), known)}`;
    console.log(line);
    try {
      const date = now();
      const day = dayOf(date);
      if (day !== today) startDay(day, date);
      appendFileSync(path.join(dir, `app-${day}.log`), `${date.toISOString()} ${line}\n`);
    } catch {
      // A full disk or a locked file must not stop the app.
    }
  };
}
