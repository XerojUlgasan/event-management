import { useEffect, useRef, useState } from "react";
import {
  customerVenueSchema,
  inquiryTerminalState,
  dayChangeProposalSchema,
} from "@event-management/contracts/booking-requests";
import {
  Button,
  Dialog,
  FormField,
  Input,
  Select,
  notificationErrorMessage,
  useNotifications,
} from "@event-management/ui";
import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import {
  getMyBookingRequest,
  type BookingRequest,
} from "../../lib/data/booking-requests/requests";
import {
  getPublicOrganizerCatalog,
  getPublicOrganizerDirectory,
} from "../../lib/data/catalog/public-discovery";
import {
  requestDayChange,
  changeRequestedDay,
  type DayChangeRequest,
} from "../../lib/data/booking-requests/change-requests";
import { VenueArrangementFields } from "./VenueArrangementFields";
import {
  CustomerServiceChangeFields,
  emptyServiceChange,
  type ServiceChangeDraft,
} from "./CustomerServiceChangeFields";
import { bookingDate } from "./BookingRequestDisplay";

type Day = BookingRequest["eventDays"][number];

export function useCustomerDayChangeEditor({
  onSaved,
  onRequest,
  onRefresh,
}: {
  onSaved: (booking: BookingRequest) => void;
  onRequest: (request: DayChangeRequest) => void;
  onRefresh: () => void;
}) {
  const [editing, setEditing] = useState<{
    item: BookingRequest;
    day: Day;
  } | null>(null);
  const [kind, setKind] = useState<
    "cancel" | "reschedule" | "venue_change" | "service_change"
  >("reschedule");
  const [date, setDate] = useState("");
  const [venueKind, setVenueKind] = useState<
    "catalog" | "customer_provided" | "help_requested"
  >("catalog");
  const [venueId, setVenueId] = useState("");
  const [venue, setVenue] = useState({
    name: "",
    address: "",
    instructions: "",
  });
  const [venues, setVenues] = useState<OrganizerCatalogItem[]>([]);
  const [services, setServices] = useState<OrganizerCatalogItem[]>([]);
  const [serviceChanges, setServiceChanges] = useState<ServiceChangeDraft[]>([
    emptyServiceChange(),
  ]);
  const [catalogError, setCatalogError] = useState("");
  const [validateVenue, setValidateVenue] = useState(false);
  const [reviewSaved, setReviewSaved] = useState<Day | null>(null);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { notify, notifyError } = useNotifications();
  const generation = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);
  function focusField(selector: string, index = 0) {
    window.setTimeout(() => {
      const field =
        formRef.current?.querySelectorAll<HTMLElement>(selector)[index];
      field?.focus();
      field?.scrollIntoView?.({ block: "nearest" });
    }, 0);
  }
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );

  function closeEditor() {
    generation.current += 1;
    setEditing(null);
    setVenue({ name: "", address: "", instructions: "" });
    setVenueId("");
    setReviewSaved(null);
    setReviewRequired(false);
    setReviewed(false);
  }

  async function loadCatalog(organizerId: string, currentGeneration: number) {
    setCatalogError("");

    try {
      const organizers = await getPublicOrganizerDirectory();

      if (currentGeneration !== generation.current) return;

      const organizer = organizers.find(({ id }) => id === organizerId);

      if (!organizer) throw new Error("Organizer catalog is unavailable.");

      const catalog = await getPublicOrganizerCatalog(organizer.slug);

      if (currentGeneration !== generation.current) return;

      if (!catalog) throw new Error("Organizer catalog is unavailable.");

      setVenues(
        catalog.items.filter(({ collection }) => collection === "venues"),
      );
      setServices(
        catalog.items.filter(({ collection }) => collection === "services"),
      );
    } catch (cause) {
      if (currentGeneration === generation.current)
        setCatalogError(
          notificationErrorMessage(cause, "Unable to load catalog choices."),
        );
    }
  }

  async function openEditor(item: BookingRequest, day: Day) {
    closeEditor();
    const currentGeneration = ++generation.current;
    setError("");
    let detailLoaded = false;

    try {
      const { bookingRequest } = await getMyBookingRequest(item.id);

      if (currentGeneration !== generation.current) return;

      const current = bookingRequest.eventDays.find(
        (entry) => entry.id === day.id,
      );

      const terminal = inquiryTerminalState(bookingRequest);

      if (
        !current ||
        current.status !== day.status ||
        (current.status === "requested"
          ? !!terminal
          : current.status !== "scheduled" ||
            (!!terminal && terminal !== "confirmed"))
      ) {
        onSaved(bookingRequest);
        onRefresh();
        throw new Error(
          "This event day is no longer available for this change.",
        );
      }

      setKind("reschedule");
      setDate("");
      setVenueKind(
        current.venueKind === "customer_provided"
          ? "customer_provided"
          : current.venueKind === "help_requested" &&
              current.status === "requested"
            ? "help_requested"
            : "catalog",
      );
      setVenueId(current.venueId ?? "");
      setVenue({
        name: current.customerVenue?.name ?? "",
        address: current.customerVenue?.address ?? "",
        instructions: current.customerVenue?.instructions ?? "",
      });
      setValidateVenue(false);
      setVenues([]);
      setServices([]);
      setServiceChanges([emptyServiceChange()]);
      setCatalogError("");
      setEditing({ item: bookingRequest, day: current });
      detailLoaded = true;
      await loadCatalog(item.organizerId, currentGeneration);
    } catch (cause) {
      if (currentGeneration !== generation.current) return;

      if (detailLoaded)
        setCatalogError(
          notificationErrorMessage(cause, "Unable to load venue choices."),
        );
      else notifyError(cause, "Unable to load event details.");
    }
  }

  async function refreshEditing() {
    if (!editing || busy) return;

    setBusy(true);
    const currentGeneration = generation.current;

    try {
      const { bookingRequest } = await getMyBookingRequest(editing.item.id);

      if (currentGeneration !== generation.current) return;

      const day = bookingRequest.eventDays.find(
        (entry) => entry.id === editing.day.id,
      );

      const terminal = inquiryTerminalState(bookingRequest);

      if (
        !day ||
        day.status !== editing.day.status ||
        (day.status === "requested"
          ? !!terminal
          : !!terminal && terminal !== "confirmed")
      ) {
        closeEditor();
        onSaved(bookingRequest);
        notifyError(
          new Error("This day is no longer available for this change."),
        );

        return;
      }

      {
        const base = editing.day;

        const arrangement = (value: Day) =>
          value.venueKind === "customer_provided"
            ? "customer_provided"
            : value.venueKind === "help_requested" &&
                value.status === "requested"
              ? "help_requested"
              : "catalog";

        const baseKind = arrangement(base);
        const savedKind = arrangement(day);
        const arrangementChanged =
          baseKind !== savedKind ||
          (baseKind === "catalog" && base.venueId !== day.venueId);

        const savedDetailsChanged = (
          ["name", "address", "instructions"] as const
        ).some(
          (field) =>
            (base.customerVenue?.[field] ?? "") !==
            (day.customerVenue?.[field] ?? ""),
        );

        let conflict =
          reviewRequired ||
          arrangementChanged ||
          (venueKind !== baseKind && savedDetailsChanged);

        if (
          !arrangementChanged &&
          baseKind === "customer_provided" &&
          venueKind === baseKind
        ) {
          const merged = { ...venue };

          for (const field of ["name", "address", "instructions"] as const) {
            const before = base.customerVenue?.[field] ?? "";
            const saved = day.customerVenue?.[field] ?? "";

            if (venue[field] === before) merged[field] = saved;
            else if (saved !== before && saved !== venue[field])
              conflict = true;
          }

          setVenue(merged);
        } else if (
          !arrangementChanged &&
          baseKind === "catalog" &&
          venueKind === "catalog" &&
          venueId === (base.venueId ?? "")
        ) {
          setVenueId(day.venueId ?? "");
        }

        setReviewSaved(day);
        setReviewRequired(conflict);
        setReviewed(false);

        if (conflict) focusField("[data-review-conflict]");
      }
      setEditing({ item: bookingRequest, day });
      setError("");
      onRefresh();
    } catch (cause) {
      setError(
        notificationErrorMessage(cause, "Unable to refresh this event day."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!editing || busy) return;

    if (kind === "venue_change" && reviewRequired && !reviewed) {
      setError(
        "Review the saved venue and your pending edits before continuing.",
      );
      focusField("[data-review-conflict]");

      return;
    }

    setBusy(true);
    setError("");

    try {
      if (kind === "service_change") {
        const changes = serviceChanges.map((change) => {
          if (change.op === "remove")
            return { op: change.op, serviceLineId: change.target };

          const values = {
            ...(change.hours ? { requestedHours: Number(change.hours) } : {}),
            ...(change.pax ? { requestedPax: Number(change.pax) } : {}),
            ...(change.editAddons
              ? {
                  addonQuantities: Object.entries(change.addons)
                    .filter(
                      ([, quantity]) =>
                        quantity !== "" && Number(quantity) !== 0,
                    )
                    .map(([addonId, quantity]) => ({
                      addonId,
                      quantity: Number(quantity),
                    })),
                }
              : {}),
          };

          return change.op === "add"
            ? { op: change.op, catalogServiceId: change.target, values }
            : { op: change.op, serviceLineId: change.target, values };
        });

        const proposal = dayChangeProposalSchema.safeParse({
          kind,
          payload: { changes },
        });

        if (!proposal.success || proposal.data.kind !== "service_change") {
          const issue = !proposal.success
            ? proposal.error.issues[0]
            : undefined;

          const index = issue?.path.find((part) => typeof part === "number");

          const field = issue?.path.includes("requestedHours")
            ? "hours"
            : issue?.path.includes("requestedPax")
              ? "pax"
              : issue?.path.includes("addonQuantities")
                ? "addon"
                : "target";
          const label =
            field === "hours"
              ? "Enter valid requested hours."
              : field === "pax"
                ? "Enter a valid guest count."
                : field === "addon"
                  ? "Enter valid add-on quantities."
                  : "Choose a service and avoid duplicate targets.";
          setError(
            typeof index === "number"
              ? `Service change ${index + 1}: ${label}`
              : issue?.message || "Add at least one service change.",
          );
          focusField(
            typeof index === "number"
              ? `[data-service-index="${index}"] [data-service-field="${field}"]`
              : serviceChanges.length
                ? '[data-service-index="0"] [data-service-field="target"]'
                : "[data-add-service]",
          );

          return;
        }

        const request = await requestDayChange(
          editing.item.id,
          editing.day.id,
          proposal.data,
        );
        onRequest(request);
        notify("Change request sent.");
        closeEditor();

        return;
      }

      if (kind === "venue_change") {
        const parsed = customerVenueSchema.safeParse(venue);

        if (venueKind === "customer_provided" && !parsed.success) {
          setValidateVenue(true);
          const field = parsed.error.issues[0]?.path[0];
          setError(
            field === "address"
              ? "Enter a valid venue address."
              : field === "instructions"
                ? "Enter valid venue instructions."
                : "Enter a valid venue name.",
          );
          focusField(
            field === "instructions"
              ? "[data-venue-fields] textarea"
              : "[data-venue-fields] input",
            field === "address" ? 1 : 0,
          );

          return;
        }

        if (venueKind === "catalog" && !venueId) {
          setError("Choose a venue.");
          focusField("[data-venue-select]");

          return;
        }

        const payload =
          venueKind === "catalog"
            ? { venueKind: "catalog" as const, venueId }
            : venueKind === "help_requested"
              ? { venueKind: "help_requested" as const }
              : {
                  venueKind: "customer_provided" as const,
                  customerVenue: {
                    name: venue.name.trim(),
                    address: venue.address.trim(),
                    instructions: venue.instructions.trim() || null,
                  },
                };

        if (editing.day.status === "requested") {
          const updated = await changeRequestedDay(
            editing.item,
            editing.day.id,
            { kind: "venue_change", payload },
          );
          onSaved(updated);
          notify("Venue updated.");
        } else if (payload.venueKind !== "help_requested") {
          const request = await requestDayChange(
            editing.item.id,
            editing.day.id,
            { kind: "venue_change", payload },
          );
          onRequest(request);
          notify("Change request sent.");
        }

        closeEditor();

        return;
      }

      const input = { kind, proposedDate: kind === "reschedule" ? date : null };

      if (editing.day.status === "requested") {
        const updated = await changeRequestedDay(
          editing.item,
          editing.day.id,
          input,
        );
        onSaved(updated);
        notify(
          kind === "cancel" ? "Event day cancelled." : "Event day rescheduled.",
        );
      } else {
        const request = await requestDayChange(
          editing.item.id,
          editing.day.id,
          input,
        );
        onRequest(request);
        notify("Change request sent.");
      }

      closeEditor();
    } catch (cause) {
      setError(
        notificationErrorMessage(cause, "Unable to change this event day."),
      );
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <>
      {editing && (
        <Dialog
          title={
            editing.day.status === "requested"
              ? "Edit event day"
              : "Request a change"
          }
          onClose={() => {
            if (!busy) closeEditor();
          }}
        >
          <form ref={formRef} className="day-change-form" onSubmit={submit}>
            <p>
              {editing.day.status === "requested"
                ? `Changes to ${bookingDate(editing.day.date)} take effect as soon as you save.`
                : `${bookingDate(editing.day.date)} stays booked until your organizer approves the request.`}
            </p>
            <fieldset disabled={busy}>
              <legend>What would you like to change?</legend>
              <label>
                <Input
                  variant="plain"
                  type="radio"
                  name="change-kind"
                  checked={kind === "reschedule"}
                  onChange={() => setKind("reschedule")}
                />{" "}
                Reschedule date
              </label>
              <label>
                <Input
                  variant="plain"
                  type="radio"
                  name="change-kind"
                  checked={kind === "cancel"}
                  onChange={() => setKind("cancel")}
                />{" "}
                Cancel this day
              </label>
              <label>
                <Input
                  variant="plain"
                  type="radio"
                  name="change-kind"
                  checked={kind === "venue_change"}
                  onChange={() => setKind("venue_change")}
                />{" "}
                Change venue
              </label>
              {editing.day.status === "scheduled" && (
                <label>
                  <Input
                    variant="plain"
                    type="radio"
                    name="change-kind"
                    checked={kind === "service_change"}
                    onChange={() => setKind("service_change")}
                  />{" "}
                  Change services
                </label>
              )}
              {kind === "service_change" && (
                <>
                  <CustomerServiceChangeFields
                    day={editing.day}
                    catalog={services}
                    changes={serviceChanges}
                    onChange={setServiceChanges}
                  />
                  {catalogError && (
                    <p role="alert">
                      {catalogError}{" "}
                      <Button
                        variant="link"
                        onClick={() =>
                          void loadCatalog(
                            editing.item.organizerId,
                            ++generation.current,
                          )
                        }
                      >
                        Retry catalog
                      </Button>
                    </p>
                  )}
                </>
              )}
              {kind === "venue_change" && (
                <>
                  {reviewSaved && (
                    <div>
                      <strong>Refreshed saved venue</strong>
                      <p>
                        {reviewSaved.venueKind === "customer_provided"
                          ? "Customer-provided venue"
                          : reviewSaved.venueKind === "help_requested"
                            ? "Help finding a venue requested"
                            : (reviewSaved.venueName ?? "Organizer venue")}
                      </p>
                      {reviewSaved.customerVenue && (
                        <p>
                          {reviewSaved.customerVenue.name} ·{" "}
                          {reviewSaved.customerVenue.address}
                          {reviewSaved.customerVenue.instructions
                            ? ` · ${reviewSaved.customerVenue.instructions}`
                            : ""}
                        </p>
                      )}
                      <p>Your pending edits are shown below.</p>
                      {reviewRequired && (
                        <label>
                          <Input
                            variant="plain"
                            type="checkbox"
                            data-review-conflict
                            checked={reviewed}
                            onChange={(event) =>
                              setReviewed(event.target.checked)
                            }
                          />{" "}
                          I reviewed the saved venue and my pending edits.
                        </label>
                      )}
                    </div>
                  )}
                  <FormField label="Venue arrangement">
                    {(props) => (
                      <Select
                        {...props}
                        value={venueKind}
                        onChange={(event) => {
                          setVenueKind(event.target.value as typeof venueKind);
                          setVenue({ name: "", address: "", instructions: "" });
                          setVenueId("");
                          setValidateVenue(false);
                        }}
                      >
                        <option value="catalog">
                          Choose an organizer venue
                        </option>
                        <option value="customer_provided">
                          I have my own venue
                        </option>
                        {editing.day.status === "requested" && (
                          <option value="help_requested">
                            I need help finding a venue
                          </option>
                        )}
                      </Select>
                    )}
                  </FormField>
                  {venueKind === "catalog" && (
                    <FormField label="Venue">
                      {(props) => (
                        <Select
                          {...props}
                          data-venue-select
                          value={venueId}
                          onChange={(event) => setVenueId(event.target.value)}
                        >
                          <option value="">Choose a venue</option>
                          {venues.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.name}
                            </option>
                          ))}
                        </Select>
                      )}
                    </FormField>
                  )}
                  {venueKind === "catalog" && catalogError && (
                    <p role="alert">
                      {catalogError}{" "}
                      <Button
                        variant="link"
                        onClick={() =>
                          void loadCatalog(
                            editing.item.organizerId,
                            ++generation.current,
                          )
                        }
                      >
                        Retry catalog
                      </Button>
                    </p>
                  )}
                  {venueKind === "customer_provided" && (
                    <div data-venue-fields>
                      <VenueArrangementFields
                        value={venue}
                        onChange={setVenue}
                        validate={validateVenue}
                      />
                    </div>
                  )}
                </>
              )}
              {kind === "reschedule" && (
                <FormField label="Proposed date">
                  {(props) => (
                    <Input
                      {...props}
                      type="date"
                      required
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  )}
                </FormField>
              )}
            </fieldset>
            {error && (
              <div role="alert">
                <p>{error}</p>
                <Button
                  variant="link"
                  disabled={busy}
                  onClick={() => void refreshEditing()}
                >
                  Refresh saved day
                </Button>
              </div>
            )}
            <div className="form-actions">
              <Button variant="secondary" disabled={busy} onClick={closeEditor}>
                Back
              </Button>
              <Button type="submit" pending={busy}>
                {editing.day.status === "requested"
                  ? kind === "cancel"
                    ? "Cancel event day"
                    : kind === "venue_change"
                      ? "Save venue"
                      : "Save new date"
                  : "Send request"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );

  return { openEditor, dialog };
}
