// Timing marks for the performance targets (spec 14.3). Read them in the browser with
// performance.getEntriesByType("measure").
//   lmv:first-thumbnail        picker answer to the first preview on screen (P1)
//   lmv:first-thumbnail-click  the same, from the click that opened the picker
//   lmv:folder-row             folder selection to a fully painted first row (P2)

let pickClicked: number | null = null;
let pickAnswered: number | null = null;
let folder: { at: number; settled: Set<number> } | null = null;

export function markPickClicked(): void {
  pickClicked = performance.now();
  pickAnswered = null;
}

export function markPicked(): void {
  pickAnswered = performance.now();
  folder = null;
}

export function markFolderSelected(): void {
  folder = { at: performance.now(), settled: new Set() };
}

function measure(name: string, start: number, end: number): void {
  performance.measure(name, { start, end });
}

/**
 * A card has its final picture or placeholder. `firstRow` is the number of cards in the first row.
 * Called from the image's load event; the next frame is the first one that shows it.
 */
export function cardSettled(index: number, firstRow: number, hasPicture: boolean): void {
  if (hasPicture && pickAnswered !== null) {
    const [answered, clicked] = [pickAnswered, pickClicked];
    pickAnswered = null;
    requestAnimationFrame((now) => {
      measure("lmv:first-thumbnail", answered, now);
      if (clicked !== null) measure("lmv:first-thumbnail-click", clicked, now);
    });
  }
  if (folder && index < firstRow) {
    folder.settled.add(index);
    if (folder.settled.size >= firstRow) {
      const { at } = folder;
      folder = null;
      requestAnimationFrame((now) => measure("lmv:folder-row", at, now));
    }
  }
}
