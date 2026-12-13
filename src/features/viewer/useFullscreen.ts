import { useEffect, useRef, useState, type RefObject } from "react";

/** In full screen the controls go away when nothing moves for this long. */
const IDLE_MS = 3000;

export function useFullscreen(element: RefObject<HTMLElement | null>) {
  const [fullscreen, setFullscreen] = useState(false);
  const [idle, setIdle] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const onActivity = () => {
    clearTimeout(timer.current);
    setIdle(false);
    if (document.fullscreenElement && document.fullscreenElement === element.current)
      timer.current = setTimeout(() => setIdle(true), IDLE_MS);
  };
  useEffect(() => {
    const update = () => {
      setFullscreen(document.fullscreenElement !== null);
      clearTimeout(timer.current);
      setIdle(false);
      if (document.fullscreenElement) timer.current = setTimeout(() => setIdle(true), IDLE_MS);
    };
    document.addEventListener("fullscreenchange", update);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      clearTimeout(timer.current);
    };
  }, []);
  const toggle = () => {
    // Both can be refused, which leaves everything as it is.
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void element.current!.requestFullscreen().catch(() => {});
  };
  return { fullscreen, idle, toggle, onActivity };
}
