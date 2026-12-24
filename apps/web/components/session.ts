const SESSION_CHANGE = "archi:session-change";
const PROJECT_SEARCH = "archi:project-search";
let announced: string | undefined;

function sessionMarker() {
  try {
    return localStorage.getItem(SESSION_CHANGE);
  } catch {
    return null;
  }
}

function sessionChannel() {
  try {
    return typeof BroadcastChannel === "function" ? new BroadcastChannel(SESSION_CHANGE) : undefined;
  } catch {
    return undefined;
  }
}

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
  const marker = crypto.randomUUID?.() ?? String(Date.now());
  announced = marker;
  try {
    localStorage.setItem(SESSION_CHANGE, marker);
  } catch {
    // The channel can still notify other tabs when storage is disabled.
  }
  const channel = sessionChannel();
  channel?.postMessage(marker);
  channel?.close();
}

export function observeSessionChanges(reload: () => void) {
  let observed = sessionMarker();
  const channel = sessionChannel();
  function apply(marker: string | null) {
    if (marker === observed) return;
    observed = marker;
    if (marker === announced) return;
    rememberProjectSearch("");
    reload();
  }
  function receiveStorage(event: StorageEvent) {
    if (event.key === SESSION_CHANGE) apply(event.newValue);
  }
  function receiveMessage(event: MessageEvent) {
    if (typeof event.data === "string") apply(event.data);
  }
  function resume() {
    if (document.visibilityState === "visible") apply(sessionMarker());
  }
  channel?.addEventListener("message", receiveMessage);
  window.addEventListener("storage", receiveStorage);
  document.addEventListener("visibilitychange", resume);
  return () => {
    channel?.close();
    window.removeEventListener("storage", receiveStorage);
    document.removeEventListener("visibilitychange", resume);
  };
}
