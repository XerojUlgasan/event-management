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
  getOrganizerCatalog,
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
  saveStorefrontInquiryDraft,
  storefrontHref,
  type InquiryDraft,
  type InquiryFields,
  type StorefrontInquiryContext,
} from "../../../lib/services/salikha/storefront-intent";
import { canUseCustomerWorkspace } from "../../app/routes";
import { formatEnPhDate } from "../../../lib/utils/formatting/dates";
import { AuthDialog } from "../../auth/AuthDialog";
import { StorefrontInquiryFields } from "./StorefrontInquiryFields";

type Stage = "details" | "review" | "receipt";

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
}: {
  organizer: PublicOrganizer;
  listing?: StorefrontListing;
  resume: boolean;
}) {
  const { status, profile, sessionCheck, refreshSession, signOut } = useAuth();
  const { notifyError } = useNotifications();
  const context: StorefrontInquiryContext = {
    organizerSlug: organizer.slug,
    organizerId: organizer.id,
    listing: listing
      ? { collection: listing.collection, slug: listing.slug }
      : undefined,
    listingId: listing?.id,
  };
  const [fields, setFields] = useState(newFields);
  const [draft, setDraft] = useState<InquiryDraft | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [receipt, setReceipt] = useState<StorefrontInquiryReceipt | null>(null);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const busy = useRef(false);
  const resumeHandled = useRef(false);
  const stageSummary = useRef<HTMLElement | null>(null);
  const customerAccount = profile ? canUseCustomerWorkspace(profile) : false;
  const accountMismatch =
    !!draft?.attemptedBy && draft.attemptedBy !== profile?.id;

  function openInquiry() {
    const saved = readStorefrontInquiryDraft(context);

    if (!saved) {
      setStage("details");

      return;
    }

    setDraft(saved);
    setFields(saved.fields);

    const invalid = saved.attemptedBy ? "" : inquiryFieldError(saved.fields);
    setStage(invalid ? "details" : "review");
    setError(invalid);
  }

  useEffect(() => {
    if (!resume || resumeHandled.current) return;

    resumeHandled.current = true;

    if (readStorefrontInquiryDraft(context)) openInquiry();
  }, [resume]);

  useEffect(() => {
    if (stage === "review" || stage === "receipt")
      stageSummary.current?.focus();
  }, [stage]);

  function review(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    const invalid = inquiryFieldError(fields);
    setError(invalid);

    if (invalid) return;

    const prepared = { fields, requestId: window.crypto.randomUUID() };
    setDraft(prepared);
    saveStorefrontInquiryDraft(context, prepared);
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
      !profile ||
      !customerAccount ||
      accountMismatch ||
      stale ||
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
    const attempted = { ...draft, attemptedBy: profile.id };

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

      const current = await getOrganizerCatalog(organizer.slug);

      const sameListing =
        !listing ||
        current.items.some(
          (item) =>
            item.id === listing.id &&
            item.collection === listing.collection &&
            item.slug === listing.slug &&
            item.name === listing.name,
        );

      if (
        current.organizer.id !== organizer.id ||
        (!draft.attemptedBy && !sameListing)
      ) {
        clearStorefrontInquiryDraft(context);
        setStale(true);
        setError(
          "This organizer or listing has changed. Reopen the storefront to start a new inquiry.",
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
        organizer.slug,
        inquiryPayload(context, attempted),
      );
      setReceipt(result);
      clearStorefrontInquiryDraft(context);
      setDraft(null);
      setFields(newFields());
      setStage("receipt");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        clearStorefrontInquiryDraft(context);
        setStale(true);
        setError("This organizer or listing is no longer available.");

        return;
      }

      if (
        cause instanceof ApiError &&
        [400, 401, 403, 422].includes(cause.status) &&
        !draft.attemptedBy
      ) {
        setDraft(draft);
        saveStorefrontInquiryDraft(context, draft);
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

  const destination = listing?.name ?? "Custom event";
  const reviewed = draft && inquiryPayload(context, draft);
  const stageTitle =
    stage === "receipt"
      ? "Inquiry sent"
      : stage === "review"
        ? "Review your inquiry"
        : "Tell us about your event";

  return (
    <>
      <Button className="salikha-primary" icon="message" onClick={openInquiry}>
        {listing ? "Inquire about this listing" : "Plan a custom event"}
      </Button>
      {stage && (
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
                {organizer.name} · {destination}
              </p>
              <StorefrontInquiryFields fields={fields} onChange={setFields} />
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
                  <dd>{organizer.name}</dd>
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
                {!draft?.attemptedBy && !stale && (
                  <Button
                    variant="secondary"
                    disabled={pending}
                    onClick={() => {
                      setError("");
                      setStage("details");
                    }}
                  >
                    Edit details
                  </Button>
                )}
                {stale ? (
                  <ActionLink href={storefrontHref(organizer.slug)}>
                    Reopen storefront
                  </ActionLink>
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
              <p>
                {organizer.name} received your inquiry. You can follow its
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
