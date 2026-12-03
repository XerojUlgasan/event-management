import { useState } from "react";
import {
  Button,
  FormField,
  PageHeader,
  Panel,
  Select,
  Textarea,
} from "@event-management/ui";
import type { DemoOrganizer } from "../../../../demo/salikha/organizers";
import {
  platformOrganizerHref,
  platformOrganizersPath,
  platformPath,
} from "../../../../lib/navigation/salikha-routes";
import {
  changeDemoOrganizer,
  getDemoOrganizers,
} from "../../../../lib/services/salikha/organizers";
import {
  DemoWorkspaceShell,
  type DemoNavItem,
} from "../../../salikha/DemoWorkspaceShell";
import {
  verificationLabel,
  VerificationBadge,
  OrganizerActivity,
} from "../../../salikha/DemoOrganizerDisplay";
import { useDemoOrganizers } from "../../../salikha/use-demo-organizers";

const nav: DemoNavItem[] = [
  { href: platformPath, label: "Overview", icon: "grid" },
  { href: platformOrganizersPath, label: "Organizers", icon: "users" },
];

type Page = "overview" | "organizers" | "detail";

function OrganizerLink({ organizer }: { organizer: DemoOrganizer }) {
  return (
    <a className="demo-record" href={platformOrganizerHref(organizer.id)}>
      <span>
        <strong>{organizer.name}</strong>
        <br />
        <span className="demo-muted">
          {organizer.location || "Location not provided"}
        </span>
      </span>
      <VerificationBadge status={organizer.verification} />
    </a>
  );
}

function Overview({ organizers }: { organizers: DemoOrganizer[] }) {
  const pending = organizers.filter(
    (organizer) => organizer.verification === "pending",
  );

  const recent = organizers
    .flatMap((organizer) =>
      organizer.activity.map((item) => ({
        ...item,
        message: `${organizer.name} · ${item.message}`,
      })),
    )
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 6);

  return (
    <div className="demo-stack">
      <PageHeader
        title="Platform overview"
        description="Review organizer registrations and keep track of platform activity."
      />
      <div className="demo-grid">
        <Panel title="Organizers">
          <strong>{organizers.length}</strong>
          <p className="demo-muted">Registered businesses</p>
        </Panel>
        <Panel title="Awaiting review">
          <strong>{pending.length}</strong>
          <p className="demo-muted">Verification submissions</p>
        </Panel>
        <Panel title="Approved">
          <strong>
            {
              organizers.filter((item) => item.verification === "approved")
                .length
            }
          </strong>
          <p className="demo-muted">Verified businesses</p>
        </Panel>
        <Panel title="Published">
          <strong>{organizers.filter((item) => item.published).length}</strong>
          <p className="demo-muted">Storefronts marked published</p>
        </Panel>
      </div>
      <div className="demo-grid">
        <Panel
          title="Needs your review"
          description="Organizer verification submissions awaiting a decision."
          action={<a href={platformOrganizersPath}>View all</a>}
        >
          {pending.length ? (
            pending
              .slice(0, 4)
              .map((organizer) => (
                <OrganizerLink key={organizer.id} organizer={organizer} />
              ))
          ) : (
            <p className="demo-muted">No submissions are awaiting review.</p>
          )}
        </Panel>
        <Panel
          title="Recent activity"
          description="Updates from this browser's demo data."
        >
          {recent.length ? (
            <OrganizerActivity items={recent} />
          ) : (
            <p className="demo-muted">No activity yet.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Organizers({ organizers }: { organizers: DemoOrganizer[] }) {
  const [filter, setFilter] = useState("all");

  const filtered =
    filter === "all"
      ? organizers
      : organizers.filter((item) => item.verification === filter);

  return (
    <div className="demo-stack">
      <PageHeader
        eyebrow="Platform management"
        title="Organizers"
        description="Browse businesses and review their verification status."
      />
      <Panel
        title="Registered organizers"
        description={`${filtered.length} ${filtered.length === 1 ? "business" : "businesses"} shown`}
      >
        <FormField label="Verification status">
          {(props) => (
            <Select
              {...props}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="all">All statuses</option>
              {(
                Object.keys(
                  verificationLabel,
                ) as DemoOrganizer["verification"][]
              ).map((status) => (
                <option key={status} value={status}>
                  {verificationLabel[status]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
        {filtered.length ? (
          filtered.map((organizer) => (
            <OrganizerLink key={organizer.id} organizer={organizer} />
          ))
        ) : (
          <p className="demo-muted">No organizers match this status.</p>
        )}
      </Panel>
    </div>
  );
}

function planName(plan: DemoOrganizer["plan"]) {
  if (!plan) return null;

  return plan === "starter" ? "Starter" : "Studio";
}

function Detail({ organizer }: { organizer: DemoOrganizer }) {
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const review = (decision: "approved" | "changes-requested") => {
    const note = feedback.trim();

    if (decision === "changes-requested" && !note) {
      setError("Enter feedback so the organizer knows what to update.");

      return;
    }

    const current = getDemoOrganizers().find(({ id }) => id === organizer.id);

    if (current?.verification !== "pending") {
      setError("This organizer no longer has a pending submission.");

      return;
    }

    const updated = changeDemoOrganizer(
      organizer.id,
      { verification: decision, verificationNote: note },
      decision === "approved"
        ? "Verification approved by Super Admin."
        : `Changes requested by Super Admin: ${note}`,
    );

    if (!updated) {
      setError("This organizer could not be updated. Please try again.");

      return;
    }

    setError("");
    setFeedback("");
    setNotice(
      decision === "approved" ? "Verification approved." : "Changes requested.",
    );
  };

  return (
    <div className="demo-stack">
      <a href={platformOrganizersPath}>← Back to organizers</a>
      <PageHeader
        eyebrow="Organizer review"
        title={organizer.name}
        description={organizer.tagline || organizer.location}
        actions={<VerificationBadge status={organizer.verification} />}
      />
      {notice && <p role="status">{notice}</p>}
      <div className="demo-grid">
        <Panel
          title="Business profile"
          description="Information submitted by the organizer."
        >
          <p>{organizer.description || "No description provided."}</p>
          <p>
            <strong>Location:</strong> {organizer.location || "Not provided"}
          </p>
          <p>
            <strong>Storefront address:</strong>{" "}
            {organizer.slug || organizer.preferredSlug || "Not selected"}
          </p>
        </Panel>
        <Panel
          title="Plan and publishing"
          description="Current demo status for this business."
        >
          <p>
            <strong>Plan:</strong> {planName(organizer.plan) ?? "None selected"}
          </p>
          <p>
            <strong>Pending plan:</strong>{" "}
            {planName(organizer.pendingPlan) ?? "None"}
          </p>
          <p>
            <strong>Storefront:</strong>{" "}
            {organizer.suspended
              ? "Hidden while suspended"
              : organizer.published
                ? "Published"
                : "Not published"}
          </p>
          <p>
            <strong>Account:</strong>{" "}
            {organizer.suspended ? "Suspended" : "Active"}
          </p>
        </Panel>
      </div>
      <Panel
        title="Verification review"
        description={`Status: ${verificationLabel[organizer.verification]}`}
      >
        {organizer.verificationNote && (
          <p>
            <strong>Previous feedback:</strong> {organizer.verificationNote}
          </p>
        )}
        {organizer.verification === "pending" ? (
          <div className="demo-stack">
            <FormField
              label="Feedback"
              description="Required when requesting changes; optional when approving."
              error={error}
            >
              {(props) => (
                <Textarea
                  {...props}
                  rows={4}
                  value={feedback}
                  onChange={(event) => {
                    setFeedback(event.target.value);
                    setError("");
                  }}
                />
              )}
            </FormField>
            <div className="demo-actions">
              <Button onClick={() => review("approved")}>
                Approve verification
              </Button>
              <Button
                variant="secondary"
                onClick={() => review("changes-requested")}
              >
                Request changes
              </Button>
            </div>
          </div>
        ) : (
          <p className="demo-muted">
            A decision can be made when this organizer submits for verification.
          </p>
        )}
      </Panel>
      <Panel title="Activity" description="Recent updates for this organizer.">
        <OrganizerActivity items={organizer.activity} />
      </Panel>
    </div>
  );
}

export function DemoPlatformPage({
  page,
  organizerId,
}: {
  page: Page;
  organizerId?: string;
}) {
  const organizers = useDemoOrganizers();

  const organizer = organizers.find((item) => item.id === organizerId);

  return (
    <DemoWorkspaceShell
      title="Super Admin"
      nav={nav}
      activeHref={page === "overview" ? platformPath : platformOrganizersPath}
      homeHref={platformPath}
      homeLabel="Platform overview"
    >
      {page === "overview" ? (
        <Overview organizers={organizers} />
      ) : page === "organizers" ? (
        <Organizers organizers={organizers} />
      ) : organizer ? (
        <Detail key={organizer.id} organizer={organizer} />
      ) : (
        <div className="demo-stack">
          <PageHeader
            title="Organizer not found"
            description="This organizer is not available in the demo data."
          />
          <a href={platformOrganizersPath}>Back to organizers</a>
        </div>
      )}
    </DemoWorkspaceShell>
  );
}
