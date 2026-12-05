import { Button, Dialog, Toast } from "@event-management/ui";
import { useEffect, useState } from "react";
import {
  readOrganizerOnboarding,
  startStarterCheckout,
  type OrganizerOnboardingStatus,
} from "../../../../lib/data/salikha/onboarding";
import { ApiError } from "../../../../lib/http/request";
import {
  organizerBillingHref,
  organizerSetupHref,
} from "../../../../lib/navigation/salikha-routes";
import { rememberWorkspaceMode } from "../../../../lib/navigation/workspace-mode";
import { starterPlanPrice } from "../../../../lib/services/salikha/starter-plan";

export function StarterCheckoutDialog({
  accountId,
  returningFromPayment,
  onClose,
}: {
  accountId: string;
  returningFromPayment: boolean;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<OrganizerOnboardingStatus["status"]>();
  const [checking, setChecking] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [check, setCheck] = useState(0);

  useEffect(() => {
    let disposed = false;
    let timer: number | undefined;

    async function verify(attempt: number) {
      try {
        const result = await readOrganizerOnboarding();

        if (disposed) return;

        if (result.organizer && result.status === "setup") {
          rememberWorkspaceMode(accountId, "organizer");
          window.location.replace(organizerSetupHref(result.organizer.id));

          return;
        }

        if (result.organizer && result.status === "complete") {
          window.location.replace(organizerBillingHref(result.organizer.id));

          return;
        }

        setStatus(result.status);

        if (
          returningFromPayment &&
          result.status === "pending" &&
          attempt < 3
        ) {
          timer = window.setTimeout(() => void verify(attempt + 1), 1400);

          return;
        }
      } catch {
        if (disposed) return;

        setError("We couldn’t check your payment status. Try again.");
      }

      setChecking(false);
    }

    void verify(0);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [accountId, check, returningFromPayment]);

  function checkPayment() {
    setError("");
    setChecking(true);
    setCheck((attempt) => attempt + 1);
  }

  async function continueToPayment() {
    setStarting(true);
    setError("");

    try {
      const checkout = await startStarterCheckout();
      window.location.assign(checkout.checkoutUrl);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) checkPayment();
      else setError("We couldn’t open checkout. Please try again.");

      setStarting(false);
    }
  }

  const pending = status === "pending";

  return (
    <Dialog
      title="Review Starter"
      className="starter-checkout"
      onClose={starting ? () => {} : onClose}
    >
      <dl className="starter-checkout-summary">
        <div>
          <dt>Due today</dt>
          <dd>{starterPlanPrice}</dd>
        </div>
      </dl>
      <p className="starter-checkout-note">
        One month of access. Renew manually any time.
      </p>
      {checking && (
        <p role="status">
          {returningFromPayment
            ? "Confirming your payment…"
            : "Checking your plan…"}
        </p>
      )}
      {!checking && pending && (
        <p role="status">Your payment is awaiting confirmation.</p>
      )}
      {error && (
        <Toast tone="danger" placement="inline">
          {error}
        </Toast>
      )}
      {!checking && (
        <div className="form-actions">
          {(pending || status === undefined) && (
            <Button
              variant="secondary"
              onClick={checkPayment}
              disabled={starting}
            >
              Check payment
            </Button>
          )}
          {status !== undefined && (
            <Button
              onClick={() => void continueToPayment()}
              disabled={starting}
            >
              {starting
                ? "Opening payment…"
                : pending
                  ? "Resume payment"
                  : "Continue to payment"}
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}
