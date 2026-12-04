import { useState } from "react";
import {
  Badge,
  Button,
  DataTable,
  Icon,
  PageHeader,
  Panel,
  SearchField,
} from "@event-management/ui";
import {
  filterOrganizers,
  type PlatformOrganizer,
  type PlatformState,
  type PlatformVerification,
} from "../../../../demo/salikha/platform";
import { platformOrganizersPath } from "../../../../lib/navigation/salikha-routes";
import { reviewOrganizer } from "../../../../lib/services/salikha/platform-demo";
import { RecentPlatformActivity } from "../audit/PlatformActivity";
import {
  AccessBadge,
  FilterTabs,
  OrganizerLink,
  PlatformActionDialog,
  StorefrontBadge,
  SubscriptionBadge,
  VerificationBadge,
  planNames,
} from "../records/PlatformRecords";

const verificationFilters = [
  { value: "all", label: "All organizers" },
  { value: "pending", label: "Pending review" },
  { value: "verified", label: "Verified" },
  { value: "changes-requested", label: "Changes requested" },
  { value: "rejected", label: "Rejected" },
];

const decisions = [
  { value: "verified", label: "Approve" },
  { value: "changes-requested", label: "Request changes" },
  { value: "rejected", label: "Reject" },
] as const;

type ReviewDecision = (typeof decisions)[number];

function OrganizerReview({
  organizer,
  state,
  notify,
}: {
  organizer: PlatformOrganizer;
  state: PlatformState;
  notify: (message: string) => void;
}) {
  const [decision, setDecision] = useState<ReviewDecision>();
  const profile = organizer.profile;

  return (
    <>
      <a
        className="platform-back platform-text-link"
        href={platformOrganizersPath}
      >
        ← Organizers
      </a>
      <PageHeader title={organizer.name} description={organizer.slug} />
      <div className="platform-summary">
        <div>
          <small>Verification</small>
          <VerificationBadge value={organizer.verification} />
        </div>
        <div>
          <small>Plan</small>
          <span>
            {organizer.plan ? planNames[organizer.plan] : "Unassigned"}
          </span>
          <SubscriptionBadge organizer={organizer} />
        </div>
        <div>
          <small>Storefront</small>
          <StorefrontBadge organizer={organizer} />
        </div>
        <div>
          <small>Access</small>
          <AccessBadge organizer={organizer} />
        </div>
      </div>
      <div className="platform-detail-grid">
        <Panel
          as="section"
          title={<h2>Public profile preview</h2>}
          className="platform-profile"
        >
          <div className="platform-storefront">
            <Icon name="box" size={20} />
            <strong>{organizer.name}</strong>
            <small translate="no">salikha.example/o/{organizer.slug}</small>
          </div>
          <p>{profile.description}</p>
          <dl className="platform-facts">
            <div>
              <dt>Business address</dt>
              <dd>{profile.address}</dd>
            </div>
            <div>
              <dt>Public contact</dt>
              <dd>
                {profile.email}
                <br />
                {profile.phone}
              </dd>
            </div>
            <div>
              <dt>Organizer admin</dt>
              <dd>
                {organizer.admin.name}
                <br />
                {organizer.admin.email}
              </dd>
            </div>
          </dl>
        </Panel>
        <Panel as="section" title={<h2>Verification review</h2>}>
          <ul className="platform-documents">
            {organizer.documents.map(({ name, status }) => (
              <li key={name}>
                <Icon name="clipboard" size={18} />
                <span>{name}</span>
                <Badge>{status}</Badge>
              </li>
            ))}
          </ul>
          {organizer.verificationNote && (
            <p className="platform-review-note">{organizer.verificationNote}</p>
          )}
          <div className="platform-actions platform-review-actions">
            {decisions.map((item) => (
              <Button
                key={item.value}
                variant={item.value === "verified" ? "primary" : "secondary"}
                disabled={organizer.verification === item.value}
                onClick={() => setDecision(item)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        </Panel>
      </div>
      <Panel as="section" title={<h2>Organizer activity</h2>}>
        <RecentPlatformActivity
          state={state}
          entries={state.audit
            .filter(({ organizerId }) => organizerId === organizer.id)
            .slice(0, 6)}
        />
      </Panel>
      {decision && (
        <PlatformActionDialog
          title={decision.label}
          intro={organizer.name}
          submitLabel={decision.label}
          optionalReason={decision.value === "verified"}
          danger={decision.value === "rejected"}
          onClose={() => setDecision(undefined)}
          onSubmit={(_, reason) => {
            reviewOrganizer(organizer.id, decision.value, reason);
            notify("Verification review saved.");
          }}
        />
      )}
    </>
  );
}

export function PlatformOrganizers({
  state,
  recordId,
  initialFilter,
  notify,
}: {
  state: PlatformState;
  recordId?: string;
  initialFilter: string;
  notify: (message: string) => void;
}) {
  const [search, setSearch] = useState("");

  const organizer = state.organizers.find(({ id }) => id === recordId);

  if (organizer)
    return (
      <OrganizerReview organizer={organizer} state={state} notify={notify} />
    );

  return (
    <Panel className="platform-table-panel">
      <FilterTabs
        initial={initialFilter}
        items={verificationFilters}
        label="Verification status"
      >
        {(filter) => {
          const rows = filterOrganizers(state.organizers, {
            search,
            verification: filter as PlatformVerification | "all",
          });

          return (
            <>
              <div className="platform-table-tools">
                <SearchField
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search name or slug…"
                  ariaLabel="Search organizers by name or slug"
                  type="search"
                />
                <p className="platform-muted" role="status">
                  {rows.length} {rows.length === 1 ? "organizer" : "organizers"}
                </p>
              </div>
              <DataTable
                label="Organizers"
                columns={[
                  {
                    key: "organizer",
                    header: "Organizer",
                    cell: (row) => <OrganizerLink organizer={row} />,
                  },
                  {
                    key: "verification",
                    header: "Verification",
                    cell: (row) => (
                      <VerificationBadge value={row.verification} />
                    ),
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
                    key: "storefront",
                    header: "Storefront",
                    cell: (row) => <StorefrontBadge organizer={row} />,
                  },
                  {
                    key: "access",
                    header: "Access",
                    cell: (row) => <AccessBadge organizer={row} />,
                  },
                ]}
                rows={rows}
                rowKey={(row) => row.id}
                emptyMessage="No organizers match these filters."
                minWidth={660}
              />
            </>
          );
        }}
      </FilterTabs>
    </Panel>
  );
}
