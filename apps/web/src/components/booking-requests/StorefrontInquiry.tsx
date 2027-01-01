import "../../styles/booking-requests/storefront-inquiry.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ActionLink,
  Badge,
  Button,
  Dialog,
  Icon,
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
  applyStorefrontEstimate,
  clearStorefrontInquiryDraft,
  inquiryFieldErrors,
  inquiryPayload,
  isInquiryCollection,
  newInquiryDay,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  selectInquiryListing,
  storefrontHref,
  type InquiryDraft,
  type StorefrontEstimateChoices,
  type StorefrontInquiryContext,
  type StorefrontIntent,
} from "../../lib/services/salikha/storefront-intent";
import { canUseCustomerWorkspace } from "../app/routes";
import { AuthDialog } from "../auth/AuthDialog";
import { BookingWizard } from "./BookingWizard";
import {
  bookingWizardDay,
  chooseInquiryPackage,
  inquiryChoicesAreShared,
  shareInquiryDay,
} from "./booking-wizard-day";

const bookLabels = {
  packages: "Inquire about this package",
  services: "Inquire about this service",
  venues: "Inquire about this venue",
  showcases: "Plan a custom event",
};

function newDraft(
  items: readonly StorefrontListing[],
  listing?: StorefrontListing,
  estimate?: StorefrontEstimateChoices,
): InquiryDraft {
  let day = newInquiryDay();

  if (listing && estimate?.collection === listing.collection)
    day = applyStorefrontEstimate(day, listing, estimate);
  else if (listing?.collection === "packages")
    day = chooseInquiryPackage(
      day,
      listing,
      bookingWizardDay(day, items),
      items,
    );
  else if (listing && isInquiryCollection(listing.collection))
    day.selections = selectInquiryListing(day.selections, listing);

  return {
    applyToAll: true,
    dayChoiceVersion: 2,
    fromEstimate: estimate ? true : undefined,
    fields: {
      eventType: "",
      contactName: "",
      phoneNumber: "",
      timeZone: "Asia/Manila",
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
  estimateChoices,
  initialEstimate,
  renderActions,
  unavailableIntent,
  conversation,
}: {
  organizer?: Pick<PublicOrganizer, "id" | "slug" | "name">;
  listing?: StorefrontListing;
  items?: readonly StorefrontListing[];
  resume?: boolean;
  autoOpen?: boolean;
  estimateChoices?: StorefrontEstimateChoices;
  initialEstimate?: StorefrontEstimateChoices;
  renderActions?: (hero: ReactNode, estimate?: ReactNode) => ReactNode;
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
  const [reset, resetWizard] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const busy = useRef(false);
  const context = inquiry?.context;
  // Listings with their own inquiry label only appear on their detail page.
  const listingCta =
    !!current &&
    !unavailableIntent &&
    !!listing &&
    listing.collection !== "showcases";
  const draft = inquiry?.draft;
  const customerAccount = profile ? canUseCustomerWorkspace(profile) : false;
  const accountMismatch = Boolean(
    draft?.attempt && draft.attempt.customerId !== profile?.id,
  );
  function openInquiry(restore = false, estimate?: StorefrontEstimateChoices) {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    const nextContext = current ?? saved?.context;

    if (!nextContext || (unavailableIntent && !saved)) return;

    // Explicit resumes and pending submissions must keep their original payload.
    const freshCustom =
      !restore &&
      !conversation &&
      !unavailableIntent &&
      !listingCta &&
      !saved?.draft.attempt;
    let next =
      !freshCustom && saved ? saved.draft : newDraft(items, listing, estimate);

    if (!restore && saved && !next.attempt && listing) {
      const first = next.days[0];
      const shared = inquiryChoicesAreShared(next);

      const applyToDays = (
        choice: InquiryDraft["days"][number],
        keepDayItems = true,
      ) =>
        next.days.map((day, index) =>
          index === 0
            ? choice
            : shared
              ? shareInquiryDay(choice, day, items, keepDayItems)
              : day,
        );

      if (estimate?.collection === listing.collection) {
        const packageEstimate = estimate.collection === "packages";
        const days = applyToDays(
          applyStorefrontEstimate(first, listing, estimate),
          !packageEstimate,
        );

        const replacedChoices =
          packageEstimate &&
          next.days.some((day, index) => {
            if (index > 0 && !shared) return false;

            const previous = day.selections;
            const replacement = days[index];

            return Boolean(
              (previous.venue &&
                previous.venue.id !== replacement.selections.venue?.id) ||
              previous.services.some((service) => {
                const kept = replacement.selections.services.find(
                  (entry) => entry.id === service.id,
                );

                return (
                  !kept ||
                  kept.requestedHours !== service.requestedHours ||
                  kept.requestedPax !== service.requestedPax ||
                  kept.notes !== service.notes ||
                  (kept.addonQuantities?.length ?? 0) !==
                    (service.addonQuantities?.length ?? 0) ||
                  (service.addonQuantities ?? []).some(
                    (addon) =>
                      !kept.addonQuantities?.some(
                        (entry) =>
                          entry.addonId === addon.addonId &&
                          entry.quantity === addon.quantity,
                      ),
                  )
                );
              }) ||
              (previous.package && previous.package.id !== listing.id) ||
              (day.guestCount && day.guestCount !== replacement.guestCount) ||
              previous.packageAddons?.some(
                (old) =>
                  !replacement.selections.packageAddons?.some(
                    (addon) =>
                      addon.addonId === old.addonId &&
                      addon.quantity === old.quantity,
                  ),
              ),
            );
          });

        next = {
          ...next,
          fromEstimate: true,
          replacedChoices: replacedChoices || undefined,
          days,
        };
      } else if (!estimate && listing.collection === "packages") {
        const selected = chooseInquiryPackage(
          first,
          listing,
          bookingWizardDay(first, items),
          items,
        );

        if (selected !== first) {
          next = {
            ...next,
            fromEstimate: undefined,
            replacedChoices: undefined,
            days: applyToDays(selected),
          };
        }
      } else if (
        !estimate &&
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
    }

    setInquiry({ context: nextContext, draft: next });
    const stored = saveStorefrontInquiryDraft(nextContext, next);

    setHasSaved(stored);

    if (stored && estimate && !restore && !conversation) {
      const url = new URL(window.location.href);
      url.searchParams.set("inquiry", "resume");
      url.searchParams.delete("estimate");
      window.history.replaceState(window.history.state, "", url);
    }

    setError(next.rejection ?? "");
    setStage(restore && next.attempt ? "review" : "details");
  }
  useEffect(() => {
    if (!intent) return;

    const saved = readStorefrontInquiryDraft(intent, current);
    setHasSaved(Boolean(saved));

    if (resume && saved) openInquiry(true);
    else if (autoOpen && current) openInquiry(false, initialEstimate);
  }, [resume, autoOpen]);
  function save(next: InquiryDraft) {
    if (!context) return false;

    setInquiry({ context, draft: next });
    const saved = saveStorefrontInquiryDraft(context, next);

    if (saved) setHasSaved(true);

    return saved;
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
      setError("Check your event days and selections before sending.");
      resetWizard((value) => value + 1);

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
        resetWizard((value) => value + 1);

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
        resetWizard((value) => value + 1);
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

  function close() {
    if (busy.current) return;

    if (draft?.fromEstimate && !conversation) {
      const url = new URL(window.location.href);

      if (url.searchParams.get("inquiry") === "resume") {
        url.searchParams.delete("inquiry");
        window.history.replaceState(window.history.state, "", url);
      }
    }

    setStage(null);
    setReceipt(null);
    setError("");
    conversation?.onClose();
  }

  if ((!current || unavailableIntent) && !hasSaved && !stage)
    return renderActions?.(null) ?? null;

  const estimateAction =
    listingCta && estimateChoices?.collection === listing?.collection ? (
      <Button onClick={() => openInquiry(false, estimateChoices)}>
        Inquire with this estimate <Icon name="arrow" size={18} />
      </Button>
    ) : undefined;

  const hero = !conversation && (current || hasSaved) && (
    <Button
      className="salikha-primary"
      icon={listingCta ? undefined : "message"}
      onClick={() => openInquiry()}
    >
      {!current || unavailableIntent
        ? "Open saved inquiry"
        : listing
          ? bookLabels[listing.collection]
          : "Plan a custom event"}
      {listingCta && <Icon name="arrow" size={18} />}
    </Button>
  );

  return (
    <>
      {renderActions
        ? renderActions(hero, estimateAction)
        : (estimateAction ?? hero)}
      {stage && stage !== "receipt" && context && draft && (
        <BookingWizard
          key={reset}
          draft={draft}
          onChange={(next) => {
            if (!draft.attempt && !busy.current) save(next);
          }}
          items={items}
          organizerSlug={context.organizerSlug}
          organizerName={context.organizerName}
          error={error}
          pending={pending}
          initialReview={stage === "review"}
          readOnly={Boolean(draft.attempt)}
          onClose={close}
          selectionStatus={
            !current ? (
              <ActionLink href={storefrontHref(context.organizerSlug)}>
                Return to storefront
              </ActionLink>
            ) : undefined
          }
          reviewAction={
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
                Submit Booking Request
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
      {stage === "receipt" && context && receipt && (
        <Dialog
          className="salikha-inquiry"
          title="Inquiry sent"
          onClose={close}
          actions={
            <>
              {conversation ? (
                <Button onClick={close}>Back to conversation</Button>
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
        >
          <Badge tone="info">Under review</Badge>
          <p>{context.organizerName} received your inquiry.</p>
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
