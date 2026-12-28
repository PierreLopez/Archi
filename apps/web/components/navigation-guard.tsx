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
    window.addEventListener("popstate", protect, true);
    return () => window.removeEventListener("popstate", protect, true);
  }, []);

  return <HistoryGuard.Provider value={register}>{children}</HistoryGuard.Provider>;
}

function historyIndex() {
  const browser = window as Window & { navigation?: { currentEntry: { index: number } | null } };
  return browser.navigation?.currentEntry?.index ?? -1;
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
