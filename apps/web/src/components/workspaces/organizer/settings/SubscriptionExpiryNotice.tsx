import { ActionLink, Panel } from "@event-management/ui";

export function SubscriptionExpiryNotice({
  billingHref,
  compact = false,
}: {
  billingHref: string;
  compact?: boolean;
}) {
  return (
    <Panel>
      <div role="status">
        <strong>Subscription expired</strong>
        <p>
          {compact
            ? "Your management sections are unavailable."
            : "Your subscription has expired. Management sections are unavailable; messages, quotations, schedule and existing customer work remain available."}
        </p>
        <ActionLink href={billingHref}>Renew</ActionLink>
      </div>
    </Panel>
  );
}
