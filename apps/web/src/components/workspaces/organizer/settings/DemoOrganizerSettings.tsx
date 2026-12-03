import { useEffect, useState, type SubmitEvent } from "react";
import {
  ActionLink,
  Badge,
  Button,
  FormField,
  Input,
  PageHeader,
  Panel,
  Textarea,
} from "@event-management/ui";
import {
  demoPlans,
  type DemoOrganizer,
} from "../../../../demo/salikha/organizers";
import { VerificationBadge } from "../../../salikha/DemoOrganizerDisplay";
import {
  changeDemoOrganizer,
  getDemoOrganizers,
} from "../../../../lib/services/salikha/organizers";
import {
  hasActiveSlugHold,
  publishingProblem,
  slugHoldDuration,
  slugProblem,
} from "../../../../lib/services/salikha/organizer-checkout";

type Plan = NonNullable<DemoOrganizer["plan"]>;

function findOrganizer(id: string) {
  return getDemoOrganizers().find((organizer) => organizer.id === id);
}

export function DemoOrganizerVerification({
  organizer,
}: {
  organizer: DemoOrganizer;
}) {
  const [location, setLocation] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const canSubmit =
    organizer.verification === "draft" ||
    organizer.verification === "changes-requested";

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = findOrganizer(organizer.id);
    const serviceArea = (location ?? current?.location ?? "").trim();

    if (
      !current ||
      current.suspended ||
      !["draft", "changes-requested"].includes(current.verification)
    ) {
      setNotice("Verification is unavailable for this workspace.");

      return;
    }

    if (!serviceArea) {
      setNotice("Enter a service area before submitting.");

      return;
    }

    changeDemoOrganizer(
      current.id,
      { location: serviceArea, verification: "pending", verificationNote: "" },
      current.verification === "draft"
        ? "Submitted verification for review."
        : "Resubmitted verification for review.",
    );
    setLocation(null);
    setNotice("Sent to the demo Super Admin for review.");
  }

  return (
    <>
      <PageHeader
        title="Verification"
        description="Submit your organizer profile for a simulated platform review."
      />
      <Panel as="section" title="Organizer verification">
        <div className="demo-stack">
          <div className="demo-actions">
            <strong>{organizer.name}</strong>
            <VerificationBadge status={organizer.verification} />
          </div>
          {organizer.verificationNote && (
            <p>
              <strong>Reviewer feedback</strong>
              <br />
              {organizer.verificationNote}
            </p>
          )}
          {organizer.verification === "pending" && (
            <p>
              Super Admin review is pending. You can activate a plan after
              approval.
            </p>
          )}
          {organizer.verification === "approved" && (
            <p>This workspace can start demo checkout.</p>
          )}
          {organizer.suspended && <p>This workspace is suspended.</p>}
          {canSubmit && !organizer.suspended && (
            <form className="demo-stack" onSubmit={submit}>
              <FormField
                label="Service area"
                description="Use sample information for demo verification."
              >
                {(props) => (
                  <Input
                    {...props}
                    required
                    value={location ?? organizer.location}
                    onChange={(event) => setLocation(event.target.value)}
                  />
                )}
              </FormField>
              <div className="demo-actions">
                <Button type="submit">
                  {organizer.verification === "draft"
                    ? "Submit for verification"
                    : "Resubmit verification"}
                </Button>
              </div>
            </form>
          )}
          <p className="demo-status" role="status">
            {notice}
          </p>
        </div>
      </Panel>
    </>
  );
}

export function DemoOrganizerBilling({
  organizer,
  workspaceHref,
}: {
  organizer: DemoOrganizer;
  workspaceHref: string;
}) {
  const [draftPlan, setDraftPlan] = useState<Plan | null>(null);
  const [draftSlug, setDraftSlug] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(0);

  useEffect(() => {
    const currentTime = Date.now();
    setNow(currentTime);

    if (!organizer.slugHoldUntil || organizer.slugHoldUntil <= currentTime)
      return;

    const timer = window.setTimeout(
      () => setNow(Date.now()),
      organizer.slugHoldUntil - currentTime + 1,
    );

    return () => window.clearTimeout(timer);
  }, [organizer.slugHoldUntil]);

  const held = hasActiveSlugHold(organizer, now);
  const chosenPlan =
    draftPlan ?? organizer.plan ?? organizer.requestedPlan ?? "starter";
  const candidate =
    draftSlug ?? (organizer.preferredSlug || organizer.slug || "");
  const checkoutAllowed =
    organizer.verification === "approved" && !organizer.suspended;

  function checkAddress() {
    const slug = candidate.trim();
    const problem = slugProblem(
      getDemoOrganizers(),
      organizer.id,
      slug,
      Date.now(),
    );
    setNotice(problem ?? `/o/${slug} is available.`);
  }

  async function checkout(action: "hold" | "activate" | "cancel") {
    const run = () => {
      const organizers = getDemoOrganizers();

      const current = organizers.find((item) => item.id === organizer.id);

      const currentTime = Date.now();
      setNow(currentTime);

      if (
        !current ||
        current.verification !== "approved" ||
        current.suspended
      ) {
        setNotice("An approved, active workspace is required for checkout.");

        return;
      }

      const active = hasActiveSlugHold(current, currentTime);

      if (action === "cancel") {
        if (active) {
          changeDemoOrganizer(
            current.id,
            { pendingPlan: null, slugHoldUntil: null },
            "Cancelled demo checkout.",
          );
        }

        setNotice("Demo checkout closed.");

        return;
      }

      if (action === "hold" ? active : !active || !current.pendingPlan) {
        setNotice(
          active
            ? "Finish or cancel the current checkout."
            : "The hold expired. Start checkout again.",
        );

        return;
      }

      const slug = action === "hold" ? candidate.trim() : current.preferredSlug;
      const problem = slugProblem(organizers, current.id, slug, currentTime);

      if (problem) {
        setNotice(problem);

        return;
      }

      if (action === "hold") {
        changeDemoOrganizer(
          current.id,
          {
            preferredSlug: slug,
            pendingPlan: chosenPlan,
            slugHoldUntil: currentTime + slugHoldDuration,
          },
          `Started demo checkout and held /o/${slug}.`,
        );
        setNotice(
          "Address held for 10 minutes. Activate the plan to claim it.",
        );
      } else {
        changeDemoOrganizer(
          current.id,
          {
            slug,
            plan: current.pendingPlan,
            pendingPlan: null,
            slugHoldUntil: null,
          },
          `Activated the demo plan and claimed /o/${slug}.`,
        );
        setDraftPlan(null);
        setDraftSlug(null);
        setNotice("Demo plan activated and storefront address claimed.");
      }
    };

    // Serialize competing claims across tabs on browsers with Web Locks.
    if (navigator.locks)
      await navigator.locks.request("salikha-demo-checkout", run);
    else run();
  }

  return (
    <>
      <PageHeader
        title="Billing"
        description="Choose a plan and claim a storefront address in simulated checkout."
      />
      <Panel as="section" title="Subscription">
        <div className="demo-stack">
          <div className="demo-actions">
            <Badge tone={organizer.plan ? "success" : "neutral"}>
              {demoPlans.find(({ id }) => id === organizer.plan)?.name ??
                "No active plan"}
            </Badge>
            {organizer.slug && (
              <span className="demo-muted">
                Claimed address /o/{organizer.slug}
              </span>
            )}
          </div>
          {!checkoutAllowed ? (
            <div className="demo-stack">
              <p>
                {organizer.suspended
                  ? "This workspace is suspended."
                  : "Organizer verification must be approved before checkout."}
              </p>
              <ActionLink href={`${workspaceHref}/verification`}>
                View verification
              </ActionLink>
            </div>
          ) : held ? (
            <div className="demo-stack">
              <p>
                <strong>/o/{organizer.preferredSlug}</strong> is on hold for
                your{" "}
                {demoPlans.find(({ id }) => id === organizer.pendingPlan)?.name}{" "}
                checkout.
              </p>
              <p className="demo-muted">
                Simulated checkout uses no payment details. The address is
                claimed when you activate the plan.
              </p>
              <div className="demo-actions">
                <Button onClick={() => void checkout("activate")}>
                  Simulate plan activation
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void checkout("cancel")}
                >
                  Cancel checkout
                </Button>
              </div>
            </div>
          ) : (
            <form
              className="demo-stack"
              onSubmit={(event) => {
                event.preventDefault();
                void checkout("hold");
              }}
            >
              <fieldset className="demo-stack">
                <legend>Choose a plan</legend>
                <div className="demo-grid">
                  {demoPlans.map((plan) => (
                    <label key={plan.id} className="demo-organizer-choice">
                      <Input
                        variant="plain"
                        type="radio"
                        name="plan"
                        value={plan.id}
                        checked={chosenPlan === plan.id}
                        onChange={() => setDraftPlan(plan.id)}
                      />
                      <strong>{plan.name}</strong>
                      <p className="demo-muted">{plan.description}</p>
                    </label>
                  ))}
                </div>
              </fieldset>
              <FormField
                label="Storefront address"
                description="Enter the part after /o/."
              >
                {(props) => (
                  <Input
                    {...props}
                    autoCapitalize="none"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    value={candidate}
                    onChange={(event) => {
                      setDraftSlug(event.target.value);
                      setNotice("");
                    }}
                  />
                )}
              </FormField>
              <div className="demo-actions">
                <Button variant="secondary" onClick={checkAddress}>
                  Check address
                </Button>
                <Button type="submit">Start demo checkout</Button>
              </div>
            </form>
          )}
          <p className="demo-status" role="status">
            {notice}
          </p>
        </div>
      </Panel>
    </>
  );
}

type StorefrontFields = Pick<
  DemoOrganizer,
  "tagline" | "description" | "location" | "image"
>;

export function DemoOrganizerStorefront({
  organizer,
  initialPreview = false,
  workspaceHref,
}: {
  organizer: DemoOrganizer;
  initialPreview?: boolean;
  workspaceHref: string;
}) {
  const [draft, setDraft] = useState<Partial<StorefrontFields>>({});
  const fields = { ...organizer, ...draft };
  const [showPreview, setShowPreview] = useState(initialPreview);
  const [notice, setNotice] = useState("");
  const gate = publishingProblem(organizer);
  const publicHref = organizer.slug && `/o/${organizer.slug}`;

  function save(action: "save" | "publish" | "unpublish") {
    const current = findOrganizer(organizer.id);

    if (!current || current.suspended) {
      setNotice("Storefront changes are unavailable for this workspace.");

      return;
    }

    if (action === "publish") {
      const problem = publishingProblem(current);

      if (problem) {
        setNotice(problem);

        return;
      }
    }

    const messages = {
      save: "Saved storefront profile.",
      publish: "Published the storefront.",
      unpublish: "Unpublished the storefront.",
    };

    const patch = Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [key, value.trim()]),
    );

    if (action === "publish")
      changeDemoOrganizer(
        current.id,
        { ...patch, published: true },
        messages.publish,
      );

    if (action === "unpublish")
      changeDemoOrganizer(current.id, { published: false }, messages.unpublish);

    if (action === "save")
      changeDemoOrganizer(current.id, patch, messages.save);

    if (action !== "unpublish") setDraft({});

    setNotice(messages[action]);
  }

  return (
    <>
      <PageHeader
        title="Storefront"
        description="Edit your public organizer profile, preview it, and manage publication."
      />
      <div className="demo-grid">
        <Panel as="section" title="Storefront profile">
          <form
            className="demo-stack"
            onSubmit={(event) => {
              event.preventDefault();
              save("save");
            }}
          >
            <FormField label="Tagline">
              {(props) => (
                <Input
                  {...props}
                  value={fields.tagline}
                  onChange={(event) =>
                    setDraft({ ...draft, tagline: event.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Description">
              {(props) => (
                <Textarea
                  {...props}
                  rows={4}
                  value={fields.description}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                />
              )}
            </FormField>
            <FormField label="Service area">
              {(props) => (
                <Input
                  {...props}
                  value={fields.location}
                  onChange={(event) =>
                    setDraft({ ...draft, location: event.target.value })
                  }
                />
              )}
            </FormField>
            <FormField
              label="Cover image path or URL"
              description="You can use a sample such as /images/wedding.jpg."
            >
              {(props) => (
                <Input
                  {...props}
                  value={fields.image}
                  onChange={(event) =>
                    setDraft({ ...draft, image: event.target.value })
                  }
                />
              )}
            </FormField>
            {organizer.published && (
              <p className="demo-muted">
                Saved edits appear on your published storefront.
              </p>
            )}
            <div className="demo-actions">
              <Button
                type="submit"
                variant="secondary"
                disabled={organizer.suspended || !Object.keys(draft).length}
              >
                Save profile
              </Button>
              <Button
                variant="secondary"
                onClick={() => setShowPreview(!showPreview)}
                aria-expanded={showPreview}
                aria-controls="demo-storefront-preview"
              >
                {showPreview ? "Hide preview" : "Preview storefront"}
              </Button>
            </div>
          </form>
        </Panel>
        <Panel as="section" title="Publication">
          <div className="demo-stack">
            <div className="demo-actions">
              <Badge
                tone={
                  organizer.published && !organizer.suspended
                    ? "success"
                    : "neutral"
                }
              >
                {organizer.suspended
                  ? "Suspended"
                  : organizer.published
                    ? "Published"
                    : "Unpublished"}
              </Badge>
              {publicHref && <span className="demo-muted">{publicHref}</span>}
            </div>
            {gate && (
              <div className="demo-stack">
                <p>{gate}</p>
                {!organizer.suspended &&
                  (organizer.verification !== "approved" ? (
                    <ActionLink href={`${workspaceHref}/verification`}>
                      View verification
                    </ActionLink>
                  ) : (
                    <ActionLink href={`${workspaceHref}/billing`}>
                      View billing
                    </ActionLink>
                  ))}
              </div>
            )}
            <div className="demo-actions">
              {organizer.published ? (
                <>
                  <Button
                    variant="secondary"
                    disabled={organizer.suspended}
                    onClick={() => save("unpublish")}
                  >
                    Unpublish storefront
                  </Button>
                  {!organizer.suspended && publicHref && (
                    <ActionLink href={publicHref}>Open storefront</ActionLink>
                  )}
                </>
              ) : (
                <Button
                  disabled={Boolean(gate)}
                  onClick={() => save("publish")}
                >
                  Publish storefront
                </Button>
              )}
            </div>
            <p className="demo-status" role="status">
              {notice}
            </p>
          </div>
        </Panel>
      </div>
      <div id="demo-storefront-preview" hidden={!showPreview}>
        {showPreview && (
          <Panel title="Storefront preview" className="demo-storefront-preview">
            <div className="demo-stack">
              {fields.image && <img src={fields.image} alt="" />}
              <div>
                <h3>{organizer.name}</h3>
                <p>{fields.location}</p>
              </div>
              {fields.tagline && <strong>{fields.tagline}</strong>}
              {fields.description && <p>{fields.description}</p>}
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
