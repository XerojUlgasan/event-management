import { useState } from "react";
import { ActionLink, Brand, Button, Icon } from "@event-management/ui";
import type { WorkspaceMode } from "../../lib/navigation/workspace-mode";
import type { OrganizerLoginIntent } from "../app/routes";
import { AuthForm, type AuthMode } from "./AuthForm";
import { AuthWorkspaceSelector } from "./AuthWorkspaceSelector";

export function AuthPage({
  onBack,
  brandName,
  initialMode = "signin",
  storefrontInquiry,
  organizerIntent,
  workspaceMode,
  onWorkspaceChange,
  destinationLabel,
}: {
  onBack: () => void;
  brandName: string;
  initialMode?: AuthMode;
  storefrontInquiry?: { href: string | null };
  organizerIntent?: OrganizerLoginIntent;
  workspaceMode?: WorkspaceMode;
  onWorkspaceChange: (workspace: WorkspaceMode) => void;
  destinationLabel?: string;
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
          <Icon name="arrow" size={16} />{" "}
          {organizerIntent ? "Back to For organizers" : "Back to customer site"}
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
              aria-label={
                organizerIntent
                  ? "Back to For organizers"
                  : `Back to ${brandName}`
              }
            >
              <Brand name={brandName} />
            </Button>
          </div>
          <AuthForm
            initialMode={initialMode}
            showPageIntro
            destinationLabel={destinationLabel}
            organizerLogin={
              workspaceMode === "organizer" || Boolean(organizerIntent)
            }
            onSubmittingChange={setSubmitting}
          >
            {workspaceMode && (
              <AuthWorkspaceSelector
                workspace={workspaceMode}
                disabled={submitting}
                onChange={onWorkspaceChange}
              />
            )}
            {storefrontInquiry && (
              <p className="login-intro">
                {storefrontInquiry.href ? (
                  <>
                    Sign in with a customer account to continue with this
                    organizer.{" "}
                    <ActionLink href={storefrontInquiry.href}>
                      Return to storefront
                    </ActionLink>
                  </>
                ) : (
                  <>
                    This organizer or listing is unavailable.{" "}
                    <ActionLink href="/organizers">
                      Find an organizer
                    </ActionLink>
                  </>
                )}
              </p>
            )}
            {organizerIntent && (
              <p className="login-intro">
                {organizerIntent.action === "open"
                  ? "Sign in to open your organizer workspace."
                  : "Sign in or create an account to set up your organizer workspace."}
              </p>
            )}
          </AuthForm>
        </div>
      </main>
    </div>
  );
}
