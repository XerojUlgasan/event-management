import "../../styles/booking-requests/storefront-inquiry.css";
import { useEffect, useRef, useState } from "react";
import {
  ActionLink,
  Button,
  Dialog,
  useNotifications,
} from "@event-management/ui";
import { organizerInquirySchema } from "@event-management/contracts/organizer-inquiry";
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
  bookingTimeZone,
  clearStorefrontInquiryDraft,
  inquiryFieldErrors,
  inquiryPayload,
  isInquiryCollection,
  newInquiryDay,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  selectInquiryListing,
  type InquiryDraft,
  type StorefrontInquiryContext,
  type StorefrontIntent,
} from "../../lib/services/salikha/storefront-intent";
import {
  bookingSelectionEdit,
  initialBookingProgress,
  replaceStartingSelection,
} from "../../lib/services/booking-requests/booking-workflow";
import { canUseCustomerWorkspace } from "../app/routes";
import { AuthDialog } from "../auth/AuthDialog";
import { BookingWorkflow } from "./BookingWorkflow";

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
      timeZone: bookingTimeZone(),
      budget: "",
      details: "",
    },
    days: [day],
    ownerId: null,
    progress: initialBookingProgress(
      [day],
      listing && isInquiryCollection(listing.collection)
        ? listing.collection
        : undefined,
    ),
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
  const [opened, setOpened] = useState(false);
  const [receipt, setReceipt] = useState<StorefrontInquiryReceipt | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const [listingChange, setListingChange] = useState<{
    context: StorefrontInquiryContext;
    draft: InquiryDraft;
    dates: string[];
  }>();
  const busy = useRef(false);
  const context = inquiry?.context;
  const draft = inquiry?.draft;
  const customerAccount = profile ? canUseCustomerWorkspace(profile) : false;
  const ownerId = draft?.ownerId ?? draft?.attempt?.customerId;
  const accountMismatch = Boolean(ownerId && ownerId !== profile?.id);

  function openDraft(
    nextContext: StorefrontInquiryContext,
    next: InquiryDraft,
  ) {
    const legacyUnowned = next.ownerId === undefined && !next.attempt;
    const restored = {
      ...next,
      ownerId:
        next.ownerId ??
        next.attempt?.customerId ??
        (customerAccount ? profile?.id : null),
      progress:
        legacyUnowned && next.progress && next.progress.step !== "choose"
          ? { ...next.progress, step: "details" as const }
          : next.progress,
      fields: {
        ...next.fields,
        ...(legacyUnowned ? { contactName: "", phoneNumber: "" } : {}),
        timeZone: next.attempt
          ? next.fields.timeZone
          : bookingTimeZone(next.fields.timeZone),
      },
    };

    setInquiry({ context: nextContext, draft: restored });
    setHasSaved(saveStorefrontInquiryDraft(nextContext, restored));
    setError(next.rejection ?? "");
    setOpened(true);
  }

  function openInquiry(restore = false) {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    const nextContext = current ?? saved?.context;

    if (!nextContext || (unavailableIntent && !saved)) return;

    const next = saved?.draft ?? newDraft(listing);
    const owner = next.ownerId ?? next.attempt?.customerId;

    if (
      !restore &&
      saved &&
      !next.attempt &&
      (!owner || owner === profile?.id) &&
      listing &&
      isInquiryCollection(listing.collection) &&
      (saved.context.listing?.slug !== listing.slug ||
        saved.context.listing?.collection !== listing.collection)
    ) {
      const previous = next.progress ?? initialBookingProgress(next.days);
      const selected = replaceStartingSelection(
        next.days,
        previous,
        listing.collection,
        [{ id: listing.id, name: listing.name }],
      );

      if (!selected.exceedsServiceLimit) {
        const changed = {
          ...next,
          days: selected.days,
          progress: {
            ...selected.progress,
            step: "details" as const,
            activeDayId: selected.days[0]?.id,
          },
        };

        if (next.days.some(({ date }) => date)) {
          openDraft(saved.context, next);
          setListingChange({
            context: nextContext,
            draft: changed,
            dates: selected.conflicts.map(({ date }) => date),
          });
        } else openDraft(nextContext, changed);

        return;
      }
    }

    openDraft(nextContext, next);
  }
  useEffect(() => {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    setHasSaved(Boolean(saved));

    if (resume && saved) openInquiry(true);
    else if (autoOpen && current) openInquiry(Boolean(conversation));
  }, [resume, autoOpen]);
  function save(next: InquiryDraft) {
    if (!context) return false;

    setInquiry({ context, draft: next });
    const saved = saveStorefrontInquiryDraft(context, next);

    if (saved) setHasSaved(true);

    return saved;
  }
  useEffect(() => {
    if (draft && !ownerId && profile && customerAccount)
      save({ ...draft, ownerId: profile.id });
  }, [context, draft, ownerId, profile, customerAccount]);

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
      Object.keys(
        inquiryFieldErrors(draft.fields, draft.days, { multi: progress.multi }),
      ).length
    ) {
      setError("Check the event days and selections before sending.");
      save({ ...draft, progress: { ...progress, step: "details" } });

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
        save({ ...draft, progress: { ...progress, step: "details" } });

        return;
      }

      const attemptDraft = {
        ...draft,
        fields: { ...draft.fields, phoneNumber: payload.phoneNumber },
        attempt,
      };

      if (!saveStorefrontInquiryDraft(context, attemptDraft)) {
        setError(
          "This tab couldn’t save your inquiry for retry. Check that browser storage is available.",
        );

        return;
      }

      setInquiry({ context, draft: attemptDraft });
      const result = await sendStorefrontInquiry(context.organizerId, payload);
      setReceipt(result);
      clearStorefrontInquiryDraft(context);
      setHasSaved(false);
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
        save({
          ...draft,
          attempt: undefined,
          progress: bookingSelectionEdit(
            draft.days,
            progress,
            cause.resourceId,
          ),
        });
        setError(message);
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

  const progress = draft?.progress ?? initialBookingProgress(draft?.days ?? []);

  const list =
    listing && !items.some(({ id }) => id === listing.id)
      ? [listing, ...items]
      : items;

  function close() {
    if (busy.current) return;

    setOpened(false);
    setReceipt(null);
    setListingChange(undefined);
    setError("");
    conversation?.onClose();
  }

  if ((!current || unavailableIntent) && !hasSaved && !opened) return null;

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
      {opened && context && draft && !receipt && accountMismatch && (
        <Dialog
          title="Saved booking request"
          onClose={close}
          intro="Sign in with the original customer account to open this request."
          actions={
            <Button onClick={() => void continueToSignIn()}>
              Return to the original customer account
            </Button>
          }
        >
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
      {opened && context && draft && !receipt && !accountMismatch && (
        <BookingWorkflow
          organizer={context.organizerName}
          days={draft.days}
          fields={draft.fields}
          items={list}
          progress={draft.attempt ? { ...progress, step: "review" } : progress}
          locked={Boolean(draft.attempt)}
          busy={pending}
          submitError={error}
          onClose={close}
          onChange={(days, nextProgress) => {
            setError("");
            save({ ...draft, days, progress: nextProgress });
          }}
          onFields={(fields) => save({ ...draft, fields })}
          submitAction={
            status === "loading" || sessionCheck === "checking" ? (
              <p role="status">Checking your session…</p>
            ) : sessionCheck === "unavailable" ? (
              <Button onClick={() => void refreshSession(true).catch(() => {})}>
                Retry session check
              </Button>
            ) : customerAccount && !accountMismatch ? (
              <Button
                pending={pending}
                disabled={!current && !draft.attempt}
                onClick={() => void send()}
              >
                Submit booking request
              </Button>
            ) : (
              <Button pending={pending} onClick={() => void continueToSignIn()}>
                {accountMismatch
                  ? "Return to the original customer account"
                  : status === "signed-in"
                    ? "Sign in with another account"
                    : "Sign in to continue"}
              </Button>
            )
          }
        />
      )}
      {listingChange && draft && !accountMismatch && listing && (
        <Dialog
          title={`Start with ${listing.name}?`}
          intro="This changes the starting selection in your saved request."
          onClose={() => setListingChange(undefined)}
          actions={
            <>
              <Button
                variant="secondary"
                onClick={() => setListingChange(undefined)}
              >
                Resume saved request
              </Button>
              <Button
                onClick={() => {
                  openDraft(listingChange.context, {
                    ...draft,
                    days: listingChange.draft.days,
                    progress: listingChange.draft.progress,
                  });
                  setListingChange(undefined);
                }}
              >
                Use this listing
              </Button>
            </>
          }
        >
          {listingChange.dates.length > 0 && (
            <p>
              Existing selections will be replaced on{" "}
              {listingChange.dates.join(", ")}.
            </p>
          )}
        </Dialog>
      )}
      {opened && context && receipt && (
        <Dialog
          title="Booking request sent"
          intro="Your organizer will confirm the dates and pricing."
          onClose={close}
          actions={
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
          }
        />
      )}
      {signInOpen && context && (
        <AuthDialog
          title="Continue your booking request"
          intro="Sign in with a customer account to submit your request."
          onClose={() => setSignInOpen(false)}
          onAuthenticated={() => setSignInOpen(false)}
        />
      )}
    </>
  );
}
