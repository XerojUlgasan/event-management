import {
  rememberWorkspaceMode,
  type WorkspaceMode,
} from "../../lib/navigation/workspace-mode";

export function WorkspaceModeSwitch({
  active,
  accountId,
  organizerHref,
}: {
  active: WorkspaceMode;
  accountId: string;
  organizerHref: string;
}) {
  return (
    <nav className="workspace-mode-switch" aria-label="Workspace mode">
      <a
        href="/app/home"
        aria-current={active === "customer" ? "page" : undefined}
        onClick={() => rememberWorkspaceMode(accountId, "customer")}
      >
        Customer
      </a>
      <a
        href={organizerHref}
        aria-current={active === "organizer" ? "page" : undefined}
        onClick={() => rememberWorkspaceMode(accountId, "organizer")}
      >
        Organizer
      </a>
    </nav>
  );
}
