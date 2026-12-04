import { ActivityList, Panel } from "@event-management/ui";
import type {
  PlatformAudit,
  PlatformState,
} from "../../../../demo/salikha/platform";
import {
  platformCaseHref,
  platformOrganizerHref,
} from "../../../../lib/navigation/salikha-routes";
import { formatEnPhDateTime } from "../../../../lib/utils/formatting/dates";
import { platformDate } from "../records/PlatformRecords";

const timeZone = "Asia/Manila";

export function RecentPlatformActivity({
  state,
  entries,
}: {
  state: PlatformState;
  entries: PlatformAudit[];
}) {
  return entries.length ? (
    <ActivityList
      className="platform-recent"
      items={entries.map((entry) => ({
        title: entry.action,
        detail: (
          <>
            {
              state.organizers.find(
                (organizer) => organizer.id === entry.organizerId,
              )?.name
            }
            {" · "}
            <time dateTime={entry.timestamp}>
              {formatEnPhDateTime(new Date(entry.timestamp), timeZone)}
            </time>
          </>
        ),
      }))}
    />
  ) : (
    <p className="platform-muted">No activity yet.</p>
  );
}

export function PlatformAuditLog({ state }: { state: PlatformState }) {
  const groups = new Map<string, PlatformAudit[]>();

  for (const entry of state.audit) {
    const day = platformDate(entry.timestamp);
    const entries = groups.get(day) ?? [];
    entries.push(entry);
    groups.set(day, entries);
  }

  if (!groups.size) return <Panel>No audit entries yet.</Panel>;

  return (
    <div className="platform-stack">
      {Array.from(groups, ([day, entries]) => (
        <Panel
          as="section"
          key={day}
          title={<h2>{day}</h2>}
          className="platform-audit-group"
        >
          <ol className="platform-timeline">
            {entries.map((entry) => {
              const organizer = state.organizers.find(
                (item) => item.id === entry.organizerId,
              );

              const record =
                entry.caseId &&
                state.cases.find((item) => item.id === entry.caseId);

              return (
                <li key={entry.id}>
                  <div className="platform-audit-line">
                    <h3>{entry.action}</h3>
                    <time dateTime={entry.timestamp}>
                      {formatEnPhDateTime(new Date(entry.timestamp), timeZone)}
                    </time>
                  </div>
                  <p className="platform-audit-meta">
                    {entry.actor}
                    {organizer && (
                      <>
                        {" "}
                        ·{" "}
                        <a href={platformOrganizerHref(organizer.id)}>
                          {organizer.name}
                        </a>
                      </>
                    )}
                    {record && (
                      <>
                        {" "}
                        ·{" "}
                        <a href={platformCaseHref(record.id)}>{record.title}</a>
                      </>
                    )}
                  </p>
                  <p>{entry.transition}</p>
                  {entry.reason && (
                    <p className="platform-muted">{entry.reason}</p>
                  )}
                </li>
              );
            })}
          </ol>
        </Panel>
      ))}
    </div>
  );
}
