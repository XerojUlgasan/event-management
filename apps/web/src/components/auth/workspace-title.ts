import { parseStorefrontIntent } from "../../lib/services/salikha/storefront-intent";
import {
  isCustomerWorkspacePath,
  isStorefrontInquiryLogin,
  normalizePath,
  workspaceReturnPath,
} from "../app/routes";

export const defaultWorkspaceTitle = "SALIKHA";

export function workspaceStorefrontSlug(path: string, search: string) {
  const pathname = normalizePath(path);

  if (pathname === "/app" || isCustomerWorkspacePath(pathname))
    return parseStorefrontIntent(search)?.organizerSlug;

  if (pathname !== "/login") return;

  const params = new URLSearchParams(search);

  if (params.get("guest") || isStorefrontInquiryLogin(search))
    return parseStorefrontIntent(search)?.organizerSlug;

  if (params.get("book") || params.get("booking") === "resume") return;

  const next = workspaceReturnPath({ role: "customer" }, params.get("next"));

  if (!next) return;

  const url = new URL(next, "https://clemora.invalid");

  if (isCustomerWorkspacePath(normalizePath(url.pathname)))
    return parseStorefrontIntent(url.search)?.organizerSlug;
}
