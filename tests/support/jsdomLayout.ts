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

export const urls = { created: 0, revoked: 0 };
