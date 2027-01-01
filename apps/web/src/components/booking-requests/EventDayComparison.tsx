import { useState } from "react";
import {
  getEditDayChanges,
  type EditDaySnapshot,
} from "@event-management/contracts/booking-requests";
import { Button } from "@event-management/ui";
import { bookingDate, bookingDateTime } from "./BookingRequestDisplay";
import "../../styles/booking-requests/event-day-comparison.css";

type Row = {
  key: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
};

const value = (entry: string | number | null | undefined) =>
  entry == null || entry === "" ? "None" : String(entry);

/** Compare the server-resolved snapshots, so neither side needs catalog access. */
export function EventDayComparison({
  before,
  after,
  timeZone,
  beforeLabel = "Current",
}: {
  before: EditDaySnapshot;
  after: EditDaySnapshot;
  timeZone: string;
  beforeLabel?: string;
}) {
  const [full, setFull] = useState(false);
  const rows: Row[] = [];

  const fields = new Set(
    getEditDayChanges(before, after).map((change) => change.field),
  );

  const add = (key: string, label: string, left: string, right: string) =>
    rows.push({
      key,
      label,
      before: left,
      after: right,
      changed:
        left !== right ||
        fields.has(key) ||
        fields.has(`${key}.versionId`) ||
        fields.has(`${key}.name`),
    });

  add("date", "Date", bookingDate(before.date), bookingDate(after.date));
  add(
    "startsAt",
    "Start",
    bookingDateTime(before.startsAt, timeZone),
    bookingDateTime(after.startsAt, timeZone),
  );
  add(
    "endsAt",
    "End",
    bookingDateTime(before.endsAt, timeZone),
    bookingDateTime(after.endsAt, timeZone),
  );
  add(
    "guestCount",
    "Guests",
    value(before.guestCount),
    value(after.guestCount),
  );
  add("setup", "Setup", value(before.setup), value(after.setup));
  add("notes", "Notes", value(before.notes), value(after.notes));
  const packageBefore = value(before.package?.name);
  const packageAfter = value(after.package?.name);
  add(
    "package",
    "Package",
    packageBefore,
    changedSelection(
      packageBefore,
      packageAfter,
      before.package,
      after.package,
    ),
  );
  const venueBefore = venueLabel(before.venue);
  const venueAfter = venueLabel(after.venue);
  add(
    "venue",
    "Venue",
    venueBefore,
    changedSelection(venueBefore, venueAfter, before.venue, after.venue),
  );
  add(
    "venue.address",
    "Venue address",
    value(before.venue?.customerVenue?.address),
    value(after.venue?.customerVenue?.address),
  );
  add(
    "venue.instructions",
    "Venue instructions",
    value(before.venue?.customerVenue?.instructions),
    value(after.venue?.customerVenue?.instructions),
  );
  add(
    "venue.minutes",
    "Venue minutes",
    value(before.venue?.minutes),
    value(after.venue?.minutes),
  );

  const packageAddons = new Set([
    ...(before.package?.addons ?? []).map((item) => item.addonId),
    ...(after.package?.addons ?? []).map((item) => item.addonId),
  ]);

  for (const id of packageAddons) {
    const left = before.package?.addons.find((item) => item.addonId === id);

    const right = after.package?.addons.find((item) => item.addonId === id);

    add(
      `package.addons.${id}`,
      `Package add-on: ${right?.name ?? left?.name}`,
      quantity(left),
      quantity(right),
    );
  }

  const serviceIds = new Set([
    ...before.services.map((service) => service.serviceId),
    ...after.services.map((service) => service.serviceId),
  ]);

  for (const id of serviceIds) {
    const left = before.services.find((service) => service.serviceId === id);

    const right = after.services.find((service) => service.serviceId === id);

    const name = right?.name ?? left?.name ?? "Service";
    const leftName = value(left?.name);
    const rightName = value(right?.name);
    add(
      `services.${id}`,
      "Service",
      leftName,
      left &&
        right &&
        left.versionId !== right.versionId &&
        leftName === rightName
        ? `${rightName} (updated selection)`
        : rightName,
    );
    add(
      `services.${id}.requestedHours`,
      `${name}: hours`,
      value(left?.requestedHours),
      value(right?.requestedHours),
    );
    add(
      `services.${id}.requestedPax`,
      `${name}: guests`,
      value(left?.requestedPax),
      value(right?.requestedPax),
    );
    add(
      `services.${id}.notes`,
      `${name}: notes`,
      value(left?.notes),
      value(right?.notes),
    );

    const addonIds = new Set([
      ...(left?.addons ?? []).map((item) => item.addonId),
      ...(right?.addons ?? []).map((item) => item.addonId),
    ]);

    for (const addonId of addonIds) {
      const a = left?.addons.find((item) => item.addonId === addonId);

      const b = right?.addons.find((item) => item.addonId === addonId);

      add(
        `services.${id}.addons.${addonId}`,
        `${name}: ${b?.name ?? a?.name}`,
        quantity(a),
        quantity(b),
      );
    }
  }

  const changed = rows.filter((row) => row.changed);

  const unchanged = rows.filter((row) => !row.changed);

  const visible = full ? [...changed, ...unchanged] : changed;

  return (
    <section className="event-day-comparison" aria-label="Event day comparison">
      <h3>Event day changes</h3>
      {!changed.length && <p>No visible changes.</p>}
      <div className="event-day-comparison-rows">
        {visible.map((row) => (
          <div className="event-day-comparison-row" key={row.key}>
            <strong>{row.label}</strong>
            <div
              className={
                row.changed ? "event-day-comparison-before" : undefined
              }
            >
              <span>
                {beforeLabel}
                {row.changed ? " −" : ""}
              </span>
              <p>{row.before}</p>
            </div>
            <div
              className={row.changed ? "event-day-comparison-after" : undefined}
            >
              <span>Requested{row.changed ? " +" : ""}</span>
              <p>{row.after}</p>
            </div>
          </div>
        ))}
      </div>
      <Button
        variant="link"
        aria-expanded={full}
        onClick={() => setFull(!full)}
      >
        {full ? "Show changes only" : "Show full day"}
      </Button>
    </section>
  );
}

function quantity(item: { name: string; quantity: number } | undefined) {
  return item ? `${item.name} × ${item.quantity}` : "None";
}

function changedSelection(
  beforeLabel: string,
  afterLabel: string,
  before: { id: string | null; versionId: string | null } | null,
  after: { id: string | null; versionId: string | null } | null,
) {
  return before &&
    after &&
    beforeLabel === afterLabel &&
    (before.id !== after.id || before.versionId !== after.versionId)
    ? `${afterLabel} (updated selection)`
    : afterLabel;
}

function venueLabel(venue: EditDaySnapshot["venue"]) {
  if (!venue) return "None";

  return (
    venue.customerVenue?.name ??
    venue.name ??
    (venue.kind === "help_requested" ? "Help finding a venue" : "None")
  );
}
