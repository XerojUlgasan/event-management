import { useCallback, useEffect, useId, useRef, useState } from "react";
import type {
  EventPreparation,
  PreparationAction,
  StaffLinkAction,
} from "@event-management/contracts/event-preparation";
import {
  ActionLink,
  Button,
  PageHeader,
  Tabs,
  notificationErrorMessage,
  useNotifications,
} from "@event-management/ui";
import {
  changeStaffLink,
  getEventPreparation,
  saveEventPreparation,
} from "../../../../lib/data/booking-requests/event-preparation";
import { ApiError } from "../../../../lib/http/request";
import { organizerBookingHref } from "../../../../lib/navigation/salikha-routes";
import {
  PreparationDateTime,
  preparationTimeZone,
} from "../../../booking-requests/PreparationList";
import { PreparationDialog, type PreparationEditor } from "./PreparationDialog";
import { Checklist, Requirements, Timeline } from "./PreparationLists";
import "../../../../styles/workspaces/organizer/preparation.css";
import {
  BlockedLineContext,
  useWriteAccess,
} from "../subscription/write-access";

const tabs = [
  { value: "checklist", label: "Checklist" },
  { value: "requirements", label: "Customer Requirements" },
  { value: "timeline", label: "Event Timeline" },
] as const;

type PreparationTab = (typeof tabs)[number]["value"];

type Selection = { tab: PreparationTab; dayId: string | undefined };

export type PreparationSnapshot = {
  data: EventPreparation;
  tab: string | null;
  loadedAt: number;
};

type Props = {
  organizerId: string;
  bookingId: string;
  initialDayId?: string;
  initialPreparation?: PreparationSnapshot;
  workspaceHref: string;
};

function readSelection(
  requestedTab?: string | null,
  dayId?: string,
): Selection {
  const tab = tabs.find(({ value }) => value === requestedTab)?.value;

  return { tab: tab ?? (dayId ? "timeline" : "checklist"), dayId };
}

export function EventPreparationPage(props: Props) {
  return (
    <PreparationWorkspace
      key={JSON.stringify([props.organizerId, props.bookingId])}
      {...props}
    />
  );
}

function PreparationWorkspace({
  organizerId,
  bookingId,
  initialDayId,
  initialPreparation,
  workspaceHref,
}: Props) {
  const { notify } = useNotifications();
  const baseId = useId();

  const [selection, setSelection] = useState(() =>
    readSelection(initialPreparation?.tab, initialDayId),
  );

  const [data, setData] = useState<EventPreparation | null>(
    initialPreparation?.data ?? null,
  );
  const [loadError, setLoadError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [editor, setEditor] = useState<PreparationEditor | null>(null);
  const [actionError, setActionError] = useState<{
    message: string;
    stale: boolean;
  }>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const active = useRef(false);

  const [clock, setClock] = useState(
    () => initialPreparation?.loadedAt ?? Date.now(),
  );

  useEffect(() => {
    function restoreSelection() {
      const query = new URLSearchParams(window.location.search);
      setSelection(
        readSelection(query.get("tab"), query.get("day") ?? initialDayId),
      );
    }

    restoreSelection();
    window.addEventListener("popstate", restoreSelection);

    return () => window.removeEventListener("popstate", restoreSelection);
  }, [initialDayId]);

  useEffect(() => {
    active.current = true;
    let current = true;

    // The private page request already fetched this booking to check access.
    if (!initialPreparation || refresh > 0)
      getEventPreparation(organizerId, bookingId).then(
        (result) => {
          if (!current) return;

          setData(result);
          setClock(Date.now());
        },
        (cause) => {
          if (current)
            setLoadError(
              notificationErrorMessage(
                cause,
                "Unable to load event preparation.",
              ),
            );
        },
      );

    return () => {
      current = false;
      active.current = false;
    };
  }, [organizerId, bookingId, refresh, initialPreparation]);

  useEffect(() => {
    if (!data) return;

    const deadlines = [
      ...data.tasks.filter((task) => !task.completedAt),
      ...data.requirements.filter((requirement) => !requirement.receivedAt),
    ];

    const next = deadlines.reduce((earliest, { dueAt }) => {
      const due = dueAt ? Date.parse(dueAt) : NaN;

      return due >= clock ? Math.min(earliest, due) : earliest;
    }, Infinity);

    if (!Number.isFinite(next)) return;

    const timer = window.setTimeout(
      () => setClock(Date.now()),
      Math.min(Math.max(0, next - Date.now() + 1), 2_147_483_647),
    );

    return () => window.clearTimeout(timer);
  }, [data, clock]);

  const days = (data?.days ?? []).toSorted(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      Date.parse(a.startsAt) - Date.parse(b.startsAt),
  );

  const selectedDay = selection.dayId
    ? days.find(({ id }) => id === selection.dayId)
    : days[0];

  const items = tabs.map((tab) => ({
    ...tab,
    id: `${baseId}-${tab.value}-tab`,
    panelId: `${baseId}-${tab.value}-panel`,
  }));

  const changeSelection = useCallback((next: Selection) => {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next.tab);

    if (next.dayId) url.searchParams.set("day", next.dayId);
    else url.searchParams.delete("day");

    window.history.replaceState(window.history.state, "", url);
    setSelection(next);
  }, []);

  function reload() {
    setEditor(null);
    setActionError(undefined);
    setLoadError("");
    setData(null);
    setRefresh((value) => value + 1);
  }

  const { manageBlocked } = useWriteAccess();
  const lineId = useId();

  async function save(action: PreparationAction) {
    if (savingRef.current) return;

    if (manageBlocked) throw new Error(manageBlocked);

    savingRef.current = true;
    setSaving(true);
    setActionError(undefined);

    try {
      // Each mutation returns the whole booking snapshot. Serialize writes so
      // a response cannot overwrite the result of another local action.
      const result = await saveEventPreparation(organizerId, bookingId, action);

      if (!active.current) return;

      setData(result);
      setClock(Date.now());
      setEditor(null);
      notify("Preparation saved.");
    } finally {
      savingRef.current = false;

      if (active.current) setSaving(false);
    }
  }

  async function quickSave(action: PreparationAction) {
    try {
      await save(action);
    } catch (cause) {
      if (!active.current) return;

      setActionError({
        message: notificationErrorMessage(
          cause,
          "Unable to save the change. Try again.",
        ),
        stale: cause instanceof ApiError && cause.status === 409,
      });
    }
  }

  function openEditor(next: PreparationEditor) {
    if (savingRef.current || manageBlocked) return;

    setActionError(undefined);
    setEditor(next);
  }

  async function share(dayId: string, action: StaffLinkAction) {
    if (savingRef.current)
      throw new Error("Wait for the current change to save.");

    if (manageBlocked) throw new Error(manageBlocked);

    savingRef.current = true;
    setSaving(true);

    try {
      const result = await changeStaffLink(
        organizerId,
        bookingId,
        dayId,
        action,
      );

      if (active.current)
        setData(
          (current) =>
            current && {
              ...current,
              days: current.days.map((day) =>
                day.id === dayId
                  ? { ...day, hasStaffLink: result.url !== null }
                  : day,
              ),
            },
        );

      return result;
    } finally {
      savingRef.current = false;

      if (active.current) setSaving(false);
    }
  }

  const context = [
    data?.eventType?.trim(),
    data?.contactName?.trim(),
    data?.timeZone,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="event-preparation">
      <PageHeader
        title="Event Preparation"
        description={
          selection.tab === "timeline" && selectedDay && data ? (
            <>
              {data.eventType?.trim() || "Event"} ·{" "}
              <PreparationDateTime
                value={selectedDay.startsAt}
                zone={data.timeZone}
                onDay={selectedDay.day}
              />
              {" – "}
              <PreparationDateTime
                value={selectedDay.endsAt}
                zone={data.timeZone}
                onDay={selectedDay.day}
              />
              {" · "}
              {preparationTimeZone(data.timeZone)}
            </>
          ) : (
            context || undefined
          )
        }
        actions={
          <ActionLink
            href={organizerBookingHref(workspaceHref, bookingId, "booking")}
          >
            Back to booking
          </ActionLink>
        }
      />
      {loadError ? (
        <div className="preparation-feedback">
          <p role="alert">{loadError}</p>
          <Button variant="secondary" onClick={reload}>
            Retry
          </Button>
        </div>
      ) : !data ? (
        <p className="preparation-empty" role="status">
          Loading event preparation…
        </p>
      ) : (
        <>
          <Tabs
            items={items}
            active={selection.tab}
            role="tablist"
            aria-label="Event preparation"
            className="preparation-tabs"
            onChange={(value) => {
              const tab = tabs.find((item) => item.value === value);

              if (tab)
                changeSelection({ tab: tab.value, dayId: selection.dayId });
            }}
          />
          {manageBlocked && (
            <p id={lineId} className="preparation-empty">
              {manageBlocked}
            </p>
          )}
          <span className="sr-only" role="status">
            {saving && !editor ? "Saving…" : ""}
          </span>
          {actionError && (
            <div className="preparation-feedback">
              <p role="alert">{actionError.message}</p>
              {actionError.stale && (
                <Button variant="secondary" onClick={reload}>
                  Reload preparation
                </Button>
              )}
            </div>
          )}
          {items.map((item) => (
            <div
              key={item.value}
              id={item.panelId}
              aria-labelledby={item.id}
              role="tabpanel"
              aria-describedby={manageBlocked ? lineId : undefined}
              tabIndex={0}
              hidden={selection.tab !== item.value}
            >
              <BlockedLineContext.Provider
                value={manageBlocked ? lineId : undefined}
              >
                {selection.tab === item.value &&
                  (item.value === "checklist" ? (
                    <Checklist
                      data={data}
                      clock={clock}
                      busy={saving || !!manageBlocked}
                      onEdit={openEditor}
                      onSave={quickSave}
                    />
                  ) : item.value === "requirements" ? (
                    <Requirements
                      data={data}
                      clock={clock}
                      busy={saving || !!manageBlocked}
                      onEdit={openEditor}
                      onSave={quickSave}
                    />
                  ) : (
                    <Timeline
                      data={data}
                      days={days}
                      day={selectedDay}
                      busy={saving || !!manageBlocked}
                      onDayChange={(dayId) =>
                        changeSelection({ tab: "timeline", dayId })
                      }
                      onEdit={openEditor}
                      onSave={quickSave}
                      onShare={share}
                    />
                  ))}
              </BlockedLineContext.Provider>
            </div>
          ))}
          {editor && (
            <PreparationDialog
              editor={editor}
              timeZone={data.timeZone}
              saving={saving}
              blockedReason={manageBlocked}
              onSave={save}
              onClose={() => {
                if (!savingRef.current) setEditor(null);
              }}
              onReload={reload}
            />
          )}
        </>
      )}
    </div>
  );
}
