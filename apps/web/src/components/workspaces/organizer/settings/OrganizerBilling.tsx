import { Button, Panel, Toast } from "@event-management/ui";
import { useEffect, useState } from "react";
import {
  readOrganizerSubscription,
  startOrganizerRenewal,
  type OrganizerSubscription,
} from "../../../../lib/data/salikha/onboarding";
import { starterPlanPrice } from "../../../../lib/services/salikha/starter-plan";

const paidThrough = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "long",
  timeZone: "Asia/Manila",
});

export function OrganizerBilling({
  organizerSlug,
  organizerName,
}: {
  organizerSlug: string;
  organizerName: string;
}) {
  const [subscription, setSubscription] = useState<OrganizerSubscription>();
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let disposed = false;

    void readOrganizerSubscription(organizerSlug).then(
      (value) => {
        if (!disposed) setSubscription(value);
      },
      () => {
        if (!disposed) setError("We couldn’t load billing. Please try again.");
      },
    );

    return () => {
      disposed = true;
    };
  }, [organizerSlug, retry]);

  async function pay() {
    setStarting(true);
    setError("");

    try {
      const checkout = await startOrganizerRenewal(organizerSlug);
      window.location.assign(checkout.checkoutUrl);
    } catch {
      setError("We couldn’t open checkout. Please try again.");
      setStarting(false);
    }
  }

  return (
    <Panel className="organizer-setup-panel demo-stack" title="Starter">
      <p>
        {organizerName} · {starterPlanPrice} per month · Manual renewal
      </p>
      {subscription && (
        <p>
          {subscription.active
            ? "Active"
            : subscription.planCode
              ? "Expired"
              : "Awaiting first payment"}
          {subscription.expiresAt &&
            ` · Paid through ${paidThrough.format(new Date(subscription.expiresAt))}`}
        </p>
      )}
      {!subscription && !error && <p role="status">Checking subscription…</p>}
      {error && (
        <Toast tone="danger" placement="inline">
          {error}
        </Toast>
      )}
      <div>
        {subscription ? (
          <Button onClick={() => void pay()} disabled={starting}>
            {starting
              ? "Opening payment…"
              : subscription.planCode
                ? "Renew Starter"
                : "Subscribe to Starter"}
          </Button>
        ) : error ? (
          <Button
            variant="secondary"
            onClick={() => {
              setError("");
              setRetry((attempt) => attempt + 1);
            }}
          >
            Try again
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}
