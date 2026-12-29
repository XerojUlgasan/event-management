import type { ReactNode } from "react";
import {
  ActionLink,
  Button,
  Icon,
  PriceSummaryCard,
} from "@event-management/ui";
import { centavosToPesos } from "@event-management/contracts/money";
import type { OrganizerWorkspaceDraft } from "../../../../lib/data/salikha/onboarding";
import { BillingPermitArtwork } from "../settings/BillingPermitArtwork";

type Plan = OrganizerWorkspaceDraft["plans"][number];

export function price(plan: Plan) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: plan.currency,
  }).format(centavosToPesos(plan.amountMinor));
}

export function duration(months: number) {
  return months === 1 ? "1 month" : `${months} months`;
}

function WorkspacePreview({
  name,
  address,
}: {
  name: string;
  address: string;
}) {
  return (
    <div className="permit">
      <BillingPermitArtwork />
      <div className="identity">
        <div className="permit-label">Organizer workspace</div>
        <strong className={name.length > 23 ? "long" : ""}>
          {name || "Your business"}
        </strong>
        <span translate="no">/o/{address || "your-address"}</span>
      </div>
    </div>
  );
}

export type CheckoutPending = "load" | "check" | "save" | "pay" | null;

export function OrganizerCheckoutSummary({
  name,
  address,
  status,
  checkout,
  plan,
  pending,
  warning,
  backToWorkspaces,
  checkPayment,
}: Pick<OrganizerWorkspaceDraft, "status" | "checkout"> & {
  name: string;
  address: string;
  plan?: Plan;
  pending: CheckoutPending;
  warning: ReactNode;
  backToWorkspaces: () => void;
  checkPayment: () => void;
}) {
  const confirmed = status === "active";
  const busy = pending !== null;

  return (
    <>
      <WorkspacePreview name={name} address={address} />
      <PriceSummaryCard
        title={confirmed ? "Payment summary" : "Order summary"}
        items={
          plan
            ? [
                { id: "plan", label: "Plan", value: plan.name },
                {
                  id: "term",
                  label: "Access period",
                  value: duration(plan.termMonths),
                },
                { id: "renewal", label: "Renewal", value: "Manual" },
              ]
            : []
        }
        total={
          plan
            ? {
                label: confirmed
                  ? "Paid"
                  : status === "processing"
                    ? "Payment amount"
                    : "Due today",
                value: price(plan),
              }
            : undefined
        }
        action={
          <>
            {warning}
            {confirmed ? (
              <Button onClick={backToWorkspaces}>View workspaces</Button>
            ) : status === "open" || status === "processing" ? (
              <>
                {status === "open" && checkout && !busy && (
                  <ActionLink variant="solid" href={checkout.checkoutUrl}>
                    Resume payment
                  </ActionLink>
                )}
                <Button
                  variant={status === "open" ? "link" : "primary"}
                  pending={busy}
                  onClick={checkPayment}
                >
                  {busy ? "Checking payment…" : "Check payment"}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="submit"
                  form="business"
                  disabled={busy}
                  pending={pending === "pay"}
                >
                  {pending === "pay"
                    ? "Preparing checkout…"
                    : "Continue to Xendit"}
                  {!busy && <Icon name="arrowUpRight" size={18} />}
                </Button>
                <p className="payment-note">
                  Choose your payment method on Xendit.
                </p>
                <Button
                  variant="link"
                  type="submit"
                  form="business"
                  value="save"
                  disabled={busy}
                  pending={pending === "save"}
                >
                  {pending === "save" ? "Saving…" : "Save for later"}
                </Button>
              </>
            )}
          </>
        }
      />
    </>
  );
}
