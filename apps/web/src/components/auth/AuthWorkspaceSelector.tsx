import { Tabs } from "@event-management/ui";
import type { WorkspaceMode } from "../../lib/navigation/workspace-mode";

export function AuthWorkspaceSelector({
  workspace,
  disabled,
  onChange,
}: {
  workspace: WorkspaceMode;
  disabled: boolean;
  onChange: (workspace: WorkspaceMode) => void;
}) {
  return (
    <Tabs
      className="login-workspace-toggle"
      variant="segmented"
      aria-label="Workspace"
      active={workspace}
      items={[
        { value: "customer", label: "Customer", disabled },
        { value: "organizer", label: "Organizer", disabled },
      ]}
      onChange={(value) => {
        if (value === "customer" || value === "organizer") onChange(value);
      }}
    />
  );
}
