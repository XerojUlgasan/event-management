const key = "salikha.demo.session-fallback";

export function getDemoSessionFallback() {
  try {
    return typeof window !== "undefined" && sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function setDemoSessionFallback(enabled: boolean) {
  try {
    if (enabled) sessionStorage.setItem(key, "1");
    else sessionStorage.removeItem(key);
  } catch {
    // The current screen still supports sample mode when storage is unavailable.
  }
}
