import { useEffect, useState } from "react";
import { NotificationProvider, PageHeader } from "@event-management/ui";
import { organizerWorkspaceHref } from "../../../lib/navigation/salikha-routes";
import type { OrganizerMembership } from "../../../lib/data/auth/session";
import type { DemoNavItem } from "../../salikha/DemoWorkspaceShell";
import { WorkspaceSessionShell } from "../../salikha/WorkspaceSessionShell";
import { OrganizerCatalogWorkspace } from "./catalog/OrganizerCatalogWorkspace";
import { OrganizerOperations } from "./operations/OrganizerOperations";
import { OrganizerOverview } from "./overview/OrganizerOverview";
import {
  EventPreparationPage,
  type PreparationSnapshot,
} from "./preparation/EventPreparationPage";
import { OrganizerDetailsPage } from "./settings/OrganizerDetailsPage";
import { OrganizerBilling } from "./settings/OrganizerBilling";
import { NotificationBell } from "../../notifications/NotificationBell";
import {
  listOrganizerChangeRequests,
  type DayChangeRequest,
} from "../../../lib/data/booking-requests/change-requests";
import { OrganizerChangeRequestsPage } from "./operations/OrganizerChangeRequestsPage";
import {
  SubscriptionProvider,
  SubscriptionNotice,
  useSubscription,
} from "./subscription/SubscriptionContext";
import { OrganizerSetup } from "./settings/OrganizerSetup";

const sections = {
  overview: { label: "Overview", icon: "grid" },
  catalog: { label: "Catalog", icon: "box" },
  messages: { label: "Messages", icon: "message" },
  quotations: { label: "Quotations", icon: "clipboard" },
  "change-requests": { label: "Change requests", icon: "clipboard" },
  calendar: { label: "Schedule", icon: "calendar" },
  details: { label: "Organizer Details", icon: "settings" },
  billing: { label: "Billing", icon: "chart" },
  setup: { label: "Set up your business", icon: "settings" },
} as const;

export type OrganizerSection = keyof typeof sections | "preparation";

export function isOrganizerSection(
  section: string,
): section is OrganizerSection {
  return section === "preparation" || Object.hasOwn(sections, section);
}

export function OrganizerShell(
  props: Parameters<typeof OrganizerShellContent>[0],
) {
  return (
    <SubscriptionProvider
      organizerId={props.organizer.id}
      initial={props.organizer}
    >
      <OrganizerShellContent {...props} />
    </SubscriptionProvider>
  );
}

function OrganizerShellContent({
  organizer,
  accountId,
  section,
  inquiryId,
  initialDayId,
  initialPreparation,
  conversationId,
}: {
  organizer: OrganizerMembership;
  accountId: string;
  section: OrganizerSection;
  inquiryId?: string;
  initialDayId?: string;
  initialPreparation?: PreparationSnapshot;
  conversationId?: string;
}) {
  const { status, canManage } = useSubscription();
  const [name, setName] = useState(organizer.name);
  const [requests, setRequests] = useState<DayChangeRequest[]>([]);
  const [requestError, setRequestError] = useState("");
  const [requestRevision, setRequestRevision] = useState(0);
  const [requestLoading, setRequestLoading] = useState(true);

  useEffect(() => {
    if (organizer.role === "customer" || organizer.setupRequired) return;

    let active = true;

    const load = () =>
      listOrganizerChangeRequests(organizer.slug)
        .then((items) => {
          if (active) {
            setRequests(items);
            setRequestError("");
            setRequestLoading(false);
          }
        })
        .catch(() => {
          if (active) {
            setRequestError(
              "Could not load change requests. Please try again.",
            );
            setRequestLoading(false);
          }
        });

    void load();
    window.addEventListener("focus", load);

    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, [
    organizer.slug,
    organizer.role,
    organizer.setupRequired,
    requestRevision,
  ]);

  const base = organizerWorkspaceHref(organizer.id);
  const isOverview = section === "overview";
  const storefront =
    status !== "active" ||
    organizer.isPublic === false ||
    (isOverview && organizer.isPublic !== true)
      ? null
      : `/o/${encodeURIComponent(organizer.slug)}`;

  const inquiryOnly = organizer.role === "customer";

  const nav: DemoNavItem[] = Object.entries(sections)
    .filter(([key]) =>
      inquiryOnly || (organizer.setupRequired && section !== "setup")
        ? key === "messages"
        : organizer.setupRequired
          ? key === "setup"
          : key !== "setup",
    )
    .map(([key, item]) => ({
      ...item,
      ...(key === "change-requests" && !requestError && !requestLoading
        ? {
            count: requests.filter((request) => request.status === "pending")
              .length,
          }
        : {}),
      href: key === "overview" ? base : `${base}/${key}`,
    }));

  return (
    <NotificationProvider>
      <WorkspaceSessionShell
        title={organizer.setupRequired ? "Organizer workspace" : name}
        nav={nav}
        activeHref={section === "overview" ? base : `${base}/${section}`}
        homeHref={storefront ?? "/organizers"}
        homeLabel={storefront ? "Visit storefront" : "Browse organizers"}
        headerAction={
          <NotificationBell
            key={organizer.id}
            profileId={accountId}
            organizerId={organizer.id}
            canManage={canManage}
          />
        }
      >
        <SubscriptionNotice organizerId={organizer.id} />
        {!isOverview &&
          section !== "calendar" &&
          section !== "catalog" &&
          section !== "quotations" &&
          section !== "change-requests" &&
          section !== "preparation" && (
            <PageHeader
              title={sections[section].label}
              description={
                section === "details"
                  ? "Manage the business and contact details customers see on your storefront."
                  : undefined
              }
            />
          )}
        {section === "preparation" ? (
          inquiryId && (
            <EventPreparationPage
              key={inquiryId}
              organizerId={organizer.id}
              bookingId={inquiryId}
              initialDayId={initialDayId}
              initialPreparation={initialPreparation}
              workspaceHref={base}
            />
          )
        ) : section === "setup" ? (
          <OrganizerSetup organizerId={organizer.id} />
        ) : section === "details" ? (
          <OrganizerDetailsPage slug={organizer.slug} onSaved={setName} />
        ) : section === "billing" ? (
          <OrganizerBilling
            organizerSlug={organizer.slug}
            organizerName={organizer.name}
          />
        ) : section === "overview" ? (
          <OrganizerOverview
            key={organizer.id}
            slug={organizer.slug}
            organizerId={organizer.id}
            canQuote={!inquiryOnly && !organizer.setupRequired}
            requests={requests}
            requestLoading={requestLoading}
            requestError={requestError}
            reloadRequests={() => setRequestRevision((value) => value + 1)}
            workspaceHref={base}
          />
        ) : section === "change-requests" ? (
          <OrganizerChangeRequestsPage
            slug={organizer.slug}
            workspaceHref={base}
            requests={requests}
            setRequests={setRequests}
            error={requestError}
            loading={requestLoading}
          />
        ) : section === "catalog" ? (
          <OrganizerCatalogWorkspace
            organizerSlug={organizer.slug}
            storefrontPublic={organizer.isPublic === true}
          />
        ) : (
          <OrganizerOperations
            organizerSlug={organizer.slug}
            organizerId={organizer.id}
            section={section}
            workspaceHref={base}
            inquiryId={inquiryId}
            canQuote={!inquiryOnly && !organizer.setupRequired}
            conversationId={conversationId}
          />
        )}
      </WorkspaceSessionShell>
    </NotificationProvider>
  );
}
