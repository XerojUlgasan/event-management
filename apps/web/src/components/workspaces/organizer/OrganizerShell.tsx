import { useEffect, useState } from "react";
import { Icon, NotificationProvider } from "@event-management/ui";
import { organizerWorkspaceHref } from "../../../lib/navigation/salikha-routes";
import type { OrganizerMembership } from "../../../lib/data/auth/session";
import type { DemoNavItem } from "../../salikha/DemoWorkspaceShell";
import { WorkspaceSessionShell } from "../../salikha/WorkspaceSessionShell";
import { OrganizerCatalogWorkspace } from "./catalog/OrganizerCatalogWorkspace";
import { OrganizerOperations } from "./operations/OrganizerOperations";
import { OrganizerOverview } from "./overview/OrganizerOverview";
import { dateLabel } from "./overview/WeekSchedule";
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
import "../../../styles/workspaces/organizer/navigation.css";

const sections = {
  overview: { label: "Overview", icon: "grid" },
  catalog: { label: "Catalog", icon: "box" },
  messages: { label: "Messages", icon: "message" },
  quotations: { label: "Quotations", icon: "note" },
  "change-requests": { label: "Change requests", icon: "swap" },
  calendar: { label: "Schedule", icon: "calendar" },
  details: { label: "Organizer Details", icon: "settings" },
  billing: { label: "Billing", icon: "card" },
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
  const [today, setToday] = useState<string>();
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
  const brandName = organizer.setupRequired ? "Organizer workspace" : name;

  const pendingCount = requests.filter(
    (item) => item.status === "pending",
  ).length;

  const heading =
    section === "overview" ||
    section === "messages" ||
    section === "billing" ||
    section === "setup"
      ? sections[section].label
      : undefined;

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
      separated: key === "details",
      count:
        key === "change-requests" &&
        !requestError &&
        !requestLoading &&
        pendingCount
          ? pendingCount
          : undefined,
      href: key === "overview" ? base : `${base}/${key}`,
    }));

  return (
    <NotificationProvider>
      <WorkspaceSessionShell
        title={brandName}
        organizer={{
          slug: organizer.slug,
          heading,
          homeIcon: storefront ? "storefront" : "globe",
        }}
        nav={nav}
        activeHref={section === "overview" ? base : `${base}/${section}`}
        homeHref={storefront ?? "/organizers"}
        homeLabel={storefront ? "Visit storefront" : "Browse organizers"}
        headerAction={
          <>
            {isOverview && today && (
              <time className="organizer-today" dateTime={today}>
                <Icon name="calendar" size={16} />
                {dateLabel(today, "full")}
              </time>
            )}
            <NotificationBell
              key={organizer.id}
              profileId={accountId}
              organizerId={organizer.id}
              canManage={canManage}
            />
          </>
        }
      >
        <SubscriptionNotice organizerId={organizer.id} />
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
          <OrganizerDetailsPage
            key={organizer.id}
            showCatalog={!!storefront}
            slug={organizer.slug}
            onSaved={setName}
          />
        ) : section === "billing" ? (
          <OrganizerBilling
            organizerSlug={organizer.slug}
            organizerName={organizer.name}
          />
        ) : section === "overview" ? (
          <OrganizerOverview
            key={organizer.id}
            onTodayChange={setToday}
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
