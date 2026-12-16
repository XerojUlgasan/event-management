import "../../styles/booking-requests/storefront-inquiry.css";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { catalogCollections } from "@event-management/contracts/organizer-catalog";
import { MAX_BOOKING_ADDON_SERVICES } from "@event-management/contracts/limits/booking-requests";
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
  storefrontCustomerPath,
} from "../../lib/navigation/workspace-navigation";
import { ApiError } from "../../lib/http/request";
import {
  clearStorefrontInquiryDraft,
  inquiryChoices,
  inquiryCollections,
  inquiryFieldErrors,
  isInquiryCollection,
  inquiryPayload,
  inquirySelectionErrors,
  readStorefrontInquiryDraft,
  saveStorefrontInquiryDraft,
  selectInquiryListing,
  storefrontHref,
  type InquiryCollection,
  type InquiryDraft,
  type InquirySelections,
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
  InquiryCategoryCards,
  InquiryOffering,
  InquirySelectionSummary,
  StorefrontInquirySelections,
} from "./StorefrontInquirySelections";

type Stage = "selections" | "details" | "extras" | "review" | "receipt";

type EditableStage = NonNullable<InquiryDraft["editing"]>;

const steps = [
  { stage: "selections", label: "Choose" },
  { stage: "details", label: "Details" },
  { stage: "extras", label: "Extras" },
  { stage: "review", label: "Review" },
] as const;

const stageTitles: Record<Stage, string> = {
  selections: "What would you like to book?",
  details: "Tell us about your event",
  extras: "Would you like to add anything else to your booking?",
  review: "Review your booking request",
  receipt: "Inquiry sent",
};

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
  const [category, setCategory] = useState<InquiryCollection>();
  const [editingReview, setEditingReview] = useState(false);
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
  const customServiceFocus = useRef<string>(undefined);
  const reviewSnapshot = useRef<InquiryDraft>(undefined);
  const context = inquiry?.context;
  const draft = inquiry?.draft;
  const primary = draft?.primary;

  const extraCollections = inquiryCollections.filter(
    (collection) => collection !== primary?.collection,
  );

  const editSections = Boolean(current && draft && !draft.attempt && !pending);

  const stepIndex = steps.findIndex((entry) => entry.stage === stage);

  const selectedItems = draft
    ? inquiryCollections.flatMap((collection) =>
        inquiryChoices(draft.selections, collection).map((item) => ({
          collection,
          item,
          listing: items.find(
            (entry) => entry.collection === collection && entry.id === item.id,
          ),
        })),
      )
    : [];

  const isPrimary = ({ collection, item }: (typeof selectedItems)[number]) =>
    primary?.collection === collection && primary.id === item.id;

  const primaryItem = selectedItems.find(isPrimary);

  const extraItems = selectedItems.filter((entry) => !isPrimary(entry));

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

    let listingError = "";

    if (listing && isInquiryCollection(listing.collection)) {
      const sameListing =
        saved?.context.listing?.slug === listing.slug &&
        saved.context.listing.collection === listing.collection;

      const selectedListing = inquiryChoices(
        next.selections,
        listing.collection,
      ).some(({ id }) => id === listing.id);

      if (
        !restore &&
        !next.attempt &&
        (!sameListing ||
          !selectedListing ||
          (next.primary !== undefined && next.primary?.id !== listing.id))
      ) {
        const selections = selectInquiryListing(
          next.selections,
          listing,
          next.primary?.collection === "services" ? next.primary.id : undefined,
        );

        if (
          inquiryChoices(selections, listing.collection).some(
            ({ id }) => id === listing.id,
          )
        ) {
          next = {
            ...next,
            selections,
            primary: { collection: listing.collection, id: listing.id },
            editing: "details",
          };
        } else {
          listingError =
            "Remove a service from your saved request before choosing another.";
        }
      } else if (next.primary === undefined && selectedListing) {
        next = {
          ...next,
          primary: { collection: listing.collection, id: listing.id },
        };
      }
    }

    setCategory(undefined);
    setEditingReview(false);
    reviewSnapshot.current = undefined;
    setInquiry({ context: nextContext, draft: next });
    setHasSaved(saveStorefrontInquiryDraft(nextContext, next));
    setError(listingError || next.rejection || "");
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
  }, [stage, category]);

  useEffect(() => {
    if (!focusInvalid.current) return;

    focusInvalid.current = false;
    const invalidControl = stageBody.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    const collapsed = invalidControl?.closest("details");

    if (collapsed) collapsed.open = true;

    (invalidControl ?? stageTitle.current)?.focus();
  }, [validationErrors]);

  useEffect(() => {
    if (!customServiceFocus.current) return;

    document
      .getElementById(`customName-${customServiceFocus.current}`)
      ?.focus();
    customServiceFocus.current = undefined;
  }, [draft]);

  function selectionStage(draft: InquiryDraft) {
    return draft.primary?.collection === "services" ? "details" : "extras";
  }

  function errorsForStep(step: EditableStage, draft: InquiryDraft) {
    const errors =
      step === "details"
        ? inquiryFieldErrors(draft.fields, draft.selections)
        : {};

    if (step === selectionStage(draft))
      Object.assign(errors, inquirySelectionErrors(draft.selections));

    if (stage !== step || !stageBody.current) return errors;

    // Browsers can expose incomplete dates and numbers as an empty value.
    for (const control of stageBody.current.querySelectorAll<HTMLInputElement>(
      'input[type="date"], input[type="number"]',
    )) {
      if (control.validity.badInput)
        errors[control.name] =
          control.type === "date"
            ? "Choose a valid date."
            : "Enter a valid number.";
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

  function edit(nextStage: EditableStage, next = draft) {
    if (!next) return;

    save({ ...next, attempt: undefined, editing: nextStage });
    setError(next.rejection ?? "");
    setValidationErrors({});
    setCategory(undefined);
    setStage(nextStage);
  }

  function editFromReview(nextStage: EditableStage) {
    reviewSnapshot.current = draft;
    setEditingReview(true);
    edit(nextStage);
  }

  function cancelReviewEdit() {
    const previous = reviewSnapshot.current;

    if (!previous) return;

    save(previous);
    setError(previous.rejection ?? "");
    setValidationErrors({});
    setEditingReview(false);
    setCategory(undefined);
    setStage("review");
    reviewSnapshot.current = undefined;
  }

  function validateStep(step: EditableStage, draft: InquiryDraft) {
    const errors = errorsForStep(step, draft);

    if (!Object.keys(errors).length) return true;

    if (step !== stage) edit(step, draft);

    focusInvalid.current = true;
    setValidationErrors(errors);

    return false;
  }

  function review(next = draft) {
    if (
      !next ||
      !validateStep("details", next) ||
      !validateStep(selectionStage(next), next)
    )
      return;

    setError("");
    setValidationErrors({});
    setEditingReview(false);
    reviewSnapshot.current = undefined;
    save({
      ...next,
      attempt: undefined,
      editing: undefined,
      rejection: undefined,
    });
    setStage("review");
  }

  function continueFromDetails(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!draft || !validateStep("details", draft)) return;

    if (editingReview) review();
    else edit("extras");
  }

  function choosePrimary(
    nextPrimary: InquiryDraft["primary"],
    selections: InquirySelections,
  ) {
    if (!draft) return;

    const next = {
      ...draft,
      primary: nextPrimary,
      selections,
      editing: "details" as const,
    };

    if (editingReview) {
      // Recheck fields that may have become relevant when the primary changed.
      review(next);

      return;
    }

    save(next);
    setCategory(undefined);
    setValidationErrors({});
    setStage("details");
  }

  function selectListing(item: StorefrontListing, asPrimary = false) {
    if (!draft || !isInquiryCollection(item.collection)) return;

    const collection = item.collection;

    const selected = inquiryChoices(draft.selections, collection).some(
      ({ id }) => id === item.id,
    );

    if (asPrimary) {
      choosePrimary(
        { collection, id: item.id },
        selectInquiryListing(
          draft.selections,
          item,
          primary?.collection === "services" ? primary.id : undefined,
        ),
      );

      return;
    }

    if (selected) {
      removeExtra(collection, item.id);

      return;
    }

    updateSelections(selectInquiryListing(draft.selections, item));
  }

  function updateSelections(selections: InquirySelections) {
    if (draft)
      change(
        { ...draft, selections },
        stage === "details" ? "details" : "extras",
      );
  }

  function removeExtra(collection: InquiryCollection, id: string) {
    if (!draft || (primary?.collection === collection && primary.id === id))
      return;

    const selections = { ...draft.selections };

    if (collection === "packages") selections.package = undefined;

    if (collection === "venues") selections.venue = undefined;

    if (collection === "services")
      selections.services = selections.services.filter(
        (service) => service.id !== id,
      );

    if (stage === "review") {
      review({ ...draft, selections });

      return;
    }

    updateSelections(selections);
  }

  function addCustomService(asPrimary = false) {
    if (!draft) return;

    const services =
      asPrimary && primary?.collection === "services"
        ? draft.selections.services.filter(({ id }) => id !== primary.id)
        : draft.selections.services;

    if (services.length >= MAX_BOOKING_ADDON_SERVICES) return;

    const id = crypto.randomUUID();
    const selections: InquirySelections = {
      ...draft.selections,
      services: [...services, { id, name: "", custom: true }],
    };

    customServiceFocus.current = id;

    if (asPrimary) choosePrimary({ collection: "services", id }, selections);
    else updateSelections(selections);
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
      (!validateStep("details", draft) ||
        !validateStep(selectionStage(draft), draft))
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
          className="salikha-inquiry"
          initialFocus={stageTitle}
          onClose={() => {
            if (busy.current) return;

            setStage(null);
            setReceipt(null);
            setError("");
            setValidationErrors({});
            conversation?.onClose();
          }}
          title={
            <span ref={stageTitle} tabIndex={-1}>
              {stage === "selections" && category
                ? `Choose a ${catalogCollections[category].slice(0, -1).toLowerCase()}`
                : stageTitles[stage]}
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
              <div className="salikha-inquiry-actions">
                {stage === "selections" && (
                  <>
                    {category && (
                      <Button
                        variant="secondary"
                        onClick={() => setCategory(undefined)}
                      >
                        Back to categories
                      </Button>
                    )}
                    {!category && (
                      <Button
                        variant="link"
                        onClick={() => choosePrimary(null, draft.selections)}
                      >
                        Plan a custom event
                      </Button>
                    )}
                    {editingReview && (
                      <Button variant="secondary" onClick={cancelReviewEdit}>
                        Back to review
                      </Button>
                    )}
                  </>
                )}
                {stage === "details" && (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        editingReview ? cancelReviewEdit() : edit("selections")
                      }
                    >
                      {editingReview ? "Back to review" : "Back"}
                    </Button>
                    <Button
                      className="salikha-primary"
                      type="submit"
                      form={detailsFormId}
                    >
                      {editingReview ? "Save details" : "Continue to extras"}
                    </Button>
                  </>
                )}
                {stage === "extras" && (
                  <>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        editingReview ? cancelReviewEdit() : edit("details")
                      }
                    >
                      {editingReview ? "Back to review" : "Back"}
                    </Button>
                    <Button
                      className="salikha-primary"
                      onClick={() => review()}
                    >
                      {editingReview
                        ? "Save additions"
                        : extraItems.length
                          ? "Review booking request"
                          : "Skip to review"}
                    </Button>
                  </>
                )}
                {stage === "review" && (
                  <>
                    {editSections && (
                      <Button
                        variant="secondary"
                        onClick={() => edit("extras")}
                      >
                        Back
                      </Button>
                    )}
                    {!draft.attempt && !current && (
                      <ActionLink href={storefrontHref(context.organizerSlug)}>
                        Return to storefront
                      </ActionLink>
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
                        disabled={
                          Boolean(draft.rejection) ||
                          (!current && !draft.attempt)
                        }
                        onClick={() => void send()}
                      >
                        Submit Booking Request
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
          <div className="salikha-inquiry-body" ref={stageBody}>
            {stage !== "receipt" && (
              <ol
                className="salikha-inquiry-progress"
                aria-label="Booking progress"
              >
                {steps.map(({ stage: step, label }, index) => (
                  <li
                    key={step}
                    aria-current={step === stage ? "step" : undefined}
                    data-complete={index < stepIndex || undefined}
                  >
                    <span>
                      {index < stepIndex ? (
                        <Icon name="check" size={15} />
                      ) : (
                        index + 1
                      )}
                    </span>
                    {label}
                  </li>
                ))}
              </ol>
            )}
            {stage === "selections" &&
              (category ? (
                <StorefrontInquirySelections
                  key={category}
                  items={items}
                  selections={draft.selections}
                  collections={[category]}
                  primary
                  replacingService={primary?.collection === "services"}
                  onSelect={(item) => selectListing(item, true)}
                  onCustomService={() => addCustomService(true)}
                />
              ) : (
                <>
                  <p className="salikha-note">
                    Choose one to start. You can add more later.
                  </p>
                  <InquiryCategoryCards items={items} onChoose={setCategory} />
                </>
              ))}
            {stage === "details" && (
              <>
                <form
                  id={detailsFormId}
                  className="salikha-inquiry-form"
                  noValidate
                  onSubmit={continueFromDetails}
                >
                  <InquiryReviewSection
                    title="Primary selection"
                    action="Change"
                    onEdit={() => edit("selections")}
                  >
                    {primaryItem ? (
                      <InquiryDisplayItem {...primaryItem} />
                    ) : (
                      <p className="salikha-note">Custom event</p>
                    )}
                  </InquiryReviewSection>
                  <StorefrontInquiryFields
                    fields={draft.fields}
                    errors={validationErrors}
                    catalogVenue={draft.selections.venue?.name}
                    onChange={(fields) =>
                      change({ ...draft, fields }, "details")
                    }
                  />
                  {primary?.collection === "services" && (
                    <>
                      <InquirySelectionSummary
                        selections={{ services: draft.selections.services }}
                        heading="Selected services"
                        protectedService={primary.id}
                        errors={validationErrors}
                        onChange={({ services }) =>
                          updateSelections({ ...draft.selections, services })
                        }
                      />
                    </>
                  )}
                </form>
                {primary?.collection === "services" && (
                  <details className="salikha-inquiry-more">
                    <summary>Choose more services</summary>
                    <StorefrontInquirySelections
                      items={items.filter(
                        ({ id, collection }) =>
                          collection !== "services" || id !== primary.id,
                      )}
                      selections={draft.selections}
                      collections={["services"]}
                      onSelect={selectListing}
                      onCustomService={() => addCustomService()}
                    />
                  </details>
                )}
              </>
            )}
            {stage === "extras" && (
              <>
                <p className="salikha-note">
                  Choose any additions or continue to review.
                </p>
                <StorefrontInquirySelections
                  items={items}
                  selections={draft.selections}
                  collections={extraCollections}
                  onSelect={selectListing}
                  onCustomService={() => addCustomService()}
                />
                {extraItems
                  .filter(
                    ({ collection }) =>
                      collection !== "services" ||
                      primary?.collection === "services",
                  )
                  .map((entry) => (
                    <InquiryDisplayItem
                      key={entry.item.id}
                      {...entry}
                      onRemove={() =>
                        removeExtra(entry.collection, entry.item.id)
                      }
                    />
                  ))}
                {primary?.collection !== "services" &&
                  draft.selections.services.length > 0 && (
                    <InquirySelectionSummary
                      selections={{ services: draft.selections.services }}
                      heading="Selected services"
                      errors={validationErrors}
                      onChange={({ services }) =>
                        updateSelections({ ...draft.selections, services })
                      }
                    />
                  )}
              </>
            )}
            {stage === "review" && (
              <>
                <InquiryReviewSection
                  title="Primary selection"
                  onEdit={
                    editSections
                      ? () => editFromReview("selections")
                      : undefined
                  }
                >
                  {primaryItem ? (
                    <InquiryDisplayItem {...primaryItem} />
                  ) : (
                    <p className="salikha-note">Custom event</p>
                  )}
                </InquiryReviewSection>
                <InquiryReviewSection
                  title="Event details"
                  onEdit={
                    editSections ? () => editFromReview("details") : undefined
                  }
                >
                  <InquiryFieldReview draft={draft} />
                </InquiryReviewSection>
                <InquiryReviewSection
                  title="Additional selections"
                  onEdit={
                    editSections ? () => editFromReview("extras") : undefined
                  }
                >
                  {extraItems.length ? (
                    extraItems.map((entry) => (
                      <InquiryDisplayItem
                        key={entry.item.id}
                        {...entry}
                        onRemove={
                          editSections
                            ? () => removeExtra(entry.collection, entry.item.id)
                            : undefined
                        }
                      />
                    ))
                  ) : (
                    <p className="salikha-note">No extras selected.</p>
                  )}
                </InquiryReviewSection>
                <InquiryReviewSection title="Booking summary">
                  <p className="salikha-inquiry-quote">
                    <Icon name="info" size={19} />
                    The organizer will check availability and send a quote. Your
                    request doesn’t reserve a date.
                  </p>
                </InquiryReviewSection>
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

function InquiryReviewSection({
  title,
  action = "Edit",
  onEdit,
  children,
}: {
  title: string;
  action?: string;
  onEdit?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="salikha-inquiry-review-section">
      <div className="salikha-inquiry-section-heading">
        <h3>{title}</h3>
        {onEdit && (
          <Button
            variant="link"
            aria-label={`${action} ${title.toLowerCase()}`}
            onClick={onEdit}
          >
            {action}
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

function InquiryDisplayItem({
  item,
  listing,
  collection,
  onRemove,
}: {
  item: { name: string; requestedHours?: string; notes?: string };
  listing?: StorefrontListing;
  collection: InquiryCollection;
  onRemove?: () => void;
}) {
  return (
    <div className="salikha-inquiry-display-item">
      <InquiryOffering
        item={{ name: item.name || "Custom service" }}
        listing={listing}
        collection={collection}
      />
      {onRemove && (
        <Button
          variant="plain"
          className="salikha-inquiry-remove"
          icon="close"
          onClick={onRemove}
          aria-label={`Remove ${item.name}`}
        />
      )}
      {(item.requestedHours || item.notes) && (
        <span className="salikha-note salikha-inquiry-display-notes">
          {[
            item.requestedHours && `${item.requestedHours} hr requested`,
            item.notes,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
    </div>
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

  const venue = selections.venue
    ? ""
    : fields.venueMode === "outside"
      ? "I have a venue"
      : fields.venueMode === "need_venue"
        ? "I still need a venue"
        : "";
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
