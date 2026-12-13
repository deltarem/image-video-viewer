// Checks by hand that an archive is unchanged (M2), or that OneDrive placeholders stayed online-only
// (M6). Only reads. Online-only files are listed but never opened.
//   npm run check:archive -- save <archive folder> <file.json>
//   ... use the app ...
//   npm run check:archive -- compare <archive folder> <file.json>
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isInsideOrEqual } from "@/server/paths";
import { archiveState, differences, type ArchiveState } from "./archiveState";

const [action, folder, file] = process.argv.slice(2);
if (!folder || !file || (action !== "save" && action !== "compare")) {
  console.error("usage: npm run check:archive -- save|compare <archive folder> <file.json>");
  process.exit(1);
}
const root = path.resolve(folder);
if (isInsideOrEqual(path.resolve(file), root)) {
  console.error("Put the file outside the archive: saving it there would change the archive.");
  process.exit(1);
}

const state = await archiveState(root, (n) => {
  if (n % 1000 === 0) console.log(`${n} files read`);
});
const entries = Object.values(state);
const online = entries.filter((e) => e.endsWith(" online-only")).length;
console.log(`${entries.length} entries, ${online} online-only`);

if (action === "save") {
  await writeFile(file, JSON.stringify(state));
  console.log("Saved. Use the app, then run the same command with compare.");
} else {
  const found = differences(JSON.parse(await readFile(file, "utf8")) as ArchiveState, state);
  for (const line of found.slice(0, 50)) console.log(line);
  console.log(
    found.length ? `${found.length} differences` : "No differences: nothing was changed.",
  );
  process.exit(found.length ? 1 : 0);
}
