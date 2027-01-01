import { Button, Icon } from "@event-management/ui";
import { formatEnPh } from "../../../../lib/utils/formatting/dates";
import type { CustomerHomeStep } from "../../../../lib/services/customer-home/next-step";
import { Rings } from "./HomeArtwork";

function eventImage(type: string) {
  if (/wedding|nuptial/i.test(type)) return "garden-ceremony";

  if (/birthday|kids|baptism/i.test(type)) return "catalog-birthday";

  if (/corporate|conference|seminar/i.test(type)) return "catalog-conference";

  return "garden-wedding-dinner";
}

export function HomeEvent({
  step,
  open,
  opening,
  error,
}: {
  step: CustomerHomeStep;
  open: (action: CustomerHomeStep["action"]) => void;
  opening?: string;
  error: string;
}) {
  const { mode, booking, day, action, secondary } = step;
  const type = booking?.eventType.trim() ?? "";
  const wedding = /^wedding$/i.test(type);
  const title = booking
    ? wedding
      ? "Your wedding"
      : !type || type === "Other"
        ? "Your event"
        : type
    : mode === "new"
      ? step.title
      : "Plan another event";
  const date =
    day &&
    formatEnPh(new Date(day.date + "T00:00:00Z"), {
      dateStyle: "full",
      timeZone: "UTC",
    });

  return (
    <section
      className={`home-feature home-${mode}`}
      aria-labelledby="home-event"
    >
      <img
        className="home-cover"
        src={`/images/${eventImage(type)}.jpg`}
        alt=""
        fetchPriority="high"
      />
      <div className="home-copy">
        {mode !== "new" && (
          <div className="home-status">
            <span />
            <strong>{step.title}</strong>
          </div>
        )}
        <h2 id="home-event">
          {title}
          {wedding && <Rings />}
        </h2>
        {day && (
          <div className="home-facts">
            <span>
              <Icon name="calendar" size={18} />
              <time dateTime={day.date}>{date}</time>
            </span>
            {day.guestCount != null && (
              <span>
                <Icon name="users" size={18} />
                {day.guestCount.toLocaleString("en-PH")}{" "}
                {day.guestCount === 1 ? "guest" : "guests"}
              </span>
            )}
            {(day.venueName ||
              day.venueKind === "customer_provided" ||
              day.venueKind === "help_requested") && (
              <span>
                <Icon name="location" size={18} />
                {day.venueKind === "customer_provided" ? (
                  "Customer-provided venue"
                ) : day.venueKind === "help_requested" ? (
                  "Help finding a venue requested"
                ) : (
                  <>
                    {day.venueName}
                    {day.venueKind === "included"
                      ? " · included in package"
                      : day.venueKind === "separate"
                        ? " · separate venue"
                        : ""}
                  </>
                )}
              </span>
            )}
          </div>
        )}
        <p>
          {step.description}
          {step.note && (
            <>
              <br />
              {step.note}
            </>
          )}
        </p>
        <div className="home-actions">
          <Button
            variant="light"
            pending={opening === action.label}
            disabled={!!opening}
            onClick={() => open(action)}
          >
            {action.label}
            <Icon name="arrow" size={17} />
          </Button>
          {secondary && (
            <Button
              variant="ghost"
              pending={opening === secondary.label}
              disabled={!!opening}
              icon={
                mode === "history"
                  ? "plus"
                  : mode === "details"
                    ? undefined
                    : "message"
              }
              onClick={() => open(secondary)}
            >
              {secondary.label}
            </Button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
