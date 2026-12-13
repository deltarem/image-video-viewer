// jsdom has no layout: elements measure 0 x 0 and the virtualisers would render nothing. This
// gives every element a panel-sized box and adds the browser pieces jsdom lacks.
export function fakeLayout(width: number, height: number): void {
  for (const prop of ["offsetHeight", "clientHeight"] as const)
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => height });
  for (const prop of ["offsetWidth", "clientWidth"] as const)
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get: () => width });
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
  HTMLElement.prototype.scrollTo = () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  URL.createObjectURL = () => `blob:test-${++urls.created}`;
  URL.revokeObjectURL = () => {
    urls.revoked++;
  };
}

/** <dialog>, <video> and image decoding, which jsdom does not implement. */
export function fakeViewerElements(size: { width: number; height: number }): void {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    },
  });
  for (const method of ["pause", "load"] as const)
    HTMLMediaElement.prototype[method] = function () {
      media.calls.push(method);
    };
  HTMLMediaElement.prototype.play = async () => {
    media.calls.push("play");
  };
  Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", {
    configurable: true,
    get: () => size.width,
  });
  Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", {
    configurable: true,
    get: () => size.height,
  });
  HTMLImageElement.prototype.decode = async () => {};
}

export const media = { calls: [] as string[] };

export const urls = { created: 0, revoked: 0 };
