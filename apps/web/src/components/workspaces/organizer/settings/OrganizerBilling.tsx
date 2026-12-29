import { centavosToPesos } from "@event-management/contracts/money";
import {
  Badge,
  Button,
  DataTable,
  Icon,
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
import { BillingPermitArtwork } from "./BillingPermitArtwork";
import "../../../../styles/workspaces/organizer/billing.css";

const manilaDate = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeZone: "Asia/Manila",
});

const paymentAmount = new Intl.NumberFormat("en-PH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const benefits = [
  "Public storefront",
  "Customer inquiries",
  "Packages and services",
  "Custom quotations",
  "Venues and showcases",
  "Event scheduling",
];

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
      `${currency === "PHP" ? "₱" : currency + " "}${paymentAmount.format(centavosToPesos(amountMinor))}`,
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
  const [expanded, setExpanded] = useState(false);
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
  const attemptCount = history.status === "ready" ? history.value.length : 0;

  return (
    <div className="organizer-billing">
      <article
        className="billing-permit"
        aria-labelledby="organizer-billing-plan"
      >
        <header className="permit-header">
          <BillingPermitArtwork />
          <div>
            <p className="permit-label">Organizer permit</p>
            <div className="permit-title">
              <h2 id="organizer-billing-plan">Starter plan</h2>
              <div role="status">
                {subscription ? (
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
                ) : plan.status === "loading" ? (
                  "Checking subscription…"
                ) : null}
              </div>
            </div>
          </div>
        </header>
        <div className="permit-body">
          <dl className="permit-identity">
            <div>
              <dt>{subscription?.planCode ? "Issued to" : "Organizer"}</dt>
              <dd>{organizerName}</dd>
            </div>
            {subscription?.expiresAt && (
              <div>
                <dt>{subscription.active ? "Paid through" : "Expired on"}</dt>
                <dd>
                  <time dateTime={subscription.expiresAt}>
                    {manilaDate.format(new Date(subscription.expiresAt))}
                  </time>
                </dd>
              </div>
            )}
          </dl>
          <section className="permit-benefits">
            <h3>
              {subscription?.active
                ? "What’s included"
                : "Included with Starter"}
            </h3>
            <ul>
              {benefits.map((feature) => (
                <li key={feature}>
                  <Icon name="check" size={17} strokeWidth={3.1} />
                  {feature}
                </li>
              ))}
            </ul>
          </section>
        </div>
        <div className="permit-perforation" aria-hidden="true">
          <span />
        </div>
        <footer className="permit-renewal">
          <div className="permit-terms">
            <p>
              <strong>{starterPlanPrice}</strong> / month
            </p>
            <p>Manual renewal</p>
          </div>
          {subscription ? (
            <Button onClick={() => void pay()} pending={starting}>
              {starting
                ? "Opening checkout…"
                : subscription.planCode
                  ? "Renew Starter"
                  : "Subscribe to Starter"}
              {!starting && <Icon name="arrowUpRight" size={16} />}
            </Button>
          ) : plan.status === "error" ? (
            <Button variant="secondary" onClick={refresh}>
              Retry subscription
            </Button>
          ) : null}
        </footer>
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
      </article>

      <Panel
        as="section"
        className="organizer-billing-history"
        aria-labelledby="organizer-billing-history"
      >
        <header>
          <h2 id="organizer-billing-history">Payment history</h2>
          {attemptCount > 3 && (
            <Button
              variant="plain"
              className={
                attemptCount <= 7
                  ? "history-toggle compact-only"
                  : "history-toggle"
              }
              aria-controls="billing-attempts"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? "Show less" : "View all"}
              <Icon name="chevron" size={14} />
            </Button>
          )}
        </header>
        <div
          id="billing-attempts"
          className={expanded ? undefined : "recent-attempts"}
        >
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
        </div>
      </Panel>
    </div>
  );
}
