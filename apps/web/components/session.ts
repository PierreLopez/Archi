const SESSION_CHANGE = "archi:session-change";
const PROJECT_SEARCH = "archi:project-search";

export function readProjectSearch() {
  try {
    return sessionStorage.getItem(PROJECT_SEARCH) ?? "";
  } catch {
    return "";
  }
}

export function rememberProjectSearch(value: string) {
  try {
    if (value) sessionStorage.setItem(PROJECT_SEARCH, value);
    else sessionStorage.removeItem(PROJECT_SEARCH);
  } catch {
    // The filter works on the current page when browser storage is disabled.
  }
}

export function announceSessionChange() {
  rememberProjectSearch("");
  try {
    localStorage.setItem(SESSION_CHANGE, crypto.randomUUID());
  } catch {
    // The local session still works when browser storage is disabled.
  }
}

export function observeSessionChanges(reload: () => void) {
  function receive(event: StorageEvent) {
    if (event.key === SESSION_CHANGE) {
      rememberProjectSearch("");
      reload();
    }
  }
  window.addEventListener("storage", receive);
  return () => window.removeEventListener("storage", receive);
}
