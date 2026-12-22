import { useEffect, useRef } from "react";

export function useAutosave(save: () => void, pending: boolean, revision: object, guarded: boolean) {
  const callback = useRef(save);
  useEffect(() => { callback.current = save; });
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => callback.current(), 450);
    return () => window.clearTimeout(timer);
  }, [pending, revision]);
  useEffect(() => {
    if (!guarded) return;
    function protect(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [guarded]);
}
