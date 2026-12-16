import { useEffect, useRef, useState } from "react";

/**
 * While a stage is in progress, turns off right-click, copy, cut, paste, dragging text in or out, and selecting
 * question text. Typing in answer boxes still works. Returns a short message to show after a blocked attempt.
 *
 * This is a deterrent only: a determined student can still use another device or the browser's developer tools.
 */
export function useNoCopyPaste(active: boolean) {
  const [notice, setNotice] = useState("");
  const timer = useRef<number>(undefined);

  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.classList.add("assessment-no-copy");
    const block = (message: string) => (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      setNotice(message);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setNotice(""), 3500);
    };
    const handlers: [string, EventListener][] = [
      ["contextmenu", block("Right-click is turned off during the assessment.")],
      ["copy", block("Copying is turned off during the assessment.")],
      ["cut", block("Cutting is turned off during the assessment.")],
      ["paste", block("Pasting is turned off during the assessment.")],
      ["dragstart", block("Dragging text is turned off during the assessment.")],
      ["drop", block("Dropping text is turned off during the assessment.")],
    ];
    for (const [type, handler] of handlers) document.addEventListener(type, handler, true);
    return () => {
      root.classList.remove("assessment-no-copy");
      for (const [type, handler] of handlers) document.removeEventListener(type, handler, true);
      window.clearTimeout(timer.current);
      setNotice("");
    };
  }, [active]);

  return notice;
}
