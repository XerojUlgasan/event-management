import "../../styles/booking-requests/storefront-inquiry.css";
import { useEffect, useId, useRef, useState, type SubmitEvent } from "react";
import {
  ActionLink,
  Badge,
  Button,
  Dialog,
  Icon,
  Toast,
  useNotifications,
} from "@event-management/ui";
import {
  sendStorefrontInquiry,
  type PublicOrganizer,
  type StorefrontInquiryReceipt,
  type StorefrontListing,
} from "../../lib/data/salikha/storefront";
import { useAuth } from "../../lib/auth/AuthProvider";
import {
  customerBookingRequestPath,
  customerConversationPath,
} from "../../lib/navigation/workspace-navigation";
import { ApiError } from "../../lib/http/request";
import {
  clearStorefrontInquiryDraft,
  inquiryFieldErrors,
  inquiryPayload,
  inquirySelectionErrors,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  selectInquiryListing,
  storefrontHref,
  type InquiryDraft,
  type InquiryFields,
  type InquiryValidationErrors,
  type StorefrontInquiryContext,
  type StorefrontIntent,
} from "../../lib/services/salikha/storefront-intent";
import { canUseCustomerWorkspace } from "../app/routes";
import { formatEnPhDate } from "../../lib/utils/formatting/dates";
import { AuthDialog } from "../auth/AuthDialog";
import { StorefrontInquiryFields } from "./StorefrontInquiryFields";
import {
  InquirySelectionSummary,
  StorefrontInquirySelections,
} from "./StorefrontInquirySelections";

type Stage = "selections" | "details" | "review" | "receipt";

type EditableStage = "selections" | "details";

const stageTitles: Record<Stage, string> = {
  selections: "Event inquiry",
  details: "Tell us about your event",
  review: "Review your inquiry",
  receipt: "Inquiry sent",
};

const stageSteps = { selections: 1, details: 2, review: 3 };

const bookLabels = {
  packages: "Book a package",
  services: "Book a service",
  venues: "Book a venue",
  showcases: "Plan a custom event",
};

function newFields(): InquiryFields {
  return {
    eventType: "",
    contactName: "",
    phoneNumber: "",
    dates: [""],
    dateFlexible: false,
    datePreference: "",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "Asia/Manila",
    venueMode: "",
    venueDetails: "",
    guestCount: "",
    budget: "",
    details: "",
  };
}

function rejectionMessage(cause: ApiError, { selections }: InquiryDraft) {
  if (cause.code === "storefront_closed")
    return "This organizer is unavailable for new inquiries. Your details are saved.";

  const name = [
    selections.package,
    selections.venue,
    ...selections.services,
  ].find((selection) => selection && selection.id === cause.resourceId)?.name;

  return name
    ? `${name} is no longer available. Remove or replace it to continue.`
    : cause.message;
}

export function StorefrontInquiry({
  organizer,
  listing,
  items = [],
  resume = false,
  autoOpen = false,
  unavailableIntent,
  conversation,
}: {
  organizer?: Pick<PublicOrganizer, "id" | "slug" | "name">;
  listing?: StorefrontListing;
  items?: readonly StorefrontListing[];
  resume?: boolean;
  autoOpen?: boolean;
  unavailableIntent?: StorefrontIntent;
  conversation?: {
    id: string;
    onClose: () => void;
    onSubmitted: (conversationId: string) => void;
  };
}) {
  const { status, profile, sessionCheck, refreshSession, signOut } = useAuth();
  const { notifyError } = useNotifications();
  const current: StorefrontInquiryContext | undefined = organizer && {
    organizerSlug: organizer.slug,
    organizerName: organizer.name,
    organizerId: organizer.id,
    conversationId: conversation?.id,
    listing:
      unavailableIntent?.listing ??
      (listing
        ? { collection: listing.collection, slug: listing.slug }
        : undefined),
  };
  const intent = unavailableIntent ?? current;
  const [inquiry, setInquiry] = useState<{
    context: StorefrontInquiryContext;
    draft: InquiryDraft;
  } | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [receipt, setReceipt] = useState<StorefrontInquiryReceipt | null>(null);
  const [error, setError] = useState("");
  const [validationErrors, setValidationErrors] =
    useState<InquiryValidationErrors>({});
  const [pending, setPending] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const busy = useRef(false);
  const stageTitle = useRef<HTMLSpanElement>(null);
  const stageBody = useRef<HTMLDivElement>(null);
  const focusInvalid = useRef(false);
  const detailsFormId = useId();
  const context = inquiry?.context;
  const draft = inquiry?.draft;
  const customerAccount = profile ? canUseCustomerWorkspace(profile) : false;
  const accountMismatch = Boolean(
    draft?.attempt && draft.attempt.customerId !== profile?.id,
  );

  function openInquiry(restore = false) {
    const saved = intent && readStorefrontInquiryDraft(intent, current);
    const nextContext = current ?? saved?.context;

    if (!nextContext || (unavailableIntent && !saved)) return;

    let next: InquiryDraft = saved?.draft ?? {
      fields: newFields(),
      selections: { services: [] },
      editing: "selections",
    };

    if (
      listing &&
      listing.collection !== "showcases" &&
      !restore &&
      !next.attempt
    ) {
      const selections = selectInquiryListing(next.selections, listing);

      next = { ...next, selections, editing: "selections" };
    }

    setInquiry({ context: nextContext, draft: next });
    setHasSaved(saveStorefrontInquiryDraft(nextContext, next));
    setError(next.rejection ?? "");
    setValidationErrors({});
    setStage(next.editing ?? "review");
  }

  useEffect(() => {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    setHasSaved(Boolean(saved));

    if (resume && saved) openInquiry(true);
    else if (autoOpen && current) openInquiry();
  }, [resume, autoOpen]);

  useEffect(() => {
    if (stageBody.current) stageBody.current.scrollTop = 0;

    if (stage) stageTitle.current?.focus({ preventScroll: true });
  }, [stage]);

  useEffect(() => {
    if (!focusInvalid.current) return;

    focusInvalid.current = false;
    const invalidControl = stageBody.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );

    (invalidControl ?? stageTitle.current)?.focus();
  }, [validationErrors]);

  function errorsForStep(step: EditableStage, draft: InquiryDraft) {
    const errors =
      step === "selections"
        ? inquirySelectionErrors(draft.selections)
        : inquiryFieldErrors(draft.fields, draft.selections);

    if (stage !== step || !stageBody.current) return errors;

    // Browsers can expose incomplete dates and numbers as an empty value.
    const controls = stageBody.current.querySelectorAll<HTMLInputElement>(
      'input[type="date"], input[type="number"]',
    );

    for (const control of controls) {
      if (control.validity.badInput)
        errors[control.name] =
          control.type === "date"
            ? "Choose a valid date."
            : "Enter a whole number.";
    }

    return errors;
  }

  function save(next: InquiryDraft) {
    if (!context) return false;

    setInquiry({ context, draft: next });
    const saved = saveStorefrontInquiryDraft(context, next);

    if (saved) setHasSaved(true);

    return saved;
  }

  function change(next: InquiryDraft, step: EditableStage) {
    save(next);

    if (Object.keys(validationErrors).length)
      setValidationErrors(errorsForStep(step, next));
  }

  function edit(nextStage: EditableStage) {
    if (!draft) return;

    save({ ...draft, attempt: undefined, editing: nextStage });
    setError(draft.rejection ?? "");
    setValidationErrors({});
    setStage(nextStage);
  }

  function validateStep(step: EditableStage, draft: InquiryDraft) {
    const errors = errorsForStep(step, draft);

    if (!Object.keys(errors).length) return true;

    if (step !== stage) edit(step);

    focusInvalid.current = true;
    setValidationErrors(errors);

    return false;
  }

  function review(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !draft ||
      !validateStep("details", draft) ||
      !validateStep("selections", draft)
    )
      return;

    setError("");
    setValidationErrors({});
    save({
      ...draft,
      attempt: undefined,
      editing: undefined,
      rejection: undefined,
    });
    setStage("review");
  }

  async function continueToSignIn(switchAccount = false) {
    if (!draft || busy.current) return;

    if (switchAccount) {
      busy.current = true;
      setPending(true);

      try {
        await signOut();
      } catch {
        return;
      } finally {
        setPending(false);
        busy.current = false;
      }
    }

    setSignInOpen(true);
  }

  async function send() {
    if (
      !draft ||
      !context ||
      !profile ||
      !customerAccount ||
      accountMismatch ||
      busy.current
    )
      return;

    if (
      !draft.attempt &&
      (!validateStep("selections", draft) || !validateStep("details", draft))
    )
      return;

    busy.current = true;
    setPending(true);
    setError("");

    const attempt = draft.attempt ?? {
      submissionKey: window.crypto.randomUUID(),
      customerId: profile.id,
    };

    try {
      const currentProfile = await refreshSession(true);

      if (
        !currentProfile ||
        currentProfile.id !== profile.id ||
        !canUseCustomerWorkspace(currentProfile)
      ) {
        setError(
          "Your session changed. Review your inquiry again before sending.",
        );

        return;
      }

      if (!saveStorefrontInquiryDraft(context, { ...draft, attempt })) {
        setError(
          "This tab couldn’t save your inquiry for retry. Check that browser storage is available.",
        );

        return;
      }

      setInquiry({ context, draft: { ...draft, attempt } });

      const result = await sendStorefrontInquiry(context.organizerId, {
        ...inquiryPayload(draft, attempt),
        ...(context.conversationId
          ? { conversationId: context.conversationId }
          : {}),
      });
      setReceipt(result);
      clearStorefrontInquiryDraft(context);
      setHasSaved(false);
      setStage("receipt");
      conversation?.onSubmitted(result.conversationId);
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        (cause.code === "listing_unavailable" ||
          cause.code === "storefront_closed")
      ) {
        const rejection = rejectionMessage(cause, draft);
        save({ ...draft, attempt: undefined, rejection });
        setError(rejection);

        return;
      }

      if (
        cause instanceof ApiError &&
        ([400, 422].includes(cause.status) ||
          ([401, 403].includes(cause.status) && !draft.attempt))
      ) {
        save({ ...draft, attempt: undefined });
      }

      setError(
        notifyError(
          cause,
          "We couldn’t send your inquiry. Try again from this review.",
        ),
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  if ((!current || unavailableIntent) && !hasSaved && !stage) return null;

  return (
    <>
      {!conversation && (current || hasSaved) && (
        <Button
          className="salikha-primary"
          icon="message"
          onClick={() => openInquiry()}
        >
          {!current || unavailableIntent
            ? "Open saved inquiry"
            : listing
              ? bookLabels[listing.collection]
              : "Plan a custom event"}
        </Button>
      )}
      {stage && context && draft && (
        <Dialog
          className={
            conversation
              ? "salikha-inquiry salikha-inquiry--messages"
              : "salikha-inquiry"
          }
          initialFocus={stageTitle}
          onClose={() => {
            if (busy.current) return;

            setStage(null);
            setReceipt(null);
            setError("");
            setValidationErrors({});
            conversation?.onClose();
          }}
          eyebrow={conversation ? "Booking request" : undefined}
          title={
            <span ref={stageTitle} tabIndex={-1}>
              {stageTitles[stage]}
            </span>
          }
          intro={
            <>
              To <strong>{context.organizerName}</strong>
            </>
          }
          actions={
            <>
              {error && (
                <Toast
                  className="salikha-inquiry-error"
                  tone="danger"
                  placement="inline"
                >
                  {error}
                </Toast>
              )}
              {stage !== "receipt" && (
                <span className="salikha-inquiry-progress">
                  Step {stageSteps[stage]} of 3
                </span>
              )}
              <div className="salikha-inquiry-actions">
                {stage === "selections" && (
                  <Button
                    className="salikha-primary"
                    onClick={() => {
                      if (validateStep("selections", draft)) edit("details");
                    }}
                  >
                    Continue to event details
                    <Icon name="arrow" size={16} />
                  </Button>
                )}
                {stage === "details" && (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() => edit("selections")}
                    >
                      Edit selections
                    </Button>
                    <Button
                      className="salikha-primary"
                      type="submit"
                      form={detailsFormId}
                    >
                      Review inquiry
                    </Button>
                  </>
                )}
                {stage === "review" && (
                  <>
                    {!draft.attempt &&
                      (current ? (
                        <>
                          <Button
                            variant="secondary"
                            disabled={pending}
                            onClick={() => edit("selections")}
                          >
                            Edit selections
                          </Button>
                          <Button
                            variant="secondary"
                            disabled={pending}
                            onClick={() => edit("details")}
                          >
                            Edit details
                          </Button>
                        </>
                      ) : (
                        <ActionLink
                          href={storefrontHref(context.organizerSlug)}
                        >
                          Return to storefront
                        </ActionLink>
                      ))}
                    {status === "loading" || sessionCheck === "checking" ? (
                      <p role="status">Checking your session…</p>
                    ) : sessionCheck === "unavailable" ? (
                      <Button
                        onClick={() =>
                          void refreshSession(true).catch(() => {})
                        }
                      >
                        Retry session check
                      </Button>
                    ) : customerAccount && !accountMismatch ? (
                      <Button
                        className="salikha-primary"
                        pending={pending}
                        disabled={
                          Boolean(draft.rejection) ||
                          (!current && !draft.attempt)
                        }
                        onClick={() => void send()}
                      >
                        Send inquiry
                      </Button>
                    ) : (
                      <Button
                        className="salikha-primary"
                        pending={pending}
                        onClick={() =>
                          void continueToSignIn(status === "signed-in")
                        }
                      >
                        {status === "signed-in"
                          ? "Sign in with another account"
                          : "Sign in to continue"}
                      </Button>
                    )}
                  </>
                )}
                {stage === "receipt" && receipt && (
                  <>
                    {conversation ? (
                      <Button onClick={conversation.onClose}>
                        Back to conversation
                      </Button>
                    ) : (
                      <ActionLink
                        variant="solid"
                        href={customerConversationPath(receipt.conversationId)}
                      >
                        Open conversation
                      </ActionLink>
                    )}
                    <ActionLink
                      href={customerBookingRequestPath(receipt.inquiryId)}
                    >
                      View in My Events
                    </ActionLink>
                  </>
                )}
              </div>
            </>
          }
        >
          <div className="salikha-inquiry-body" ref={stageBody}>
            {stage === "selections" && (
              <StorefrontInquirySelections
                items={items}
                selections={draft.selections}
                errors={validationErrors}
                initialCollection={listing?.collection}
                catalogCards={Boolean(conversation)}
                onChange={(selections) =>
                  change({ ...draft, selections }, "selections")
                }
              />
            )}
            {stage === "details" && (
              <form
                id={detailsFormId}
                className="salikha-inquiry-form"
                noValidate
                onSubmit={review}
              >
                <InquirySelectionSummary selections={draft.selections} />
                <StorefrontInquiryFields
                  fields={draft.fields}
                  errors={validationErrors}
                  catalogVenue={draft.selections.venue?.name}
                  onChange={(fields) => change({ ...draft, fields }, "details")}
                />
              </form>
            )}
            {stage === "review" && (
              <>
                <InquirySelectionSummary selections={draft.selections} />
                <InquiryFieldReview draft={draft} />
                <p className="salikha-note">
                  The organizer will review your plans and discuss availability
                  with you.
                </p>
                {draft.attempt && !error && (
                  <p className="salikha-note">
                    Send again to check whether your earlier attempt went
                    through.
                  </p>
                )}
                {status === "signed-in" && !customerAccount && (
                  <p role="status">
                    Use a customer account to send this inquiry.
                  </p>
                )}
                {status === "signed-in" &&
                  customerAccount &&
                  accountMismatch && (
                    <p role="status">
                      Return to the customer account that first sent this
                      inquiry to retry.
                    </p>
                  )}
              </>
            )}
            {stage === "receipt" && receipt && (
              <>
                <div className="salikha-inquiry-reference">
                  <Badge tone="info">Under review</Badge>
                  <span>Reference {receipt.reference}</span>
                </div>
                <InquirySelectionSummary selections={draft.selections} />
                <p>
                  {context.organizerName} received your inquiry. Follow its
                  progress in My Events or message the organizer about your
                  plans.
                </p>
              </>
            )}
          </div>
        </Dialog>
      )}
      {signInOpen && (
        <AuthDialog
          title="Continue your inquiry"
          intro="Sign in with a customer account to send your inquiry."
          onClose={() => setSignInOpen(false)}
          onAuthenticated={() => {
            setSignInOpen(false);
            requestAnimationFrame(() => stageTitle.current?.focus());
          }}
        />
      )}
    </>
  );
}

function InquiryFieldReview({
  draft: { fields, selections },
}: {
  draft: InquiryDraft;
}) {
  const dates = fields.dateFlexible
    ? ["Flexible date", fields.datePreference].filter(Boolean).join(" · ")
    : fields.dates
        .filter(Boolean)
        .sort()
        .map((date) => formatEnPhDate(new Date(`${date}T00:00:00Z`), "UTC"))
        .join(", ");

  const venue =
    selections.venue?.name ??
    (fields.venueMode === "outside"
      ? "I have a venue"
      : fields.venueMode === "need_venue"
        ? "I still need a venue"
        : "");
  const rows = [
    ["Event type", fields.eventType],
    ["Preferred dates", dates || "Date not provided"],
    ["Contact name", fields.contactName],
    ["Phone number", fields.phoneNumber],
    ["Venue plans", venue],
    [
      "Venue details",
      !selections.venue && fields.venueMode ? fields.venueDetails : "",
    ],
    ["Guests", fields.guestCount],
    ["Budget", fields.budget],
    ["Event details", fields.details],
  ];

  return (
    <dl className="salikha-inquiry-field-review">
      {rows
        .filter(([, value]) => value.trim())
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.trim()}</dd>
          </div>
        ))}
    </dl>
  );
}
