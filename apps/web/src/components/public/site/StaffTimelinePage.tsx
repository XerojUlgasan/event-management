import { useCallback, useEffect, useRef, useState } from "react";
import type { StaffTimeline } from "@event-management/contracts/event-preparation";
import { subscriptionInactiveError } from "@event-management/contracts/subscription-status";
import { Button, Icon, Input } from "@event-management/ui";
import {
  getStaffTimeline,
  saveStaffTimelineCompletion,
} from "../../../lib/data/booking-requests/staff-timeline";
import { ApiError } from "../../../lib/http/request";
import { formatEnPh } from "../../../lib/utils/formatting/dates";
import {
  PreparationColumn,
  PreparationDateTime,
  PreparationListHeading,
  preparationTimeZone,
  timelineColumns,
} from "../../booking-requests/PreparationList";

type Activity = StaffTimeline["activities"][number];

type Feedback = { message: string; reload: boolean; viewOnly?: boolean };

function LinkUnavailable() {
  return (
    <>
      <h1>Link unavailable</h1>
      <p className="preparation-empty" role="status">
        Ask the organizer for a new staff link.
      </p>
    </>
  );
}

function SharedTimeline({ token }: { token: string }) {
  const [data, setData] = useState<StaffTimeline | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [saving, setSaving] = useState(false);
  const revision = useRef(0);
  const loadingRevision = useRef<number | null>(null);
  const savingRef = useRef(false);
  const refreshAfterSave = useRef(false);

  const reload = useCallback(async () => {
    if (savingRef.current) {
      refreshAfterSave.current = true;

      return;
    }

    const version = ++revision.current;
    loadingRevision.current = version;

    try {
      const result = await getStaffTimeline(token);

      if (version !== revision.current) return;

      setData(result);
      setFeedback(null);
    } catch (cause) {
      if (version !== revision.current) return;

      if (cause instanceof ApiError && cause.status === 404) {
        setData(null);
        setUnavailable(true);
      } else {
        setFeedback({ message: "Unable to load the timeline.", reload: true });
      }
    } finally {
      if (loadingRevision.current === version) loadingRevision.current = null;
    }
  }, [token]);

  useEffect(() => {
    void reload();

    return () => {
      revision.current++;
    };
  }, [reload]);

  useEffect(() => {
    if (unavailable) return;

    function onVisible() {
      if (document.visibilityState === "visible") void reload();
    }

    document.addEventListener("visibilitychange", onVisible);

    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload, unavailable]);

  async function save(activity: Activity, completed: boolean) {
    if (savingRef.current || unavailable || feedback?.reload) return;

    savingRef.current = true;
    refreshAfterSave.current = loadingRevision.current !== null;
    const version = ++revision.current;
    setSaving(true);
    setFeedback(null);
    let canRefresh = true;

    try {
      const saved = await saveStaffTimelineCompletion(token, {
        id: activity.id,
        completed,
        expectedUpdatedAt: activity.updatedAt,
      });

      if (version !== revision.current) return;

      setData(
        (current) =>
          current && {
            ...current,
            activities: current.activities.map((item) =>
              item.id === saved.id ? saved : item,
            ),
          },
      );
    } catch (cause) {
      if (version !== revision.current) return;

      if (cause instanceof ApiError && cause.status === 404) {
        canRefresh = false;
        setData(null);
        setUnavailable(true);
      } else if (cause instanceof ApiError && cause.status === 409) {
        setFeedback({
          message: "This activity changed. Reload the timeline to try again.",
          reload: true,
        });
      } else if (
        cause instanceof ApiError &&
        cause.code === subscriptionInactiveError
      ) {
        setFeedback({ message: cause.message, reload: false, viewOnly: true });
      } else {
        setFeedback({
          message: "Unable to save the change. Tap the activity to try again.",
          reload: false,
        });
      }
    } finally {
      savingRef.current = false;

      if (version === revision.current) {
        setSaving(false);

        if (refreshAfterSave.current && canRefresh) void reload();
      }

      refreshAfterSave.current = false;
    }
  }

  if (unavailable) return <LinkUnavailable />;

  const notice = feedback && (
    <div className="preparation-feedback">
      <p role="alert">{feedback.message}</p>
      {feedback.reload && (
        <Button variant="secondary" onClick={() => void reload()}>
          {data ? "Reload timeline" : "Retry"}
        </Button>
      )}
    </div>
  );

  if (!data)
    return (
      notice ?? (
        <p role="status" className="preparation-empty">
          Loading timeline…
        </p>
      )
    );

  const { activities, day, eventType, startsAt, endsAt, timeZone } = data;

  const completed = activities.filter(
    (activity) => activity.status === "completed",
  ).length;

  const percent = Math.round((completed * 100) / (activities.length || 1));
  const blocked = saving || feedback?.reload;

  return (
    <>
      <h1>{eventType?.trim() || "Event"}</h1>
      <p className="staff-timeline-meta">
        <Icon name="calendar" size={16} />
        <time dateTime={day}>
          {formatEnPh(new Date(`${day}T00:00:00Z`), {
            dateStyle: "full",
            timeZone: "UTC",
          })}
        </time>
      </p>
      <p className="staff-timeline-meta">
        <Icon name="clock" size={16} />
        <span>
          <PreparationDateTime value={startsAt} zone={timeZone} onDay={day} />
          {" – "}
          <PreparationDateTime value={endsAt} zone={timeZone} onDay={day} />
          {" · "}
          {preparationTimeZone(timeZone)}
        </span>
      </p>
      <div className="staff-timeline-count" role="status">
        <strong>
          {completed} of {activities.length} completed
        </strong>
        <span>{percent}%</span>
      </div>
      <progress
        className="staff-timeline-progress"
        aria-label="Activity completion"
        value={completed}
        max={activities.length || 1}
      />
      <span className="sr-only" role="status">
        {saving ? "Saving…" : ""}
      </span>
      {notice}
      {activities.length ? (
        <>
          <div className="preparation-list preparation-timeline">
            <PreparationListHeading columns={timelineColumns} />
            <ol role="list" aria-label="Timeline activities">
              {activities.map((activity) => (
                <li key={activity.id}>
                  <label className="preparation-row staff-timeline-row">
                    <span className="staff-timeline-name">
                      <Input
                        type="checkbox"
                        variant="plain"
                        checked={activity.status === "completed"}
                        aria-label={activity.activity}
                        aria-disabled={blocked || undefined}
                        onChange={(event) => {
                          if (!blocked)
                            void save(activity, event.currentTarget.checked);
                        }}
                      />
                      <strong>{activity.activity}</strong>
                    </span>
                    <PreparationColumn label={timelineColumns[1]}>
                      <PreparationDateTime
                        value={activity.scheduledAt}
                        zone={timeZone}
                        onDay={day}
                      />
                    </PreparationColumn>
                    <PreparationColumn label={timelineColumns[2]}>
                      <PreparationDateTime
                        value={activity.finishedAt}
                        zone={timeZone}
                        onDay={day}
                      />
                    </PreparationColumn>
                  </label>
                </li>
              ))}
            </ol>
          </div>
          {!feedback?.viewOnly && (
            <p className="staff-timeline-hint">
              Tap an activity to mark it done or reopen it.
            </p>
          )}
        </>
      ) : (
        <p className="preparation-empty">No activities on this day yet.</p>
      )}
    </>
  );
}

export function StaffTimelinePage() {
  const [token, setToken] = useState<string>();

  useEffect(() => {
    function readToken() {
      setToken(window.location.hash.slice(1));
    }

    readToken();
    window.addEventListener("hashchange", readToken);

    return () => window.removeEventListener("hashchange", readToken);
  }, []);

  return (
    <main className="staff-timeline">
      <div className="staff-timeline-brand">
        <strong>SALIKHA</strong>
        <span>Event Timeline</span>
      </div>
      {token === undefined ? (
        <p role="status" className="preparation-empty">
          Loading timeline…
        </p>
      ) : token ? (
        <SharedTimeline key={token} token={token} />
      ) : (
        <LinkUnavailable />
      )}
    </main>
  );
}
