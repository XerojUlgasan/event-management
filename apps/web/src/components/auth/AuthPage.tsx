import { ActionLink, Brand, Button, Icon } from "@event-management/ui";
import { organizerEntryPath, type OrganizerLoginIntent } from "../app/routes";
import { AuthForm, type AuthMode } from "./AuthForm";

export function AuthPage({
  onBack,
  initialMode = "signin",
  storefrontInquiry,
  organizerIntent,
}: {
  onBack: () => void;
  initialMode?: AuthMode;
  storefrontInquiry?: { href: string | null };
  organizerIntent?: OrganizerLoginIntent;
}) {
  return (
    <div className="login-page">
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

      <main className="login-main">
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
          <AuthForm initialMode={initialMode} showPageIntro>
            {storefrontInquiry && (
              <p className="login-intro">
                {storefrontInquiry.href ? (
                  <>
                    Sign in with a customer account to return to your inquiry
                    review.{" "}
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
                <ActionLink href={organizerEntryPath(organizerIntent, false)}>
                  Continue in demo
                </ActionLink>
              </p>
            )}
          </AuthForm>
        </div>
      </main>
    </div>
  );
}
