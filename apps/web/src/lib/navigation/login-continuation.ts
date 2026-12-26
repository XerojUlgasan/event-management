export const LOGIN_PATH = "/login";
export const LOGIN_CONTINUATION_COOKIE = "clemora-login-continuation";
export const LOGIN_CONTINUATION_MAX_AGE = 5 * 60;

const localOrigin = "https://clemora.invalid";
const maxContinuationLength = 2048;

function localPath(value: string | null | undefined) {
  if (
    !value ||
    value.length > maxContinuationLength ||
    value.includes("\\") ||
    !value.startsWith("/") ||
    value.startsWith("//")
  )
    return null;

  try {
    const url = new URL(value, localOrigin);

    if (url.origin !== localOrigin) return null;

    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function encodeLoginContinuation(
  value: string | null | undefined,
): string | null {
  const path = localPath(value);

  return path ? encodeURIComponent(path) : null;
}

export function decodeLoginContinuation(
  value: string | null | undefined,
): string | null {
  if (!value) return null;

  try {
    return localPath(decodeURIComponent(value));
  } catch {
    return null;
  }
}

export function loginContinuationCookie(
  value: string,
  secure = false,
  httpOnly = true,
) {
  const encoded = encodeLoginContinuation(value);

  if (!encoded)
    return `${LOGIN_CONTINUATION_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;

  return [
    `${LOGIN_CONTINUATION_COOKIE}=${encoded}`,
    `Max-Age=${LOGIN_CONTINUATION_MAX_AGE}`,
    "Path=/",
    "SameSite=Lax",
    httpOnly ? "HttpOnly" : null,
    secure ? "Secure" : null,
  ]
    .filter(Boolean)
    .join("; ");
}

export function rememberLoginContinuation(value: string) {
  if (typeof document === "undefined" || typeof window === "undefined") return;

  document.cookie = loginContinuationCookie(
    value,
    window.location.protocol === "https:",
    false,
  );
}

const LOGIN_CONTINUATION_STORAGE_KEY = "clemora-login-continuation";

function continuationStorage() {
  try {
    if (typeof window === "undefined") return null;

    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveLoginContinuation(value: string) {
  const storage = continuationStorage();

  if (!storage) return;

  try {
    storage.setItem(LOGIN_CONTINUATION_STORAGE_KEY, value);
  } catch {
    // Storage can be unavailable (private mode, disabled storage).
  }
}

export function readStoredLoginContinuation() {
  const storage = continuationStorage();

  if (!storage) return null;

  try {
    return storage.getItem(LOGIN_CONTINUATION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearStoredLoginContinuation() {
  const storage = continuationStorage();

  if (!storage) return;

  try {
    storage.removeItem(LOGIN_CONTINUATION_STORAGE_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

export function forgetLoginContinuation() {
  if (typeof document !== "undefined") {
    document.cookie = loginContinuationCookie("", false, false);
  }

  clearStoredLoginContinuation();
}

// Only these revisits may reuse the stored destination. Login is always reached
// by a document load, so any other visit would resume a stale destination.
function isReturningNavigation() {
  try {
    if (
      typeof performance === "undefined" ||
      typeof performance.getEntriesByType !== "function"
    )
      return false;

    const entries = performance.getEntriesByType("navigation");
    const last = entries[entries.length - 1] as { type?: string } | undefined;

    return last?.type === "reload" || last?.type === "back_forward";
  } catch {
    return false;
  }
}

export function initializeLoginContinuation(
  initial: string | null | undefined,
  fragment = "",
) {
  if (initial) {
    // The server never receives a fragment; the browser carries it to /login.
    const destination =
      fragment && !initial.includes("#")
        ? (localPath(`${initial}${fragment}`) ?? initial)
        : initial;

    saveLoginContinuation(destination);

    return destination;
  }

  if (!isReturningNavigation()) {
    clearStoredLoginContinuation();

    return null;
  }

  const stored = readStoredLoginContinuation();

  if (!stored) return null;

  const decoded = decodeLoginContinuation(encodeURIComponent(stored));

  if (!decoded) {
    clearStoredLoginContinuation();

    return null;
  }

  return decoded;
}

const LOGIN_CONTINUATION_CLICK_SCRIPT = [
  "(function () {",
  "  var cookieName = " + JSON.stringify(LOGIN_CONTINUATION_COOKIE) + ";",
  "  var maxAge = " + String(LOGIN_CONTINUATION_MAX_AGE) + ";",
  "  function storeDestination(destination) {",
  '    if (destination) document.cookie = cookieName + "=" + encodeURIComponent(destination) + "; Max-Age=" + maxAge + "; Path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");',
  "  }",
  "  function handleLoginContinuationClick(event) {",
  '    var button = event.type === "auxclick" ? 1 : 0;',
  "    if (event.defaultPrevented || event.button !== button) return;",
  "    var target = event.target;",
  '    if (!target || typeof target.closest !== "function") return;',
  "    var anchor = target.closest(\"a[href='/login']\");",
  "    if (!anchor) return;",
  '    var holder = target.closest("[data-login-destination]");',
  '    var destination = holder && holder.getAttribute("data-login-destination");',
  '    if (event.type === "click" && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && anchor.getAttribute("data-login-dialog") === "pending") {',
  "      event.preventDefault();",
  "      if (anchor.__loginPending) return;",
  "      anchor.__loginPending = true;",
  "      var attempts = 0;",
  "      function waitForReady() {",
  "        if (!document.contains(anchor)) return;",
  "        if (++attempts >= 100) {",
  "          storeDestination(destination);",
  '          location.assign("/login");',
  '        } else if (anchor.getAttribute("data-login-dialog") !== "pending") {',
  "          anchor.__loginPending = false;",
  "          anchor.click();",
  "        } else window.setTimeout(waitForReady, 50);",
  "      }",
  "      window.setTimeout(waitForReady, 50);",
  "      return;",
  "    }",
  "    storeDestination(destination);",
  "  }",
  '  window.addEventListener("click", handleLoginContinuationClick, false);',
  '  window.addEventListener("auxclick", handleLoginContinuationClick, false);',
  "})();",
].join("\n");

export const loginContinuationClickScript = LOGIN_CONTINUATION_CLICK_SCRIPT;
