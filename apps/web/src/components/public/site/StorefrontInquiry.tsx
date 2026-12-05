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
  readStorefrontInquiryDraft,
  readInquiryForReselection,
  saveInquiryForReselection,
  saveStorefrontInquiryDraft,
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

type Stage = "details" | "review" | "receipt";

function selectionMessage(code: NonNullable<InquiryDraft["selectionError"]>) {
  return code === "listing_unavailable"
    ? "This listing is no longer available. Choose another listing to review your saved details."
    : "This organizer is unavailable for new inquiries. Your details are saved.";
}

function newFields(): InquiryFields {
  return {
    eventType: "",
    contactName: "",
    phoneNumber: "",
    dates: [""],
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "Asia/Manila",
    preferredLocation: "",
    guestCount: "",
    budget: "",
    details: "",
  };
}

export function StorefrontInquiry({
  organizer,
  listing,
  resume,
  unavailableIntent,
}: {
  organizer?: Pick<PublicOrganizer, "id" | "slug" | "name">;
  listing?: StorefrontListing;
  resume: boolean;
  unavailableIntent?: StorefrontIntent;
}) {
  const { status, profile, sessionCheck, refreshSession, signOut } = useAuth();
  const { notifyError } = useNotifications();
  const current: StorefrontInquiryContext | undefined = organizer && {
    organizerSlug: organizer.slug,
    organizerName: organizer.name,
    organizerId: organizer.id,
    listing: listing
      ? { collection: listing.collection, slug: listing.slug }
      : undefined,
    listingId: listing?.id,
    listingName: listing?.name,
  };
  const intent = unavailableIntent ?? current;
  const [context, setContext] = useState(current);
  const [fields, setFields] = useState(newFields);
  const [draft, setDraft] = useState<InquiryDraft | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [receipt, setReceipt] = useState<StorefrontInquiryReceipt | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const [canReuse, setCanReuse] = useState(false);
  const busy = useRef(false);
  const stageSummary = useRef<HTMLElement | null>(null);
  const customerAccount = profile ? canUseCustomerWorkspace(profile) : false;
  const accountMismatch =
    !!draft?.attemptedBy && draft.attemptedBy !== profile?.id;
  const needsListing = draft?.selectionError === "listing_unavailable";

  function openInquiry() {
    const saved = intent && readStorefrontInquiryDraft(intent, current);

    if (!saved) {
      if (!current) return;

      setContext(current);
      setDraft(null);
      setFields(newFields());
      setCanReuse(Boolean(readInquiryForReselection(current)));
      setStage("details");

      return;
    }

    if (saved.draft.selectionError === "listing_unavailable")
      saveInquiryForReselection(saved.context);

    setContext(saved.context);
    setDraft(saved.draft);
    setFields(saved.draft.fields);
    const invalid = saved.draft.attemptedBy
      ? ""
      : inquiryFieldError(saved.draft.fields);
    setStage(
      saved.draft.editing || (invalid && !saved.draft.selectionError)
        ? "details"
        : "review",
    );
    setError(
      saved.draft.selectionError
        ? selectionMessage(saved.draft.selectionError)
        : saved.draft.editing
          ? ""
          : invalid,
    );
  }

  useEffect(() => {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    setHasSaved(Boolean(saved));

    if (resume && saved) openInquiry();
  }, [resume]);

  function editFields(next: InquiryFields, nextContext = context) {
    if (!nextContext) return;

    const editing = {
      fields: next,
      requestId: draft?.requestId ?? window.crypto.randomUUID(),
      editing: true,
    };
    setFields(next);
    setDraft(editing);

    return saveStorefrontInquiryDraft(nextContext, editing);
  }

  function useSavedDetails() {
    if (!current) return;

    const saved = readInquiryForReselection(current);

    if (!saved) return;

    setContext(current);
    const persisted = editFields(saved.draft.fields, current);

    if (persisted && saved.context.listingId !== current.listingId)
      clearStorefrontInquiryDraft(saved.context);

    setCanReuse(false);
    setError("");
    setStage("details");
  }

  useEffect(() => {
    if (stage === "review" || stage === "receipt")
      stageSummary.current?.focus();
  }, [stage]);

  function review(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const invalid = inquiryFieldError(fields);
    setError(invalid);

    if (invalid || !context) return;

    const prepared = { fields, requestId: window.crypto.randomUUID() };
    setDraft(prepared);
    setHasSaved(saveStorefrontInquiryDraft(context, prepared));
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
      needsListing ||
      busy.current
    )
      return;

    const invalid = draft.attemptedBy ? "" : inquiryFieldError(draft.fields);

    if (invalid) {
      setError(invalid);
      setStage("details");

      return;
    }

    busy.current = true;
    setPending(true);
    setError("");
    const attempted = {
      ...draft,
      attemptedBy: profile.id,
      selectionError: undefined,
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

      if (!saveStorefrontInquiryDraft(context, attempted)) {
        setError(
          "This tab couldn’t save your inquiry for retry. Check that browser storage is available.",
        );

        return;
      }

      setDraft(attempted);

      const result = await sendStorefrontInquiry(
        context.organizerId,
        inquiryPayload(context, attempted),
      );
      setReceipt(result);
      clearStorefrontInquiryDraft(context);
      setDraft(null);
      setHasSaved(false);
      setFields(newFields());
      setStage("receipt");
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        (cause.code === "listing_unavailable" ||
          cause.code === "storefront_closed")
      ) {
        const rejected = {
          ...draft,
          attemptedBy: undefined,
          selectionError: cause.code,
        } satisfies InquiryDraft;
        setDraft(rejected);
        saveStorefrontInquiryDraft(context, rejected);

        if (cause.code === "listing_unavailable")
          saveInquiryForReselection(context);

        setError(selectionMessage(cause.code));

        return;
      }

      if (
        cause instanceof ApiError &&
        ([400, 422].includes(cause.status) ||
          ([401, 403].includes(cause.status) && !draft.attemptedBy))
      ) {
        const editable = { ...draft, attemptedBy: undefined };
        setDraft(editable);
        saveStorefrontInquiryDraft(context, editable);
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

  if (!current && !hasSaved && !stage) return null;

  const destination = context?.listingName ?? "Custom event";
  const reviewed = context && draft && inquiryPayload(context, draft);
  const stageTitle =
    stage === "receipt"
      ? "Inquiry sent"
      : stage === "review"
        ? "Review your inquiry"
        : "Tell us about your event";

  return (
    <>
      {(current || hasSaved) && (
        <Button
          className="salikha-primary"
          icon="message"
          onClick={openInquiry}
        >
          {!current
            ? "Open saved inquiry"
            : listing
              ? "Inquire about this listing"
              : "Plan a custom event"}
        </Button>
      )}
      {stage && context && (
        <Dialog
          className="salikha-inquiry"
          onClose={() => {
            if (busy.current) return;

            setStage(null);
            setReceipt(null);
            setError("");
          }}
          title={stageTitle}
        >
          {stage === "details" && (
            <form
              className="salikha-form salikha-inquiry-form"
              onSubmit={review}
            >
              <p
                className="salikha-note"
                tabIndex={-1}
                ref={(element) => {
                  stageSummary.current = element;
                }}
              >
                {context.organizerName} · {destination}
              </p>
              {canReuse && (
                <Button variant="secondary" onClick={useSavedDetails}>
                  Use saved event details
                </Button>
              )}
              <StorefrontInquiryFields
                fields={fields}
                onChange={(next) => {
                  if (editFields(next)) setHasSaved(true);
                }}
              />
              {error && (
                <Toast tone="danger" placement="inline">
                  {error}
                </Toast>
              )}
              <Button className="salikha-primary" type="submit">
                Review inquiry
              </Button>
            </form>
          )}
          {stage === "review" && reviewed && (
            <div className="salikha-inquiry-review">
              <dl
                tabIndex={-1}
                ref={(element) => {
                  stageSummary.current = element;
                }}
              >
                <div>
                  <dt>Organizer</dt>
                  <dd>{context.organizerName}</dd>
                </div>
                <div>
                  <dt>Listing</dt>
                  <dd>{destination}</dd>
                </div>
                <div>
                  <dt>Event type</dt>
                  <dd>{reviewed.eventType}</dd>
                </div>
                <div>
                  <dt>Preferred dates</dt>
                  <dd>
                    {reviewed.requestedDays
                      .map(({ date }) =>
                        formatEnPhDate(new Date(`${date}T00:00:00Z`), "UTC"),
                      )
                      .join(", ")}
                  </dd>
                </div>
                <div>
                  <dt>Contact name</dt>
                  <dd>{reviewed.contactName}</dd>
                </div>
                <div>
                  <dt>Phone number</dt>
                  <dd>{reviewed.phoneNumber}</dd>
                </div>
                {reviewed.preferredLocation && (
                  <div>
                    <dt>Location</dt>
                    <dd>{reviewed.preferredLocation}</dd>
                  </div>
                )}
                {reviewed.guestCount && (
                  <div>
                    <dt>Guests</dt>
                    <dd>{reviewed.guestCount}</dd>
                  </div>
                )}
                {reviewed.budget && (
                  <div>
                    <dt>Budget</dt>
                    <dd>{reviewed.budget}</dd>
                  </div>
                )}
                {reviewed.details && (
                  <div>
                    <dt>Event details</dt>
                    <dd>{reviewed.details}</dd>
                  </div>
                )}
              </dl>
              <p className="salikha-note">
                The organizer will review your preferred dates and details
                before discussing availability with you.
              </p>
              {draft?.attemptedBy && !error && (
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
                {!draft?.attemptedBy && !needsListing && (
                  <Button
                    variant="secondary"
                    disabled={pending}
                    onClick={() => {
                      setError("");
                      editFields(fields);
                      setStage("details");
                    }}
                  >
                    Edit details
                  </Button>
                )}
                {needsListing ? (
                  current?.organizerId === context.organizerId &&
                  current.listingId !== context.listingId ? (
                    <Button onClick={useSavedDetails}>
                      Use this selection
                    </Button>
                  ) : (
                    <ActionLink href={storefrontHref(context.organizerSlug)}>
                      Browse published listings
                    </ActionLink>
                  )
                ) : status === "loading" || sessionCheck === "checking" ? (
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
              <p
                tabIndex={-1}
                ref={(element) => {
                  stageSummary.current = element;
                }}
              >
                <Badge tone="info">Under review</Badge>
              </p>
              <p>Reference {receipt.reference}</p>
              <p>
                {context.organizerName} received your inquiry. You can follow
                its progress in My Events or message the organizer about your
                plans.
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
