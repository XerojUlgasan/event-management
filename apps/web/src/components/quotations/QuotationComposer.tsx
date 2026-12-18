import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  OrganizerQuotationComparison,
  Quotation,
  QuotationItemInput,
  QuotationPreparation,
  SaveQuotationDraftInput,
} from "@event-management/contracts/quotations";
import { MAX_QUOTATION_ITEMS } from "@event-management/contracts/quotations";
import { Button, FormField, Input, Textarea } from "@event-management/ui";
import {
  getQuotationComparison,
  keepQuotation,
  prepareQuotation,
  saveQuotationDraft,
  sendQuotation,
} from "../../lib/data/quotations/quotations";
import { ApiError } from "../../lib/http/request";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";
import type { InquiryQuoteContext } from "./InquiryQuoteSummary";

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
};

type Fields = {
  fixed: string;
  hourly: string;
  included: string;
  hours: string;
};

type Editable = { item: QuotationItemInput; fields: Fields };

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
  return {
    ...item,
    fixedPriceMinor: amount(fields.fixed, `${item.name} fixed price`),
    hourlyRateMinor: amount(fields.hourly, `${item.name} hourly rate`),
    includedHours: hours(fields.included, `${item.name} included hours`),
    totalHours: hours(fields.hours, `${item.name} total hours`),
  };
}

function snapshot(value: Record<string, unknown>) {
  return JSON.stringify(value, null, 2);
}

function venuePriceDelta(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) {
  const toMinor = (value: unknown) => {
    if (typeof value !== "number" && typeof value !== "string") return null;

    const text = String(value);

    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;

    const [whole, fraction = ""] = text.split(".");
    const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));

    return Number.isSafeInteger(minor) ? minor : null;
  };

  const oldPrice = toMinor(before.fixedPricePesos);
  const newPrice = toMinor(after.fixedPricePesos);

  if (oldPrice === null || newPrice === null) return null;

  const difference = newPrice - oldPrice;

  return `${difference < 0 ? "−" : difference > 0 ? "+" : ""}${formatPesosFromMinor(Math.abs(difference))}`;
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
}: Props) {
  const [preparation, setPreparation] = useState<QuotationPreparation>();
  const [comparison, setComparison] =
    useState<OrganizerQuotationComparison | null>(null);
  const [items, setItems] = useState<Editable[]>([]);
  const [terms, setTerms] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [stale, setStale] = useState(false);
  const [changed, setChanged] = useState(false);
  const [showRevision, setShowRevision] = useState(false);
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
      setItems(
        (next.draft?.items ?? next.items.map(({ item }) => item)).map(editItem),
      );
      setTerms(next.draft?.terms ?? "");
      setReason(next.draft?.revisionReason ?? "");
      setChanged(false);
      setStale(false);
      setMessage("");
      attempt.current = null;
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
    if (flight.current || !preparation || stale || !comparisonMatches) return;

    if (kind !== "keep" && writeBlocked) return;

    flight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    setMessage("");

    try {
      if (kind === "keep") {
        if (!organizerId || !comparison || !pendingReviews.length) return;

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
        onOfferChanged();
      } else {
        const body = payload();

        if (kind === "draft") {
          if (!organizerId) return;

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
          onSent(quotation);
        }
      }
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to save quotation.",
      );

      if (cause instanceof ApiError && cause.status === 409) setStale(true);
    } finally {
      flight.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }
  function update(index: number, value: Editable) {
    setItems((previous) =>
      previous.map((item, i) => (i === index ? value : item)),
    );
    setChanged(true);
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

  return (
    <section className="quotation-stack" aria-label="Quotation composer">
      <h2>Prepare quotation</h2>
      {versionAction}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {(stale || !preparation) && (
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
      {preparation && (
        <>
          {comparison && pendingReviews.length > 0 && (
            <section
              aria-label="Changes since the sent quotation"
              className="quotation-stack"
            >
              <h3>Changes since version {comparison.quotation.version}</h3>
              {pendingReviews.map((review) => (
                <div
                  key={review.id}
                  className="quotation-inline-editor quotation-review-snapshots"
                >
                  <strong>{review.changeType.replaceAll("_", " ")}</strong>
                  <div>
                    <strong>Before</strong>
                    <pre>{snapshot(review.previousSnapshot)}</pre>
                  </div>
                  <div>
                    <strong>After</strong>
                    <pre>{snapshot(review.currentSnapshot)}</pre>
                  </div>
                  <p>
                    Changed fields:{" "}
                    {[
                      ...new Set([
                        ...Object.keys(review.previousSnapshot),
                        ...Object.keys(review.currentSnapshot),
                      ]),
                    ]
                      .filter(
                        (key) =>
                          JSON.stringify(review.previousSnapshot[key]) !==
                          JSON.stringify(review.currentSnapshot[key]),
                      )
                      .join(", ") || "Details changed"}
                  </p>
                  {review.changeType === "venue" &&
                    venuePriceDelta(
                      review.previousSnapshot,
                      review.currentSnapshot,
                    ) && (
                      <p>
                        Venue price difference:{" "}
                        {venuePriceDelta(
                          review.previousSnapshot,
                          review.currentSnapshot,
                        )}
                      </p>
                    )}
                </div>
              ))}
              <div className="quotation-actions">
                <Button
                  variant="secondary"
                  disabled={actionsBlocked}
                  onClick={() => void run("keep")}
                >
                  Keep current quote
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setShowRevision(true)}
                >
                  Revise quote
                </Button>
              </div>
            </section>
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
          <fieldset
            disabled={busy || stale || selectionsChanged}
            className="quotation-stack"
          >
            <legend>Daily charges</legend>
            {items.map((row, index) => (
              <div className="quotation-inline-editor" key={row.item.id}>
                <h3>
                  {row.item.name} · {row.item.type}
                </h3>
                {(row.item.type === "fee" || row.item.type === "discount") && (
                  <FormField label="Name">
                    {(field) => (
                      <Input
                        {...field}
                        value={row.item.name}
                        onChange={(event) =>
                          update(index, {
                            ...row,
                            item: { ...row.item, name: event.target.value },
                          })
                        }
                      />
                    )}
                  </FormField>
                )}
                <FormField label="Fixed price (PHP)">
                  {(field) => (
                    <Input
                      {...field}
                      type="text"
                      inputMode="decimal"
                      value={row.fields.fixed}
                      onChange={(event) =>
                        update(index, {
                          ...row,
                          fields: { ...row.fields, fixed: event.target.value },
                        })
                      }
                    />
                  )}
                </FormField>
                {row.item.type === "service" && (
                  <>
                    <FormField label="Included hours">
                      {(field) => (
                        <Input
                          {...field}
                          type="text"
                          inputMode="numeric"
                          value={row.fields.included}
                          onChange={(event) =>
                            update(index, {
                              ...row,
                              fields: {
                                ...row.fields,
                                included: event.target.value,
                              },
                            })
                          }
                        />
                      )}
                    </FormField>
                    <FormField label="Hourly rate (PHP)">
                      {(field) => (
                        <Input
                          {...field}
                          type="text"
                          inputMode="decimal"
                          value={row.fields.hourly}
                          onChange={(event) =>
                            update(index, {
                              ...row,
                              fields: {
                                ...row.fields,
                                hourly: event.target.value,
                              },
                            })
                          }
                        />
                      )}
                    </FormField>
                    <FormField label="Total hours">
                      {(field) => (
                        <Input
                          {...field}
                          type="text"
                          inputMode="numeric"
                          value={row.fields.hours}
                          onChange={(event) =>
                            update(index, {
                              ...row,
                              fields: {
                                ...row.fields,
                                hours: event.target.value,
                              },
                            })
                          }
                        />
                      )}
                    </FormField>
                  </>
                )}
                {!changed &&
                  !preparation.draft &&
                  preparation.items.find(({ item }) => item.id === row.item.id)
                    ?.amountMinor != null && (
                    <p>
                      Server estimate:{" "}
                      {formatPesosFromMinor(
                        preparation.items.find(
                          ({ item }) => item.id === row.item.id,
                        )!.amountMinor!,
                      )}
                    </p>
                  )}
                {!changed &&
                  !preparation.draft &&
                  preparation.items
                    .find(({ item }) => item.id === row.item.id)
                    ?.blockers.map((blocker) => <p key={blocker}>{blocker}</p>)}
                {(row.item.type === "fee" || row.item.type === "discount") && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setItems((previous) =>
                        previous.filter((_, i) => i !== index),
                      );
                      setChanged(true);
                    }}
                  >
                    Remove {row.item.type}
                  </Button>
                )}
              </div>
            ))}
            <div className="quotation-actions">
              <Button
                variant="secondary"
                disabled={items.length >= MAX_QUOTATION_ITEMS}
                onClick={() => add("fee")}
              >
                Add fee
              </Button>
              <Button
                variant="secondary"
                disabled={items.length >= MAX_QUOTATION_ITEMS}
                onClick={() => add("discount")}
              >
                Add discount
              </Button>
            </div>
            {(changed || preparation.draft) && (
              <p>Amounts will be calculated by the server.</p>
            )}
            {preparation.blockers.map((blocker) => (
              <p key={blocker}>Preparation: {blocker}</p>
            ))}
            <FormField label="Terms">
              {(field) => (
                <Textarea
                  {...field}
                  value={terms}
                  onChange={(event) => setTerms(event.target.value)}
                />
              )}
            </FormField>
            {(currentOffer || showRevision) && (
              <FormField label="Reason for revision">
                {(field) => (
                  <Textarea
                    {...field}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                )}
              </FormField>
            )}
          </fieldset>
          <div className="quotation-actions">
            <Button variant="secondary" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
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
    </section>
  );
}
