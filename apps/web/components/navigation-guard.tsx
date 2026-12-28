"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef, type ReactNode } from "react";

export type ConfirmNavigation = (event: { preventDefault(): void }) => boolean;
const warning = "Des modifications ne sont pas enregistrées. Voulez-vous quitter cette page ?";
const HistoryGuard = createContext<((guard: ((event: PopStateEvent) => void) | null) => void) | null>(null);

export function NavigationGuardBoundary({ children }: { children: ReactNode }) {
  const guard = useRef<((event: PopStateEvent) => void) | null>(null);
  const register = useCallback((listener: typeof guard.current) => { guard.current = listener; }, []);

  useLayoutEffect(() => {
    // Listen before the router so it cannot unmount the form before the prompt.
    const protect = (event: PopStateEvent) => guard.current?.(event);
    const stopTracking = navigationEntry() ? undefined : trackHistoryPositions();
    window.addEventListener("popstate", protect, true);
    return () => {
      stopTracking?.();
      window.removeEventListener("popstate", protect, true);
    };
  }, []);

  return <HistoryGuard.Provider value={register}>{children}</HistoryGuard.Provider>;
}

const entryPosition = "archiHistoryPosition";

function navigationEntry() {
  const browser = window as Window & { navigation?: { currentEntry: { index: number } | null } };
  return browser.navigation?.currentEntry;
}

function trackHistoryPositions() {
  const history = window.history;
  const pushState = history.pushState;
  const replaceState = history.replaceState;
  const position = () => history.state?.[entryPosition] ?? 0;
  replaceState.call(history, { ...history.state, [entryPosition]: position() }, "");

  const push: History["pushState"] = (data, unused, url) => {
    pushState.call(history, { ...data, [entryPosition]: position() + 1 }, unused, url);
  };
  const replace: History["replaceState"] = (data, unused, url) => {
    replaceState.call(history, { ...data, [entryPosition]: position() }, unused, url);
  };
  history.pushState = push;
  history.replaceState = replace;
  return () => {
    // The router may have installed its own wrappers since mount.
    if (history.pushState === push) history.pushState = pushState;
    if (history.replaceState === replace) history.replaceState = replaceState;
  };
}

function historyIndex() {
  return navigationEntry()?.index ?? window.history.state?.[entryPosition] ?? -1;
}

export function useNavigationGuard(dirty: boolean): ConfirmNavigation {
  const register = useContext(HistoryGuard);
  useLayoutEffect(() => {
    if (!dirty) return;
    const url = window.location.href;
    const state = window.history.state;
    const index = historyIndex();
    function protectUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
    }
    function protectHistory(event: PopStateEvent) {
      if (window.location.href === url || window.confirm(warning)) return;
      // Traversal already changed the URL. Restore this entry before Next handles it.
      event.stopImmediatePropagation();
      const destination = historyIndex();
      if (index >= 0 && destination >= 0 && index !== destination) {
        window.history.go(index - destination);
      } else {
        window.history.pushState(state, "", url);
      }
    }
    window.addEventListener("beforeunload", protectUnload);
    register?.(protectHistory);
    return () => {
      window.removeEventListener("beforeunload", protectUnload);
      register?.(null);
    };
  }, [dirty, register]);

  return useCallback(event => {
    const allowed = !dirty || window.confirm(warning);
    if (!allowed) event.preventDefault();
    return allowed;
  }, [dirty]);
}
