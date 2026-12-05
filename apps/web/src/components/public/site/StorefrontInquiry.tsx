import "../../../styles/public/storefront-inquiry.css";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  ActionLink,
  Badge,
  Button,
  Dialog,
  Toast,
  useNotifications,
} from "@event-management/ui";
import {
  sendStorefrontInquiry,
  type PublicOrganizer,
  type StorefrontInquiryReceipt,
  type StorefrontListing,
} from "../../../lib/data/salikha/storefront";
import { useAuth } from "../../../lib/auth/AuthProvider";
import {
  customerBookingRequestPath,
  customerConversationPath,
} from "../../../lib/navigation/workspace-navigation";
import { ApiError } from "../../../lib/http/request";
import {
  clearStorefrontInquiryDraft,
  inquiryFieldError,
  inquiryPayload,
  inquirySelectionError,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  selectInquiryListing,
  storefrontHref,
  type InquiryDraft,
  type InquiryFields,
  type StorefrontInquiryContext,
  type StorefrontIntent,
} from "../../../lib/services/salikha/storefront-intent";
import { canUseCustomerWorkspace } from "../../app/routes";
import { formatEnPhDate } from "../../../lib/utils/formatting/dates";
import { AuthDialog } from "../../auth/AuthDialog";
import { StorefrontInquiryFields } from "./StorefrontInquiryFields";
import {
  InquirySelectionSummary,
  StorefrontInquirySelections,
} from "./StorefrontInquirySelections";

type Stage = "selections" | "details" | "review" | "receipt";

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
}: {
  organizer?: Pick<PublicOrganizer, "id" | "slug" | "name">;
  listing?: StorefrontListing;
  items?: readonly StorefrontListing[];
  resume?: boolean;
  autoOpen?: boolean;
  unavailableIntent?: StorefrontIntent;
}) {
  const { status, profile, sessionCheck, refreshSession, signOut } = useAuth();
  const { notifyError } = useNotifications();
  const current: StorefrontInquiryContext | undefined = organizer && {
    organizerSlug: organizer.slug,
    organizerName: organizer.name,
    organizerId: organizer.id,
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
  const [pending, setPending] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const busy = useRef(false);
  const stageSummary = useRef<HTMLElement | null>(null);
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
    if (stage) stageSummary.current?.focus();
  }, [stage]);

  function save(next: InquiryDraft) {
    if (!context) return false;

    setInquiry({ context, draft: next });
    const saved = saveStorefrontInquiryDraft(context, next);

    if (saved) setHasSaved(true);

    return saved;
  }

  function edit(nextStage: "selections" | "details") {
    if (!draft) return;

    save({ ...draft, attempt: undefined, editing: nextStage });
    setError(draft.rejection ?? "");
    setStage(nextStage);
  }

  function review(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!draft) return;

    const invalid =
      inquiryFieldError(draft.fields) ||
      inquirySelectionError(draft.selections);
    setError(invalid);

    if (invalid) return;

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

      const result = await sendStorefrontInquiry(
        context.organizerId,
        inquiryPayload(draft, attempt),
      );
      setReceipt(result);
      clearStorefrontInquiryDraft(context);
      setHasSaved(false);
      setStage("receipt");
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

  const stageTitle = {
    selections: "Event inquiry",
    details: "Tell us about your event",
    review: "Review your inquiry",
    receipt: "Inquiry sent",
  };

  return (
    <>
      {(current || hasSaved) && (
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
          className="salikha-inquiry"
          onClose={() => {
            if (busy.current) return;

            setStage(null);
            setReceipt(null);
            setError("");
          }}
          title={stageTitle[stage]}
        >
          <p
            className="salikha-note salikha-inquiry-recipient"
            tabIndex={-1}
            ref={(element) => {
              stageSummary.current = element;
            }}
          >
            To <strong>{context.organizerName}</strong>
          </p>
          {stage === "selections" && (
            <div className="salikha-inquiry-review">
              <StorefrontInquirySelections
                items={items}
                selections={draft.selections}
                initialCollection={listing?.collection}
                onChange={(selections) => save({ ...draft, selections })}
              />
              {error && (
                <Toast tone="danger" placement="inline">
                  {error}
                </Toast>
              )}
              <div className="salikha-actions">
                <Button
                  className="salikha-primary"
                  onClick={() => {
                    const invalid = inquirySelectionError(draft.selections);

                    if (invalid) setError(invalid);
                    else edit("details");
                  }}
                >
                  Continue to event details
                </Button>
              </div>
            </div>
          )}
          {stage === "details" && (
            <form
              className="salikha-form salikha-inquiry-form"
              onSubmit={review}
            >
              <InquirySelectionSummary selections={draft.selections} />
              <StorefrontInquiryFields
                fields={draft.fields}
                catalogVenue={draft.selections.venue?.name}
                onChange={(fields) => save({ ...draft, fields })}
              />
              {error && (
                <Toast tone="danger" placement="inline">
                  {error}
                </Toast>
              )}
              <div className="salikha-actions">
                <Button variant="secondary" onClick={() => edit("selections")}>
                  Edit selections
                </Button>
                <Button className="salikha-primary" type="submit">
                  Review inquiry
                </Button>
              </div>
            </form>
          )}
          {stage === "review" && (
            <div className="salikha-inquiry-review">
              <InquirySelectionSummary selections={draft.selections} />
              <InquiryFieldReview draft={draft} />
              <p className="salikha-note">
                The organizer will review your plans and discuss availability
                with you.
              </p>
              {draft.attempt && !error && (
                <p className="salikha-note">
                  Send again to check whether your earlier attempt went through.
                </p>
              )}
              {status === "signed-in" && !customerAccount && (
                <p role="status">
                  Use a customer account to send this inquiry.
                </p>
              )}
              {status === "signed-in" && customerAccount && accountMismatch && (
                <p role="status">
                  Return to the customer account that first sent this inquiry to
                  retry.
                </p>
              )}
              {error && (
                <Toast tone="danger" placement="inline">
                  {error}
                </Toast>
              )}
              <div className="salikha-actions">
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
                    <ActionLink href={storefrontHref(context.organizerSlug)}>
                      Return to storefront
                    </ActionLink>
                  ))}
                {status === "loading" || sessionCheck === "checking" ? (
                  <p role="status">Checking your session…</p>
                ) : sessionCheck === "unavailable" ? (
                  <Button
                    onClick={() => void refreshSession(true).catch(() => {})}
                  >
                    Retry session check
                  </Button>
                ) : customerAccount && !accountMismatch ? (
                  <Button
                    className="salikha-primary"
                    pending={pending}
                    disabled={
                      Boolean(draft.rejection) || (!current && !draft.attempt)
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
              </div>
            </div>
          )}
          {stage === "receipt" && receipt && (
            <div className="salikha-inquiry-review">
              <p>
                <Badge tone="info">Under review</Badge>
              </p>
              <p>Reference {receipt.reference}</p>
              <InquirySelectionSummary selections={draft.selections} />
              <p>
                {context.organizerName} received your inquiry. Follow its
                progress in My Events or message the organizer about your plans.
              </p>
              <div className="salikha-actions">
                <ActionLink
                  variant="solid"
                  href={customerConversationPath(receipt.conversationId)}
                >
                  Open conversation
                </ActionLink>
                <ActionLink
                  href={customerBookingRequestPath(receipt.inquiryId)}
                >
                  View in My Events
                </ActionLink>
              </div>
            </div>
          )}
        </Dialog>
      )}
      {signInOpen && (
        <AuthDialog
          title="Continue your inquiry"
          intro="Sign in with a customer account to send your inquiry."
          onClose={() => setSignInOpen(false)}
          onAuthenticated={() => {
            setSignInOpen(false);
            requestAnimationFrame(() => stageSummary.current?.focus());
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
    : [...fields.dates]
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
    ["Preferred dates", dates],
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
    <dl>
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
