import { QuotationItems } from "./QuotationItems";
import "../../styles/booking-requests/booking-request.css";
import "../../styles/quotations/quotations.css";
import type {
  Quotation,
  QuotationHistory,
  QuotationStatus,
} from "@event-management/contracts/quotations";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import {
  Badge,
  Button,
  Dialog,
  FormField,
  Pagination,
  Select,
  useNotifications,
} from "@event-management/ui";
import {
  organizerBookingHref,
  organizerWorkspaceHref,
} from "../../lib/navigation/salikha-routes";
import { usePagination } from "../../lib/pagination/use-pagination";
import { useRequestGeneration } from "../../lib/pagination/use-request-generation";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";
import { formatEnPhDateTime } from "../../lib/utils/formatting/dates";
import {
  getQuotation,
  getQuotations,
} from "../../lib/data/quotations/quotations";
import {
  getAdminBookingRequest,
  type BookingRequest,
  type BookingStatus,
} from "../../lib/data/booking-requests/requests";
import { bookingDate } from "../booking-requests/BookingRequestDisplay";
import { getOrganizerInquiry } from "../../lib/data/booking-requests/organizer-operations";
import {
  InquiryQuoteSummary,
  type InquiryQuoteContext,
} from "./InquiryQuoteSummary";
import {
  QuotationComposer,
  type QuotationDraftNavigation,
} from "./QuotationComposer";

const formatWhen = (value: string) => formatEnPhDateTime(new Date(value));

const statusLabel: Record<QuotationStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  superseded: "Superseded",
};

const statusTone: Record<QuotationStatus, "warning" | "info" | "neutral"> = {
  draft: "warning",
  sent: "info",
  superseded: "neutral",
};

function QuotationStatusBadge({ status }: { status: QuotationStatus }) {
  return <Badge tone={statusTone[status]}>{statusLabel[status]}</Badge>;
}

export function QuotationSummaryRead({
  quotation,
  eventDate,
  organizer = false,
  inquiryQuote,
  catalogContext,
  revise,
  versionSelected = false,
}: {
  quotation: Quotation;
  eventDate?: string;
  organizer?: boolean;
  inquiryQuote?: InquiryQuoteContext;
  catalogContext?: InquiryQuoteContext;
  revise?: React.ReactNode;
  versionSelected?: boolean;
}) {
  const total = formatPesosFromMinor(quotation.totalAmountMinor);
  const badge = <QuotationStatusBadge status={quotation.status} />;
  const context = catalogContext ?? inquiryQuote;
  const details = (
    <QuotationItems
      items={quotation.items}
      catalog={
        organizer && context?.arrangementEditor
          ? {
              organizerId: context.organizer.id,
              inquiryId: context.booking.id,
              eventDayId: quotation.eventDayId,
              preview: context.catalogPreview,
            }
          : undefined
      }
    />
  );

  if (inquiryQuote)
    return (
      <InquiryQuoteSummary
        quotation={quotation}
        context={inquiryQuote}
        total={total}
        badge={badge}
        action={revise}
      >
        {details}
      </InquiryQuoteSummary>
    );

  return (
    <div className="quotation-offer">
      <div className="quotation-offer-hero">
        <p className="quotation-lede">
          {versionSelected
            ? "Quote total"
            : `Quote total · Version ${quotation.version}`}
          {quotation.sentAt && (
            <>
              {" "}
              ·{" "}
              <time dateTime={quotation.sentAt}>
                {formatWhen(quotation.sentAt)}
              </time>
            </>
          )}
        </p>
        <strong className="quotation-hero-total">{total}</strong>
        {badge}
        {eventDate && <p>{bookingDate(eventDate)}</p>}
      </div>
      {details}
      {!organizer && (
        <p className="quotation-fine">
          A quotation alone does not reserve the event date.
        </p>
      )}
    </div>
  );
}

type QuotationsProps = {
  inquiryQuote?: InquiryQuoteContext;
  bookingId?: string;
  admin: boolean;
  quotationId?: string;
  eventDayId: string;
  eventDate?: string;
  bookingStatus?: BookingStatus;
  onBookingChanged?: (booking: BookingRequest) => void;
  readOnly?: boolean;
  onQuotationSent?: () => void;
  onDraftSaved?: () => void;
  proposalAvailable?: boolean;
  organizerId?: string;
  bookingRevision?: string;
  planningRevision?: number;
  renderPackageControls?: (price?: ReactNode) => ReactNode;
  draftNavigationRef?: Ref<QuotationDraftNavigation>;
};

export function Quotations(props: QuotationsProps) {
  const scope = JSON.stringify([
    props.bookingId,
    props.admin,
    props.quotationId,
    props.eventDayId,
    props.organizerId,
  ]);

  return <QuotationsView key={scope} {...props} />;
}

function QuotationsView({
  inquiryQuote,
  bookingId,
  admin,
  quotationId,
  eventDayId,
  eventDate,
  bookingStatus,
  onBookingChanged,
  readOnly = false,
  onQuotationSent,
  onDraftSaved,
  proposalAvailable = true,
  organizerId,
  bookingRevision,
  planningRevision,
  renderPackageControls,
  draftNavigationRef,
}: QuotationsProps) {
  const { notifyError } = useNotifications();
  const [loadedStatus, setLoadedStatus] = useState<{
    value: BookingStatus;
    previous: BookingStatus | undefined;
  }>();
  const [bookingError, setBookingError] = useState("");
  const [refreshingBooking, setRefreshingBooking] = useState(false);
  const [composing, setComposing] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [selectedVersion, setSelectedVersion] = useState<string>();
  const [deskStarted, setDeskStarted] = useState(false);
  const [page, setPage] = useState<Awaited<ReturnType<typeof getQuotations>>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(
    null,
  );
  const [composerBusy, setComposerBusy] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLElement>(null);
  const historyHeadingId = useId();
  const generation = useRequestGeneration();
  const bookingGeneration = useRequestGeneration();
  const pagination = usePagination(eventDayId);
  const status =
    loadedStatus && loadedStatus.previous === bookingStatus
      ? loadedStatus.value
      : bookingStatus;
  const closed = status === "declined" || status === "cancelled";
  const canWrite =
    !readOnly &&
    admin &&
    !!bookingId &&
    !quotationId &&
    (status === "under_review" ||
      status === "needs_details" ||
      status === "accepted");

  async function loadBooking() {
    if (!admin || !bookingId) return;

    const ticket = bookingGeneration.bump();
    setRefreshingBooking(true);
    setBookingError("");

    try {
      const { bookingRequest } = await (organizerId
        ? getOrganizerInquiry(organizerId, bookingId)
        : getAdminBookingRequest(bookingId));

      if (bookingGeneration.isCurrent(ticket)) {
        setLoadedStatus({
          value: bookingRequest.status,
          previous: bookingStatus,
        });
        onBookingChanged?.(bookingRequest);
      }
    } catch (cause) {
      if (bookingGeneration.isCurrent(ticket)) {
        setBookingError(notifyError(cause, "Unable to load the booking."));
      }

      throw cause;
    } finally {
      if (bookingGeneration.isCurrent(ticket)) setRefreshingBooking(false);
    }
  }

  useEffect(() => {
    if (admin && bookingId && bookingStatus === undefined)
      void loadBooking().catch(() => {});

    return () => {
      bookingGeneration.bump();
    };
  }, [bookingStatus]);

  useEffect(() => {
    if (!canWrite) {
      setComposing(false);
      setComposerBusy(false);
    }
  }, [canWrite]);

  async function load(cursor = pagination.cursor) {
    const ticket = generation.bump();
    setLoading(true);
    setError("");

    try {
      let result: QuotationHistory = {
        eventDayId,
        quotations: [],
        currentOffer: null,
        nextCursor: null,
      };

      if (quotationId && !admin) {
        const { quotation } = await getQuotation(quotationId);

        if (quotation.id === quotationId && quotation.eventDayId === eventDayId)
          result.quotations = [quotation];
      } else if (bookingId) {
        const read = (next?: string) =>
          getQuotations(bookingId, admin, {
            eventDayId,
            cursor: next,
            organizerId,
          });

        result = await read(cursor);

        if (quotationId) {
          while (
            !result.quotations.some(({ id }) => id === quotationId) &&
            result.currentOffer?.id !== quotationId &&
            result.nextCursor &&
            generation.isCurrent(ticket)
          )
            result = await read(result.nextCursor);
        }
      }

      if (
        result.eventDayId !== eventDayId ||
        result.quotations.some((quote) => quote.eventDayId !== eventDayId) ||
        (result.currentOffer && result.currentOffer.eventDayId !== eventDayId)
      )
        throw new Error("Quotation history does not match the selected day.");

      if (generation.isCurrent(ticket)) setPage(result);
    } catch (cause) {
      if (generation.isCurrent(ticket))
        setError(notifyError(cause, "Unable to load quotations."));
    } finally {
      if (generation.isCurrent(ticket)) setLoading(false);
    }
  }

  useEffect(() => {
    void load();

    return () => {
      generation.bump();
    };
  }, [pagination.cursor, bookingRevision, planningRevision]);

  const currentOffer = quotationId
    ? page?.currentOffer?.id === quotationId
      ? page.currentOffer
      : page?.quotations.find((quote) => quote.id === quotationId)
    : page?.currentOffer;

  const earlierVersions = quotationId
    ? []
    : (page?.quotations ?? []).filter(
        (quote) => quote.id !== currentOffer?.id && quote.sentAt,
      );

  const nextCursor = page?.nextCursor ?? null;
  const arrangementEditor = !!inquiryQuote?.arrangementEditor;
  const deskEditor = !!(
    arrangementEditor &&
    canWrite &&
    page &&
    (proposalAvailable || deskStarted)
  );

  useEffect(() => {
    if (deskEditor) setDeskStarted(true);
  }, [deskEditor]);

  const versions = currentOffer
    ? [currentOffer, ...earlierVersions]
    : earlierVersions;

  const hasMorePages = pagination.page > 1 || !!nextCursor;
  const showVersionPicker = versions.length > 1 || hasMorePages;

  const version =
    versions.find(({ id }) => id === selectedVersion) ?? currentOffer;

  const versionAction = currentOffer && (
    <Button
      variant={deskEditor ? "link" : "secondary"}
      aria-haspopup="dialog"
      onClick={() => {
        setSelectedVersion(currentOffer.id);
        setShowVersions(true);
      }}
    >
      {earlierVersions.length > 0 || nextCursor
        ? "View sent versions"
        : "View sent quote"}
    </Button>
  );

  function closeComposer() {
    setComposing(false);
    setComposerBusy(false);
    window.requestAnimationFrame(() =>
      (opener.current ?? heading.current)?.focus(),
    );
  }

  function showSent(quotation: Quotation) {
    onQuotationSent?.();

    if (quotation.status === "sent")
      setPage((current) => ({
        eventDayId,
        currentOffer: quotation,
        nextCursor: current?.nextCursor ?? null,
        quotations: [
          quotation,
          ...(current?.quotations ?? [])
            .filter((previous) => previous.id !== quotation.id)
            .map<Quotation>((previous) =>
              previous.id === quotation.previousQuotationId &&
              previous.status === "sent"
                ? {
                    ...previous,
                    status: "superseded",
                    supersededAt: quotation.sentAt,
                  }
                : previous,
            ),
        ],
      }));

    if (!deskEditor) closeComposer();

    if (pagination.page !== 1) pagination.reset();
    else void load();
  }

  const canCompose =
    !arrangementEditor && canWrite && page && proposalAvailable && !composing;
  const inquirySummary = inquiryQuote && currentOffer;

  return (
    <section
      ref={heading}
      tabIndex={-1}
      className="quotation-builder"
      aria-label="Quotations"
    >
      {admin && closed && (
        <p>This request is {status}. Packages and quotations are read-only.</p>
      )}
      {admin && bookingError && (
        <p role="alert">
          {bookingError}{" "}
          <Button
            variant="secondary"
            pending={refreshingBooking}
            onClick={() => void loadBooking().catch(() => {})}
          >
            Refresh booking
          </Button>
        </p>
      )}
      {admin && quotationId && bookingId && (
        <p className="quotation-meta">
          <a
            href={
              organizerId
                ? organizerBookingHref(
                    organizerWorkspaceHref(organizerId),
                    bookingId,
                    "planning",
                    eventDayId,
                  )
                : `/app/bookings/${encodeURIComponent(bookingId)}`
            }
          >
            {organizerId
              ? "Open inquiry to prepare an offer"
              : "Open booking quotations to prepare an offer"}
          </a>
        </p>
      )}
      {loading && (!arrangementEditor || !page) && (
        <p role="status">Loading quotations…</p>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          <Button variant="secondary" onClick={() => void load()}>
            Refresh quotations
          </Button>
        </p>
      )}

      {inquiryQuote && currentOffer
        ? !deskEditor &&
          !composing && (
            <QuotationSummaryRead
              quotation={currentOffer}
              organizer={admin}
              eventDate={eventDate}
              inquiryQuote={inquiryQuote}
              revise={
                arrangementEditor
                  ? versionAction
                  : canCompose && (
                      <Button
                        ref={opener}
                        icon="edit"
                        onClick={() => setComposing(true)}
                      >
                        Revise quote
                      </Button>
                    )
              }
            />
          )
        : currentOffer && (
            <div className="quotation-stack">
              <QuotationSummaryRead
                quotation={currentOffer}
                organizer={admin}
                eventDate={eventDate}
              />
              {!admin && !quotationId && (
                <p className="quotation-lede">
                  Discuss this quote in Messages.
                </p>
              )}
            </div>
          )}
      {page &&
        !currentOffer &&
        !loading &&
        !error &&
        !composing &&
        !deskEditor &&
        (admin ? (
          <section className="quotation-empty">
            <h2>
              {quotationId ? "Quotation unavailable" : "No quotation yet"}
            </h2>
            {canWrite && !proposalAvailable && (
              <p>Prepare or choose a package before preparing a quotation.</p>
            )}
          </section>
        ) : (
          <p className="quotation-lede">
            {quotationId
              ? "Quotation unavailable for this event day."
              : "No quotations yet."}
          </p>
        ))}

      {canCompose && !inquirySummary && (
        <div className="quotation-actions quotation-actions-start">
          <Button
            ref={opener}
            icon={currentOffer ? "refresh" : "clipboard"}
            onClick={() => setComposing(true)}
          >
            {currentOffer ? "Revise this offer" : "Prepare quotation"}
          </Button>
        </div>
      )}

      {canWrite && bookingId && (composing || deskEditor) && (
        <QuotationComposer
          inquiryQuote={inquiryQuote}
          bookingId={bookingId}
          eventDayId={eventDayId}
          organizerId={organizerId}
          bookingRevision={bookingRevision}
          planningRevision={planningRevision}
          currentOffer={currentOffer ?? null}
          onCancel={closeComposer}
          onSent={showSent}
          onDraftSaved={onDraftSaved}
          versionAction={arrangementEditor ? versionAction : undefined}
          renderPackageControls={renderPackageControls}
          draftNavigationRef={draftNavigationRef}
          onBusyChange={setComposerBusy}
          onRefresh={async () => {
            await loadBooking();
            await load();
          }}
          onOfferChanged={() => void load()}
        />
      )}

      {arrangementEditor && showVersions && version && (
        <Dialog
          title="Sent quotes"
          className="quote-versions-dialog"
          onClose={() => setShowVersions(false)}
        >
          <div className="quotation-stack">
            {showVersionPicker && (
              <FormField label="Version">
                {(props) => (
                  <Select
                    {...props}
                    value={version.id}
                    onChange={(event) => setSelectedVersion(event.target.value)}
                  >
                    {versions.map((quote) => (
                      <option value={quote.id} key={quote.id}>
                        Version {quote.version}
                        {quote.id === currentOffer?.id ? " · Latest" : ""}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
            )}
            {hasMorePages && (
              <Pagination
                page={pagination.page}
                hasNextPage={!!nextCursor}
                onPrevious={pagination.previous}
                onNext={() => pagination.next(nextCursor)}
                pending={loading}
                label="Quotation versions"
              />
            )}
            <QuotationSummaryRead
              key={version.id}
              versionSelected={showVersionPicker}
              quotation={version}
              eventDate={
                eventDate ??
                inquiryQuote?.booking.eventDays.find(
                  (day) => day.id === version.eventDayId,
                )?.date
              }
              organizer={admin}
              catalogContext={inquiryQuote}
            />
          </div>
        </Dialog>
      )}
      {!arrangementEditor &&
        (earlierVersions.length > 0 || pagination.page > 1 || !!nextCursor) && (
          <section
            className="quotation-history"
            aria-labelledby={historyHeadingId}
          >
            <h2 id={historyHeadingId}>Earlier versions</h2>
            {earlierVersions.map((quotation) => {
              const expanded = expandedHistoryId === quotation.id;

              return (
                <div key={quotation.id}>
                  <Button
                    variant="plain"
                    className="quotation-history-item"
                    aria-expanded={expanded}
                    onClick={() =>
                      setExpandedHistoryId(expanded ? null : quotation.id)
                    }
                  >
                    <span>
                      <strong>
                        Version {quotation.version} ·{" "}
                        {statusLabel[quotation.status]}
                      </strong>
                      <span>
                        Sent{" "}
                        {formatWhen(quotation.sentAt ?? quotation.createdAt)}
                      </span>
                    </span>
                    <b>{formatPesosFromMinor(quotation.totalAmountMinor)}</b>
                  </Button>
                  {expanded && (
                    <div className="quotation-history-body">
                      <QuotationItems items={quotation.items} />
                    </div>
                  )}
                </div>
              );
            })}
            {hasMorePages && (
              <Pagination
                page={pagination.page}
                hasNextPage={!!nextCursor}
                onPrevious={pagination.previous}
                onNext={() => pagination.next(nextCursor)}
                pending={loading || composerBusy}
                label="Quotation history"
              />
            )}
          </section>
        )}
    </section>
  );
}
