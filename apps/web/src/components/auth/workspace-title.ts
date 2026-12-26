import { parseStorefrontIntent } from "../../lib/services/salikha/storefront-intent";
import { LOGIN_PATH } from "../../lib/navigation/login-continuation";
import { isCustomerWorkspacePath, normalizePath } from "../app/routes";

export const defaultWorkspaceTitle = "SALIKHA";

export function workspaceStorefrontSlug(path: string, search: string) {
  const pathname = normalizePath(path);

  if (pathname === "/app" || isCustomerWorkspacePath(pathname))
    return parseStorefrontIntent(search)?.organizerSlug;

  if (pathname !== LOGIN_PATH) return;
}
