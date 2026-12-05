import { useState } from "react";
import {
  DataTable,
  PageHeader,
  Panel,
  SearchField,
} from "@event-management/ui";
import type { PlatformOrganizer } from "../../../../lib/data/salikha/platform";
import { platformOrganizersPath } from "../../../../lib/navigation/salikha-routes";
import type { PlatformSubscriptionRow } from "../../../../lib/services/salikha/platform-subscriptions";
import { storefrontHref } from "../../../../lib/services/salikha/storefront-intent";
import { formatEnPhDate } from "../../../../lib/utils/formatting/dates";
import {
  FilterTabs,
  OrganizerLink,
  StorefrontBadge,
  SubscriptionPlan,
} from "../records/PlatformRecords";

const storefrontFilters = [
  { value: "all", label: "All organizers" },
  { value: "published", label: "Published" },
  { value: "private", label: "Private" },
];

export function PlatformOrganizerDetails({
  organizer,
  subscription,
}: {
  organizer: PlatformOrganizer;
  subscription?: PlatformSubscriptionRow;
}) {
  const { slug, name, publishedAt, location, description } = organizer;

  return (
    <>
      <a
        className="platform-back platform-text-link"
        href={platformOrganizersPath}
      >
        ← Organizers
      </a>
      <PageHeader title={name} description={slug} />
      <div className="platform-summary">
        <div>
          <small>Storefront</small>
          <StorefrontBadge publishedAt={publishedAt} />
        </div>
        <div>
          <small>Subscription</small>
          {subscription ? (
            <SubscriptionPlan subscription={subscription} />
          ) : (
            <span>No subscription record</span>
          )}
        </div>
      </div>
      <div className="platform-detail-grid">
        <Panel
          as="section"
          title={<h2>Storefront profile</h2>}
          className="platform-profile"
        >
          {description && <p>{description}</p>}
          <dl className="platform-facts">
            <div>
              <dt>Location</dt>
              <dd>{location || "No location saved"}</dd>
            </div>
            {publishedAt && (
              <div>
                <dt>Published</dt>
                <dd>
                  <time dateTime={publishedAt}>
                    {formatEnPhDate(new Date(publishedAt), "Asia/Manila")}
                  </time>
                </dd>
              </div>
            )}
          </dl>
          {publishedAt && (
            <a className="platform-text-link" href={storefrontHref(slug)}>
              Visit storefront
            </a>
          )}
        </Panel>
        <Panel as="section" title={<h2>Verification review</h2>}>
          <p className="platform-unavailable">
            Document review, approval, and storefront publication controls are
            not available in the platform workspace yet.
          </p>
        </Panel>
      </div>
    </>
  );
}

export function PlatformOrganizers({
  organizers,
  initialFilter,
}: {
  organizers: PlatformOrganizer[];
  initialFilter: string;
}) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase("en-PH");

  return (
    <Panel className="platform-table-panel">
      <FilterTabs
        initial={initialFilter}
        items={storefrontFilters}
        label="Storefront status"
      >
        {(filter) => {
          const rows = organizers.filter(
            ({ name, slug, location, publishedAt }) => {
              const status = publishedAt ? "published" : "private";

              return (
                (filter === "all" || filter === status) &&
                [name, slug, location].some((field) =>
                  field.toLocaleLowerCase("en-PH").includes(query),
                )
              );
            },
          );

          return (
            <>
              <div className="platform-table-tools">
                <SearchField
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by name, slug, or location…"
                  ariaLabel="Search organizers"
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
                    cell: ({ id, name, slug }) => (
                      <OrganizerLink id={id} name={name} slug={slug} />
                    ),
                  },
                  {
                    key: "location",
                    header: "Location",
                    cell: ({ location }) => location || "—",
                  },
                  {
                    key: "storefront",
                    header: "Storefront",
                    cell: ({ publishedAt }) => (
                      <StorefrontBadge publishedAt={publishedAt} />
                    ),
                  },
                ]}
                rows={rows}
                rowKey={(row) => row.id}
                emptyMessage={
                  organizers.length
                    ? "No organizers match these filters."
                    : "No organizers registered yet."
                }
                minWidth={410}
              />
            </>
          );
        }}
      </FilterTabs>
    </Panel>
  );
}
