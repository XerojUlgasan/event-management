import { lazy, Suspense, useEffect, useState } from "react";
import {
  ActionLink,
  Badge,
  PageHeader,
  Panel,
  FormField,
  Select,
  Button,
  NotificationProvider,
  type IconName,
} from "@event-management/ui";
import type { DemoOrganizer } from "../../../demo/salikha/organizers";
import {
  demoBusinessHref,
  demoAccountOwnerId,
  getDemoPersonId,
  getManagedDemoOrganizers,
  setDemoPersonId,
  subscribeDemoPerson,
} from "../../../lib/services/salikha/person";
import {
  demoPeople,
  type DemoPersonId,
  type DemoWorkspaceOwnerId,
} from "../../../demo/salikha/person";
import {
  organizerWorkspaceHref,
  organizerWorkspacesPath,
} from "../../../lib/navigation/salikha-routes";
import {
  getDemoSessionFallback,
  setDemoSessionFallback,
} from "../../../lib/services/salikha/demo-session-mode";
import { AuthProvider, useAuth } from "../../../lib/auth/AuthProvider";
import { organizerLoginHref } from "../../app/routes";
import { DemoOrganizerOperations } from "./operations/DemoOrganizerOperations";
import {
  DemoOrganizerBilling,
  DemoOrganizerStorefront,
  DemoOrganizerVerification,
} from "./settings/DemoOrganizerSettings";
import {
  OrganizerActivity,
  VerificationBadge,
} from "../../salikha/DemoOrganizerDisplay";
import { DemoWorkspaceShell } from "../../salikha/DemoWorkspaceShell";
import { useDemoOrganizers } from "../../salikha/use-demo-organizers";

const DemoOrganizerCatalog = lazy(() =>
  import("./catalog/DemoOrganizerCatalog").then(({ DemoOrganizerCatalog }) => ({
    default: DemoOrganizerCatalog,
  })),
);

const workspacesHref = organizerWorkspacesPath;

const workspaceLoginHref = organizerLoginHref({ action: "open" });

const sections = [
  { id: "overview", label: "Overview", icon: "grid" },
  { id: "verification", label: "Verification", icon: "check" },
  { id: "billing", label: "Billing", icon: "chart" },
  { id: "storefront", label: "Storefront", icon: "camera" },
  { id: "catalog", label: "Catalog", icon: "box" },
  { id: "bookings", label: "Bookings", icon: "clipboard" },
  { id: "messages", label: "Messages", icon: "message" },
  { id: "calendar", label: "Calendar", icon: "calendar" },
  { id: "customers", label: "Customers", icon: "users" },
  { id: "ai", label: "AI agent", icon: "spark" },
] as const satisfies readonly { id: string; label: string; icon: IconName }[];

function OrganizerOverview({
  organizer,
  workspaceHref,
}: {
  organizer: DemoOrganizer;
  workspaceHref: string;
}) {
  return (
    <>
      <PageHeader
        title={organizer.name}
        description={
          organizer.location || "Manage your organizer profile and workspace."
        }
        actions={<VerificationBadge status={organizer.verification} />}
      />
      <div className="demo-grid">
        <Panel as="section" title="Organizer profile">
          <div className="demo-stack">
            {organizer.tagline && <strong>{organizer.tagline}</strong>}
            {organizer.description && <p>{organizer.description}</p>}
            <div className="demo-actions">
              <ActionLink href={`${workspaceHref}/storefront`}>
                Edit storefront profile
              </ActionLink>
              {organizer.suspended && <Badge tone="danger">Suspended</Badge>}
            </div>
          </div>
        </Panel>
        <Panel as="section" title="Verification">
          <div className="demo-stack">
            <VerificationBadge status={organizer.verification} />
            <ActionLink href={`${workspaceHref}/verification`}>
              View verification
            </ActionLink>
          </div>
        </Panel>
        <Panel as="section" title="Subscription and storefront">
          <div className="demo-stack">
            <p>
              {organizer.plan === "starter"
                ? "Starter plan"
                : organizer.plan === "studio"
                  ? "Studio plan"
                  : "No active plan"}
            </p>
            <p className="demo-muted">
              {organizer.published && !organizer.suspended
                ? "Published"
                : "Not visible"}
              {organizer.slug && ` · /o/${organizer.slug}`}
            </p>
            <div className="demo-actions">
              <ActionLink href={`${workspaceHref}/billing`}>
                Manage billing
              </ActionLink>
              {organizer.published &&
                !organizer.suspended &&
                organizer.slug && (
                  <ActionLink href={`/o/${organizer.slug}`}>
                    Open storefront
                  </ActionLink>
                )}
            </div>
          </div>
        </Panel>
      </div>
      <Panel as="section" title="Recent activity">
        <OrganizerActivity items={organizer.activity.slice(0, 6)} />
      </Panel>
    </>
  );
}

type PageProps = {
  workspaceId?: string;
  section?: string;
  unmatched: boolean;
  preview?: boolean;
  inquiryId?: string;
  accountMode?: boolean;
};

export function DemoOrganizerPage(props: PageProps) {
  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <DemoOrganizerPageContent {...props} />
      </AuthProvider>
    </NotificationProvider>
  );
}

function DemoOrganizerPageContent({
  workspaceId,
  section = "overview",
  unmatched,
  preview,
  inquiryId,
  accountMode = false,
}: {
  workspaceId?: string;
  section?: string;
  unmatched: boolean;
  preview?: boolean;
  inquiryId?: string;
  accountMode?: boolean;
}) {
  const organizers = useDemoOrganizers();
  const [person, setPerson] = useState<DemoPersonId>("visitor");
  const { profile, sessionCheck, refreshSession } = useAuth();
  const [localMode, setLocalMode] = useState(getDemoSessionFallback);
  const fallbackActive = localMode && sessionCheck === "unavailable";
  const ready = sessionCheck !== "checking";
  const accountOwner: DemoWorkspaceOwnerId | null =
    !fallbackActive &&
    sessionCheck === "verified" &&
    profile?.role === "customer"
      ? demoAccountOwnerId(profile.id)
      : null;

  useEffect(() => {
    if (sessionCheck === "verified" || sessionCheck === "unauthorized") {
      setDemoSessionFallback(false);
      setLocalMode(false);
    }
  }, [sessionCheck]);

  useEffect(() => {
    const sync = () => {
      setPerson(getDemoPersonId());
    };

    sync();
    const unsubscribe = subscribeDemoPerson(sync);

    return () => {
      unsubscribe();
    };
  }, []);

  const owner = accountOwner ?? person;
  const managed = getManagedDemoOrganizers(owner, organizers);
  const unavailable = accountMode && !accountOwner && !fallbackActive;
  const sessionUnavailable = sessionCheck === "unavailable" && !fallbackActive;
  useEffect(() => {
    if (
      ready &&
      !unavailable &&
      !sessionUnavailable &&
      !workspaceId &&
      !unmatched &&
      managed.length < 2
    )
      window.location.replace(demoBusinessHref(managed, owner));
  }, [
    ready,
    unavailable,
    sessionUnavailable,
    workspaceId,
    unmatched,
    managed,
    owner,
  ]);

  const organizer = managed.find((item) => item.id === workspaceId);

  const requestedAccountWorkspace = organizers.find(
    (item) => item.id === workspaceId && item.ownerId?.startsWith("account:"),
  );

  const sectionItem = sections.find(({ id }) => id === section);

  const selectedSection = sectionItem?.id;

  if (!ready) return <p role="status">Loading organizer workspace…</p>;

  if (sessionUnavailable)
    return (
      <div role="alert">
        <p>
          We could not check your account. Try again or open the sample
          workspace in this browser.
        </p>
        <Button onClick={() => void refreshSession().catch(() => {})}>
          Try again
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            setDemoSessionFallback(true);
            setLocalMode(true);
          }}
        >
          Continue in demo
        </Button>
      </div>
    );

  if (!unavailable && !workspaceId && !unmatched && managed.length < 2)
    return null;

  if (unavailable)
    return (
      <p>
        Sign in to open your account’s demo workspace.{" "}
        <ActionLink href={workspaceLoginHref}>Sign in</ActionLink>
      </p>
    );

  if (requestedAccountWorkspace && !organizer)
    return (
      <p>
        This demo workspace is unavailable for this account.{" "}
        <ActionLink href={accountOwner ? "/app/home" : workspaceLoginHref}>
          {accountOwner ? "Customer home" : "Sign in"}
        </ActionLink>
      </p>
    );

  if (!organizer || !sectionItem || !selectedSection || unmatched) {
    const showList = !workspaceId && !unmatched;

    return (
      <DemoWorkspaceShell
        organizerNavigation
        title="Organizer workspaces"
        nav={[{ href: workspacesHref, label: "Workspaces", icon: "grid" }]}
        activeHref={showList ? workspacesHref : undefined}
        homeHref="/"
        homeLabel="SALIKHA home"
      >
        {showList ? (
          <>
            <PageHeader
              title="Organizer workspaces"
              description="Choose a business to open its workspace."
              actions={
                <ActionLink
                  href={
                    accountOwner
                      ? "/organizers/start?account=1"
                      : "/organizers/start"
                  }
                  variant="solid"
                >
                  Start an organizer workspace
                </ActionLink>
              }
            />
            {!accountOwner && (
              <details>
                <summary>Switch demo person</summary>
                <FormField
                  label="Demo person"
                  description="Choose whose sample workspaces to open in this browser."
                >
                  {(props) => (
                    <Select
                      {...props}
                      value={person}
                      onChange={(event) =>
                        setDemoPersonId(event.target.value as DemoPersonId)
                      }
                    >
                      {demoPeople.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              </details>
            )}
            <div className="demo-grid">
              {managed.map((item) => (
                <Panel
                  className="demo-organizer-card"
                  as="article"
                  title={<h2>{item.name}</h2>}
                  key={item.id}
                >
                  <div className="demo-stack">
                    {item.image && <img src={item.image} alt="" />}
                    <div className="demo-actions">
                      <VerificationBadge status={item.verification} />
                      {item.suspended && <Badge tone="danger">Suspended</Badge>}
                    </div>
                    <p>
                      {item.tagline || item.location || "Organizer workspace"}
                    </p>
                    <ActionLink href={organizerWorkspaceHref(item.id)}>
                      Open {item.name}
                    </ActionLink>
                  </div>
                </Panel>
              ))}
            </div>
          </>
        ) : (
          <PageHeader
            title="Workspace page unavailable"
            description="Open an organizer from the workspace list."
            actions={
              <ActionLink href={workspacesHref}>View workspaces</ActionLink>
            }
          />
        )}
      </DemoWorkspaceShell>
    );
  }

  const workspaceHref = organizerWorkspaceHref(organizer.id);

  const nav = sections.map(({ id, ...item }) => ({
    ...item,
    href: id === "overview" ? workspaceHref : `${workspaceHref}/${id}`,
  }));

  let content;

  switch (selectedSection) {
    case "overview":
      content = (
        <OrganizerOverview
          organizer={organizer}
          workspaceHref={workspaceHref}
        />
      );
      break;
    case "verification":
      content = <DemoOrganizerVerification organizer={organizer} />;
      break;
    case "billing":
      content = (
        <DemoOrganizerBilling
          organizer={organizer}
          workspaceHref={workspaceHref}
        />
      );
      break;
    case "storefront":
      content = (
        <DemoOrganizerStorefront
          initialPreview={preview}
          organizer={organizer}
          workspaceHref={workspaceHref}
        />
      );
      break;
    case "catalog":
      content = (
        <>
          <PageHeader title="Catalog" />
          <Suspense fallback={<p role="status">Loading catalog…</p>}>
            <DemoOrganizerCatalog organizer={organizer} />
          </Suspense>
        </>
      );
      break;
    default:
      content = (
        <>
          <PageHeader title={sectionItem.label} />
          <DemoOrganizerOperations
            inquiryId={inquiryId}
            organizer={organizer}
            section={selectedSection}
            workspaceHref={workspaceHref}
          />
        </>
      );
  }

  return (
    <DemoWorkspaceShell
      organizerNavigation
      title={organizer.name}
      nav={nav}
      activeHref={
        selectedSection === "overview"
          ? workspaceHref
          : `${workspaceHref}/${selectedSection}`
      }
      homeHref={
        managed.length > 1
          ? demoBusinessHref(managed, owner)
          : "/for-organizers"
      }
      homeLabel={managed.length > 1 ? "My workspaces" : "For organizers"}
    >
      {content}
    </DemoWorkspaceShell>
  );
}
