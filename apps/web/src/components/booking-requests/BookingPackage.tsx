import "../../styles/booking-requests/booking-request.css";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  Button,
  FormField,
  Input,
  Pagination,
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
import { useRequestGeneration } from "../../lib/pagination/use-request-generation";
import {
  centavosToPesos,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import { PackageCanvas } from "../catalog/CatalogContent";
import { PackageEditor } from "../catalog/PackageEditor";
import { MAX_CATALOG_TEXT_LENGTH } from "@event-management/contracts/limits/catalog";
import { MAX_QUOTATION_AMOUNT_MINOR } from "@event-management/contracts/quotations";
import { ApiError } from "../../lib/http/request";

export function BookingPackage({
  id,
  eventDayId,
  admin,
  organizer,
  onChanged,
  editable = true,
  refreshBooking,
}: {
  id: string;
  eventDayId: string;
  admin: boolean;
  organizer?: { id: string; slug: string };
  editable?: boolean;
  onChanged?: () => void;
  refreshBooking?: () => Promise<void>;
}) {
  const { notifyError } = useNotifications();
  const organizerId = organizer?.id;
  const generation = useRequestGeneration();
  const [loaded, setLoaded] = useState<BookingPackageResult | null>(null);
  const [history, setHistory] = useState<PackageHistoryEntry[]>([]);
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState(false);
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
  }, [id, eventDayId, admin, organizerId, pagination.cursor]);

  const customPackage = loaded?.customPackage ?? null;

  async function createProposal(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !organizerId ||
      !loaded ||
      customPackage ||
      busy ||
      creatingRequest.current
    )
      return;

    const ticket = generation.current();
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const maxGuests = Number(fields.get("maxGuests"));
    const amountMinor = pesosToCentavos(Number(fields.get("price")));

    creatingRequest.current = true;
    setBusy(true);
    setError("");

    try {
      if (
        !name ||
        !Number.isInteger(maxGuests) ||
        maxGuests < 1 ||
        !Number.isSafeInteger(amountMinor) ||
        amountMinor <= 0 ||
        amountMinor > MAX_QUOTATION_AMOUNT_MINOR
      )
        throw new Error("Enter a package name, guest capacity and price.");

      await createInquiryProposal(organizerId, id, eventDayId, {
        name,
        maxGuests,
        price: { kind: "fixed", amountMinor, currency: "PHP" },
        expectedBookingUpdatedAt: loaded.bookingUpdatedAt,
      });

      if (!generation.isCurrent(ticket)) return;

      setCreating(false);
      await load();
      onChanged?.();
    } catch (cause) {
      if (!generation.isCurrent(ticket)) return;

      if (cause instanceof ApiError && cause.status === 409) {
        setCreating(false);
        setNeedsRefresh(true);
      }

      setError(notifyError(cause, "Unable to create the private proposal."));
    } finally {
      creatingRequest.current = false;

      if (generation.isCurrent(ticket)) setBusy(false);
    }
  }

  return (
    <section aria-label="Package" className="booking-current-package">
      {busy && <p role="status">Loading package…</p>}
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
      {error && (
        <p role="alert">
          {error}{" "}
          <Button variant="secondary" onClick={() => void load()}>
            Refresh
          </Button>
        </p>
      )}
      {loadedIdentity === identity && loaded && !editing && (
        <>
          {!loaded.package && <p>No package selected for this day.</p>}
          {canEdit && !creating && (
            <div className="booking-actions">
              <Button
                disabled={busy}
                onClick={() => {
                  if (organizerId && !customPackage) setCreating(true);
                  else setEditing(true);
                }}
              >
                {customPackage
                  ? "Edit private package"
                  : organizerId
                    ? "Create private proposal"
                    : "Create custom package"}
              </Button>
            </div>
          )}
          {canEdit && creating && (
            <form className="quotation-stack" onSubmit={createProposal}>
              <FormField label="Proposal name">
                {(field) => (
                  <Input
                    {...field}
                    name="name"
                    maxLength={MAX_CATALOG_TEXT_LENGTH}
                    required
                  />
                )}
              </FormField>
              <FormField label="Maximum guests">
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
              <FormField label="Base price (PHP)">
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
              <div className="booking-actions">
                <Button type="submit" pending={busy}>
                  Save private proposal
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setCreating(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {canEdit &&
            customPackage &&
            customPackage.id !== loaded.package?.id && (
              <p>
                {customPackage.name} is available to select in this day's
                planning.
              </p>
            )}
          {loaded.package && <PackageCanvas item={loaded.package} />}
        </>
      )}
      {admin &&
        loadedKey === key &&
        (history.length > 0 || pagination.page > 1 || !!nextCursor) &&
        !editing && (
          <details>
            <summary>Private package edit history</summary>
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
                  Historical media may no longer be available unless retained in
                  a quotation.
                </p>
                {entry.before && (
                  <details>
                    <summary>Previous content</summary>
                    <p>{entry.before.description}</p>
                    <PackageCanvas
                      item={entry.before}
                      historicalAddons={entry.before.addonServices}
                    />
                  </details>
                )}
                <details>
                  <summary>Saved content</summary>
                  <p>{entry.after.description}</p>
                  <PackageCanvas
                    item={entry.after}
                    historicalAddons={entry.after.addonServices}
                  />
                </details>
              </details>
            ))}
            <Pagination
              page={pagination.page}
              hasNextPage={!!nextCursor}
              onPrevious={pagination.previous}
              onNext={() => pagination.next(nextCursor)}
              pending={busy}
              label="Package history"
            />
          </details>
        )}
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
