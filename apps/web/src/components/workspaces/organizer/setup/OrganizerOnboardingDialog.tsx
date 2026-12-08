import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  ActionLink,
  Button,
  FormField,
  Input,
  InputGroup,
  Dialog,
  Select,
  Toast,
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
  organizerWorkspaceHref,
  type OrganizerSetupLocation,
} from "../../../../lib/navigation/salikha-routes";
import { rememberWorkspaceMode } from "../../../../lib/navigation/workspace-mode";
import { centavosToPesos } from "@event-management/contracts/money";

function suggestedSlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function OrganizerOnboardingDialog({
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
  const [pending, setPending] = useState(true);
  const [refresh, setRefresh] = useState({ checkPayment: false });
  const [error, setError] = useState("");
  const [addressError, setAddressError] = useState("");
  const addressInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [editedSlug, setEditedSlug] = useState<string>();
  const [planCode, setPlanCode] = useState(preferredPlan);

  useEffect(() => {
    let current = true;

    readOrganizerWorkspaceDraft(
      organizerId,
      returningFromPayment || refresh.checkPayment,
    )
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
  }, [accountId, organizerId, refresh, returningFromPayment]);

  function checkPayment() {
    setError("");
    setPending(true);
    setRefresh({ checkPayment: true });
  }

  const slug = editedSlug ?? suggestedSlug(name);

  async function saveDetails(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (pending) return;

    setError("");
    setAddressError("");
    setPending(true);

    try {
      const result = await saveOrganizerWorkspaceDraft(name.trim(), slug);
      onSaved(result.organizer);
      setRefresh({ checkPayment: false });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setAddressError(cause.message);
        addressInput.current?.focus();
        setPending(false);

        return;
      }

      setError(
        cause instanceof ApiError && cause.status === 400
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
    <Dialog
      className="organizer-setup-dialog"
      onClose={onClose}
      title={
        draft?.needsDetails
          ? "Business details"
          : workspace
            ? "Plan and payment"
            : "Set up your workspace"
      }
      intro={
        draft?.needsDetails
          ? "Reserve the address for your future storefront."
          : workspace
            ? "Your storefront stays private until you publish it."
            : undefined
      }
    >
      <div className="organizer-setup-body">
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
          <form className="organizer-setup-body" onSubmit={saveDetails}>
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

                    if (editedSlug === undefined) setAddressError("");
                  }}
                />
              )}
            </FormField>
            <FormField
              label="Storefront address"
              description="Use lowercase letters, numbers, and hyphens."
              error={addressError}
            >
              {(field) => (
                <InputGroup leading={<span aria-hidden="true">/o/</span>}>
                  <Input
                    {...field}
                    ref={addressInput}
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
                      setAddressError("");
                      setError("");
                    }}
                  />
                </InputGroup>
              )}
            </FormField>
            <Button type="submit" pending={pending}>
              {pending ? "Saving…" : "Save and Continue"}
            </Button>
          </form>
        )}
        {draft && workspace && !draft.needsDetails && (
          <>
            <div className="organizer-setup-business">
              <strong>{workspace.name}</strong>
              <span>/o/{workspace.slug}</span>
            </div>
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
                ) : null}
                <dl className="organizer-setup-plan">
                  <dt>{plan.name}</dt>
                  <dd>
                    {new Intl.NumberFormat("en-PH", {
                      style: "currency",
                      currency: plan.currency,
                    }).format(centavosToPesos(plan.amountMinor))}{" "}
                    for {plan.termMonths}{" "}
                    {plan.termMonths === 1 ? "month" : "months"}
                  </dd>
                </dl>
                <Button onClick={() => void openCheckout()} pending={pending}>
                  {pending ? "Opening Payment…" : "Continue to Xendit"}
                </Button>
              </>
            )}
            {draft.status === "ready" && !plan && (
              <p role="status">No plans are available right now.</p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
