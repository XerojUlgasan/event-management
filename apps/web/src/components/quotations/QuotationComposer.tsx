import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { createPortal } from "react-dom";
import type {
  OrganizerQuotationComparison,
  Quotation,
  QuotationItemInput,
  QuotationPreparation,
  SaveQuotationDraftInput,
} from "@event-management/contracts/quotations";
import { MAX_QUOTATION_ITEMS } from "@event-management/contracts/quotations";
import {
  Button,
  Dialog,
  FormField,
  Input,
  Textarea,
} from "@event-management/ui";
import {
  getQuotationComparison,
  keepQuotation,
  prepareQuotation,
  saveQuotationDraft,
  sendQuotation,
} from "../../lib/data/quotations/quotations";
import { ApiError } from "../../lib/http/request";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";
import { InquiryCatalogThumbnail } from "../booking-requests/InquiryCatalogThumbnail";
import type { InquiryQuoteContext } from "./InquiryQuoteSummary";
import { QuotationChanges } from "./QuotationChanges";

export type QuotationDraftNavigation = {
  requestLeave: (proceed: () => void) => void;
};

type Props = {
  bookingId: string;
  eventDayId: string;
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
  renderPackageControls?: (price?: ReactNode) => ReactNode;
  draftNavigationRef?: Ref<QuotationDraftNavigation>;
};

type Fields = {
  fixed: string;
  hourly: string;
  included: string;
  hours: string;
};

type Editable = { item: QuotationItemInput; fields: Fields };

const revisionReasonMismatch = "Revision reason must match the current offer";

const chargeFields = [
  { key: "fixed", label: "Fixed price (PHP)", inputMode: "decimal" },
  { key: "included", label: "Included hours", inputMode: "numeric" },
  { key: "hourly", label: "Hourly rate (PHP)", inputMode: "decimal" },
  { key: "hours", label: "Total hours", inputMode: "numeric" },
] as const;

class InvalidCharge extends Error {
  readonly itemId: string;
  readonly field: keyof Fields;

  constructor(itemId: string, field: keyof Fields, message: string) {
    super(message);
    this.itemId = itemId;
    this.field = field;
  }
}

type DraftAction = {
  kind: "leave" | "discard";
  proceed: () => void;
};

function catalogKey(item: QuotationItemInput) {
  const id = item.packageId ?? item.venueId ?? item.serviceId;

  return id ? `${item.type}:${id}` : null;
}

const moneyText = (amount: number | null) =>
  amount === null ? "" : (amount / 100).toFixed(2);

const integerText = (amount: number | null) =>
  amount === null ? "" : String(amount);

const editItem = (item: QuotationItemInput): Editable => ({
  item,
  fields: {
    fixed: moneyText(item.fixedPriceMinor),
    hourly: moneyText(item.hourlyRateMinor),
    included: integerText(item.includedHours),
    hours: integerText(item.totalHours),
  },
});

function amount(value: string, label: string): number | null {
  if (!value.trim()) return null;

  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim()))
    throw new Error(
      `${label}: enter a non-negative amount with at most two decimal places.`,
    );

  const [whole, fraction = ""] = value.trim().split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

  if (!Number.isSafeInteger(result))
    throw new Error(`${label}: amount is too large.`);

  return result;
}

function hours(value: string, label: string): number | null {
  if (!value.trim()) return null;

  if (!/^\d+$/.test(value.trim()) || Number(value) > 2147483647)
    throw new Error(`${label}: enter a valid non-negative whole number.`);

  return Number(value);
}

function toInput({ item, fields }: Editable): QuotationItemInput {
  function parse(field: keyof Fields, label: string, parser = amount) {
    try {
      return parser(fields[field], `${item.name} ${label}`);
    } catch (cause) {
      if (cause instanceof Error)
        throw new InvalidCharge(item.id, field, cause.message);

      throw cause;
    }
  }

  return {
    ...item,
    fixedPriceMinor: parse("fixed", "fixed price"),
    hourlyRateMinor: parse("hourly", "hourly rate"),
    includedHours: parse("included", "included hours", hours),
    totalHours: parse("hours", "total hours", hours),
  };
}

function chargePreview(
  row: Editable,
  prepared?: QuotationPreparation["items"][number],
) {
  try {
    const input = toInput(row);
    const { fixedPriceMinor, hourlyRateMinor, totalHours, includedHours } =
      input;
    const matchingEstimate =
      prepared?.amountMinor != null &&
      prepared.item.fixedPriceMinor === fixedPriceMinor &&
      prepared.item.hourlyRateMinor === hourlyRateMinor &&
      prepared.item.totalHours === totalHours &&
      prepared.item.includedHours === includedHours;

    if (input.type === "service") {
      const pricing = [
        fixedPriceMinor != null &&
          `${formatPesosFromMinor(fixedPriceMinor)} base`,
        hourlyRateMinor != null &&
          `${formatPesosFromMinor(hourlyRateMinor)}/hr`,
      ]
        .filter(Boolean)
        .join(" + ");

      return {
        price: matchingEstimate
          ? formatPesosFromMinor(prepared.amountMinor!)
          : pricing || "Pricing needed",
        note: matchingEstimate ? "Server estimate" : undefined,
        hours: [
          totalHours != null && `${totalHours} hr`,
          includedHours != null && `${includedHours} hr included`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }

    return {
      price:
        fixedPriceMinor == null
          ? "Price needed"
          : formatPesosFromMinor(
              input.type === "discount" ? -fixedPriceMinor : fixedPriceMinor,
            ),
    };
  } catch (cause) {
    if (!(cause instanceof InvalidCharge)) throw cause;

    return { price: "Check pricing" };
  }
}

export function QuotationComposer(props: Props) {
  return (
    <Composer
      key={`${props.bookingId}:${props.eventDayId}:${props.organizerId ?? "admin"}`}
      {...props}
    />
  );
}

function Composer({
  bookingId,
  eventDayId,
  inquiryQuote,
  organizerId,
  currentOffer,
  bookingRevision,
  planningRevision,
  onCancel,
  onSent,
  onRefresh,
  onOfferChanged,
  onBusyChange,
  onDraftSaved,
  versionAction,
  renderPackageControls,
  draftNavigationRef,
}: Props) {
  const [preparation, setPreparation] = useState<QuotationPreparation>();
  const [comparison, setComparison] =
    useState<OrganizerQuotationComparison | null>(null);
  const [items, setItems] = useState<Editable[]>([]);
  const [terms, setTerms] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalidCharge, setInvalidCharge] = useState<InvalidCharge>();
  const [message, setMessage] = useState("");
  const [stale, setStale] = useState(false);
  const [changed, setChanged] = useState(false);
  const [savedForm, setSavedForm] = useState({
    items,
    terms,
    reason,
  });
  const [draftAction, setDraftAction] = useState<DraftAction>();
  const [editingCharges, setEditingCharges] = useState(false);
  const composerHeading = useRef<HTMLHeadingElement>(null);
  const composerError = useRef<HTMLParagraphElement>(null);
  const chargesHeading = useRef<HTMLHeadingElement>(null);
  const chargesHeadingId = useId();
  const chargeListId = useId();
  const quoteDetails = useRef<HTMLDetailsElement>(null);
  const revisionReason = useRef<HTMLTextAreaElement>(null);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const reviewStatus = useRef<HTMLParagraphElement>(null);
  const invalidInput = useRef<HTMLInputElement>(null);
  const flight = useRef(false);
  const sequence = useRef(0);
  const attempt = useRef<{ contents: string; requestId: string } | null>(null);

  const dayUpdatedAt = inquiryQuote?.booking.eventDays.find(
    (day) => day.id === eventDayId,
  )?.updatedAt;

  const currentSource = JSON.stringify([
    dayUpdatedAt,
    currentOffer?.id,
    currentOffer?.updatedAt,
    bookingRevision,
    planningRevision,
  ]);

  const checkedSource = useRef(currentSource);
  const inline = !!inquiryQuote?.arrangementEditor;
  const hasUnsavedEdits =
    !!preparation &&
    (items !== savedForm.items ||
      terms !== savedForm.terms ||
      reason !== savedForm.reason);

  useImperativeHandle(draftNavigationRef, () => ({
    requestLeave(proceed) {
      if (flight.current) return;

      if (hasUnsavedEdits) setDraftAction({ kind: "leave", proceed });
      else proceed();
    },
  }));

  useEffect(() => {
    if (!invalidCharge || busy || draftAction) return;

    const frame = window.requestAnimationFrame(() =>
      invalidInput.current?.focus(),
    );

    return () => window.cancelAnimationFrame(frame);
  }, [invalidCharge, busy, draftAction]);

  const selectedItems = preparation?.items.map(({ item }) => item) ?? [];

  const selectedKeys = new Set(selectedItems.map(catalogKey));

  const draftKeys = new Set(items.map(({ item }) => catalogKey(item)));

  const removedItems = items.filter(({ item }) => {
    const key = catalogKey(item);

    return key !== null && !selectedKeys.has(key);
  });

  const addedItems = selectedItems.filter(
    (item) => !draftKeys.has(catalogKey(item)),
  );

  const selectionsChanged = removedItems.length > 0 || addedItems.length > 0;
  const tooManyItems = items.length > MAX_QUOTATION_ITEMS;

  function updateDraftSelections() {
    const bySelection = new Map(
      items.map((row) => [catalogKey(row.item), row]),
    );

    const next = selectedItems.map((item) => {
      const saved = bySelection.get(catalogKey(item));

      return saved
        ? { ...saved, item: { ...item, id: saved.item.id } }
        : editItem(item);
    });

    next.push(...items.filter(({ item }) => catalogKey(item) === null));
    setItems(
      next.map((row, sortOrder) => ({
        ...row,
        item: { ...row.item, sortOrder },
      })),
    );
    setChanged(true);
    setMessage(
      "Draft items updated. Review prices and hours before saving or sending.",
    );
  }

  function restoreDraft(source: QuotationPreparation) {
    const nextItems = (
      source.draft?.items ?? source.items.map(({ item }) => item)
    ).map(editItem);

    const nextTerms = source.draft?.terms ?? "";
    const nextReason = source.draft?.revisionReason ?? "";

    setItems(nextItems);
    setTerms(nextTerms);
    setReason(nextReason);
    setSavedForm({ items: nextItems, terms: nextTerms, reason: nextReason });
    setChanged(false);
    setInvalidCharge(undefined);
    attempt.current = null;
  }

  async function load(refresh = false) {
    if (flight.current) return;

    const ticket = ++sequence.current;
    flight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");

    try {
      if (refresh) await onRefresh();

      const [{ preparation: next }, reviews] = await Promise.all([
        prepareQuotation(bookingId, eventDayId, organizerId),
        organizerId
          ? getQuotationComparison(organizerId, bookingId, eventDayId)
          : Promise.resolve(null),
      ]);

      if (ticket !== sequence.current) return;

      if (
        next.eventDayId !== eventDayId ||
        (currentOffer && currentOffer.eventDayId !== eventDayId) ||
        (next.draft && next.draft.eventDayId !== eventDayId) ||
        (organizerId && next.currentOffer && !reviews) ||
        (reviews &&
          (reviews.eventDayId !== eventDayId ||
            reviews.quotation.eventDayId !== eventDayId ||
            reviews.reviews.some(
              (review) => review.quotationId !== reviews.quotation.id,
            ))) ||
        (reviews &&
          (reviews.quotation.id !== next.currentOffer?.id ||
            reviews.quotation.updatedAt !== next.currentOffer?.updatedAt))
      )
        throw new Error(
          "Quotation data does not match this event day. Refresh and try again.",
        );

      setPreparation(next);
      setComparison(reviews);
      restoreDraft(next);
      setStale(false);
      setMessage("");
      checkedSource.current = currentSource;
    } catch (cause) {
      if (ticket === sequence.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to prepare this quotation.",
        );
    } finally {
      if (ticket === sequence.current) {
        flight.current = false;
        setBusy(false);
        onBusyChange(false);
      }
    }
  }
  useEffect(() => {
    void load();

    return () => {
      sequence.current++;
      flight.current = false;
    };
  }, [bookingId, eventDayId, organizerId]);
  useEffect(() => {
    if (!preparation || checkedSource.current === currentSource) return;

    let cancelled = false;

    // Booking changes are hints to recheck this day's preparation.
    void prepareQuotation(bookingId, eventDayId, organizerId)
      .then(({ preparation: latest }) => {
        if (cancelled) return;

        checkedSource.current = currentSource;

        if (
          latest.eventDayId !== eventDayId ||
          latest.expectedDayUpdatedAt !== preparation.expectedDayUpdatedAt ||
          latest.expectedScopeRevision !== preparation.expectedScopeRevision ||
          latest.expectedPricingRevision !==
            preparation.expectedPricingRevision ||
          latest.currentOffer?.id !== preparation.currentOffer?.id ||
          latest.currentOffer?.updatedAt !==
            preparation.currentOffer?.updatedAt ||
          latest.draft?.revision !== preparation.draft?.revision
        )
          setStale(true);
      })
      .catch(() => {
        // Save and send still validate the original preparation.
      });

    return () => {
      cancelled = true;
    };
  }, [bookingId, eventDayId, organizerId, currentSource, preparation]);

  const pendingReviews =
    comparison?.reviews.filter((review) => review.status === "pending") ?? [];

  const comparisonMatches =
    !comparison ||
    (comparison.eventDayId === eventDayId &&
      comparison.quotation.id === preparation?.currentOffer?.id &&
      comparison.quotation.updatedAt === preparation?.currentOffer?.updatedAt);
  const actionsBlocked = busy || stale || !comparisonMatches;
  const writeBlocked = selectionsChanged || tooManyItems;
  function payload(): SaveQuotationDraftInput {
    if (!preparation) throw new Error("Prepare this quotation first.");

    return {
      eventDayId,
      expectedScopeRevision: preparation.expectedScopeRevision,
      expectedPricingRevision: preparation.expectedPricingRevision,
      expectedDayUpdatedAt: preparation.expectedDayUpdatedAt,
      currentOffer: preparation.currentOffer,
      expectedDraftRevision: preparation.draft?.revision ?? null,
      terms: terms.trim() || null,
      revisionReason: reason.trim() || null,
      items: items.map(toInput),
    };
  }
  async function run(kind: "draft" | "send" | "keep") {
    if (flight.current || !preparation || stale || !comparisonMatches)
      return false;

    if (kind !== "keep" && writeBlocked) return false;

    flight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    setMessage("");
    setInvalidCharge(undefined);

    try {
      if (kind === "keep") {
        if (!organizerId || !comparison || !pendingReviews.length) return false;

        const result = await keepQuotation(organizerId, bookingId, {
          eventDayId,
          quotationId: comparison.quotation.id,
          expectedQuotationUpdatedAt: comparison.quotation.updatedAt,
          expectedPendingReviewIds: pendingReviews.map(({ id }) => id),
        });

        if (
          result.eventDayId !== eventDayId ||
          result.quotation.id !== comparison.quotation.id ||
          result.reviews.some(
            (review) => review.quotationId !== result.quotation.id,
          )
        )
          throw new Error(
            "Review response does not match this day and quotation.",
          );

        setComparison(result);
        setMessage("Current quote kept. Changes reviewed.");
        window.requestAnimationFrame(() => reviewStatus.current?.focus());
        onOfferChanged();
      } else {
        const body = payload();

        if (kind === "draft") {
          if (!organizerId) return false;

          const { draft } = await saveQuotationDraft(
            bookingId,
            body,
            organizerId,
          );

          if (draft.eventDayId !== eventDayId)
            throw new Error("Draft response belongs to another event day.");

          setPreparation((previous) =>
            previous ? { ...previous, draft } : previous,
          );
          setSavedForm({ items, terms, reason });
          setMessage("Draft saved.");
          onDraftSaved?.();
        } else {
          const input = {
            ...body,
            expectedPendingReviewIds: pendingReviews.map(({ id }) => id),
          };

          const contents = JSON.stringify(input);

          if (attempt.current?.contents !== contents)
            attempt.current = { contents, requestId: crypto.randomUUID() };

          const { quotation } = await sendQuotation(
            bookingId,
            { ...input, requestId: attempt.current.requestId },
            organizerId,
          );

          if (quotation.eventDayId !== eventDayId)
            throw new Error("Sent quotation belongs to another event day.");

          attempt.current = null;
          setSavedForm({ items, terms, reason });

          if (inline)
            setMessage(`Quotation version ${quotation.version} sent.`);

          onSent(quotation);
        }
      }

      return true;
    } catch (cause) {
      if (cause instanceof InvalidCharge) {
        setInvalidCharge(cause);
        setEditingCharges(true);
      }

      setError(
        cause instanceof Error ? cause.message : "Unable to save quotation.",
      );

      if (inline && !draftAction && !(cause instanceof InvalidCharge)) {
        window.requestAnimationFrame(() => {
          if (
            kind === "send" &&
            !reason.trim() &&
            cause instanceof ApiError &&
            cause.message === revisionReasonMismatch &&
            quoteDetails.current &&
            revisionReason.current
          ) {
            quoteDetails.current.open = true;
            revisionReason.current.focus();
          } else {
            composerError.current?.focus();
          }
        });
      }

      if (cause instanceof ApiError && cause.status === 409) setStale(true);

      return false;
    } finally {
      flight.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  function finishDraftAction() {
    setDraftAction(undefined);
    draftAction?.proceed();
  }

  function update(index: number, value: Editable) {
    setItems((previous) =>
      previous.map((item, i) => (i === index ? value : item)),
    );
    setChanged(true);

    if (invalidCharge?.itemId === value.item.id) {
      setInvalidCharge(undefined);
      setError("");
    }
  }
  function add(type: "fee" | "discount") {
    setItems((previous) => [
      ...previous,
      editItem({
        id: crypto.randomUUID(),
        type,
        packageId: null,
        venueId: null,
        serviceId: null,
        name: type === "fee" ? "Fee" : "Discount",
        description: null,
        fixedPriceMinor: null,
        hourlyRateMinor: null,
        includedHours: null,
        totalHours: null,
        sortOrder: previous.length,
      }),
    ]);
    setChanged(true);
  }

  const chargesDisabled = busy || stale || selectionsChanged;
  const showChargeFields = !inline || editingCharges;

  const packageCharge =
    renderPackageControls && !selectionsChanged
      ? items.find(({ item }) => item.type === "package")
      : undefined;

  const detailFields = (
    <div className="quotation-stack quotation-detail-fields">
      <FormField label="Terms">
        {(field) => (
          <Textarea
            {...field}
            disabled={chargesDisabled}
            value={terms}
            onChange={(event) => setTerms(event.target.value)}
          />
        )}
      </FormField>
      {(currentOffer || preparation?.currentOffer) && (
        <FormField
          label="Reason for revision"
          error={
            inline && !reason.trim() && error === revisionReasonMismatch
              ? "Enter a reason before sending this revision."
              : undefined
          }
        >
          {(field) => (
            <Textarea
              {...field}
              disabled={chargesDisabled}
              ref={revisionReason}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          )}
        </FormField>
      )}
    </div>
  );

  const quotationStatus = (
    <p
      className="quotation-status"
      role="status"
      ref={reviewStatus}
      tabIndex={-1}
    >
      {message}
    </p>
  );

  return (
    <section
      className={inline ? "quotation-stack quotation-sheet" : "quotation-stack"}
      aria-label="Quotation composer"
    >
      <header className="quotation-composer-heading">
        <div>
          <h2 ref={composerHeading} tabIndex={-1}>
            {inline ? "Quotation" : "Prepare quotation"}
          </h2>
          {inline && currentOffer && (
            <p className="quotation-sent-summary">
              Last sent · Version {currentOffer.version} ·{" "}
              <strong>
                {formatPesosFromMinor(currentOffer.totalAmountMinor)}
              </strong>
            </p>
          )}
          {inline && hasUnsavedEdits && (
            <p className="quotation-lede">Unsaved edits</p>
          )}
          {inline && !hasUnsavedEdits && preparation?.draft && (
            <p className="quotation-lede">Draft saved</p>
          )}
        </div>
        {versionAction}
      </header>
      {!draftAction && error && !invalidCharge && (
        <p role="alert" ref={composerError} tabIndex={-1}>
          {error}
        </p>
      )}
      {(!inline || !preparation) && quotationStatus}
      {!preparation && !error && <p role="status">Preparing quotation…</p>}
      {(stale || (!preparation && !!error)) && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void load(true)}
        >
          {stale ? "Refresh quotation and discard edits" : "Retry preparation"}
        </Button>
      )}
      {stale && (
        <p>Quotation or planning changed. Refresh before saving or sending.</p>
      )}
      {!preparation && error && renderPackageControls && (
        <div className="quotation-inline-editor">{renderPackageControls()}</div>
      )}
      {preparation && (
        <>
          {comparison && pendingReviews.length > 0 && (
            <QuotationChanges
              reviews={pendingReviews}
              version={comparison.quotation.version}
              timeZone={inquiryQuote?.booking.timeZone ?? "UTC"}
            >
              <Button
                variant="secondary"
                disabled={actionsBlocked}
                onClick={() => void run("keep")}
              >
                Keep current quote
              </Button>
              <Button
                disabled={busy || stale}
                onClick={() => chargesHeading.current?.focus()}
              >
                Go to daily charges
              </Button>
            </QuotationChanges>
          )}
          {!comparisonMatches && (
            <p role="alert">
              The quotation changed. Refresh before reviewing or sending.
            </p>
          )}
          {selectionsChanged && (
            <div className="quotation-stack">
              <p role="alert">
                Planning selections changed. Update draft items before saving or
                sending.
              </p>
              {removedItems.length > 0 && (
                <p>
                  Remove draft charges for{" "}
                  {removedItems.map(({ item }) => item.name).join(", ")}.
                </p>
              )}
              {addedItems.length > 0 && (
                <p>
                  Add current charges for{" "}
                  {addedItems.map((item) => item.name).join(", ")}.
                </p>
              )}
              <p>
                Prices and hours for matching items stay, along with fees,
                discounts, terms, and the revision reason.
              </p>
              <Button
                variant="secondary"
                disabled={busy || stale}
                onClick={updateDraftSelections}
              >
                Update draft items
              </Button>
            </div>
          )}
          {tooManyItems && (
            <p role="alert">
              Remove fees or discounts to bring the draft to{" "}
              {MAX_QUOTATION_ITEMS} items or fewer.
            </p>
          )}
          <div className={inline ? "quotation-sheet-body" : "quotation-stack"}>
            <div className="quotation-editor-charges">
              <header className="quotation-editor-charges-header">
                <h3
                  className="quotation-charges-heading"
                  id={chargesHeadingId}
                  ref={chargesHeading}
                  tabIndex={-1}
                >
                  Daily charges
                </h3>
                {inline && (
                  <Button
                    variant="secondary"
                    size="small"
                    aria-controls={chargeListId}
                    aria-expanded={editingCharges}
                    onClick={() => setEditingCharges(!editingCharges)}
                  >
                    {editingCharges ? "Done editing" : "Edit charges"}
                  </Button>
                )}
              </header>
              <fieldset
                id={chargeListId}
                aria-labelledby={chargesHeadingId}
                className={
                  showChargeFields
                    ? "quotation-stack quotation-daily-charges"
                    : "quotation-daily-charges quotation-charge-list"
                }
              >
                {renderPackageControls && !packageCharge && (
                  <div className="quotation-inline-editor quotation-package-charge">
                    {renderPackageControls()}
                  </div>
                )}
                {items.map((row, index) => {
                  const prepared = preparation.items.find(
                    ({ item }) => item.id === row.item.id,
                  );

                  const preview = showChargeFields
                    ? null
                    : chargePreview(row, prepared);
                  const adjustments =
                    row.item.type === "fee" || row.item.type === "discount";
                  const price = preview && (
                    <div className="quotation-charge-value">
                      <strong>{preview.price}</strong>
                      {preview.note && <span>{preview.note}</span>}
                    </div>
                  );

                  return (
                    <div
                      className={`quotation-inline-editor${row.item.type === "package" ? " quotation-package-charge" : ""}`}
                      key={row.item.id}
                    >
                      {row === packageCharge ? (
                        renderPackageControls?.(price)
                      ) : (
                        <div className="quotation-charge-identity">
                          {inline &&
                            organizerId &&
                            (row.item.type === "venue" ||
                              row.item.type === "service") && (
                              <InquiryCatalogThumbnail
                                organizerId={organizerId}
                                inquiryId={bookingId}
                                id={row.item.venueId ?? row.item.serviceId}
                                kind={row.item.type}
                                name={row.item.name}
                                item={inquiryQuote?.catalogPreview?.services.find(
                                  ({ id }) => id === row.item.serviceId,
                                )}
                              />
                            )}
                          <div className="quotation-charge-name">
                            <h3>
                              {showChargeFields
                                ? `${row.item.name} · ${row.item.type}`
                                : row.item.name || row.item.type}
                            </h3>
                            {preview && (
                              <span>
                                {row.item.type}
                                {preview.hours && ` · ${preview.hours}`}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      {row !== packageCharge && price}
                      {showChargeFields && adjustments && (
                        <FormField label="Name">
                          {(field) => (
                            <Input
                              {...field}
                              disabled={chargesDisabled}
                              value={row.item.name}
                              onChange={(event) =>
                                update(index, {
                                  ...row,
                                  item: {
                                    ...row.item,
                                    name: event.target.value,
                                  },
                                })
                              }
                            />
                          )}
                        </FormField>
                      )}
                      {showChargeFields && (
                        <div className="quotation-charge-fields">
                          {(row.item.type === "service"
                            ? chargeFields
                            : chargeFields.slice(0, 1)
                          ).map(({ key, label, inputMode }) => {
                            const invalid =
                              invalidCharge?.itemId === row.item.id &&
                              invalidCharge.field === key;

                            return (
                              <FormField
                                key={key}
                                label={label}
                                error={
                                  invalid ? invalidCharge.message : undefined
                                }
                              >
                                {(field) => (
                                  <Input
                                    {...field}
                                    disabled={chargesDisabled}
                                    ref={invalid ? invalidInput : undefined}
                                    inputMode={inputMode}
                                    value={row.fields[key]}
                                    onChange={(event) =>
                                      update(index, {
                                        ...row,
                                        fields: {
                                          ...row.fields,
                                          [key]: event.target.value,
                                        },
                                      })
                                    }
                                  />
                                )}
                              </FormField>
                            );
                          })}
                        </div>
                      )}
                      {showChargeFields &&
                        !changed &&
                        !preparation.draft &&
                        prepared?.amountMinor != null && (
                          <p className="quotation-charge-estimate">
                            Server estimate:{" "}
                            {formatPesosFromMinor(prepared.amountMinor)}
                          </p>
                        )}
                      {!changed &&
                        !preparation.draft &&
                        prepared?.blockers.map((blocker) => (
                          <p className="quotation-line-blocker" key={blocker}>
                            {blocker}
                          </p>
                        ))}
                      {showChargeFields && adjustments && (
                        <Button
                          variant="secondary"
                          disabled={chargesDisabled}
                          onClick={() => {
                            setItems((previous) =>
                              previous.filter((_, i) => i !== index),
                            );
                            setChanged(true);

                            if (invalidCharge?.itemId === row.item.id) {
                              setInvalidCharge(undefined);
                              setError("");
                            }
                          }}
                        >
                          Remove {row.item.type}
                        </Button>
                      )}
                    </div>
                  );
                })}
                {showChargeFields && (
                  <div className="quotation-actions">
                    <Button
                      variant="secondary"
                      disabled={
                        chargesDisabled || items.length >= MAX_QUOTATION_ITEMS
                      }
                      onClick={() => add("fee")}
                    >
                      Add fee
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={
                        chargesDisabled || items.length >= MAX_QUOTATION_ITEMS
                      }
                      onClick={() => add("discount")}
                    >
                      Add discount
                    </Button>
                  </div>
                )}
                {inline && !items.length && !showChargeFields && (
                  <p className="quotation-ledger-note">
                    No charges for this day yet.
                  </p>
                )}
                {showChargeFields && (changed || preparation.draft) && (
                  <p className="quotation-lede">
                    Amounts will be calculated by the server.
                  </p>
                )}
                {preparation.blockers.map((blocker) => (
                  <p className="quotation-ledger-note" key={blocker}>
                    Preparation: {blocker}
                  </p>
                ))}
              </fieldset>
            </div>
            {inline ? (
              <details className="quotation-sheet-details" ref={quoteDetails}>
                <summary>
                  <span>Quote details</span>
                  {(currentOffer || preparation.currentOffer) &&
                  !reason.trim() ? (
                    <small>Revision reason required to send</small>
                  ) : (
                    <small>
                      Terms
                      {(currentOffer || preparation.currentOffer) &&
                        " and revision reason"}
                    </small>
                  )}
                </summary>
                {detailFields}
              </details>
            ) : (
              detailFields
            )}
          </div>
          <div
            className={
              inline
                ? "quotation-actions quotation-editor-actions"
                : "quotation-actions"
            }
          >
            {inline && quotationStatus}
            {inline ? (
              <Button
                className="quotation-discard-edits"
                variant="link"
                disabled={busy || !hasUnsavedEdits}
                onClick={() => {
                  setError("");
                  setDraftAction({
                    kind: "discard",
                    proceed() {
                      restoreDraft(preparation);
                      setMessage("Unsaved edits discarded.");
                      window.requestAnimationFrame(() =>
                        composerHeading.current?.focus(),
                      );
                    },
                  });
                }}
              >
                Discard edits
              </Button>
            ) : (
              <Button variant="secondary" disabled={busy} onClick={onCancel}>
                Cancel
              </Button>
            )}
            {organizerId && (
              <Button
                variant="secondary"
                disabled={actionsBlocked || writeBlocked}
                onClick={() => void run("draft")}
              >
                Save draft
              </Button>
            )}
            <Button
              disabled={actionsBlocked || writeBlocked}
              pending={busy}
              onClick={() => void run("send")}
            >
              Send
            </Button>
          </div>
        </>
      )}
      {draftAction &&
        createPortal(
          <Dialog
            title={
              draftAction.kind === "leave"
                ? "Unsaved quotation edits"
                : "Discard quotation edits?"
            }
            intro={
              draftAction.kind === "leave"
                ? "Save a draft or discard your edits before continuing. The sent quote stays as it is."
                : "This restores the last saved draft or the prepared charges."
            }
            className="quotation-draft-dialog"
            initialFocus={keepEditing}
            onClose={() => {
              if (!flight.current) setDraftAction(undefined);
            }}
            actions={
              <>
                <Button
                  ref={keepEditing}
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setDraftAction(undefined)}
                >
                  Keep editing
                </Button>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={finishDraftAction}
                >
                  Discard edits
                </Button>
                {draftAction.kind === "leave" && (
                  <Button
                    aria-busy={busy}
                    aria-disabled={busy || undefined}
                    disabled={!busy && (actionsBlocked || writeBlocked)}
                    onClick={async () => {
                      if (await run("draft")) finishDraftAction();
                    }}
                  >
                    {busy ? "Saving draft…" : "Save draft and continue"}
                  </Button>
                )}
              </>
            }
          >
            {error && <p role="alert">{error}</p>}
            {draftAction.kind === "leave" &&
              !error &&
              (stale || !comparisonMatches || writeBlocked) && (
                <p>
                  Keep editing to resolve the issue before saving the draft.
                </p>
              )}
          </Dialog>,
          document.body,
        )}
    </section>
  );
}
