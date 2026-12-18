import "../../styles/booking-requests/storefront-inquiry.css";
import { useEffect, useRef, useState } from "react";
import {
  ActionLink,
  Badge,
  Button,
  Dialog,
  FormField,
  Input,
  Textarea,
  Toast,
  useNotifications,
} from "@event-management/ui";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
import { MAX_SPECIAL_REQUESTS_LENGTH } from "@event-management/contracts/limits/booking-requests";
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
  storefrontCustomerPath,
} from "../../lib/navigation/workspace-navigation";
import { ApiError } from "../../lib/http/request";
import {
  clearStorefrontInquiryDraft,
  inquiryCollections,
  inquiryFieldErrors,
  inquiryPayload,
  isInquiryCollection,
  newInquiryDay,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  selectInquiryListing,
  storefrontHref,
  type InquiryDay,
  type InquiryDraft,
  type InquiryValidationErrors,
  type StorefrontInquiryContext,
  type StorefrontIntent,
} from "../../lib/services/salikha/storefront-intent";
import {
  earliestSelectableEventDate,
  maxInquiryDates,
} from "../../lib/utils/booking-requests/booking-dates";
import { canUseCustomerWorkspace } from "../app/routes";
import { AuthDialog } from "../auth/AuthDialog";
import { StorefrontInquiryFields } from "./StorefrontInquiryFields";
import {
  InquirySelectionSummary,
  StorefrontInquirySelections,
} from "./StorefrontInquirySelections";

const bookLabels = {
  packages: "Book a package",
  services: "Book a service",
  venues: "Book a venue",
  showcases: "Plan a custom event",
};

function newDraft(listing?: StorefrontListing): InquiryDraft {
  const day = newInquiryDay();

  if (listing && isInquiryCollection(listing.collection))
    day.selections = selectInquiryListing(day.selections, listing);

  return {
    fields: {
      eventType: "",
      contactName: "",
      phoneNumber: "",
      timeZone:
        Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Manila",
      budget: "",
      details: "",
    },
    days: [day],
  };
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
  const [stage, setStage] = useState<"details" | "review" | "receipt" | null>(
    null,
  );
  const [receipt, setReceipt] = useState<StorefrontInquiryReceipt | null>(null);
  const [errors, setErrors] = useState<InquiryValidationErrors>({});
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const busy = useRef(false);
  const context = inquiry?.context;
  const draft = inquiry?.draft;
  const customerAccount = profile ? canUseCustomerWorkspace(profile) : false;
  const accountMismatch = Boolean(
    draft?.attempt && draft.attempt.customerId !== profile?.id,
  );
  function openInquiry(restore = false) {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    const nextContext = current ?? saved?.context;

    if (!nextContext || (unavailableIntent && !saved)) return;

    let next = saved?.draft ?? newDraft(listing);

    if (
      !restore &&
      saved &&
      !next.attempt &&
      listing &&
      isInquiryCollection(listing.collection) &&
      (saved.context.listing?.slug !== listing.slug ||
        saved.context.listing?.collection !== listing.collection)
    ) {
      next = {
        ...next,
        days: next.days.map((day, index) =>
          index === 0
            ? {
                ...day,
                selections: selectInquiryListing(day.selections, listing),
              }
            : day,
        ),
      };
    }

    setInquiry({ context: nextContext, draft: next });
    setHasSaved(saveStorefrontInquiryDraft(nextContext, next));
    setErrors({});
    setError(next.rejection ?? "");
    setStage(restore && next.attempt ? "review" : "details");
  }
  useEffect(() => {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    setHasSaved(Boolean(saved));

    if (resume && saved) openInquiry(true);
    else if (autoOpen && current) openInquiry();
  }, [resume, autoOpen]);
  function save(next: InquiryDraft) {
    if (!context) return false;

    setInquiry({ context, draft: next });
    const saved = saveStorefrontInquiryDraft(context, next);

    if (saved) setHasSaved(true);

    return saved;
  }
  function updateDay(id: string, change: Partial<InquiryDay>) {
    if (draft && !draft.attempt)
      save({
        ...draft,
        days: draft.days.map((day) =>
          day.id === id ? { ...day, ...change } : day,
        ),
      });
  }
  function select(day: InquiryDay, item: StorefrontListing) {
    if (!isInquiryCollection(item.collection)) return;

    const selections = day.selections;

    if (
      item.collection === "services" &&
      selections.services.some((service) => service.id === item.id)
    )
      updateDay(day.id, {
        selections: {
          ...selections,
          services: selections.services.filter(
            (service) => service.id !== item.id,
          ),
        },
      });
    else if (
      item.collection === "packages" &&
      selections.package?.id === item.id
    )
      updateDay(day.id, { selections: { ...selections, package: undefined } });
    else if (item.collection === "venues" && selections.venue?.id === item.id)
      updateDay(day.id, { selections: { ...selections, venue: undefined } });
    else
      updateDay(day.id, { selections: selectInquiryListing(selections, item) });
  }
  function review() {
    if (!draft) return;

    const nextErrors = inquiryFieldErrors(draft.fields, draft.days);
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length) {
      setError("Check the highlighted fields.");
      window.requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>('.salikha-inquiry [aria-invalid="true"]')
          ?.focus(),
      );

      return;
    }

    setError("");
    setStage("review");
  }
  async function continueToSignIn() {
    if (status === "signed-in") {
      try {
        await signOut();
      } catch (cause) {
        setError(notifyError(cause, "Unable to sign out."));

        return;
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
      Object.keys(inquiryFieldErrors(draft.fields, draft.days)).length
    ) {
      setStage("details");
      review();

      return;
    }

    busy.current = true;
    setPending(true);
    setError("");
    const attempt = draft.attempt ?? {
      submissionKey: crypto.randomUUID(),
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

      const payload = {
        ...inquiryPayload(draft, attempt),
        ...(context.conversationId
          ? { conversationId: context.conversationId }
          : {}),
      };

      if (!organizerInquirySchema.safeParse(payload).success) {
        setError("Check the event days and selections before sending.");
        setStage("details");

        return;
      }

      if (!saveStorefrontInquiryDraft(context, { ...draft, attempt })) {
        setError(
          "This tab couldn’t save your inquiry for retry. Check that browser storage is available.",
        );

        return;
      }

      setInquiry({ context, draft: { ...draft, attempt } });
      const result = await sendStorefrontInquiry(context.organizerId, payload);
      setReceipt(result);
      clearStorefrontInquiryDraft(context);
      setHasSaved(false);
      setStage("receipt");
      conversation?.onSubmitted(result.conversationId);
    } catch (cause) {
      if (
        cause instanceof ApiError &&
        ([400, 422].includes(cause.status) ||
          cause.code === "listing_unavailable" ||
          cause.code === "storefront_closed")
      ) {
        const message =
          cause.code === "listing_unavailable"
            ? "A selected listing is no longer available. Update your event day and try again."
            : cause.code === "storefront_closed"
              ? "This organizer is unavailable for new inquiries. Your details are saved."
              : cause.message;
        save({ ...draft, attempt: undefined });
        setError(message);
        setStage("details");
      } else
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
          className="salikha-inquiry"
          title={
            stage === "details"
              ? "Tell us about your event"
              : stage === "review"
                ? "Review your booking request"
                : "Inquiry sent"
          }
          intro={
            <>
              To <strong>{context.organizerName}</strong>
            </>
          }
          onClose={() => {
            if (busy.current) return;

            setStage(null);
            setReceipt(null);
            setError("");
            conversation?.onClose();
          }}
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
              <div className="salikha-inquiry-actions">
                {stage === "details" && (
                  <Button className="salikha-primary" onClick={review}>
                    Review booking request
                  </Button>
                )}
                {stage === "review" && (
                  <>
                    {!draft.attempt && (
                      <Button
                        variant="secondary"
                        onClick={() => setStage("details")}
                      >
                        Back
                      </Button>
                    )}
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
                        disabled={!current && !draft.attempt}
                        onClick={() => void send()}
                      >
                        Submit Booking Request
                      </Button>
                    ) : (
                      <Button
                        className="salikha-primary"
                        pending={pending}
                        onClick={() => void continueToSignIn()}
                      >
                        {accountMismatch
                          ? "Return to the original customer account"
                          : status === "signed-in"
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
                        href={storefrontCustomerPath(
                          customerConversationPath(receipt.conversationId),
                          context.organizerSlug,
                        )}
                      >
                        Open conversation
                      </ActionLink>
                    )}
                    <ActionLink
                      href={storefrontCustomerPath(
                        customerBookingRequestPath(receipt.inquiryId),
                        context.organizerSlug,
                      )}
                    >
                      View in My Events
                    </ActionLink>
                  </>
                )}
              </div>
            </>
          }
        >
          <div className="salikha-inquiry-body">
            {stage !== "receipt" && (
              <ol
                className="salikha-inquiry-progress"
                aria-label="Booking progress"
              >
                <li
                  aria-current={stage === "details" ? "step" : undefined}
                  data-complete={stage === "review" || undefined}
                >
                  <span>1</span> Event details
                </li>
                <li aria-current={stage === "review" ? "step" : undefined}>
                  <span>2</span> Review
                </li>
              </ol>
            )}
            {stage === "details" && (
              <div className="salikha-inquiry-form">
                <StorefrontInquiryFields
                  fields={draft.fields}
                  errors={errors}
                  onChange={(fields) => {
                    if (!draft.attempt) save({ ...draft, fields });
                  }}
                />
                {draft.days.map((day, index) => (
                  <section
                    key={day.id}
                    className="salikha-inquiry-review-section"
                    aria-label={`Event day ${index + 1}`}
                  >
                    <div className="salikha-inquiry-section-heading">
                      <h3>Event day {index + 1}</h3>
                      {draft.days.length > 1 && (
                        <Button
                          variant="link"
                          onClick={() => {
                            save({
                              ...draft,
                              days: draft.days.filter(
                                (item) => item.id !== day.id,
                              ),
                            });
                            window.requestAnimationFrame(() =>
                              document
                                .querySelector<HTMLInputElement>(
                                  `[name="eventDate-${Math.max(1, index)}"]`,
                                )
                                ?.focus(),
                            );
                          }}
                        >
                          Remove event day {index + 1}
                        </Button>
                      )}
                    </div>
                    <FormField
                      label={`Notes for event day ${index + 1} (optional)`}
                      error={errors[`notes-${day.id}`]}
                    >
                      {(props) => (
                        <Textarea
                          {...props}
                          name={`dayNotes-${index + 1}`}
                          rows={3}
                          maxLength={MAX_SPECIAL_REQUESTS_LENGTH}
                          value={day.notes}
                          onChange={(event) =>
                            updateDay(day.id, { notes: event.target.value })
                          }
                        />
                      )}
                    </FormField>
                    <div className="salikha-inquiry-pair">
                      <FormField
                        label={`Event date ${index + 1}`}
                        error={errors[`date-${day.id}`]}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            type="date"
                            name={`eventDate-${index + 1}`}
                            required
                            min={earliestSelectableEventDate()}
                            value={day.date}
                            onChange={(event) =>
                              updateDay(day.id, { date: event.target.value })
                            }
                          />
                        )}
                      </FormField>
                      <FormField
                        label={`Guest count for event day ${index + 1} (optional)`}
                        error={errors[`guestCount-${day.id}`]}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            type="number"
                            min={1}
                            step={1}
                            name={`guestCount-${index + 1}`}
                            value={day.guestCount}
                            onChange={(event) =>
                              updateDay(day.id, {
                                guestCount: event.target.value,
                              })
                            }
                          />
                        )}
                      </FormField>
                    </div>
                    <InquirySelectionSummary
                      selections={day.selections}
                      heading={`Selections for event day ${index + 1}`}
                      errors={Object.fromEntries(
                        Object.entries(errors)
                          .filter(([key]) => key.endsWith(`-${day.id}`))
                          .map(([key, value]) => [
                            key.slice(0, -day.id.length - 1),
                            value,
                          ]),
                      )}
                      onChange={(selections) =>
                        updateDay(day.id, { selections })
                      }
                    />
                    <details className="salikha-inquiry-more">
                      <summary>
                        Choose catalog selections for event day {index + 1}
                      </summary>
                      <StorefrontInquirySelections
                        items={items}
                        selections={day.selections}
                        collections={inquiryCollections}
                        onSelect={(item) => select(day, item)}
                      />
                    </details>
                  </section>
                ))}
                {errors.days && <p className="ui-field-error">{errors.days}</p>}
                {draft.days.length < maxInquiryDates && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      save({
                        ...draft,
                        days: [...draft.days, newInquiryDay()],
                      });
                      window.requestAnimationFrame(() =>
                        document
                          .querySelector<HTMLInputElement>(
                            `[name="eventDate-${draft.days.length + 1}"]`,
                          )
                          ?.focus(),
                      );
                    }}
                  >
                    Add event day
                  </Button>
                )}
              </div>
            )}
            {stage === "review" && (
              <>
                <h3>Event details</h3>
                <p>
                  {draft.fields.eventType} · {draft.fields.contactName} ·{" "}
                  {draft.fields.phoneNumber}
                </p>
                {draft.fields.budget && <p>Budget: {draft.fields.budget}</p>}
                {draft.fields.details && <p>{draft.fields.details}</p>}
                {[...draft.days]
                  .sort((a, b) => a.date.localeCompare(b.date))
                  .map((day, index) => (
                    <section
                      key={day.id}
                      className="salikha-inquiry-review-section"
                    >
                      <h3>
                        Event day {index + 1}: {day.date}
                      </h3>
                      <p>Guests: {day.guestCount || "Not provided"}</p>
                      {day.notes && <p>Day notes: {day.notes}</p>}
                      <InquirySelectionSummary selections={day.selections} />
                    </section>
                  ))}
                <p className="salikha-inquiry-quote">
                  The organizer will check availability and send a quote. Your
                  request doesn’t reserve a date.
                </p>
                {draft.attempt && (
                  <p className="salikha-note">
                    Send again to check whether your earlier attempt went
                    through.
                  </p>
                )}
                {!current && !draft.attempt && (
                  <ActionLink href={storefrontHref(context.organizerSlug)}>
                    Return to storefront
                  </ActionLink>
                )}
              </>
            )}
            {stage === "receipt" && receipt && (
              <>
                <Badge tone="info">Under review</Badge>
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
          onAuthenticated={() => setSignInOpen(false)}
        />
      )}
    </>
  );
}
