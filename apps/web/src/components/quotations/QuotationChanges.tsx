import type { QuotationReview } from "@event-management/contracts/quotations";
import type { ReactNode } from "react";
import {
  formatBudget,
  formatSignedPesosFromMinor,
  pesosToCentavos,
} from "../../lib/utils/formatting/money";
import {
  bookingDate,
  bookingDateTime,
} from "../booking-requests/BookingRequestDisplay";

type Snapshot = QuotationReview["previousSnapshot"];

type Value = Snapshot[string] | undefined;

const changeLabels: Record<QuotationReview["changeType"], string> = {
  venue: "Venue",
  package: "Package",
  service: "Service",
  schedule: "Schedule",
  guest_count: "Guest count",
  setup: "Setup",
};

const fieldLabels: Record<string, string> = {
  date: "Event date",
  startsAt: "Start time",
  endsAt: "End time",
  fixedPricePesos: "Fixed price",
  hourlyRatePesos: "Hourly rate",
  pricePesos: "Price",
  maxGuests: "Maximum guests",
  sections: "Package content",
  imageUrl: "Image",
};

function fieldLabel(key: string) {
  if (Object.hasOwn(fieldLabels, key)) return fieldLabels[key];

  const words = key.replace(/([a-z\d])([A-Z])/g, "$1 $2").replaceAll("_", " ");

  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

function snapshotDetails(value: Value): ReactNode {
  if (value == null || value === "") return "Not set";

  if (typeof value === "boolean") return value ? "Yes" : "No";

  if (typeof value !== "object") return String(value);

  if (Array.isArray(value))
    return value.length ? (
      <ul>
        {value.map((item, index) => (
          <li key={index}>{snapshotDetails(item)}</li>
        ))}
      </ul>
    ) : (
      "None"
    );

  const entries = Object.entries(value);

  return entries.length ? (
    <dl>
      {entries.map(([key, entry]) => (
        <div key={key}>
          <dt>{fieldLabel(key)}</dt>
          <dd>{snapshotDetails(entry)}</dd>
        </div>
      ))}
    </dl>
  ) : (
    "None"
  );
}

function comparisonValue(
  key: string,
  value: Value,
  timeZone: string,
  detailLabel: string,
) {
  if (typeof value === "string" && value) {
    if (key === "date") return bookingDate(value);

    if (key === "startsAt" || key === "endsAt")
      return bookingDateTime(value, timeZone);
  }

  if (typeof value === "number" || typeof value === "string") {
    if (key === "price" || key.endsWith("Pesos"))
      return formatBudget(String(value));
  }

  if (
    (value !== null && typeof value === "object") ||
    (typeof value === "string" && value.length > 120)
  )
    return (
      <details className="quotation-change-details">
        <summary aria-label={detailLabel}>View details</summary>
        {snapshotDetails(value)}
      </details>
    );

  return snapshotDetails(value);
}

function venuePriceDifference(previous: Snapshot, current: Snapshot) {
  const prices = [previous.fixedPricePesos, current.fixedPricePesos];

  if (
    !prices.every(
      (price) =>
        (typeof price === "number" || typeof price === "string") &&
        /^\d+(?:\.\d{1,2})?$/.test(String(price)),
    )
  )
    return null;

  const [before, after] = prices.map((price) => pesosToCentavos(Number(price)));

  return Number.isSafeInteger(before) &&
    Number.isSafeInteger(after) &&
    before !== after
    ? formatSignedPesosFromMinor(after - before)
    : null;
}

function reviewRows(review: QuotationReview, timeZone: string) {
  const {
    previousSnapshot: before,
    currentSnapshot: after,
    changeType,
  } = review;
  const category = changeLabels[changeType];

  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => key !== "id" && key !== "packageId")
    .filter(
      (key) =>
        JSON.stringify(before[key] ?? null) !==
        JSON.stringify(after[key] ?? null),
    );

  const name =
    before.name === after.name || changeType === "service"
      ? (after.name ?? before.name)
      : undefined;
  const delta =
    changeType === "venue" ? venuePriceDifference(before, after) : null;

  if (!fields.length)
    return (
      <tr>
        <th scope="row">{category}</th>
        <td colSpan={2}>Selection details changed</td>
      </tr>
    );

  return fields.map((key) => {
    const label = key === "name" ? category : fieldLabel(key);
    const subject = key !== "name" && typeof name === "string" ? name : "";
    const details = subject ? `${label} for ${subject}` : label;

    return (
      <tr key={key}>
        <th scope="row">
          {label}
          {subject && <small>{subject}</small>}
        </th>
        <td>
          {comparisonValue(
            key,
            before[key],
            timeZone,
            `View details for ${details} before the change`,
          )}
        </td>
        <td>
          {comparisonValue(
            key,
            after[key],
            timeZone,
            `View details for ${details} after the change`,
          )}
          {key === "fixedPricePesos" && delta && (
            <small>Venue price difference {delta}</small>
          )}
        </td>
      </tr>
    );
  });
}

export function QuotationChanges({
  reviews,
  version,
  timeZone,
  children,
}: {
  reviews: QuotationReview[];
  version: number;
  timeZone: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Changes since the sent quotation"
      className="quotation-change-review"
    >
      <h3>Changes since version {version}</h3>
      <table aria-label="Quotation changes" className="quotation-change-table">
        <thead>
          <tr>
            <th scope="col">Change</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
          </tr>
        </thead>
        {reviews.map((review) => (
          <tbody key={review.id}>{reviewRows(review, timeZone)}</tbody>
        ))}
      </table>
      <div className="quotation-review-actions">{children}</div>
    </section>
  );
}
