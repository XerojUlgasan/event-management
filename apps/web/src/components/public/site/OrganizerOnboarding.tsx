import { useEffect, useState, type SubmitEvent } from "react";
import {
  ActionLink,
  Button,
  FormField,
  Input,
  InputGroup,
  NotificationProvider,
  Select,
  Toast,
} from "@event-management/ui";
import { AuthProvider, useAuth } from "../../../lib/auth/AuthProvider";
import {
  readOrganizerWorkspaceDraft,
  saveOrganizerWorkspaceDraft,
  startOrganizerWorkspaceCheckout,
  type OrganizerWorkspaceDraft,
} from "../../../lib/data/salikha/onboarding";
import { ApiError } from "../../../lib/http/request";
import {
  organizerStartPath,
  organizerWorkspaceHref,
  organizerWorkspacesPath,
  platformPath,
} from "../../../lib/navigation/salikha-routes";
import { rememberWorkspaceMode } from "../../../lib/navigation/workspace-mode";
import { centavosToPesos } from "@event-management/contracts/money";

type SetupLocation = {
  organizerId?: string;
  preferredPlan?: string;
  returningFromPayment: boolean;
};

function setupHref({
  organizerId,
  preferredPlan,
  returningFromPayment,
}: SetupLocation) {
  const params = new URLSearchParams();

  if (organizerId) params.set("organizerId", organizerId);

  if (preferredPlan) params.set("plan", preferredPlan);

  if (returningFromPayment) params.set("return", "payment");

  return `${organizerStartPath}${params.size ? `?${params}` : ""}`;
}

function suggestedSlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function OrganizerOnboarding(props: SetupLocation) {
  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <OrganizerOnboardingAccount {...props} />
      </AuthProvider>
    </NotificationProvider>
  );
}

function OrganizerOnboardingAccount(props: SetupLocation) {
  const { profile, sessionCheck, refreshSession } = useAuth();

  if (sessionCheck === "checking")
    return <p role="status">Checking your account…</p>;

  if (sessionCheck === "unavailable")
    return (
      <div className="salikha-form">
        <Toast tone="danger" placement="inline">
          We couldn’t check your account.
        </Toast>
        <Button onClick={() => void refreshSession(true).catch(() => {})}>
          Try Again
        </Button>
      </div>
    );

  if (!profile) {
    const params = new URLSearchParams({ next: setupHref(props) });

    return (
      <ActionLink href={`/login?${params}`} variant="solid">
        Sign In to Set Up Your Business
      </ActionLink>
    );
  }

  if (profile.role === "super_admin")
    return <ActionLink href={platformPath}>Open Platform Workspace</ActionLink>;

  return (
    <OrganizerOnboardingContent
      key={profile.id}
      {...props}
      accountId={profile.id}
    />
  );
}

function OrganizerOnboardingContent({
  accountId,
  organizerId,
  preferredPlan,
  returningFromPayment,
}: SetupLocation & { accountId: string }) {
  const [draft, setDraft] = useState<OrganizerWorkspaceDraft>();
  const [pending, setPending] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [editedSlug, setEditedSlug] = useState<string>();
  const [planCode, setPlanCode] = useState(preferredPlan);

  useEffect(() => {
    let current = true;

    readOrganizerWorkspaceDraft(organizerId, returningFromPayment || reload > 0)
      .then((result) => {
        if (!current) return;

        if (result.status === "active" && result.organizer) {
          rememberWorkspaceMode(accountId, "organizer");
          window.location.replace(organizerWorkspaceHref(result.organizer.id));

          return;
        }

        setDraft(result);
        setPending(false);
      })
      .catch((cause: unknown) => {
        if (!current) return;

        setError(
          cause instanceof ApiError && cause.status === 404
            ? "This workspace setup isn’t available for your account."
            : "We couldn’t check your setup. Try again.",
        );
        setPending(false);
      });

    return () => {
      current = false;
    };
  }, [accountId, organizerId, reload, returningFromPayment]);

  function checkPayment() {
    setError("");
    setPending(true);
    setReload((count) => count + 1);
  }

  const slug = editedSlug ?? suggestedSlug(name);

  async function saveDetails(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");
    setPending(true);

    try {
      const result = await saveOrganizerWorkspaceDraft(name.trim(), slug);

      window.location.replace(
        setupHref({
          organizerId: result.organizer.id,
          preferredPlan,
          returningFromPayment,
        }),
      );
    } catch (cause) {
      setError(
        cause instanceof ApiError && [400, 409].includes(cause.status)
          ? cause.message
          : "We couldn’t save your business details. Try again.",
      );
      setPending(false);
    }
  }

  const plan =
    draft?.plans.find(({ code }) => code === planCode) ?? draft?.plans[0];

  const workspace = draft?.organizer;

  async function openCheckout() {
    if (pending || !plan || !workspace) return;

    setError("");
    setPending(true);

    try {
      const checkout = await startOrganizerWorkspaceCheckout(
        workspace.id,
        plan.code,
      );

      window.location.assign(checkout.checkoutUrl);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        checkPayment();

        return;
      }

      setError("We couldn’t open payment. Try again.");
      setPending(false);
    }
  }

  return (
    <div className="salikha-form [overflow-wrap:anywhere]">
      {error && (
        <Toast tone="danger" placement="inline">
          {error}
        </Toast>
      )}
      {!draft &&
        (pending ? (
          <p role="status">
            {returningFromPayment
              ? "Checking payment…"
              : "Loading workspace setup…"}
          </p>
        ) : (
          <Button onClick={checkPayment}>Try Again</Button>
        ))}
      {draft?.needsDetails && (
        <form className="salikha-form" onSubmit={saveDetails}>
          <FormField label="Business name">
            {(field) => (
              <Input
                {...field}
                name="businessName"
                autoComplete="organization"
                required
                maxLength={160}
                placeholder="e.g. Luna Events…"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError("");
                }}
              />
            )}
          </FormField>
          <FormField
            label="Storefront address"
            description="Use lowercase letters, numbers, and hyphens. The address is reserved when you save."
          >
            {(field) => (
              <InputGroup leading={<span aria-hidden="true">/o/</span>}>
                <Input
                  {...field}
                  name="slug"
                  variant="plain"
                  required
                  maxLength={160}
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  value={slug}
                  onChange={(event) => {
                    setEditedSlug(event.target.value);
                    setError("");
                  }}
                />
              </InputGroup>
            )}
          </FormField>
          <Button type="submit" className="salikha-primary" pending={pending}>
            {pending ? "Saving…" : "Save and Continue"}
          </Button>
        </form>
      )}
      {draft && workspace && !draft.needsDetails && (
        <>
          <h2>{workspace.name}</h2>
          <p className="salikha-note">/o/{workspace.slug}</p>
          {(draft.status === "open" || draft.status === "processing") && (
            <>
              <p role="status">
                {draft.status === "processing"
                  ? "Waiting for payment confirmation."
                  : "You have an open Xendit checkout."}
              </p>
              {draft.status === "open" && draft.checkout && (
                <ActionLink href={draft.checkout.checkoutUrl} variant="solid">
                  Resume Payment
                </ActionLink>
              )}
              <Button
                variant="secondary"
                onClick={checkPayment}
                pending={pending}
              >
                {pending ? "Checking Payment…" : "Check Payment"}
              </Button>
            </>
          )}
          {draft.status === "ready" && plan && (
            <>
              {draft.plans.length > 1 ? (
                <FormField label="Plan">
                  {(field) => (
                    <Select
                      {...field}
                      name="plan"
                      value={plan.code}
                      disabled={pending}
                      onChange={(event) => setPlanCode(event.target.value)}
                    >
                      {draft.plans.map(({ code, name }) => (
                        <option key={code} value={code}>
                          {name}
                        </option>
                      ))}
                    </Select>
                  )}
                </FormField>
              ) : (
                <h3>{plan.name}</h3>
              )}
              <p>
                {new Intl.NumberFormat("en-PH", {
                  style: "currency",
                  currency: plan.currency,
                }).format(centavosToPesos(plan.amountMinor))}{" "}
                for {plan.termMonths}{" "}
                {plan.termMonths === 1 ? "month" : "months"}
              </p>
              <Button
                className="salikha-primary"
                onClick={() => void openCheckout()}
                pending={pending}
              >
                {pending ? "Opening Payment…" : "Continue to Xendit"}
              </Button>
            </>
          )}
          {draft.status === "ready" && !plan && (
            <p role="status">No plans are available right now.</p>
          )}
        </>
      )}
      <ActionLink href={organizerWorkspacesPath}>Back to Workspaces</ActionLink>
    </div>
  );
}
