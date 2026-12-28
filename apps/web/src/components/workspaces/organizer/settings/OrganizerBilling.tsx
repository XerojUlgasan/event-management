import { centavosToPesos } from "@event-management/contracts/money";
import {
  Badge,
  Button,
  DataTable,
  Panel,
  Toast,
  type BadgeTone,
  type DataTableColumn,
} from "@event-management/ui";
import { useEffect, useState } from "react";
import {
  listStarterPaymentAttempts,
  readOrganizerSubscription,
  startOrganizerRenewal,
  type OrganizerSubscription,
  type StarterPaymentAttempt,
} from "../../../../lib/data/salikha/onboarding";
import { useSubscription } from "../subscription/SubscriptionContext";
import { ApiError } from "../../../../lib/http/request";
import { starterPlanPrice } from "../../../../lib/services/salikha/starter-plan";
import "../../../../styles/workspaces/organizer/billing.css";

const manilaDate = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeZone: "Asia/Manila",
});

const paymentAmount = new Intl.NumberFormat("en-PH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const paymentStatuses = new Map<string, { label: string; tone: BadgeTone }>([
  ["paid", { label: "Paid", tone: "success" }],
  ["pending", { label: "Pending", tone: "warning" }],
  ["expired", { label: "Expired", tone: "neutral" }],
  ["canceled", { label: "Canceled", tone: "neutral" }],
]);

const paymentColumns: DataTableColumn<StarterPaymentAttempt>[] = [
  {
    key: "createdAt",
    header: "Attempt date",
    cell: ({ createdAt }) => (
      <time dateTime={createdAt}>{manilaDate.format(new Date(createdAt))}</time>
    ),
  },
  {
    key: "amount",
    header: "Amount",
    cell: ({ currency, amountMinor }) =>
      `${currency} ${paymentAmount.format(centavosToPesos(amountMinor))}`,
  },
  {
    key: "status",
    header: "Status",
    cell: ({ status }) => {
      const entry = paymentStatuses.get(status);

      return <Badge tone={entry?.tone}>{entry?.label ?? "Unknown"}</Badge>;
    },
  },
];

type Load<T> = { status: "loading" | "error" } | { status: "ready"; value: T };

export function OrganizerBilling({
  organizerSlug,
  organizerName,
}: {
  organizerSlug: string;
  organizerName: string;
}) {
  const { refresh: refreshSubscription } = useSubscription();
  const [plan, setPlan] = useState<Load<OrganizerSubscription>>({
    status: "loading",
  });
  const [history, setHistory] = useState<Load<StarterPaymentAttempt[]>>({
    status: "loading",
  });
  const [checkoutState, setCheckoutState] = useState<
    "idle" | "starting" | "processing" | "unavailable"
  >("idle");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let disposed = false;

    async function load() {
      try {
        const value = await readOrganizerSubscription(organizerSlug);

        if (!disposed) {
          setPlan({ status: "ready", value });
          void refreshSubscription();
        }
      } catch {
        if (!disposed) setPlan({ status: "error" });
      }

      if (disposed) return;

      // The status read can reconcile a returned payment before history loads.
      try {
        const { payments } = await listStarterPaymentAttempts(organizerSlug);

        if (!disposed) setHistory({ status: "ready", value: payments });
      } catch {
        if (!disposed) setHistory({ status: "error" });
      }
    }

    void load();

    return () => {
      disposed = true;
    };
  }, [organizerSlug, revision, refreshSubscription]);

  function refresh() {
    setPlan({ status: "loading" });
    setHistory({ status: "loading" });
    setCheckoutState("idle");
    setRevision((current) => current + 1);
  }

  async function pay() {
    setCheckoutState("starting");

    try {
      const checkout = await startOrganizerRenewal(organizerSlug);

      window.location.assign(checkout.checkoutUrl);
    } catch (error) {
      setCheckoutState(
        error instanceof ApiError && error.status === 409
          ? "processing"
          : "unavailable",
      );
    }
  }

  const subscription = plan.status === "ready" ? plan.value : undefined;
  const starting = checkoutState === "starting";

  return (
    <div className="organizer-billing">
      <Panel
        as="section"
        className="organizer-billing-plan"
        aria-labelledby="organizer-billing-plan"
      >
        <div className="organizer-billing-plan-heading">
          <div>
            <h2 id="organizer-billing-plan">Starter</h2>
            <p className="organizer-billing-muted">{organizerName}</p>
          </div>
          <div role="status">
            {subscription ? (
              <>
                <Badge
                  tone={
                    subscription.active
                      ? "success"
                      : subscription.planCode
                        ? "neutral"
                        : "warning"
                  }
                >
                  {subscription.active
                    ? "Active"
                    : subscription.planCode
                      ? "Expired"
                      : "Awaiting first payment"}
                </Badge>
                {subscription.expiresAt ? (
                  <p className="organizer-billing-muted">
                    {subscription.active ? "Paid through" : "Expired on"}{" "}
                    <time dateTime={subscription.expiresAt}>
                      {manilaDate.format(new Date(subscription.expiresAt))}
                    </time>
                  </p>
                ) : null}
              </>
            ) : plan.status === "loading" ? (
              <p className="organizer-billing-muted">Checking subscription…</p>
            ) : null}
          </div>
        </div>

        <div className="organizer-billing-plan-summary">
          <div>
            <p className="organizer-billing-price">
              <strong>{starterPlanPrice}</strong>{" "}
              <span className="organizer-billing-muted">/ month</span>
            </p>
            <p className="organizer-billing-muted">Manual renewal</p>
          </div>
          {subscription ? (
            <Button onClick={() => void pay()} pending={starting}>
              {starting
                ? "Opening checkout…"
                : subscription.planCode
                  ? "Renew Starter"
                  : "Subscribe to Starter"}
            </Button>
          ) : plan.status === "error" ? (
            <Button variant="secondary" onClick={refresh}>
              Retry subscription
            </Button>
          ) : null}
        </div>
        {plan.status === "error" ? (
          <Toast tone="danger" placement="inline">
            We couldn’t load your subscription.
          </Toast>
        ) : null}
        {checkoutState === "unavailable" ? (
          <Toast tone="danger" placement="inline">
            Checkout is temporarily unavailable. Please try again.
          </Toast>
        ) : null}
        {checkoutState === "processing" ? (
          <div className="organizer-billing-feedback">
            <Toast tone="info" placement="inline">
              Checkout is still being processed. Check billing again in a
              moment.
            </Toast>
            <Button variant="secondary" onClick={refresh}>
              Check billing
            </Button>
          </div>
        ) : null}
      </Panel>

      <Panel
        as="section"
        className="organizer-billing-history"
        aria-labelledby="organizer-billing-history"
      >
        <div>
          <h2 id="organizer-billing-history">Payment history</h2>
          <p className="organizer-billing-muted">
            Recent Starter payment attempts for this workspace. Dates use
            Philippine time.
          </p>
        </div>
        {history.status === "ready" ? (
          <DataTable
            label="Starter payment attempts"
            minWidth={0}
            columns={paymentColumns}
            rows={history.value.map((payment, index) => ({
              ...payment,
              position: index,
            }))}
            rowKey={(payment) => payment.position}
            emptyMessage="No Starter payment attempts yet."
          />
        ) : history.status === "error" ? (
          <div className="organizer-billing-feedback">
            <Toast tone="danger" placement="inline">
              We couldn’t load payment history.
            </Toast>
            <Button variant="secondary" onClick={refresh} disabled={starting}>
              Retry payment history
            </Button>
          </div>
        ) : (
          <p role="status" className="organizer-billing-muted">
            Loading payment history…
          </p>
        )}
      </Panel>
    </div>
  );
}
