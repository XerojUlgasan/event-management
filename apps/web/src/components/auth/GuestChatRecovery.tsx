import { Button } from "@event-management/ui";

export function GuestChatRecovery({
  busy,
  signOutError,
  onRetry,
  onContinue,
  onSwitchAccount,
}: {
  busy: boolean;
  signOutError: boolean;
  onRetry?: () => void;
  onContinue: () => void;
  onSwitchAccount: () => void;
}) {
  return (
    <div className="chat-signin">
      <p role="alert">
        {onRetry
          ? "You are signed in, but we could not attach this conversation. Retry, or continue to your workspace."
          : "This conversation can only be continued with a customer account."}
      </p>
      {signOutError && (
        <p role="alert">Unable to sign out. Please try again.</p>
      )}
      <div className="chat-signin-actions">
        {onRetry && (
          <Button disabled={busy} onClick={onRetry}>
            Retry
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={onContinue}>
          Continue to workspace
        </Button>
        <Button variant="link" disabled={busy} onClick={onSwitchAccount}>
          Sign in with another account
        </Button>
      </div>
    </div>
  );
}
