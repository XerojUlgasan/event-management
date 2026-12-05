import {
  rememberWorkspaceMode,
  type WorkspaceMode,
} from "../../lib/navigation/workspace-mode";
import { organizerWorkspacesPath } from "../../lib/navigation/salikha-routes";

export function WorkspaceModeSwitch({
  active,
  accountId,
}: {
  active: WorkspaceMode;
  accountId: string;
}) {
  return (
    <nav className="workspace-mode-switch" aria-label="Workspace mode">
      <a
        href="/app/home"
        aria-current={active === "customer" ? "true" : undefined}
        onClick={() => rememberWorkspaceMode(accountId, "customer")}
      >
        Customer
      </a>
      <a
        href={organizerWorkspacesPath}
        aria-current={active === "organizer" ? "true" : undefined}
        onClick={() => rememberWorkspaceMode(accountId, "organizer")}
      >
        Organizer
      </a>
    </nav>
  );
}
