import "../../styles/booking-requests/booking-request.css";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Badge,
  Button,
  CatalogThumbnail,
  DetailRows,
  Dialog,
  FormField,
  Input,
  Pagination,
  notificationErrorMessage,
  useNotifications,
} from "@event-management/ui";
import {
  createInquiryProposal,
  getBookingPackage,
  getBookingPackageHistory,
  saveBookingPackage,
  type BookingPackageResult,
  type PackageHistoryEntry,
} from "../../lib/data/booking-requests/packages";
import { usePagination } from "../../lib/pagination/use-pagination";
import { packageImageSrc } from "../../lib/data/catalog/packages";
import { useRequestGeneration } from "../../lib/pagination/use-request-generation";
import {
  centavosToPesos,
  pesosToCentavos,
  servicePricingLabels,
} from "../../lib/utils/formatting/money";
import { PackageDetail } from "../catalog/CatalogContent";
import { PackageEditor } from "../catalog/PackageEditor";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { MAX_QUOTATION_AMOUNT_MINOR } from "@event-management/contracts/quotations";
import { ApiError } from "../../lib/http/request";
import type { PackageAddonService } from "@event-management/contracts/catalog";

type ProposalField = "name" | "maxGuests" | "price";

function HistoricalAddons({ addons }: { addons?: PackageAddonService[] }) {
  if (!addons?.length) return null;

  return (
    <section aria-label="Historical add-on services">
      <h3>Historical add-on services</h3>
      <DetailRows
        items={addons.map((addon) => {
          const pricing = servicePricingLabels(addon);

          return {
            id: addon.id,
            label: addon.service?.name ?? "Unavailable service",
            value: [pricing.price, pricing.excess].filter(Boolean).join(" · "),
          };
        })}
      />
    </section>
  );
}

export function BookingPackage({
  id,
  eventDayId,
  admin,
  organizer,
  onChanged,
  editable = true,
  refreshBooking,
  presentation = "full",
  quotationPrice,
  bookingRevision,
  planningRevision,
}: {
  id: string;
  eventDayId: string;
  admin: boolean;
  organizer?: { id: string; slug: string };
  editable?: boolean;
  onChanged?: () => void;
  refreshBooking?: () => Promise<void>;
  presentation?: "full" | "quotation";
  quotationPrice?: ReactNode;
  bookingRevision?: string;
  planningRevision?: number;
}) {
  const { notifyError } = useNotifications();
  const compact = presentation === "quotation";
  const organizerId = organizer?.id;
  const generation = useRequestGeneration();
  const [loaded, setLoaded] = useState<BookingPackageResult | null>(null);
  const [history, setHistory] = useState<PackageHistoryEntry[]>([]);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [message, setMessage] = useState("");
  const [invalidField, setInvalidField] = useState<{
    field: ProposalField;
    message: string;
  }>();
  const proposalName = useRef<HTMLInputElement>(null);
  const detailsHeading = useRef<HTMLSpanElement>(null);
  const historyHeading = useRef<HTMLElement>(null);
  const creatingRequest = useRef(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const canEdit = admin && editable && !needsRefresh;
  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  useEffect(() => {
    if (!canEdit) {
      setEditing(false);
      setCreating(false);
    }
  }, [canEdit]);

  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [loadedIdentity, setLoadedIdentity] = useState("");
  const identity = JSON.stringify([id, eventDayId, admin, organizerId]);
  const pagination = usePagination(identity);
  const key = JSON.stringify([
    id,
    eventDayId,
    admin,
    organizerId,
    pagination.cursor ?? null,
    bookingRevision,
    planningRevision,
  ]);
  const keyRef = useRef(key);
  keyRef.current = key;
  const request = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    const current = generation.current();
    const sequence = ++request.current;
    const requestKey = key;
    setBusy(true);
    setError("");

    try {
      const [result, audit] = await Promise.all([
        getBookingPackage(id, eventDayId, admin, organizerId),
        admin
          ? getBookingPackageHistory(
              id,
              eventDayId,
              pagination.cursor,
              organizerId,
            )
          : Promise.resolve(null),
      ]);

      if (
        !generation.isCurrent(current) ||
        sequence !== request.current ||
        keyRef.current !== requestKey
      )
        return;

      setLoaded(result);
      setHistory(audit?.history ?? []);
      setNextCursor(audit?.nextCursor ?? null);
      setLoadedKey(requestKey);
      setLoadedIdentity(identity);

      return true;
    } catch (cause) {
      if (
        !generation.isCurrent(current) ||
        sequence !== request.current ||
        keyRef.current !== requestKey
      )
        return;

      setError(notifyError(cause, "Unable to load the proposed package."));
    } finally {
      if (
        generation.isCurrent(current) &&
        sequence === request.current &&
        keyRef.current === requestKey
      )
        setBusy(false);
    }
  }

  useEffect(() => {
    void load();

    return () => {
      generation.bump();
    };
  }, [
    id,
    eventDayId,
    admin,
    organizerId,
    pagination.cursor,
    bookingRevision,
    planningRevision,
  ]);

  const customPackage = loaded?.customPackage ?? null;

  async function createProposal(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !canEditRef.current ||
      !organizerId ||
      !loaded ||
      customPackage ||
      busy ||
      creatingRequest.current
    )
      return;

    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name") ?? "").trim();
    const maxGuests = Number(fields.get("maxGuests"));
    const amountMinor = pesosToCentavos(Number(fields.get("price")));

    setInvalidField(undefined);
    setError("");

    function showFieldError(field: ProposalField, message: string) {
      setInvalidField({ field, message });
      const input = form.elements.namedItem(field);

      if (input instanceof HTMLInputElement) {
        window.requestAnimationFrame(() => input.focus());
      }
    }

    if (!name) return showFieldError("name", "Enter a proposal name.");

    if (!Number.isInteger(maxGuests) || maxGuests < 1)
      return showFieldError("maxGuests", "Enter a whole number of guests.");

    if (
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0 ||
      amountMinor > MAX_QUOTATION_AMOUNT_MINOR
    )
      return showFieldError(
        "price",
        "Enter a base price within the accepted range.",
      );

    const ticket = generation.current();
    creatingRequest.current = true;
    setBusy(true);
    setMessage("");

    try {
      await createInquiryProposal(organizerId, id, eventDayId, {
        name,
        maxGuests,
        price: { kind: "fixed", amountMinor, currency: "PHP" },
        expectedBookingUpdatedAt: loaded.bookingUpdatedAt,
      });

      if (!generation.isCurrent(ticket)) return;

      setCreating(false);

      if (compact)
        setMessage("Private proposal created. Select it in Planning.");

      await load();
      onChanged?.();
    } catch (cause) {
      if (!generation.isCurrent(ticket)) return;

      if (cause instanceof ApiError && cause.status === 409) {
        setCreating(false);
        setNeedsRefresh(true);
      }

      const reportError = compact ? notificationErrorMessage : notifyError;
      setError(reportError(cause, "Unable to create the private proposal."));
    } finally {
      creatingRequest.current = false;

      if (generation.isCurrent(ticket)) setBusy(false);
    }
  }

  const selectedPackage = loadedIdentity === identity ? loaded?.package : null;
  const separateProposal =
    customPackage && customPackage.id !== selectedPackage?.id
      ? customPackage
      : null;
  const actionLabel = customPackage
    ? "Edit private package"
    : organizerId
      ? "Create private proposal"
      : "Create custom package";

  function openEditor() {
    if (!canEdit || busy) return;

    setMessage("");
    setError("");
    setInvalidField(undefined);

    if (organizerId && !customPackage) setCreating(true);
    else setEditing(true);
  }

  function closeCreate() {
    if (!creatingRequest.current) setCreating(false);
  }

  function fieldError(field: ProposalField) {
    return invalidField?.field === field ? invalidField.message : undefined;
  }

  const packageLoaded = loadedIdentity === identity && !!loaded;
  const packageAction = compact && admin && editable && (
    <Button
      variant={separateProposal ? "secondary" : "link"}
      size="small"
      aria-haspopup="dialog"
      aria-disabled={busy || !canEdit ? true : undefined}
      onClick={openEditor}
    >
      {actionLabel}
    </Button>
  );

  const proposalForm = (
    <form className="quotation-stack" onSubmit={createProposal}>
      <FormField label="Proposal name" error={fieldError("name")}>
        {(field) => (
          <Input
            {...field}
            ref={proposalName}
            name="name"
            maxLength={MAX_CATALOG_TEXT_LENGTH}
            required
          />
        )}
      </FormField>
      <FormField label="Maximum guests" error={fieldError("maxGuests")}>
        {(field) => (
          <Input
            {...field}
            name="maxGuests"
            type="number"
            min="1"
            max="2147483647"
            required
          />
        )}
      </FormField>
      <FormField label="Base price (PHP)" error={fieldError("price")}>
        {(field) => (
          <Input
            {...field}
            name="price"
            type="number"
            min="1"
            step="0.01"
            required
          />
        )}
      </FormField>
      {compact && error && <p role="alert">{error}</p>}
      <div className="booking-actions">
        <Button
          type="submit"
          pending={!compact && busy}
          aria-disabled={compact && busy ? true : undefined}
          aria-busy={compact && busy ? true : undefined}
        >
          {compact && busy
            ? "Saving private proposal…"
            : "Save private proposal"}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={closeCreate}>
          Cancel
        </Button>
      </div>
    </form>
  );

  const packageHistory = admin &&
    (compact ? loadedIdentity === identity : loadedKey === key) &&
    (history.length > 0 || pagination.page > 1 || !!nextCursor) &&
    !editing && (
      <details>
        <summary ref={historyHeading}>Private package edit history</summary>
        {history.map((entry) => (
          <details key={entry.id}>
            <summary>
              {new Date(entry.createdAt).toLocaleString()} ·{" "}
              {entry.action === "booking.custom_package_created"
                ? "Created"
                : "Updated"}{" "}
              · {entry.actorName?.trim() || "Unknown administrator"}
            </summary>
            <p>
              Previous:{" "}
              {entry.before
                ? `${entry.before.name} · ${entry.before.maxGuests} guests · ${centavosToPesos(entry.before.price.amountMinor)} PHP`
                : "No package"}
            </p>
            <p>
              Saved: {entry.after.name} · {entry.after.maxGuests} guests ·{" "}
              {centavosToPesos(entry.after.price.amountMinor)} PHP
            </p>
            <p>
              Historical media may no longer be available unless retained in a
              quotation.
            </p>
            {entry.before && (
              <details>
                <summary>Previous content</summary>
                <p>{entry.before.description}</p>
                <PackageDetail item={entry.before} preview />
                <HistoricalAddons addons={entry.before.addonServices} />
              </details>
            )}
            <details>
              <summary>Saved content</summary>
              <p>{entry.after.description}</p>
              <PackageDetail item={entry.after} preview />
              <HistoricalAddons addons={entry.after.addonServices} />
            </details>
          </details>
        ))}
        <Pagination
          page={pagination.page}
          hasNextPage={!!nextCursor}
          onPrevious={() => {
            if (compact) historyHeading.current?.focus();

            pagination.previous();
          }}
          onNext={() => {
            if (compact) historyHeading.current?.focus();

            pagination.next(nextCursor);
          }}
          pending={busy}
          label="Package history"
        />
      </details>
    );

  return (
    <section
      aria-label="Package"
      className={compact ? "quotation-package" : "booking-current-package"}
    >
      {busy && (!compact || loadedIdentity !== identity) && (
        <p role="status">Loading package…</p>
      )}
      {compact && (
        <p className="quotation-status" role="status">
          {message}
        </p>
      )}
      {needsRefresh && (
        <p role="alert">
          Refresh the booking before retrying.{" "}
          <Button
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);

              try {
                await refreshBooking?.();

                if (await load()) setNeedsRefresh(false);
              } catch (cause) {
                setError(notifyError(cause, "Unable to refresh the booking."));
              } finally {
                setBusy(false);
              }
            }}
          >
            Refresh booking
          </Button>
        </p>
      )}
      {error && !(compact && creating) && (
        <p role="alert">
          {error}{" "}
          <Button variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        </p>
      )}
      {compact && (packageLoaded || quotationPrice) && (
        <div className="quotation-package-row">
          {packageLoaded && (
            <div className="quotation-package-main">
              {selectedPackage && (
                <CatalogThumbnail
                  src={packageImageSrc(selectedPackage.imageUrl)}
                />
              )}
              <div className="quotation-package-label">
                <div className="quotation-package-name">
                  <h3>{selectedPackage?.name ?? "No package selected"}</h3>
                  {selectedPackage?.packageType === "custom" && (
                    <Badge>Private</Badge>
                  )}
                </div>
                <p>Selected package</p>
                {selectedPackage && (
                  <Button
                    variant="link"
                    aria-haspopup="dialog"
                    onClick={() => setShowDetails(true)}
                  >
                    View package details
                  </Button>
                )}
              </div>
            </div>
          )}
          {quotationPrice}
        </div>
      )}
      {compact && packageLoaded && (separateProposal || packageAction) && (
        <div className="quotation-package-management">
          {separateProposal && (
            <p>
              Private proposal <strong>{separateProposal.name}</strong>
              <span>Available in Planning</span>
            </p>
          )}
          {packageAction}
        </div>
      )}
      {!compact && loadedIdentity === identity && loaded && !editing && (
        <>
          {!loaded.package && <p>No package selected for this day.</p>}
          {canEdit && !creating && (
            <div className="booking-actions">
              <Button disabled={busy} onClick={openEditor}>
                {actionLabel}
              </Button>
            </div>
          )}
          {canEdit && creating && proposalForm}
          {canEdit &&
            customPackage &&
            customPackage.id !== loaded.package?.id && (
              <p>
                {customPackage.name} is available to select in this day's
                planning.
              </p>
            )}
          {loaded.package && <PackageDetail item={loaded.package} preview />}
        </>
      )}
      {compact &&
        canEdit &&
        creating &&
        createPortal(
          <Dialog
            title="Create private proposal"
            intro="All fields are required. Select the proposal in Planning after saving."
            initialFocus={proposalName}
            className="quotation-package-dialog"
            onClose={closeCreate}
          >
            {proposalForm}
          </Dialog>,
          document.body,
        )}
      {compact &&
        showDetails &&
        selectedPackage &&
        createPortal(
          <Dialog
            title={
              <span ref={detailsHeading} tabIndex={-1}>
                Package details
              </span>
            }
            initialFocus={detailsHeading}
            className="quotation-package-dialog"
            onClose={() => setShowDetails(false)}
          >
            <PackageDetail item={selectedPackage} preview />
            {packageHistory}
          </Dialog>,
          document.body,
        )}
      {(!compact || !selectedPackage) && packageHistory}
      {loadedIdentity === identity && editing && canEdit && loaded && (
        <PackageEditor
          initial={customPackage ?? loaded.package}
          organizerSlug={organizer?.slug}
          onClose={() => {
            setEditing(false);
            void load();
          }}
          onSaved={() => {
            setEditing(false);

            if (pagination.page === 1) void load();
            else pagination.reset();

            onChanged?.();
          }}
          saveCustom={async (content, thumbnailMediaId) => {
            if (!canEditRef.current)
              throw new Error("This request is read-only.");

            try {
              await saveBookingPackage(
                id,
                eventDayId,
                content,
                {
                  expectedBookingUpdatedAt: loaded.bookingUpdatedAt,
                  ...(customPackage
                    ? { expectedUpdatedAt: customPackage.updatedAt }
                    : {}),
                  ...(!customPackage &&
                  loaded.package?.packageType === "catalog"
                    ? { sourcePackageId: loaded.package.id }
                    : {}),
                },
                !!customPackage,
                thumbnailMediaId,
                organizerId,
              );
            } catch (cause) {
              if (cause instanceof ApiError && cause.status === 409) {
                canEditRef.current = false;
                setNeedsRefresh(true);
                setError(notifyError(cause, "Unable to save package."));
              }

              throw cause;
            }
          }}
        />
      )}
    </section>
  );
}
