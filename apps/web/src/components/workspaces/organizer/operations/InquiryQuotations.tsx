import { inquiryTerminalState } from "@event-management/contracts/booking-requests";
import { useEffect, useId, useState, type SubmitEvent } from "react";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import {
  Button,
  FormField,
  Input,
  Panel,
  useNotifications,
} from "@event-management/ui";
import { BookingOfferAddons } from "../../../booking-requests/BookingOfferAddons";
import { includedServiceIds } from "../../../booking-requests/BookingAddons";
import { Quotations } from "../../../quotations/Quotations";
import {
  createInquiryProposal,
  getBookingPackage,
  type BookingPackageResult,
} from "../../../../lib/data/booking-requests/packages";
import type { BookingRequest } from "../../../../lib/data/booking-requests/requests";
import { getOrganizerInquiry } from "../../../../lib/data/booking-requests/organizer-operations";
import { ApiError } from "../../../../lib/http/request";
import { useRequestGeneration } from "../../../../lib/pagination/use-request-generation";
import { pesosToCentavos } from "../../../../lib/utils/formatting/money";
import { MAX_QUOTATION_AMOUNT_MINOR } from "@event-management/contracts/quotations";

export const inquiryQuotationsId = "inquiry-quotations";

export function InquiryQuotations({
  inquiry,
  organizer,
  onChange,
  readOnly = false,
}: {
  inquiry: BookingRequest;
  organizer: { id: string; slug: string };
  onChange?: () => void;
  readOnly?: boolean;
}) {
  const { notifyError } = useNotifications();
  const generation = useRequestGeneration();
  const headingId = useId();
  const [booking, setBooking] = useState(inquiry);
  const [proposal, setProposal] = useState<BookingPackageResult>();
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const closed =
    readOnly ||
    !!inquiryTerminalState(inquiry) ||
    !!inquiryTerminalState(booking);
  const pkg = proposal?.package ?? null;
  const needsProposal =
    !pkg || (pkg.packageType === "catalog" && Boolean(pkg.archivedAt));
  const showProposalForm = !closed && needsProposal && creating && !!proposal;

  async function load(keepOpen = false) {
    const ticket = generation.bump();
    setError("");

    if (!keepOpen) setProposal(undefined);

    try {
      const [nextPackage, { bookingRequest }] = await Promise.all([
        getBookingPackage(inquiry.id, true, organizer.id),
        getOrganizerInquiry(organizer.id, inquiry.id),
      ]);

      if (!generation.isCurrent(ticket)) return;

      setProposal(nextPackage);
      setBooking(bookingRequest);
    } catch (cause) {
      if (generation.isCurrent(ticket))
        setError(notifyError(cause, "Unable to load the inquiry proposal."));
    } finally {
      if (generation.isCurrent(ticket)) setSaving(false);
    }
  }

  useEffect(() => {
    void load(true);

    return () => {
      generation.bump();
    };
  }, [inquiry.id, inquiry.updatedAt, organizer.id]);

  async function saveProposal(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!proposal || saving || closed) return;

    const fields = new FormData(event.currentTarget);
    const ticket = generation.current();
    setSaving(true);
    setError("");

    try {
      const result = await createInquiryProposal(organizer.id, booking.id, {
        name: String(fields.get("proposalName") ?? "").trim(),
        maxGuests: Number(fields.get("proposalGuests")),
        price: {
          kind: "fixed",
          currency: "PHP",
          amountMinor: pesosToCentavos(Number(fields.get("proposalPrice"))),
        },
        expectedBookingUpdatedAt: proposal.bookingUpdatedAt,
      });

      if (generation.isCurrent(ticket)) {
        setBooking(result.bookingRequest);
        setProposal({
          package: result.package,
          bookingUpdatedAt: result.bookingRequest.updatedAt,
        });
        setCreating(false);
        onChange?.();
      }
    } catch (cause) {
      if (!generation.isCurrent(ticket)) return;

      if (cause instanceof ApiError && cause.status === 409) {
        setSaving(false);
        await load();

        return;
      }

      setError(notifyError(cause, "Unable to save the private proposal."));
    } finally {
      if (generation.isCurrent(ticket)) setSaving(false);
    }
  }

  return (
    <Panel
      as="section"
      id={inquiryQuotationsId}
      className="inquiry-record-section inquiry-drawer-section"
      aria-labelledby={headingId}
    >
      <h2 id={headingId}>Quotations</h2>
      {error && !showProposalForm && (
        <div className="inquiry-drawer-error">
          <p role="alert">{error}</p>
          {!proposal && (
            <Button variant="secondary" onClick={() => void load()}>
              Retry proposal
            </Button>
          )}
        </div>
      )}
      {!proposal && !error && <p role="status">Loading proposal…</p>}
      {proposal && (
        <>
          {!closed &&
            needsProposal &&
            (creating ? (
              <form className="quotation-stack" onSubmit={saveProposal}>
                <FormField label="Proposal name">
                  {(field) => (
                    <Input
                      {...field}
                      name="proposalName"
                      defaultValue={booking.eventType}
                      maxLength={MAX_CATALOG_TEXT_LENGTH}
                      required
                    />
                  )}
                </FormField>
                <FormField label="Maximum guests">
                  {(field) => (
                    <Input
                      {...field}
                      name="proposalGuests"
                      defaultValue={
                        booking.resolvedDetails.guestCount ?? undefined
                      }
                      type="number"
                      min="1"
                      max="2147483647"
                      step="1"
                      required
                    />
                  )}
                </FormField>
                <FormField label="Base price (PHP)">
                  {(field) => (
                    <Input
                      {...field}
                      name="proposalPrice"
                      type="number"
                      min="1"
                      max={Math.floor(MAX_QUOTATION_AMOUNT_MINOR / 100)}
                      step="1"
                      required
                    />
                  )}
                </FormField>
                {error && (
                  <div className="inquiry-drawer-error">
                    <p role="alert">{error}</p>
                  </div>
                )}
                <div className="quotation-actions quotation-actions-start">
                  <Button type="submit" pending={saving}>
                    Save private proposal
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={saving}
                    onClick={() => setCreating(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <Button onClick={() => setCreating(true)}>
                Create private proposal
              </Button>
            ))}
          {!closed && pkg && !pkg.archivedAt && (
            <BookingOfferAddons
              booking={booking}
              organizer={organizer}
              includedServices={includedServiceIds(pkg)}
              onChanged={(updated) => {
                setBooking(updated);
                onChange?.();
              }}
            />
          )}
          <Quotations
            bookingId={booking.id}
            organizerId={organizer.id}
            bookingStatus={booking.status}
            bookingRevision={booking.updatedAt}
            proposalAvailable={!!pkg && !pkg.archivedAt}
            readOnly={closed}
            onQuotationSent={onChange}
            onBookingChanged={(updated) => {
              setBooking(updated);
              onChange?.();
            }}
            admin
          />
        </>
      )}
    </Panel>
  );
}
