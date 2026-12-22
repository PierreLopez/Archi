const SESSION_CHANGE = "archi:session-change";

export function announceSessionChange() {
  try {
    localStorage.setItem(SESSION_CHANGE, crypto.randomUUID());
  } catch {
    // The local session still works when browser storage is disabled.
  }
}

export function observeSessionChanges(reload: () => void) {
  function receive(event: StorageEvent) {
    if (event.key === SESSION_CHANGE) reload();
  }
  window.addEventListener("storage", receive);
  return () => window.removeEventListener("storage", receive);
}
