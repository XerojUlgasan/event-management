import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  Panel,
  useNotifications,
} from "@event-management/ui";
import {
  cancelOrganizerSubscription,
  getOrganizerBilling,
  startOrganizerCheckout,
  type OrganizerBilling as Billing,
} from "../../../../lib/data/billing/organizer-billing";
import { ApiError } from "../../../../lib/http/request";
import { formatPesosFromMinor } from "../../../../lib/utils/formatting/money";

const statusLabels: Record<
  NonNullable<Billing["subscription"]>["status"],
  string
> = {
  incomplete: "Awaiting payment confirmation",
  incomplete_cancelled: "Incomplete checkout cancelled",
  active: "Active",
  past_due: "Past due",
  unpaid: "Unpaid",
  cancelled: "Cancelled",
};

function dateLabel(value: string | null) {
  if (!value) return "Not available";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "Not available"
    : new Intl.DateTimeFormat("en-PH", {
        dateStyle: "medium",
        timeZone: "Asia/Manila",
      }).format(date);
}

export function OrganizerBilling({ organizerSlug }: { organizerSlug: string }) {
  // Remount immediately on selection changes so no previous organizer's data is shown.
  return <BillingContent key={organizerSlug} organizerSlug={organizerSlug} />;
}

function BillingContent({ organizerSlug }: { organizerSlug: string }) {
  const [billing, setBilling] = useState<Billing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [action, setAction] = useState<"checkout" | "cancel" | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [returned, setReturned] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  const { notifyError } = useNotifications();

  useEffect(() => {
    mounted.current = true;
    setReturned(
      new URLSearchParams(window.location.search).get("paymongo") === "return",
    );

    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    void getOrganizerBilling(organizerSlug)
      .then((result) => {
        if (current) setBilling(result);
      })
      .catch((cause: unknown) => {
        if (!current) return;

        setError("Could not load billing. Please try again.");
        notifyError(cause, "Could not load billing.");
      })
      .finally(() => {
        if (current) setLoading(false);
      });

    return () => {
      current = false;
    };
  }, [organizerSlug, revision, notifyError]);

  async function runAction(kind: "checkout" | "cancel") {
    if (busy.current) return;

    busy.current = true;
    setAction(kind);
    setNotice("");
    let redirecting = false;

    try {
      if (kind === "checkout") {
        const result = await startOrganizerCheckout(organizerSlug);

        if (!mounted.current) return;

        if (result.redirectUrl) {
          window.location.assign(result.redirectUrl);
          redirecting = true;

          return;
        }

        setNotice(
          "Checkout is being prepared. Refresh billing to check its status.",
        );
        setRevision((value) => value + 1);
      } else {
        if (!confirmCancel) return;

        const result = await cancelOrganizerSubscription(
          organizerSlug,
          confirmCancel,
        );

        if (!mounted.current) return;

        setBilling(result);
        setConfirmCancel(null);
        setNotice(
          "Cancellation recorded. Your invoice history remains available below.",
        );
      }
    } catch (cause) {
      if (mounted.current) {
        setConfirmCancel(null);
        setNotice(
          cause instanceof ApiError
            ? cause.message
            : kind === "checkout"
              ? "Could not start checkout. Please try again."
              : "Could not cancel the subscription. Please try again.",
        );
        notifyError(
          cause,
          kind === "checkout"
            ? "Could not start checkout."
            : "Could not cancel the subscription.",
        );
      }
    } finally {
      if (!redirecting) {
        busy.current = false;

        if (mounted.current) setAction(null);
      }
    }
  }

  const subscription = billing?.subscription;
  const canCancel =
    subscription &&
    !["cancelled", "incomplete_cancelled"].includes(subscription.status);
  const canCheckout =
    billing?.checkoutAvailable &&
    (!subscription ||
      ["incomplete", "cancelled", "incomplete_cancelled"].includes(
        subscription.status,
      ));

  return (
    <div className="demo-stack">
      <p>Maya checkout uses simulated payments in test mode.</p>
      {returned && (!subscription || subscription.status === "incomplete") && (
        <p role="status">
          If you have authorized payment, confirmation may still be pending.
          Refresh to check the saved status.
        </p>
      )}
      {loading && <p role="status">Loading billing…</p>}
      {error && <p role="alert">{error}</p>}
      <div className="demo-actions">
        <Button
          variant="secondary"
          disabled={loading || !!action}
          onClick={() => setRevision((value) => value + 1)}
        >
          Refresh billing
        </Button>
      </div>
      {billing && !loading && !error && (
        <>
          <Panel as="section" title="Subscription">
            <div className="demo-stack">
              <div className="demo-actions">
                <strong>{billing.tier.name}</strong>
                <Badge
                  tone={
                    subscription?.status === "active" ? "success" : "neutral"
                  }
                >
                  {subscription
                    ? statusLabels[subscription.status]
                    : "No subscription"}
                </Badge>
              </div>
              <p>
                {formatPesosFromMinor(billing.tier.amountCentavos)} per month
              </p>
              {subscription && (
                <p>
                  Current billing period:{" "}
                  {dateLabel(subscription.currentPeriodStart)} –{" "}
                  {dateLabel(subscription.currentPeriodEnd)}
                </p>
              )}
              {subscription?.status === "incomplete" && (
                <p>
                  Billing will show your paid period after PayMongo confirms the
                  payment.
                </p>
              )}
              <div className="demo-actions">
                {canCheckout && (
                  <Button
                    pending={action === "checkout"}
                    disabled={!!action}
                    onClick={() => void runAction("checkout")}
                  >
                    {subscription?.status === "incomplete"
                      ? "Continue checkout"
                      : "Start checkout"}
                  </Button>
                )}
                {canCancel && (
                  <Button
                    variant="secondary"
                    disabled={!!action}
                    onClick={() => setConfirmCancel(subscription.id)}
                  >
                    Cancel subscription
                  </Button>
                )}
              </div>
              {!billing.checkoutAvailable && !subscription && (
                <p>
                  Checkout is unavailable until the PayMongo test plan and
                  webhook are configured.
                </p>
              )}
            </div>
          </Panel>
          <Panel as="section" title="Invoice history">
            {billing.invoices.length === 0 ? (
              <p>No invoices yet.</p>
            ) : (
              <div>
                {billing.invoices.map((invoice) => (
                  <div className="demo-record" key={invoice.id}>
                    <div>
                      <strong>
                        {formatPesosFromMinor(invoice.amountCentavos)}
                      </strong>
                      <p>
                        Due: {dateLabel(invoice.dueDate)} · Paid:{" "}
                        {dateLabel(invoice.paidAt)}
                      </p>
                    </div>
                    <Badge>{invoice.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {confirmCancel && (
        <Dialog
          title="Cancel subscription?"
          intro="Cancellation stops future invoices. An existing open invoice may still be collectible."
          onClose={() => {
            if (!action) setConfirmCancel(null);
          }}
          actions={
            <>
              <Button
                variant="secondary"
                disabled={!!action}
                onClick={() => setConfirmCancel(null)}
              >
                Keep subscription
              </Button>
              <Button
                variant="danger"
                pending={action === "cancel"}
                disabled={!!action}
                onClick={() => void runAction("cancel")}
              >
                Confirm cancellation
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
