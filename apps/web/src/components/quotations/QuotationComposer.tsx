import { InquirySelections } from "../booking-requests/InquirySelections";
import { BookingOfferAddons } from "../booking-requests/BookingOfferAddons";
import type { InquiryQuoteContext } from "./InquiryQuoteSummary";
import { QuotationEventScope } from "./QuotationEventScope";
import { InquiryQuoteLayout } from "./InquiryQuoteLayout";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  FormField,
  Icon,
  Input,
  Textarea,
  useNotifications,
} from "@event-management/ui";
import {
  MAX_QUOTATION_AMOUNT_MINOR,
  MAX_QUOTATION_DESCRIPTION_LENGTH,
  MAX_QUOTATION_ITEMS,
  hasPricedQuotationItem,
  MAX_QUOTATION_REASON_LENGTH,
  type Quotation,
  type QuotationItem,
  type QuotationPreparation,
  type SendQuotationInput,
} from "@event-management/contracts/quotations";
import { CapacityNotice } from "../booking-requests/BookingRequestDisplay";
import { getOrganizerInquiry } from "../../lib/data/booking-requests/organizer-operations";
import {
  getAdminBookingRequest,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import {
  prepareQuotation,
  saveQuotationDraft,
  sendQuotation,
} from "../../lib/data/quotations/quotations";
import {
  adjustmentForEditing,
  matchesSentQuotation,
  quotationServicePricingLabel,
  type QuoteAdjustment,
} from "../../lib/data/quotations/quote-arrangements";
import { ApiError } from "../../lib/http/request";
import { useRequestGeneration } from "../../lib/pagination/use-request-generation";
import {
  bookingHoursLabel,
  centavosToPesos,
  formatPesosFromMinor,
  formatSignedPesosFromMinor,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";

function chargeAmount(
  line: Pick<QuotationItem, "amountMinor" | "direction" | "addon">,
) {
  if (line.amountMinor === null || line.addon?.requiresRemoval)
    return "Incomplete";

  return formatSignedPesosFromMinor(
    line.direction === "deduct" ? -line.amountMinor : line.amountMinor,
  );
}

function quotationAmounts(base: number, items: QuotationItem[]) {
  const additions = items.reduce(
    (sum, line) =>
      sum + (line.direction === "add" ? (line.amountMinor ?? 0) : 0),
    0,
  );

  const deductions = items.reduce(
    (sum, line) =>
      sum + (line.direction === "deduct" ? (line.amountMinor ?? 0) : 0),
    0,
  );

  const total = base + additions - deductions;

  return { base, additions, deductions, total };
}

function QuotationAmounts({
  base,
  additions,
  deductions,
  total,
  incomplete,
}: ReturnType<typeof quotationAmounts> & { incomplete: boolean }) {
  return (
    <>
      <div className="quotation-math" aria-live="polite">
        <div>
          <span>Package base</span>
          <span>{formatPesosFromMinor(base)}</span>
        </div>
        <div>
          <span>Additions</span>
          <span>{formatSignedPesosFromMinor(additions)}</span>
        </div>
        <div>
          <span>Deductions</span>
          <span className="quotation-amount-deduct">
            {formatSignedPesosFromMinor(-deductions)}
          </span>
        </div>
        <div className="quotation-math-grand">
          <span>Offer total</span>
          <span>{incomplete ? "Incomplete" : formatPesosFromMinor(total)}</span>
        </div>
      </div>
      {!incomplete && (total < 0 || total > MAX_QUOTATION_AMOUNT_MINOR) && (
        <p className="quotation-negative-warn" role="alert">
          {total < 0
            ? "The total is below zero. Raise an amount or remove a deduction before sending."
            : "The total exceeds the maximum quotation amount. Adjust the charges before sending."}
        </p>
      )}
    </>
  );
}

const adjustmentOptions = [
  { direction: "add", kind: "addition", icon: "plus", label: "Add a fee" },
  {
    direction: "deduct",
    kind: "deduction",
    icon: "minus",
    label: "Apply a discount",
  },
] as const;

function QuotationAdjustmentFields({
  line,
  onChange,
  descriptionError,
}: {
  line: QuoteAdjustment;
  onChange: (patch: Partial<QuoteAdjustment>) => void;
  descriptionError?: string;
}) {
  const directionGroup = useId();

  return (
    <div className="quotation-adjustment-fields">
      <FormField
        label="Description"
        className="quotation-adjustment-description"
        error={descriptionError}
      >
        {(props) => (
          <Input
            {...props}
            maxLength={MAX_QUOTATION_DESCRIPTION_LENGTH}
            value={line.description}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        )}
      </FormField>
      <FormField label="Amount (PHP)">
        {(props) => (
          <Input
            {...props}
            type="number"
            inputMode="decimal"
            min="0.01"
            step="0.01"
            max={centavosToPesos(MAX_QUOTATION_AMOUNT_MINOR)}
            value={centavosToPesos(line.amountMinor) || ""}
            onChange={(event) =>
              onChange({
                amountMinor: pesosToCentavos(Number(event.target.value)),
              })
            }
          />
        )}
      </FormField>
      <fieldset className="quotation-adjustment-direction">
        <legend className="sr-only">Effect on the total</legend>
        <div className="quotation-adjustment-options">
          {adjustmentOptions.map(({ direction, kind, icon, label }) => (
            <label key={direction} title={label}>
              <Input
                variant="plain"
                type="radio"
                name={directionGroup}
                value={direction}
                aria-label={label}
                checked={line.direction === direction}
                onChange={() => onChange({ direction, kind })}
              />
              <span>
                <Icon name={icon} />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

type Operation = "prepare" | "send" | "package" | "draft";

export function QuotationComposer({
  inquiryQuote,
  bookingId,
  currentOffer,
  organizerId,
  bookingRevision,
  planningRevision = 0,
  onCancel,
  onSent,
  onRefresh,
  onOfferChanged,
  onBusyChange,
  onDraftSaved,
  versionAction,
}: {
  bookingId: string;
  inquiryQuote?: InquiryQuoteContext;
  organizerId?: string;
  bookingRevision?: string;
  planningRevision?: number;
  currentOffer: Quotation | null;
  onCancel: () => void;
  onSent: (quotation: Quotation) => void;
  onRefresh: () => Promise<void>;
  onOfferChanged: () => void;
  onBusyChange: (busy: boolean) => void;
  onDraftSaved?: () => void;
  versionAction?: ReactNode;
}) {
  const { notify, notifyError } = useNotifications();
  const [inquiry, setInquiry] = useState<BookingRequest>();
  const [preparation, setPreparation] = useState<QuotationPreparation>();
  const [preparedPlanningRevision, setPreparedPlanningRevision] =
    useState(planningRevision);
  const [localManualItems, setLocalManualItems] = useState<QuoteAdjustment[]>();
  const [localRepriceItems, setLocalRepriceItems] = useState<string[]>();
  const [editing, setEditing] = useState<QuoteAdjustment | null>(null);
  const [applyAttempted, setApplyAttempted] = useState(false);
  const [terms, setTerms] = useState<string>();
  const [localReason, setReason] = useState<string>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [needsReview, setNeedsReview] = useState(false);
  const [draftConflict, setDraftConflict] = useState(false);
  const [offerConflict, setOfferConflict] = useState(false);
  const [error, setError] = useState("");
  const [reviewMessage, setReviewMessage] = useState("");
  const generation = useRequestGeneration();
  const inFlight = useRef<Operation | null>(null);
  const sourceKey = JSON.stringify([
    planningRevision,
    bookingRevision,
    currentOffer?.id,
    currentOffer?.updatedAt,
  ]);
  const requestedSource = useRef(sourceKey);
  const attempt = useRef<{ contents: string; requestId: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reviewBookingRef = useRef<HTMLButtonElement>(null);
  const focusSentAction = useRef(false);
  const editorOpener = useRef<HTMLButtonElement>(null);
  const editorRef = useRef<HTMLElement>(null);
  const composerId = useId();
  const editorId = useId();

  function begin(kind: Operation) {
    if (inFlight.current) return null;

    inFlight.current = kind;
    setOperation(kind);
    onBusyChange(true);
    const ticket = generation.current();

    return () => generation.isCurrent(ticket);
  }

  function finish() {
    inFlight.current = null;
    setOperation(null);
    onBusyChange(false);
  }

  async function loadPreparation(
    refresh = false,
    selectedReprices: string[] | null | undefined = localRepriceItems,
  ) {
    const isCurrent = begin("prepare");

    if (!isCurrent) return;

    requestedSource.current = sourceKey;
    setError("");

    try {
      if (refresh) await onRefresh();

      if (!isCurrent()) return;

      const [{ preparation: next }, { bookingRequest }] = await Promise.all([
        prepareQuotation(bookingId, organizerId, selectedReprices ?? undefined),
        organizerId
          ? getOrganizerInquiry(organizerId, bookingId)
          : getAdminBookingRequest(bookingId),
      ]);

      if (!isCurrent()) return;

      setPreparation(next);
      setPreparedPlanningRevision(planningRevision);

      if (organizerId) setInquiry(bookingRequest);

      const remoteDraftChanged =
        preparation && next.draft?.revision !== preparation.draft?.revision;
      const hasLocalEdits =
        localManualItems !== undefined ||
        localRepriceItems !== undefined ||
        terms !== undefined ||
        localReason !== undefined ||
        dialogOpen;
      const competingDraft = remoteDraftChanged && hasLocalEdits;

      if (competingDraft) setDraftConflict(true);

      setNeedsReview(
        bookingRequest.updatedAt !== next.expectedBookingUpdatedAt,
      );
      const previousOffer = preparation
        ? preparation.currentOffer
        : currentOffer;
      const offerChanged =
        previousOffer?.id !== next.currentOffer?.id ||
        previousOffer?.updatedAt !== next.currentOffer?.updatedAt;

      if (offerChanged) {
        if (inquiryQuote?.arrangementEditor && preparation && hasLocalEdits)
          setOfferConflict(true);

        if (!inquiryQuote?.arrangementEditor && !next.draft) setReason("");

        onOfferChanged();
      }

      if (
        refresh ||
        offerChanged ||
        competingDraft ||
        planningRevision !== preparedPlanningRevision
      ) {
        setReviewMessage(
          competingDraft
            ? "Another editor updated the saved draft while you were editing."
            : offerChanged
              ? "The latest offer changed. Review the current offer and these charges before sending."
              : "Review the refreshed arrangements and charges before sending.",
        );
      }

      return next;
    } catch (cause) {
      if (isCurrent()) {
        const message = notifyError(cause, "Unable to prepare the quotation.");
        setError(message);

        if (preparation) setNeedsReview(true);

        if (refresh) throw new Error(message);
      }
    } finally {
      if (isCurrent()) finish();
    }
  }

  useEffect(() => {
    if (!inquiryQuote?.arrangementEditor) headingRef.current?.focus();

    void loadPreparation();

    return () => {
      generation.bump();
      inFlight.current = null;
    };
  }, []);

  useEffect(() => {
    if (sourceKey !== requestedSource.current && !operation)
      void loadPreparation();
  }, [sourceKey, operation]);

  const editingId = editing?.id;

  useEffect(() => {
    if (editingId) editorRef.current?.focus();
  }, [editingId]);

  function closeEditor() {
    setEditing(null);
    setApplyAttempted(false);
    editorOpener.current?.focus();
  }

  const generatedItems =
    preparation?.items.filter(
      (line) =>
        !!line.addon ||
        ("type" in line && !!line.type && line.type !== "adjustment"),
    ) ?? [];

  const manualItems =
    localManualItems ??
    (
      preparation?.draft?.items ??
      preparation?.items.filter(
        (line) =>
          !line.addon &&
          (!("type" in line) || !line.type || line.type === "adjustment"),
      ) ??
      []
    ).map((line) =>
      adjustmentForEditing(
        line as import("@event-management/contracts/quotations").QuotationItemInput,
      ),
    );

  const repriceItems = preparation?.repriceItems ?? [];
  const modern = !!preparation?.expectedPricingRevision;

  const adjustmentInputs = manualItems.map((line) =>
    modern
      ? {
          id: line.id,
          type: "adjustment" as const,
          catalogItemId: null,
          description: line.description,
          eventDayIds: line.eventDayIds,
          direction: line.direction,
          amountMinor: line.amountMinor,
        }
      : {
          id: line.id,
          description: line.description,
          direction: line.direction,
          kind: line.kind,
          amountMinor: line.amountMinor,
          serviceId: null,
          eventDayId: line.eventDayIds[0] ?? null,
        },
  );

  const reason = localReason ?? preparation?.draft?.revisionReason ?? "";
  const quoteTerms =
    terms ??
    preparation?.draft?.terms ??
    (preparation?.draft ? "" : (preparation?.scope?.terms ?? ""));

  const missingDay = manualItems.some((line) =>
    line.eventDayIds.some(
      (dayId) => !preparation?.scope?.days.some(({ id }) => id === dayId),
    ),
  );

  const items: QuotationItem[] = [...generatedItems, ...adjustmentInputs];
  const amounts = quotationAmounts(preparation?.baseAmountMinor ?? 0, items);
  const { total } = amounts;

  const incomplete = generatedItems.some(
    (line) => line.amountMinor === null || line.addon?.requiresRemoval,
  );

  const missingPrice =
    preparation?.packageId === null && !hasPricedQuotationItem(items);
  const blockers = preparation?.blockers ?? [];

  const requiresReview =
    needsReview ||
    draftConflict ||
    offerConflict ||
    Boolean(preparation && planningRevision !== preparedPlanningRevision) ||
    Boolean(
      bookingRevision &&
      preparation &&
      bookingRevision !== preparation.expectedBookingUpdatedAt,
    );

  const canSend =
    !!preparation &&
    blockers.length === 0 &&
    !incomplete &&
    !missingPrice &&
    !requiresReview &&
    !operation &&
    !editing &&
    !dialogOpen &&
    !missingDay &&
    items.length <= MAX_QUOTATION_ITEMS &&
    total >= 0 &&
    total <= MAX_QUOTATION_AMOUNT_MINOR &&
    (!preparation.currentOffer || !!reason.trim());

  function workingDraft(
    preparation: QuotationPreparation,
  ): Omit<SendQuotationInput, "requestId"> {
    return {
      ...(organizerId
        ? { expectedDraftRevision: preparation.draft?.revision ?? null }
        : {}),
      expectedPricingRevision: preparation.expectedPricingRevision,
      ...(modern ? { repriceItems } : {}),
      expectedBookingUpdatedAt: preparation.expectedBookingUpdatedAt,
      packageId: preparation.packageId,
      expectedPackageUpdatedAt: preparation.expectedPackageUpdatedAt,
      currentOffer: preparation.currentOffer,
      expectedScopeRevision: preparation.expectedScopeRevision,
      ...(preparation.scope ? { terms: quoteTerms.trim() || null } : {}),
      revisionReason: preparation.currentOffer ? reason.trim() || null : null,
      items: adjustmentInputs,
    };
  }

  async function saveDraft() {
    if (
      !organizerId ||
      !preparation ||
      requiresReview ||
      editing ||
      dialogOpen ||
      missingDay ||
      items.length > MAX_QUOTATION_ITEMS
    )
      return;

    const isCurrent = begin("draft");

    if (!isCurrent) return;

    setError("");

    try {
      const { draft } = await saveQuotationDraft(
        bookingId,
        workingDraft(preparation),
        organizerId,
      );

      if (isCurrent()) {
        setPreparation({ ...preparation, draft });
        setLocalManualItems(undefined);
        setLocalRepriceItems(undefined);
        setTerms(undefined);
        setReason(undefined);
        notify("Private quotation draft saved.");
        onDraftSaved?.();
      }
    } catch (cause) {
      if (isCurrent()) {
        setError(notifyError(cause, "Unable to save the draft."));

        if (cause instanceof ApiError && cause.status === 409)
          setNeedsReview(true);
      }
    } finally {
      if (isCurrent()) finish();
    }
  }

  async function send() {
    if (!canSend || !preparation) return;

    const isCurrent = begin("send");

    if (!isCurrent) return;

    const body = workingDraft(preparation);
    const contents = JSON.stringify(body);

    if (attempt.current?.contents !== contents) {
      attempt.current = { contents, requestId: crypto.randomUUID() };
    }

    setError("");
    setReviewMessage("");

    try {
      const { quotation } = await sendQuotation(
        bookingId,
        {
          ...body,
          requestId: attempt.current.requestId,
        },
        organizerId,
      );

      if (isCurrent()) {
        if (inquiryQuote?.arrangementEditor && quotation.status === "sent") {
          focusSentAction.current = true;
          setPreparation({
            ...preparation,
            scope: quotation.scope ?? preparation.scope,
            items: quotation.items,
            currentOffer: { id: quotation.id, updatedAt: quotation.updatedAt },
            draft: null,
            repriceItems: [],
          });
          setLocalRepriceItems(undefined);
          setLocalManualItems(undefined);
          setTerms(undefined);
          setReason(undefined);
        }

        notify("Quotation sent.");
        onSent(quotation);
      }
    } catch (cause) {
      if (!isCurrent()) return;

      setError(notifyError(cause, "Unable to send the quotation."));

      if (cause instanceof ApiError && cause.status === 409)
        setNeedsReview(true);
    } finally {
      if (isCurrent()) finish();
    }
  }

  const addingManual =
    !!editing && !manualItems.some((line) => line.id === editing.id);

  const inlineEditor = editing && (
    <section
      ref={editorRef}
      id={editorId}
      className="quotation-inline-editor quotation-inline-charge"
      tabIndex={-1}
      aria-labelledby={`${editorId}-title`}
    >
      <h3 id={`${editorId}-title`}>
        {addingManual ? "Add a fee or discount" : "Edit fee or discount"}
      </h3>
      <QuotationAdjustmentFields
        line={editing}
        onChange={(patch) => {
          setEditing({ ...editing, ...patch });

          if (patch.description !== undefined) setApplyAttempted(false);
        }}
        descriptionError={
          applyAttempted && !editing.description.trim()
            ? "A description is required."
            : undefined
        }
      />
      <div className="quotation-actions quotation-actions-start">
        <Button variant="secondary" size="small" onClick={closeEditor}>
          Cancel adjustment
        </Button>
        <Button
          size="small"
          onClick={() => {
            if (
              !editing.description.trim() ||
              !Number.isSafeInteger(editing.amountMinor) ||
              editing.amountMinor <= 0 ||
              editing.amountMinor > MAX_QUOTATION_AMOUNT_MINOR
            ) {
              setApplyAttempted(true);

              return;
            }

            setLocalManualItems(
              addingManual
                ? [...manualItems, editing]
                : manualItems.map((line) =>
                    line.id === editing.id ? editing : line,
                  ),
            );
            closeEditor();
          }}
        >
          Apply
        </Button>
      </div>
    </section>
  );

  const offerAddons = inquiryQuote && preparation && !modern && (
    <BookingOfferAddons
      booking={inquiry ?? inquiryQuote.booking}
      organizer={inquiryQuote.organizer}
      includedServices={inquiryQuote.includedServices}
      disabled={!!operation || !!editing || dialogOpen}
      showAmounts={false}
      onBusyChange={(busy) => {
        if (busy) begin("package");
        else if (inFlight.current === "package") finish();
      }}
      onChanged={async (updated) => {
        inquiryQuote.onChanged(updated);
        setInquiry(updated);
        finish();
        await loadPreparation();
      }}
    />
  );

  const sent = !!(
    preparation &&
    !preparation.draft &&
    repriceItems.length === 0 &&
    !reason.trim() &&
    matchesSentQuotation(
      currentOffer,
      preparation,
      items,
      quoteTerms.trim() || null,
    )
  );

  useEffect(() => {
    if (sent && focusSentAction.current) {
      focusSentAction.current = false;
      reviewBookingRef.current?.focus();
    }
  }, [sent]);

  if (inquiryQuote?.arrangementEditor) {
    const scope = preparation?.scope;
    const revising = !!preparation?.currentOffer && !sent;
    const editable = !operation;

    return (
      <section className="quotation-stack" aria-label="Inquiry quote editor">
        {operation === "prepare" && (
          <p role="status">
            {preparation ? "Refreshing quote…" : "Loading quote…"}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {reviewMessage && !sent && <p role="status">{reviewMessage}</p>}
        {((requiresReview && !draftConflict && !offerConflict) ||
          (error && !preparation)) && (
          <div className="quote-controls">
            <Button
              variant="secondary"
              disabled={!!operation}
              onClick={() => void loadPreparation(true).catch(() => {})}
            >
              Refresh and review
            </Button>
          </div>
        )}
        {draftConflict && (
          <section className="quote-conflict" aria-label="Saved draft changed">
            <h2>Saved draft changed</h2>
            <p role="alert">
              Review the saved draft before choosing how to continue.
            </p>
            {preparation?.draft ? (
              <>
                <ul>
                  {preparation.draft.items.map((item) => (
                    <li key={item.id}>
                      {item.description} · {chargeAmount(item)}
                      {(item.eventDayIds?.length || item.eventDayId) && (
                        <>
                          {" "}
                          ·{" "}
                          {(
                            item.eventDayIds ??
                            (item.eventDayId ? [item.eventDayId] : [])
                          )
                            .map(
                              (id) =>
                                scope?.days.find((day) => day.id === id)
                                  ?.date ?? "Removed event day",
                            )
                            .join(", ")}
                        </>
                      )}
                    </li>
                  ))}
                  {preparation.draft.items.length === 0 && (
                    <li>No fees or discounts</li>
                  )}
                </ul>
                {preparation.draft.terms && (
                  <p>Terms: {preparation.draft.terms}</p>
                )}
                {preparation.draft.revisionReason && (
                  <p>Revision reason: {preparation.draft.revisionReason}</p>
                )}
              </>
            ) : (
              <p>The private draft was cleared.</p>
            )}
            <div className="quote-controls">
              <Button
                type="button"
                variant="secondary"
                disabled={dialogOpen || !!operation}
                onClick={() => {
                  setLocalManualItems(undefined);
                  setLocalRepriceItems(undefined);
                  setTerms(undefined);
                  setReason(undefined);
                  setDraftConflict(false);
                  void loadPreparation(false, null);
                }}
              >
                Use saved draft
              </Button>
              <Button
                type="button"
                disabled={dialogOpen || !!operation}
                onClick={() => setDraftConflict(false)}
              >
                Keep my edits instead
              </Button>
            </div>
          </section>
        )}
        {offerConflict && (
          <section
            className="quote-conflict"
            aria-label="Current offer changed"
          >
            <h2>Current offer changed</h2>
            <p role="alert">Review the latest sent quote before revising it.</p>
            <div className="quote-controls">
              {versionAction}
              <Button
                type="button"
                disabled={dialogOpen || !!operation}
                onClick={() => setOfferConflict(false)}
              >
                Revise latest quote
              </Button>
            </div>
          </section>
        )}
        {preparation && scope && (
          <InquiryQuoteLayout
            scope={scope}
            dayBlockers={preparation.dayBlockers}
            organizerSlug={inquiryQuote.organizer.slug}
            base={amounts.base}
            addonItems={generatedItems}
            repriceItems={repriceItems}
            repricableItemIds={preparation.repricableItemIds ?? []}
            modern={modern}
            onReprice={(id, selected) => {
              const next = selected
                ? [...repriceItems, id]
                : repriceItems.filter((item) => item !== id);

              void loadPreparation(false, next).then((prepared) => {
                if (prepared) setLocalRepriceItems(prepared.repriceItems ?? []);
              });
            }}
            manualItems={manualItems}
            total={total}
            incomplete={incomplete}
            editable={editable}
            badge={
              sent ? (
                <Badge tone="success">v{currentOffer?.version} sent</Badge>
              ) : (
                <Badge tone={revising ? "warning" : "neutral"}>
                  {revising ? "Revision needed" : "Draft"}
                </Badge>
              )
            }
            onEditing={setDialogOpen}
            onAdjustments={setLocalManualItems}
            onEditDay={inquiryQuote.onOpenPlanning}
            actions={
              <>
                {missingPrice && (
                  <p>Add a priced venue, service or fee to send the quote.</p>
                )}
                {sent && inquiryQuote.onOpenBooking && (
                  <Button
                    ref={reviewBookingRef}
                    icon="chevron"
                    onClick={inquiryQuote.onOpenBooking}
                  >
                    Review booking
                  </Button>
                )}
                {!sent && (
                  <>
                    <Button
                      disabled={!canSend}
                      pending={operation === "send"}
                      onClick={() => void send()}
                    >
                      {revising ? "Send revised quote" : "Send quote"}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={
                        !!operation ||
                        dialogOpen ||
                        requiresReview ||
                        missingDay ||
                        items.length > MAX_QUOTATION_ITEMS
                      }
                      pending={operation === "draft"}
                      onClick={() => void saveDraft()}
                    >
                      Save draft
                    </Button>
                  </>
                )}
                {!offerConflict && versionAction}
              </>
            }
          >
            {incomplete && blockers.length === 0 && (
              <p role="status">Complete the missing prices before sending.</p>
            )}
            {blockers.length > 0 && (
              <ul
                className="quotation-blockers"
                aria-label="Issues to resolve before sending"
              >
                {blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            )}
            {revising && (
              <FormField label="Reason for the revision">
                {(props) => (
                  <Textarea
                    {...props}
                    rows={2}
                    required
                    disabled={!!operation}
                    maxLength={MAX_QUOTATION_REASON_LENGTH}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                )}
              </FormField>
            )}
            <details className="quote-options">
              <summary>
                {modern ? "Quote terms" : "Quote terms and add-ons"}
              </summary>
              <div className="quotation-stack">
                <FormField label="Inclusions, exclusions or assumptions (optional)">
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={2}
                      disabled={!!operation}
                      maxLength={4000}
                      value={quoteTerms}
                      onChange={(event) => setTerms(event.target.value)}
                    />
                  )}
                </FormField>
                {offerAddons}
              </div>
            </details>
          </InquiryQuoteLayout>
        )}
      </section>
    );
  }

  const originalRequest = inquiry && (
    <section className="quotation-inquiry-brief" aria-label="Event brief">
      <h3>Event brief</h3>
      <dl>
        {inquiry.inquiryDetails.dateFlexible && (
          <div>
            <dt>Dates</dt>
            <dd>Flexible</dd>
          </div>
        )}
        <InquirySelections details={inquiry.inquiryDetails} />
      </dl>
    </section>
  );

  return (
    <section aria-labelledby={composerId} className="quotation-stack">
      <h2
        ref={headingRef}
        id={composerId}
        tabIndex={-1}
        className="quotation-offer-title"
      >
        {preparation?.currentOffer ? "Revise quotation" : "Prepare quotation"}
      </h2>
      {operation === "prepare" && (
        <p role="status">
          {requiresReview ? "Refreshing quotation…" : "Preparing quotation…"}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {reviewMessage && <p role="status">{reviewMessage}</p>}
      {requiresReview && (
        <div className="quotation-actions quotation-actions-start">
          <p role="alert">
            The booking or package changed. Refresh before sending.
          </p>
          <Button
            variant="secondary"
            disabled={!!operation}
            onClick={() => void loadPreparation(true).catch(() => {})}
          >
            Refresh and review
          </Button>
        </div>
      )}
      {offerAddons && (
        <div className="inquiry-quote-services">
          {offerAddons}
          <p className="quotation-lede">
            Add-on changes are saved to the booking. The customer sees the new
            total only after you send the quote.
          </p>
        </div>
      )}
      {inquiryQuote && originalRequest ? (
        <details className="inquiry-quote-details">
          <summary>
            <Icon name="clipboard" size={18} />
            Original request
            <Icon name="chevron" size={16} />
          </summary>
          {originalRequest}
        </details>
      ) : (
        originalRequest
      )}
      {inquiry && <CapacityNotice booking={inquiry} />}
      {preparation ? (
        <fieldset className="quotation-stack" disabled={!!operation}>
          {preparation.scope && (
            <>
              <QuotationEventScope
                scope={{ ...preparation.scope, terms: null }}
              />
              <FormField label="Inclusions, exclusions or assumptions (optional)">
                {(props) => (
                  <Textarea
                    {...props}
                    rows={2}
                    maxLength={4000}
                    value={quoteTerms}
                    onChange={(event) => setTerms(event.target.value)}
                  />
                )}
              </FormField>
            </>
          )}
          {preparation.currentOffer && (
            <FormField
              label="Reason for the revision"
              error={
                !reason.trim()
                  ? "A reason is required before sending a revised quotation."
                  : undefined
              }
            >
              {(props) => (
                <Textarea
                  {...props}
                  rows={2}
                  required
                  maxLength={MAX_QUOTATION_REASON_LENGTH}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </FormField>
          )}
          <div className="quotation-charge-list">
            {preparation.packageId && (
              <div className="quotation-charge-row">
                <div>
                  <strong>Package base</strong>
                  <span>Included services</span>
                </div>
                <strong>
                  {formatPesosFromMinor(preparation.baseAmountMinor)}
                </strong>
              </div>
            )}
            {missingPrice && (
              <p>Add a priced venue, service or fee to send the quote.</p>
            )}
            {generatedItems.map((line) => (
              <div key={line.id} className="quotation-charge-row">
                <div className="quotation-charge-label">
                  <strong>{line.description}</strong>
                  <span>
                    {line.addon
                      ? bookingHoursLabel(line.addon.totalHours ?? null)
                      : line.type === "service"
                        ? quotationServicePricingLabel(line.pricing)
                        : ""}
                  </span>
                  {preparation.repricableItemIds?.includes(line.id) && (
                    <label>
                      <Input
                        variant="plain"
                        type="checkbox"
                        checked={repriceItems.includes(line.id)}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...repriceItems, line.id]
                            : repriceItems.filter((item) => item !== line.id);

                          void loadPreparation(false, next).then((prepared) => {
                            if (prepared)
                              setLocalRepriceItems(prepared.repriceItems ?? []);
                          });
                        }}
                      />{" "}
                      Use current catalog price
                    </label>
                  )}
                  {line.addon?.requiresRemoval && (
                    <span>
                      {line.addon?.requiresRemoval === "archived"
                        ? "Service archived. Remove it from the booking to continue."
                        : "Now included in the package. Remove the add-on from the booking to continue."}
                    </span>
                  )}
                </div>
                <strong>{chargeAmount(line)}</strong>
              </div>
            ))}
            {manualItems.map((line) => {
              const isEditing = editing?.id === line.id;

              return (
                <Fragment key={line.id}>
                  <div className="quotation-charge-row">
                    <div className="quotation-charge-label">
                      <strong>{line.description}</strong>
                      <span>
                        {line.direction === "deduct"
                          ? "Discount"
                          : "Manual fee"}
                      </span>
                    </div>
                    <strong>{chargeAmount(line)}</strong>
                    <div className="quotation-charge-actions">
                      <Button
                        variant="secondary"
                        size="icon"
                        icon="edit"
                        aria-label={`Edit ${line.description}`}
                        title="Edit"
                        aria-expanded={isEditing}
                        aria-controls={isEditing ? editorId : undefined}
                        disabled={!!editing && !isEditing}
                        onClick={(event) => {
                          if (isEditing) closeEditor();
                          else {
                            editorOpener.current = event.currentTarget;
                            setApplyAttempted(false);
                            setEditing(line);
                          }
                        }}
                      />
                      <Button
                        variant="secondary"
                        size="icon"
                        icon="trash"
                        aria-label={`Remove ${line.description}`}
                        title="Remove"
                        disabled={!!editing}
                        onClick={() => {
                          setLocalManualItems(
                            manualItems.filter((item) => item.id !== line.id),
                          );
                          headingRef.current?.focus();
                        }}
                      />
                    </div>
                  </div>
                  {isEditing && inlineEditor}
                </Fragment>
              );
            })}
          </div>
          <div className="quotation-actions quotation-actions-start">
            <Button
              variant="secondary"
              size="small"
              icon="plus"
              aria-expanded={addingManual}
              aria-controls={addingManual ? editorId : undefined}
              disabled={
                items.length >= MAX_QUOTATION_ITEMS ||
                (!!editing && !addingManual)
              }
              onClick={(event) => {
                if (addingManual) closeEditor();
                else {
                  editorOpener.current = event.currentTarget;
                  setApplyAttempted(false);
                  setEditing({
                    id: crypto.randomUUID(),
                    direction: "add",
                    kind: "addition",
                    description: "",
                    amountMinor: 0,
                    serviceId: null,
                    eventDayIds: [],
                  });
                }
              }}
            >
              Add fee or discount
            </Button>
          </div>
          {addingManual && inlineEditor}
          {incomplete && (
            <p role="status">
              Review the booking add-ons before sending this offer.
            </p>
          )}
          {blockers.length > 0 && (
            <ul
              className="quotation-blockers"
              aria-label="Issues to resolve before sending"
            >
              {blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          )}
          {items.length > MAX_QUOTATION_ITEMS && (
            <p role="alert">
              Remove fees or discounts to stay within the quotation item limit.
            </p>
          )}
          <QuotationAmounts {...amounts} incomplete={incomplete} />
          <p className="quotation-fine">
            This offer does not confirm the booking or reserve the date.
          </p>
        </fieldset>
      ) : (
        error && (
          <Button
            variant="secondary"
            disabled={!!operation}
            onClick={() => void loadPreparation()}
          >
            Retry preparation
          </Button>
        )
      )}
      <div className="quotation-actions">
        <Button
          variant="secondary"
          disabled={operation === "package" || operation === "send"}
          onClick={() => {
            if (inFlight.current !== "send" && inFlight.current !== "package")
              onCancel();
          }}
        >
          Cancel
        </Button>
        {organizerId && preparation && (
          <Button
            variant="secondary"
            disabled={!!operation || !!editing || requiresReview}
            onClick={() => void saveDraft()}
          >
            Save draft
          </Button>
        )}
        {preparation && (
          <Button
            disabled={!canSend}
            pending={operation === "send"}
            onClick={() => void send()}
          >
            {operation === "send" ? "Sending…" : "Send"}
          </Button>
        )}
      </div>
    </section>
  );
}
