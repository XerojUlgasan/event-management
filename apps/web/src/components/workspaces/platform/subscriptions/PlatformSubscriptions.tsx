import { useState } from "react";
import {
  Button,
  DataTable,
  FormField,
  Input,
  Panel,
  Select,
} from "@event-management/ui";
import {
  DEMO_TODAY,
  filterOrganizers,
  getPlatformCounts,
  getSubscriptionStatus,
  type PlatformOrganizer,
  type PlatformPlan,
  type PlatformState,
  type PlatformSubscriptionStatus,
} from "../../../../demo/salikha/platform";
import { setSubscription } from "../../../../lib/services/salikha/platform-demo";
import {
  AccessBadge,
  FilterTabs,
  OrganizerLink,
  PlatformActionDialog,
  SubscriptionBadge,
  planNames,
  platformDate,
} from "../records/PlatformRecords";

const operations = {
  assign: "Assign plan",
  extend: "Extend plan",
  renew: "Renew plan",
} as const;

function planOperation(organizer: PlatformOrganizer) {
  const status = getSubscriptionStatus(organizer);

  if (status === "unassigned") return "assign";

  if (status === "expired") return "renew";

  return "extend";
}

function PlanDate({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{platformDate(value)}</time> : "—";
}

export function PlatformSubscriptions({
  state,
  initialFilter,
  notify,
}: {
  state: PlatformState;
  initialFilter: string;
  notify: (message: string) => void;
}) {
  const [editing, setEditing] = useState<{
    organizer: PlatformOrganizer;
    operation: keyof typeof operations;
  }>();
  const counts = getPlatformCounts(state);
  const items = [
    { value: "all", label: "All", count: counts.totalOrganizers },
    {
      value: "within-7",
      label: "Ending within 7 days",
      count: counts.expiringWithin7,
    },
    {
      value: "within-30",
      label: "Ending within 30 days",
      count: counts.expiringWithin30,
    },
    { value: "expired", label: "Expired", count: counts.expired },
  ];

  return (
    <>
      <Panel className="platform-table-panel">
        <FilterTabs
          initial={initialFilter}
          items={items}
          label="Subscription expiry"
        >
          {(filter) => {
            const rows = filterOrganizers(state.organizers, {
              subscription: filter as PlatformSubscriptionStatus | "all",
            });

            return (
              <>
                <p
                  className="platform-muted platform-result-count"
                  role="status"
                >
                  {rows.length} {rows.length === 1 ? "organizer" : "organizers"}
                </p>
                <DataTable
                  label="Subscriptions"
                  columns={[
                    {
                      key: "organizer",
                      header: "Organizer",
                      cell: (row) => <OrganizerLink organizer={row} />,
                    },
                    {
                      key: "plan",
                      header: "Plan",
                      cell: (row) => (
                        <span className="platform-cell-stack">
                          {row.plan && <strong>{planNames[row.plan]}</strong>}
                          <SubscriptionBadge organizer={row} />
                        </span>
                      ),
                    },
                    {
                      key: "start",
                      header: "Period starts",
                      cell: (row) => <PlanDate value={row.startsOn} />,
                    },
                    {
                      key: "expiry",
                      header: "Expiry",
                      cell: (row) => <PlanDate value={row.expiresOn} />,
                    },
                    {
                      key: "access",
                      header: "Access",
                      cell: (row) => <AccessBadge organizer={row} />,
                    },
                    {
                      key: "action",
                      header: "Action",
                      cell: (row) => {
                        const operation = planOperation(row);

                        return (
                          <Button
                            size="small"
                            variant="secondary"
                            aria-label={`${operations[operation]} for ${row.name}`}
                            onClick={() =>
                              setEditing({ organizer: row, operation })
                            }
                          >
                            {operations[operation]}
                          </Button>
                        );
                      },
                    },
                  ]}
                  rows={rows}
                  rowKey={(row) => row.id}
                  emptyMessage="No subscriptions match this expiry filter."
                  minWidth={720}
                />
              </>
            );
          }}
        </FilterTabs>
      </Panel>
      {editing && (
        <PlatformActionDialog
          title={operations[editing.operation]}
          submitLabel={operations[editing.operation]}
          intro={editing.organizer.name}
          onClose={() => setEditing(undefined)}
          onSubmit={(data, reason) => {
            setSubscription(editing.organizer.id, {
              operation: editing.operation,
              plan: data.get("plan") as PlatformPlan | undefined,
              expiresOn: String(data.get("expiresOn") ?? ""),
              reason,
            });
            notify("Subscription saved.");
          }}
        >
          {editing.operation === "assign" && (
            <FormField label="Plan">
              {(props) => (
                <Select {...props} name="plan" defaultValue="starter">
                  <option value="starter">Starter</option>
                  <option value="studio">Studio</option>
                </Select>
              )}
            </FormField>
          )}
          <FormField
            label="New expiry date"
            description={
              editing.operation === "extend" && editing.organizer.expiresOn
                ? `Choose a date after ${platformDate(editing.organizer.expiresOn)}.`
                : `Choose a date after ${platformDate(DEMO_TODAY)}.`
            }
          >
            {(props) => (
              <Input {...props} type="date" name="expiresOn" required />
            )}
          </FormField>
        </PlatformActionDialog>
      )}
    </>
  );
}
