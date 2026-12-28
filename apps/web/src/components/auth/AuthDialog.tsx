import { Dialog } from "@event-management/ui";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../lib/auth/AuthProvider";
import type { Profile } from "../../lib/data/auth/session";
import type { WorkspaceMode } from "../../lib/navigation/workspace-mode";
import { AuthForm } from "./AuthForm";
import { AuthWorkspaceSelector } from "./AuthWorkspaceSelector";

export function AuthDialog({
  title = "Your account",
  intro,
  showWorkspaceSelector = false,
  initialWorkspace = "customer",
  onAuthenticated,
  onClose,
}: {
  title?: string;
  intro?: string;
  showWorkspaceSelector?: boolean;
  initialWorkspace?: WorkspaceMode;
  onAuthenticated: (profile: Profile, workspace?: WorkspaceMode) => void;
  onClose: () => void;
}) {
  const { profile, status, clearError } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceMode>(initialWorkspace);
  const completed = useRef(false);

  useEffect(() => {
    if (status !== "signed-in" || !profile || completed.current) return;

    completed.current = true;
    window.dispatchEvent(new Event("clemora:session-check"));
    onAuthenticated(profile, showWorkspaceSelector ? workspace : undefined);
  }, [onAuthenticated, profile, showWorkspaceSelector, status, workspace]);

  return (
    <Dialog
      className="auth-dialog"
      title={title}
      intro={intro}
      onClose={() => {
        if (submitting || completed.current) return;

        clearError();
        onClose();
      }}
    >
      {showWorkspaceSelector && (
        <AuthWorkspaceSelector
          workspace={workspace}
          disabled={submitting}
          onChange={setWorkspace}
        />
      )}
      <AuthForm onSubmittingChange={setSubmitting} />
    </Dialog>
  );
}
