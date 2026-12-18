import { useSyncExternalStore } from "react";
import { organizerWorkspacesPath, platformPath } from "./salikha-routes";

const change = "clemora:navigation";

export function storefrontCustomerPath(path: string, organizerSlug?: string) {
  if (!organizerSlug) return path;

  const url = new URL(path, "https://clemora.invalid");
  url.searchParams.set("storefront", organizerSlug);

  return `${url.pathname}${url.search}${url.hash}`;
}

export function customerConversationPath(
  id: string,
  quote?: { quotationId: string; eventDayId: string },
) {
  const params = new URLSearchParams({ conversation: id });

  if (quote) {
    params.set("quotation", quote.quotationId);
    params.set("eventDayId", quote.eventDayId);
  }

  return `/app/messages?${params}`;
}

export function customerBookingRequestPath(id: string) {
  return `/app/events?bookingRequest=${encodeURIComponent(id)}`;
}

export function isReactWorkspacePath(path: string) {
  return (
    (path === "/app" || path.startsWith("/app/")) &&
    ![organizerWorkspacesPath, platformPath].some(
      (root) => path === root || path.startsWith(`${root}/`),
    )
  );
}

export function navigateWorkspace(destination: string, replace = false) {
  const url = new URL(destination, window.location.href);
  const sameDocument =
    url.pathname === window.location.pathname &&
    (url.pathname === "/login" || url.pathname === organizerWorkspacesPath);

  if (
    url.origin !== window.location.origin ||
    (!sameDocument &&
      (!isReactWorkspacePath(window.location.pathname) ||
        !isReactWorkspacePath(url.pathname)))
  ) {
    window.location.assign(url.href);

    return;
  }

  if (`${url.pathname}${url.search}${url.hash}` === snapshot()) return;

  window.history[replace ? "replaceState" : "pushState"](
    null,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
  window.dispatchEvent(new Event(change));
}

function snapshot() {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener("hashchange", listener);
  window.addEventListener(change, listener);

  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("hashchange", listener);
    window.removeEventListener(change, listener);
  };
}

export function useWorkspaceLocation(initial: string) {
  const value = useSyncExternalStore(subscribe, snapshot, () => initial);

  const url = new URL(value, "https://clemora.invalid");

  return { path: url.pathname, search: url.search, hash: url.hash };
}

export function interceptWorkspaceLink(event: MouseEvent) {
  if (!isReactWorkspacePath(window.location.pathname)) return;

  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;

  const target =
    event.target instanceof Element ? event.target.closest("a[href]") : null;

  if (
    !(target instanceof HTMLAnchorElement) ||
    target.hasAttribute("download") ||
    (target.target && target.target !== "_self")
  )
    return;

  const url = new URL(target.href, window.location.href);

  if (
    url.origin !== window.location.origin ||
    !isReactWorkspacePath(url.pathname)
  )
    return;

  if (
    url.pathname === window.location.pathname &&
    url.search === window.location.search &&
    url.hash
  )
    return;

  event.preventDefault();
  navigateWorkspace(url.href);
}
