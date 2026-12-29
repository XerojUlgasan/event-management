import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  Button,
  FormField,
  Input,
  InputGroup,
  Icon,
  CheckoutShell,
  CheckoutPlanPicker,
} from "@event-management/ui";
import type { OrganizerSummary } from "../../../../lib/data/auth/session";
import {
  readOrganizerWorkspaceDraft,
  saveOrganizerWorkspaceDraft,
  startOrganizerWorkspaceCheckout,
  type OrganizerWorkspaceDraft,
} from "../../../../lib/data/salikha/onboarding";
import { ApiError } from "../../../../lib/http/request";
import {
  organizerCheckoutHref,
  organizerSetupLocation,
  organizerWorkspaceHref,
  organizerWorkspacesPath,
  type OrganizerSetupLocation,
} from "../../../../lib/navigation/salikha-routes";
import { rememberWorkspaceMode } from "../../../../lib/navigation/workspace-mode";
import {
  OrganizerCheckoutSummary,
  price,
  duration,
  type CheckoutPending,
} from "./OrganizerCheckoutSummary";
import { starterPlanBenefits } from "../../../../lib/services/salikha/starter-plan";
import "../../../../styles/workspaces/organizer/checkout.css";

function suggestedSlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function Lock() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="4.5" y="10" width="15" height="11" rx="2.5" />
      <path d="M7.5 10V7a4.5 4.5 0 1 1 9 0v3M12 14v3" />
    </svg>
  );
}

const statusText = {
  open: {
    title: "Finish your payment",
    icon: "card",
    message:
      "Your details are saved. Resume your existing Xendit checkout, or check the payment if you’ve already paid.",
  },
  active: {
    title: "Your workspace is ready",
    icon: "check",
    message:
      "Payment confirmed. You can start adding packages and services. Your storefront stays private until you publish it.",
  },
  processing: {
    title: "Waiting for confirmation",
    icon: "clock",
    message:
      "We’re waiting for Xendit to confirm your payment. You can check again here or return later from Workspaces. Please don’t pay again.",
  },
} as const;

export function OrganizerCheckoutPage({
  accountId,
  organizerId,
  preferredPlan,
  returningFromPayment,
  onClose,
  onSaved,
}: OrganizerSetupLocation & {
  accountId: string;
  onClose: () => void;
  onSaved: (organizer: OrganizerSummary) => void;
}) {
  const [draft, setDraft] = useState<OrganizerWorkspaceDraft>();
  const [pending, setPending] = useState<CheckoutPending>("load");
  const [error, setError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);
  const [nameError, setNameError] = useState("");
  const [addressError, setAddressError] = useState("");
  const [name, setName] = useState("");
  const [editedSlug, setEditedSlug] = useState<string>();
  const [planCode, setPlanCode] = useState(preferredPlan);
  const nameField = useRef<HTMLInputElement>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const warning = useRef<HTMLParagraphElement>(null);
  const mounted = useRef(false);
  const slug = editedSlug ?? suggestedSlug(name);

  const plan =
    draft?.plans.find((item) => item.code === planCode) ?? draft?.plans[0];

  const status = draft?.status;
  const confirmed = status === "active";
  const payment =
    status === "open" || status === "processing" || status === "active"
      ? statusText[status]
      : null;
  const busy = pending !== null;

  async function load(checkPayment: boolean, id = organizerId) {
    setPending(checkPayment ? "check" : "load");
    setError("");

    try {
      const result = await readOrganizerWorkspaceDraft(id, checkPayment);

      if (!mounted.current) return;

      if (result.status === "active" && result.organizer) {
        rememberWorkspaceMode(accountId, "organizer");

        // Old checkouts can still need the existing business naming screen.
        if (result.needsDetails || !checkPayment) {
          window.location.replace(organizerWorkspaceHref(result.organizer.id));

          return;
        }
      }

      setDraft(result);

      if (result.organizer && !result.needsDetails) {
        setName(result.organizer.name);
        setEditedSlug(result.organizer.slug);
      }
    } catch (cause) {
      if (!mounted.current) return;

      if (checkPayment) setDraft(undefined);

      setError(
        cause instanceof ApiError && cause.status === 404
          ? "This workspace setup isn’t available for your account."
          : "We couldn’t check your setup. Try again.",
      );
    } finally {
      if (mounted.current) setPending(null);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load(Boolean(returningFromPayment));
    // Returning via the browser cache must not restore a stale payment button.
    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;

      const resume = organizerSetupLocation(
        new URLSearchParams(window.location.search),
      );

      void load(true, resume.organizerId);
    }
    function requestSignIn() {
      setSessionExpired(true);
    }
    window.addEventListener("clemora:session-check", requestSignIn);
    window.addEventListener("pageshow", restore);

    return () => {
      mounted.current = false;
      window.removeEventListener("clemora:session-check", requestSignIn);
      window.removeEventListener("pageshow", restore);
    };
  }, [accountId, organizerId, returningFromPayment]);

  useEffect(() => {
    if (pending) return;

    if (error || sessionExpired) warning.current?.focus();
    else if (addressError) addressField.current?.focus();
  }, [addressError, error, pending, sessionExpired]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!draft || busy || !plan || payment) return;

    const saveOnly =
      event.nativeEvent.submitter?.getAttribute("value") === "save";
    const businessName = name.trim();
    const invalidName = businessName ? "" : "Enter your business name.";
    const invalidSlug = !slug
      ? "Enter a storefront address."
      : slug.length > 160
        ? "Keep the address to 160 characters or fewer."
        : !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
          ? "Use lowercase letters and numbers, with single hyphens between words."
          : "";
    setNameError(invalidName);
    setAddressError(invalidName ? "" : invalidSlug);
    setError("");

    if (invalidName || invalidSlug) {
      (invalidName ? nameField : addressField).current?.focus();

      return;
    }

    setPending(saveOnly ? "save" : "pay");
    let workspace = draft.organizer;

    if (
      !workspace ||
      draft.needsDetails ||
      workspace.name !== businessName ||
      workspace.slug !== slug
    ) {
      try {
        const saved = await saveOrganizerWorkspaceDraft(businessName, slug);
        workspace = saved.organizer;
        onSaved(workspace);

        if (!mounted.current) return;

        setDraft({
          ...draft,
          organizer: workspace,
          status: "ready",
          needsDetails: false,
        });
        setName(workspace.name);
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 409)
          setAddressError(cause.message);
        else
          setError(
            cause instanceof ApiError && cause.status === 400
              ? cause.message
              : "We couldn’t save your business details. Try again.",
          );

        setPending(null);

        return;
      }
    }

    if (saveOnly) {
      onClose();

      return;
    }

    try {
      const checkout = await startOrganizerWorkspaceCheckout(
        workspace.id,
        plan.code,
      );

      if (!mounted.current) return;

      // Back from Xendit must still find the workspace after it leaves drafts.
      window.history.replaceState(
        window.history.state,
        "",
        organizerCheckoutHref({
          organizerId: workspace.id,
          preferredPlan: plan.code,
          returningFromPayment: true,
        }),
      );
      window.location.assign(checkout.checkoutUrl);
    } catch (cause) {
      if (!mounted.current) return;

      if (cause instanceof ApiError && cause.status === 409) {
        await load(true, workspace.id);

        return;
      }

      setError("We couldn’t open Xendit. Your details are saved. Try again.");
      setPending(null);
    }
  }

  function backToWorkspaces() {
    // Activation changes memberships, so reload the picker from the server.
    if (confirmed) window.location.replace(organizerWorkspacesPath);
    else onClose();
  }

  const warningText = error && (
    <p className="failure" tabIndex={-1} ref={warning} role="alert">
      {error}
    </p>
  );

  const retry = (
    <Button
      variant="link"
      pending={busy}
      onClick={() => void load(true, draft?.organizer?.id)}
    >
      Try again
    </Button>
  );

  const summary = draft && (plan || payment) && (
    <OrganizerCheckoutSummary
      name={name.trim()}
      address={slug}
      status={draft.status}
      checkout={draft.checkout}
      plan={plan}
      pending={pending}
      warning={warningText}
      backToWorkspaces={backToWorkspaces}
      checkPayment={() => void load(true, draft.organizer?.id)}
    />
  );

  return (
    <CheckoutShell
      className="organizer-checkout"
      compact={!!payment}
      brand={
        <a className="brand-type" href="/" translate="no">
          <Icon name="spark" size={24} />
          SALIKHA
        </a>
      }
      navigation={
        <Button
          variant="link"
          className="back"
          aria-label="Back to workspaces"
          disabled={pending === "save" || pending === "pay"}
          onClick={backToWorkspaces}
        >
          <Icon name="arrow" size={17} />
          <span>
            <span className="wide">Back to </span>workspaces
          </span>
        </Button>
      }
      title={payment?.title ?? "Set up your workspace"}
      summary={!sessionExpired && summary}
    >
      {sessionExpired ? (
        <div className="unavailable">
          <p className="failure" ref={warning} tabIndex={-1} role="alert">
            Your session expired. Sign in to continue setup.
          </p>
          <Button onClick={() => window.location.reload()}>
            Sign in again
          </Button>
        </div>
      ) : !draft ? (
        busy ? (
          <p role="status">
            {returningFromPayment
              ? "Checking payment…"
              : "Loading workspace setup…"}
          </p>
        ) : (
          <div className="unavailable">
            {warningText}
            {retry}
          </div>
        )
      ) : payment ? (
        <div role="status" className="checkpoint">
          <span className="symbol">
            <Icon name={payment.icon} size={23} />
          </span>
          <p>{payment.message}</p>
        </div>
      ) : (
        <form className="business" id="business" noValidate onSubmit={submit}>
          <CheckoutPlanPicker
            plans={draft.plans.map((item) => ({
              code: item.code,
              name: item.name,
              price: (
                <>
                  <b>{price(item)}</b> /{" "}
                  {item.termMonths === 1 ? "month" : duration(item.termMonths)}
                </>
              ),
              benefits: item.code === "starter" ? starterPlanBenefits : [],
            }))}
            value={plan?.code}
            onChange={setPlanCode}
            disabled={busy}
            empty={
              <div className="unavailable">
                {warningText || (
                  <p role="status">No plans are available right now.</p>
                )}
                {retry}
              </div>
            }
          />
          <fieldset className="fields" disabled={busy}>
            <legend>Business details</legend>
            <FormField
              htmlFor="business-name"
              label="Business name"
              error={nameError}
            >
              {(field) => (
                <Input
                  {...field}
                  ref={nameField}
                  name="businessName"
                  autoComplete="organization"
                  required
                  maxLength={160}
                  placeholder="e.g. Luna Events…"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setNameError("");
                    setError("");

                    if (editedSlug === undefined) setAddressError("");
                  }}
                />
              )}
            </FormField>
            <FormField
              htmlFor="address"
              label="Storefront address"
              error={addressError}
              description={
                addressError
                  ? undefined
                  : "Use lowercase letters, numbers, and hyphens."
              }
            >
              {(field) => (
                <InputGroup
                  leading={
                    <span className="prefix" aria-hidden="true">
                      <Icon name="globe" size={17} />
                      /o/
                    </span>
                  }
                >
                  <Input
                    {...field}
                    ref={addressField}
                    name="slug"
                    variant="plain"
                    required
                    maxLength={160}
                    pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                    autoCapitalize="none"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="luna-events…"
                    value={slug}
                    onChange={(event) => {
                      setEditedSlug(event.target.value);
                      setAddressError("");
                      setError("");
                    }}
                  />
                </InputGroup>
              )}
            </FormField>
          </fieldset>
          <p className="privacy">
            <Lock />
            Your storefront stays private until you publish it.
          </p>
        </form>
      )}
    </CheckoutShell>
  );
}
