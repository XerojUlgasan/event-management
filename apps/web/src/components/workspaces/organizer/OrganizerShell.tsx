import { useEffect, useMemo, useState } from "react";
import { NotificationProvider, PageHeader } from "@event-management/ui";
import { organizerSupportingDocumentsClient } from "../../../lib/data/ai/supporting-documents";
import { SupportingDocumentsPage } from "../../salikha/SupportingDocumentsPage";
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
import { SubscriptionExpiryNotice } from "./settings/SubscriptionExpiryNotice";
import { OrganizerSetup } from "./settings/OrganizerSetup";

const sections = {
  overview: { label: "Overview", icon: "grid" },
  catalog: { label: "Catalog", icon: "box" },
  messages: { label: "Messages", icon: "message" },
  quotations: { label: "Quotations", icon: "clipboard" },
  "change-requests": { label: "Change requests", icon: "clipboard" },
  calendar: { label: "Schedule", icon: "calendar" },
  "supporting-documents": { label: "Supporting Documents", icon: "clipboard" },
  details: { label: "Organizer Details", icon: "settings" },
  billing: { label: "Billing", icon: "chart" },
  setup: { label: "Set up your business", icon: "settings" },
} as const;

// The API refuses these sections with "subscription_expired".
const closedWhenExpired = new Set<string>([
  "overview",
  "catalog",
  "details",
  "supporting-documents",
]);

export type OrganizerSection = keyof typeof sections | "preparation";

export function isOrganizerSection(
  section: string,
): section is OrganizerSection {
  return section === "preparation" || Object.hasOwn(sections, section);
}

export function OrganizerShell({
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
  const [expired, setExpired] = useState(
    organizer.subscriptionExpired === true,
  );
  const [lateExpiry, setLateExpiry] = useState(false);

  useEffect(() => {
    const onExpiry = () => {
      setExpired(true);
      setLateExpiry(true);
    };

    window.addEventListener("clemora:subscription-expired", onExpiry);

    return () =>
      window.removeEventListener("clemora:subscription-expired", onExpiry);
  }, []);

  const [name, setName] = useState(organizer.name);
  const [requests, setRequests] = useState<DayChangeRequest[]>([]);
  const [requestError, setRequestError] = useState("");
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
  }, [organizer.slug, organizer.role, organizer.setupRequired]);

  const documentsClient = useMemo(
    () => organizerSupportingDocumentsClient(organizer.slug),
    [organizer.slug],
  );

  const base = organizerWorkspaceHref(organizer.id);
  const isOverview = section === "overview";
  const storefront =
    expired ||
    organizer.isPublic === false ||
    (isOverview && organizer.isPublic !== true)
      ? null
      : `/o/${encodeURIComponent(organizer.slug)}`;

  const inquiryOnly = organizer.role === "customer";

  const closed = closedWhenExpired.has(section);
  const showNotice = expired && !inquiryOnly && closed;

  const nav: DemoNavItem[] = Object.entries(sections)
    .filter(([key]) =>
      expired && !inquiryOnly
        ? key !== "setup" && !closedWhenExpired.has(key)
        : inquiryOnly || (organizer.setupRequired && section !== "setup")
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
          />
        }
      >
        {expired && !inquiryOnly && (
          <SubscriptionExpiryNotice
            billingHref={`${base}/billing`}
            compact={!closed}
          />
        )}
        {(!showNotice || lateExpiry) && (
          <div hidden={showNotice}>
            {!isOverview &&
              section !== "calendar" &&
              section !== "change-requests" &&
              section !== "supporting-documents" &&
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
                workspaceHref={base}
              />
            ) : section === "supporting-documents" ? (
              <SupportingDocumentsPage
                key={organizer.slug}
                client={documentsClient}
                organizer
              />
            ) : section === "change-requests" ? (
              <OrganizerChangeRequestsPage
                organizerId={organizer.id}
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
          </div>
        )}
      </WorkspaceSessionShell>
    </NotificationProvider>
  );
}
