import { useState } from "react";
import { Brand, Button, Icon } from "@event-management/ui";
import type { WorkspaceMode } from "../../lib/navigation/workspace-mode";
import { AuthForm } from "./AuthForm";
import { AuthWorkspaceSelector } from "./AuthWorkspaceSelector";

export function AuthPage({
  onBack,
  brandName,
  workspaceMode,
  onWorkspaceChange,
  destinationLabel,
}: {
  destinationLabel?: string;
  onBack: () => void;
  brandName: string;
  workspaceMode?: WorkspaceMode;
  onWorkspaceChange: (workspace: WorkspaceMode) => void;
}) {
  const [submitting, setSubmitting] = useState(false);

  return (
    <div className="login-page">
      <a
        className="button button-secondary sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-10"
        href="#login-main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("login-main")?.focus();
        }}
      >
        Skip to sign-in
      </a>
      <div className="login-visual">
        <div className="login-photo"></div>
        <div className="login-photo-overlay"></div>
        <Button variant="ghost" className="login-back" onClick={onBack}>
          <Icon name="arrow" size={16} /> Back to customer site
        </Button>
        <div className="login-visual-content">
          <Brand name={brandName} light />
          <div className="login-quote">
            One connected workspace, from first inquiry to final service.
          </div>
          <p>
            Sign in to manage bookings, quotations, and event details in one
            place. New customers can create an account with email or Google.
          </p>
          <div className="login-security-note">
            <Icon name="check" />
            Your account, with secure sign-in options
          </div>
        </div>
      </div>

      <main className="login-main" id="login-main" tabIndex={-1}>
        <div className="login-form-wrap">
          <div className="login-form-brand">
            <Button
              variant="plain"
              onClick={onBack}
              aria-label={`Back to ${brandName}`}
            >
              <Brand name={brandName} />
            </Button>
          </div>
          <AuthForm
            destinationLabel={destinationLabel}
            showPageIntro
            organizerLogin={workspaceMode === "organizer"}
            onSubmittingChange={setSubmitting}
          >
            {workspaceMode && (
              <AuthWorkspaceSelector
                workspace={workspaceMode}
                disabled={submitting}
                onChange={onWorkspaceChange}
              />
            )}
          </AuthForm>
        </div>
      </main>
    </div>
  );
}
