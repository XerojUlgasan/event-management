import { Badge, Button, Icon } from "@event-management/ui";
import { useRef } from "react";
import type { CustomerEventPreparation } from "@event-management/contracts/event-preparation";
import { formatEnPh } from "../../lib/utils/formatting/dates";
import {
  bookingDate,
  bookingDateTime,
} from "../booking-requests/BookingRequestDisplay";
import type { ConversationPreparationState } from "./use-conversation-preparation";

function PreparationItem({
  name,
  description,
  isRequired,
  dueAt,
  done,
  doneLabel,
  timeZone,
}: {
  name: string;
  description?: string | null;
  isRequired: boolean;
  dueAt: string | null;
  done: boolean;
  doneLabel: string;
  timeZone: string;
}) {
  return (
    <li>
      <strong>{name}</strong>
      {description && <p>{description}</p>}
      <div className="conversation-preparation-badges">
        <Badge tone={isRequired ? "gold" : "neutral"}>
          {isRequired ? "Required" : "Optional"}
        </Badge>
        <Badge tone={done ? "success" : "neutral"}>
          {done ? doneLabel : "Pending"}
        </Badge>
      </div>
      {dueAt && (
        <time dateTime={dueAt}>Due {bookingDateTime(dueAt, timeZone)}</time>
      )}
    </li>
  );
}

export function ConversationEventPreparation({
  state,
  onRetry,
}: {
  state: ConversationPreparationState;
  onRetry: () => void;
}) {
  const preparation = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={preparation}
      tabIndex={-1}
      className={
        state.status === "loaded" && state.data
          ? "conversation-preparation"
          : undefined
      }
    >
      <PreparationContent
        state={state}
        onRetry={onRetry}
        focusContainer={() =>
          preparation.current?.focus({ preventScroll: true })
        }
      />
    </div>
  );
}

function PreparationContent({
  state,
  onRetry,
  focusContainer,
}: {
  state: ConversationPreparationState;
  onRetry: () => void;
  focusContainer: () => void;
}) {
  if (state.status !== "loaded")
    return (
      <>
        {state.status === "loading" ? (
          <p className="conversation-details-note" role="status">
            Loading event preparation…
          </p>
        ) : (
          <div role="alert" className="conversation-context-error">
            <p>Unable to load event preparation.</p>
            <Button
              variant="secondary"
              onClick={() => {
                focusContainer();
                onRetry();
              }}
            >
              Try again
            </Button>
          </div>
        )}
      </>
    );

  if (!state.data) return null;

  const { timeZone, requirements, tasks, activities } = state.data;
  const days = new Map<string, CustomerEventPreparation["activities"]>();

  for (const item of activities) {
    const day = days.get(item.eventDay);

    if (day) day.push(item);
    else days.set(item.eventDay, [item]);
  }

  if (!requirements.length && !tasks.length && !activities.length)
    return (
      <div className="conversation-details-note">No planning shared yet.</div>
    );

  return (
    <details>
      <summary>
        Shared planning <Icon name="chevron" size={16} />
      </summary>
      {requirements.length > 0 && (
        <section>
          <h4>Customer Requirements</h4>
          <ul className="conversation-preparation-list">
            {requirements.map((item, index) => (
              <PreparationItem
                key={index}
                name={item.requirement}
                description={item.description}
                isRequired={item.isRequired}
                dueAt={item.dueAt}
                done={item.received}
                doneLabel="Received"
                timeZone={timeZone}
              />
            ))}
          </ul>
        </section>
      )}
      {tasks.length > 0 && (
        <section>
          <h4>Checklist</h4>
          <ul className="conversation-preparation-list">
            {tasks.map((item, index) => (
              <PreparationItem
                key={index}
                name={item.task}
                isRequired={item.isRequired}
                dueAt={item.dueAt}
                done={item.completed}
                doneLabel="Completed"
                timeZone={timeZone}
              />
            ))}
          </ul>
        </section>
      )}
      {activities.length > 0 && (
        <section>
          <h4>Event Timeline</h4>
          <p>Times use {timeZone}.</p>
          {Array.from(days, ([day, items]) => (
            <div key={day}>
              <h5>
                <time dateTime={day}>{bookingDate(day)}</time>
              </h5>
              <ul className="conversation-preparation-list">
                {items.map((item, index) => (
                  <li key={index}>
                    <time dateTime={item.scheduledAt}>
                      {formatEnPh(new Date(item.scheduledAt), {
                        timeZone,
                        timeStyle: "short",
                      })}
                    </time>
                    <strong>{item.activity}</strong>
                    {item.description && <p>{item.description}</p>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </details>
  );
}
