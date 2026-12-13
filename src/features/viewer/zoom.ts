// Zoom and pan geometry (spec 10.3), kept free of React so it can be tested directly.

export type Size = { width: number; height: number };
/** `scale` 1 is the fitted size. `x` and `y` move the picture's centre from the stage's centre. */
export type View = { scale: number; x: number; y: number };
type Point = { x: number; y: number };

export const FIT: View = { scale: 1, x: 0, y: 0 };
export const MAX_ZOOM = 8;
export const ZOOM_STEP = 1.5;
export const PAN_STEP = 80;

/** Scales `shape` to fill `box` while keeping its proportions. */
export function fill(shape: Size, box: Size): Size {
  const k = Math.min(box.width / shape.width, box.height / shape.height);
  return { width: shape.width * k, height: shape.height * k };
}

/** The same, but a small picture keeps its natural size. */
export function fit(natural: Size, box: Size): Size {
  const filled = fill(natural, box);
  return filled.width > natural.width ? natural : filled;
}

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value)) || 0;

/** Keeps the picture's edges outside the stage, or the picture centred where it is smaller. */
export function clampView({ scale, x, y }: View, fitted: Size, stage: Size): View {
  return {
    scale,
    x: clamp(x, Math.max(0, (fitted.width * scale - stage.width) / 2)),
    y: clamp(y, Math.max(0, (fitted.height * scale - stage.height) / 2)),
  };
}

/** Zooms so that the part of the picture under `point` (from the stage's centre) stays there. */
export function zoomAt(view: View, factor: number, point: Point, fitted: Size, stage: Size): View {
  const scale = Math.min(MAX_ZOOM, Math.max(1, view.scale * factor));
  const ratio = scale / view.scale;
  return clampView(
    { scale, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio },
    fitted,
    stage,
  );
}

/** The view after an arrow key, or null for other keys. The arrow names the side to look at. */
export function panByKey(key: string, view: View, fitted: Size, stage: Size): View | null {
  const step = {
    ArrowLeft: { x: PAN_STEP, y: 0 },
    ArrowRight: { x: -PAN_STEP, y: 0 },
    ArrowUp: { x: 0, y: PAN_STEP },
    ArrowDown: { x: 0, y: -PAN_STEP },
  }[key];
  return step
    ? clampView({ ...view, x: view.x + step.x, y: view.y + step.y }, fitted, stage)
    : null;
}
