import { ActionLink, Brand, Button, Icon } from "@event-management/ui";
import type { WorkspaceMode } from "../../lib/navigation/workspace-mode";
import { organizerEntryPath, type OrganizerLoginIntent } from "../app/routes";
import { AuthForm, type AuthMode } from "./AuthForm";

export function AuthPage({
  onBack,
  initialMode = "signin",
  storefrontInquiry,
  organizerIntent,
  chooseWorkspace,
  workspaceMode,
}: {
  onBack: () => void;
  initialMode?: AuthMode;
  storefrontInquiry?: { href: string | null };
  organizerIntent?: OrganizerLoginIntent;
  chooseWorkspace: boolean;
  workspaceMode?: WorkspaceMode;
}) {
  return (
    <div className="login-page">
      <a
        className="button button-secondary sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-10"
        href="#login-main"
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
          <Brand light />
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
                  : "Styled by AMAC home"
              }
            >
              <Brand />
            </Button>
          </div>
          {chooseWorkspace ? (
            <>
              <h1 className="login-title">Sign in to SALIKHA</h1>
              <p className="login-intro">
                Use the same account to plan events and manage your business.
              </p>
              <div className="login-workspace-actions">
                <a
                  className="button button-secondary"
                  href="/login?workspace=customer"
                >
                  Continue as Customer
                </a>
                <a
                  className="button button-secondary"
                  href="/login?workspace=organizer"
                >
                  Continue as Organizer
                </a>
              </div>
            </>
          ) : (
            <>
              {workspaceMode && (
                <ActionLink href="/login">Change workspace</ActionLink>
              )}
              <AuthForm
                initialMode={initialMode}
                showPageIntro
                organizerLogin={workspaceMode === "organizer"}
              >
                {storefrontInquiry && (
                  <p className="login-intro">
                    {storefrontInquiry.href ? (
                      <>
                        Sign in with a customer account to return to your
                        inquiry review.{" "}
                        <ActionLink href={storefrontInquiry.href}>
                          Return to inquiry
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
                      : "Sign in or create an account to set up your organizer workspace."}{" "}
                    <ActionLink
                      href={organizerEntryPath(organizerIntent, false)}
                    >
                      Continue in demo
                    </ActionLink>
                  </p>
                )}
              </AuthForm>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
