import { DataTable, Panel } from "@event-management/ui";
import {
  matchesSubscriptionFilter,
  type PlatformSubscriptionRow,
} from "../../../../lib/services/salikha/platform-subscriptions";
import { formatEnPhDateTime } from "../../../../lib/utils/formatting/dates";
import {
  FilterTabs,
  OrganizerLink,
  SubscriptionPlan,
} from "../records/PlatformRecords";

const subscriptionFilters = [
  { value: "all", label: "All" },
  { value: "within-7", label: "Ending within 7 days" },
  { value: "within-30", label: "Ending within 30 days" },
  { value: "expired", label: "Expired" },
];

export function PlatformSubscriptions({
  subscriptions,
  initialFilter,
}: {
  subscriptions: PlatformSubscriptionRow[];
  initialFilter: string;
}) {
  const items = subscriptionFilters.map((item) => ({
    ...item,
    count: subscriptions.filter((row) =>
      matchesSubscriptionFilter(row, item.value),
    ).length,
  }));

  return (
    <>
      <p className="platform-unavailable">
        Organizers renew Starter in their Billing workspace. Plan assignment and
        expiry changes are unavailable here.
      </p>
      <Panel className="platform-table-panel">
        <FilterTabs
          initial={initialFilter}
          items={items}
          label="Subscription expiry"
        >
          {(filter) => {
            const rows = subscriptions.filter((row) =>
              matchesSubscriptionFilter(row, filter),
            );

            return (
              <>
                <p
                  className="platform-muted platform-result-count"
                  role="status"
                >
                  {rows.length}{" "}
                  {rows.length === 1 ? "subscription" : "subscriptions"}
                </p>
                <DataTable
                  label="Subscriptions"
                  columns={[
                    {
                      key: "organizer",
                      header: "Organizer",
                      cell: ({ organizerId, organizerName }) => (
                        <OrganizerLink id={organizerId} name={organizerName} />
                      ),
                    },
                    {
                      key: "plan",
                      header: "Plan",
                      cell: (row) => <SubscriptionPlan subscription={row} />,
                    },
                    {
                      key: "expiry",
                      header: "Expiry (Philippine time)",
                      cell: ({ expiresAt }) =>
                        expiresAt ? (
                          <time dateTime={expiresAt}>
                            {formatEnPhDateTime(
                              new Date(expiresAt),
                              "Asia/Manila",
                            )}
                          </time>
                        ) : (
                          "—"
                        ),
                    },
                  ]}
                  rows={rows}
                  rowKey={(row) => row.organizerId}
                  emptyMessage={
                    subscriptions.length
                      ? "No subscriptions match this expiry filter."
                      : "No subscriptions recorded yet."
                  }
                  minWidth={500}
                />
              </>
            );
          }}
        </FilterTabs>
      </Panel>
    </>
  );
}
