import {
  useId,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { Button, useNotifications } from "@event-management/ui";
import {
  type InquiryWorkflow,
  type InquiryWorkflowAction,
  type UseLatestDaySelectionVersionInput,
} from "@event-management/contracts/inquiry-workflow";
import type { VenueConflict } from "@event-management/contracts/venue-conflict";
import {
  InquiryDayEditor,
  type DayEditorNavigation,
} from "../../../booking-requests/InquiryDayEditor";
import { InquiryDayActionDialog } from "./InquiryDayActionDialog";
import { InquiryPlanning } from "./InquiryPlanning";
import { VenueConflictAlert } from "./VenueConflictAlert";
import type { DayCommand } from "../../../booking-requests/planning-command";
import { InquiryOverviewWorkflow } from "./InquiryOverviewWorkflow";
import { canPlanDays } from "../../../booking-requests/planning-access";
import { focusPlanningControl } from "../../../booking-requests/planning-focus";
import {
  getInquiryWorkflow,
  updateInquiryWorkflow,
  useLatestInquiryDayVersion,
} from "../../../../lib/data/booking-requests/inquiry-workflow";
import { ApiError } from "../../../../lib/http/request";
import "../../../../styles/workspaces/organizer/inquiry-workflow.css";
import {
  BlockedLineContext,
  useWriteAccess,
} from "../subscription/write-access";

export type WorkflowSection =
  | "decision"
  | "days"
  | "agreement"
  | "follow-up"
  | `consultation:${string}`
  | "close"
  | "history";

type WorkflowProps = {
  organizerSlug: string;
  organizerId: string;
  inquiryId: string;
  eventType: string;
  customerName?: string;
  editorNavigationRef?: Ref<DayEditorNavigation>;
  selectedDayId?: string;
  onSelectDay: (id: string) => void;
  refreshVersion: number | string;
  onChange: () => void;
  record?: ReactNode;
  children: (panels: {
    overview: ReactNode;
    planning: ReactNode;
    workflow?: InquiryWorkflow;
    saving: boolean;
  }) => ReactNode;
};

const dayActionFeedback: Partial<
  Record<InquiryWorkflowAction["kind"], string>
> = {
  confirm_day: "Day confirmed.",
  decline_day: "Day declined.",
  save_day: "Day saved.",
  remove_day: "Day deleted.",
  postpone_day: "Day postponed.",
  move_day: "Day moved.",
  cancel_day: "Day cancelled.",
  cancel_booking: "Booking cancelled.",
};

function canOpenDayCommand(state: InquiryWorkflow, command: DayCommand) {
  if (!canPlanDays(state)) return false;

  if (command.kind === "add") return true;

  if (command.kind === "cancel-booking")
    return state.days.some(
      ({ status }) => status === "scheduled" || status === "postponed",
    );

  const status = state.days.find(({ id }) => id === command.dayId)?.status;

  if (
    command.kind === "edit" ||
    command.kind === "remove" ||
    command.kind === "decline"
  )
    return status === "requested";

  return (
    status === "scheduled" ||
    (command.kind !== "postpone" && status === "postponed")
  );
}

export default function InquiryWorkflowPanel(props: WorkflowProps) {
  return (
    <WorkflowContent
      key={`${props.organizerId}:${props.inquiryId}`}
      {...props}
    />
  );
}

function WorkflowContent({
  organizerId,
  organizerSlug,
  inquiryId,
  eventType,
  customerName,
  editorNavigationRef,
  selectedDayId,
  onSelectDay,
  refreshVersion,
  onChange,
  record,
  children,
}: WorkflowProps) {
  const [dayCommand, setDayCommand] = useState<DayCommand>();
  const { manageBlocked } = useWriteAccess();
  const overviewLine = useId();
  const planningLine = useId();
  const planningRef = useRef<HTMLElement>(null);
  const dayOpener = useRef<{
    trigger: HTMLElement;
    menu?: HTMLElement | null;
  } | null>(null);
  const restoreDayFocus = useRef<{
    dayId?: string;
    saved: boolean;
    terminal?: InquiryWorkflow["terminalState"];
  } | null>(null);

  const [confirming, setConfirming] = useState(false);
  const [state, setState] = useState<InquiryWorkflow>();
  const [error, setError] = useState("");
  const [venueConflict, setVenueConflict] = useState<VenueConflict>();
  const [errorSection, setErrorSection] = useState<WorkflowSection>();
  const [busy, setBusy] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const generation = useRef(0);
  const locked = useRef(false);
  const retry = useRef<{ key: string; id: string } | null>(null);
  const { notify, notifyError } = useNotifications();

  const [reloadAttempt, setReloadAttempt] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string>();
  const refreshKey = `${refreshVersion}:${reloadAttempt}`;
  const refreshing = loadedKey !== refreshKey;
  const pending = busy || historyBusy || refreshing;

  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );

  useEffect(() => {
    if (busy || historyBusy || !refreshing) return;

    let current = true;
    getInquiryWorkflow(organizerId, inquiryId).then(
      (next) => {
        if (!current) return;

        setState(next);
        setDayCommand((command) =>
          command && canOpenDayCommand(next, command) ? command : undefined,
        );
        setLoadedKey(refreshKey);
      },
      (cause) => {
        if (!current) return;

        if (cause instanceof ApiError && [401, 403, 404].includes(cause.status))
          setState(undefined);

        setErrorSection(undefined);
        setVenueConflict(undefined);
        setError(notifyError(cause, "Unable to load inquiry workflow."));
        setLoadedKey(refreshKey);
      },
    );

    return () => {
      current = false;
    };
  }, [
    organizerId,
    inquiryId,
    busy,
    historyBusy,
    refreshKey,
    refreshing,
    notifyError,
  ]);

  function reload() {
    setError("");
    setVenueConflict(undefined);
    setErrorSection(undefined);
    setReloadAttempt((attempt) => attempt + 1);
  }

  const day =
    dayCommand && "dayId" in dayCommand
      ? state?.days.find(({ id }) => id === dayCommand.dayId)
      : undefined;

  const editor =
    dayCommand?.kind === "add" ||
    dayCommand?.kind === "edit" ||
    dayCommand?.kind === "move"
      ? dayCommand
      : undefined;

  function closeDayCommand(
    saved = false,
    terminal?: InquiryWorkflow["terminalState"],
  ) {
    restoreDayFocus.current = {
      dayId: dayCommand && "dayId" in dayCommand ? dayCommand.dayId : undefined,
      saved,
      terminal,
    };
    setDayCommand(undefined);
  }

  useEffect(() => {
    if (dayCommand || pending || !restoreDayFocus.current) return;

    const frame = requestAnimationFrame(() => {
      const restore = restoreDayFocus.current;
      const panel = planningRef.current;
      const opener = dayOpener.current;

      restoreDayFocus.current = null;

      if (!restore || !panel || panel.closest("[hidden]")) return;

      const heading = panel.querySelector<HTMLElement>(
        ".planning-day-rail-header h2",
      );

      if (restore.terminal === "declined" || restore.terminal === "cancelled") {
        focusPlanningControl(heading);

        return;
      }

      const selectedDay = panel.querySelector<HTMLElement>(
        "[data-planning-day]",
      )?.dataset.planningDay;
      const sameDay =
        restore.dayId === undefined || restore.dayId === selectedDay;
      const trigger = sameDay ? opener?.trigger : undefined;
      const menu =
        sameDay && opener?.menu
          ? panel.querySelector<HTMLElement>(".customer-day-menu summary")
          : null;
      const details = menu?.closest("details");

      if (details) details.open = false;

      const action = trigger?.dataset.planningAction;
      const replacement =
        !restore.saved && action
          ? panel.querySelector<HTMLElement>(
              `[data-planning-action="${action}"]`,
            )
          : null;

      focusPlanningControl(
        menu ?? trigger,
        replacement,
        panel.querySelector<HTMLElement>(
          '.planning-day-choice[aria-pressed="true"]',
        ),
        heading,
      );
    });

    return () => cancelAnimationFrame(frame);
  }, [dayCommand, pending]);

  async function save(section: WorkflowSection, action: InquiryWorkflowAction) {
    if (!state || locked.current || historyBusy || refreshing) return;

    if (manageBlocked) return;

    const dayWrite = section === "days";
    const planningAction = dayWrite || section === "decision";

    if (planningAction ? !canPlanDays(state) : state.terminalState) return;

    setErrorSection(section);

    locked.current = true;
    setBusy(true);
    setError("");
    setVenueConflict(undefined);
    const ticket = generation.current;
    const key = JSON.stringify([state.revision, state.bookingRevision, action]);

    if (retry.current?.key !== key)
      retry.current = { key, id: crypto.randomUUID() };

    try {
      const next = await updateInquiryWorkflow(
        organizerId,
        inquiryId,
        retry.current.id,
        state.revision,
        state.bookingRevision,
        action,
      );

      if (ticket !== generation.current) return;

      retry.current = null;
      setState(next);

      if (dayWrite && dayCommand) {
        closeDayCommand(true, next.terminalState);

        if (action.kind === "save_day" && action.eventDayId === null) {
          const added = next.days.find(
            ({ id }) => !state.days.some((day) => day.id === id),
          );

          if (added) onSelectDay(added.id);
        }

        if (action.kind === "move_day") {
          const replacement = next.days.find(
            ({ id }) => id === action.eventDayId,
          )?.replacementEventDayId;

          if (replacement) onSelectDay(replacement);
        }
      }

      notify(dayActionFeedback[action.kind] ?? "Workflow saved.", "success");

      onChange();

      return true;
    } catch (cause) {
      if (ticket === generation.current) {
        setVenueConflict(
          cause instanceof ApiError ? cause.venueConflict : undefined,
        );
        setError(
          notifyError(cause, "Unable to save. Your entries are still here."),
        );
      }

      return false;
    } finally {
      if (ticket === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }
  async function useLatestVersion(input: UseLatestDaySelectionVersionInput) {
    if (
      !state ||
      manageBlocked ||
      locked.current ||
      historyBusy ||
      refreshing ||
      !canPlanDays(state)
    )
      return;

    setErrorSection("days");
    setError("");
    setVenueConflict(undefined);
    locked.current = true;
    setBusy(true);
    const ticket = generation.current;

    try {
      const next = await useLatestInquiryDayVersion(
        organizerId,
        inquiryId,
        input,
      );

      if (ticket !== generation.current) return;

      setState(next);
      closeDayCommand(true, next.terminalState);
      notify("Catalog version updated.", "success");
      onChange();
    } catch (cause) {
      if (ticket === generation.current) {
        setVenueConflict(
          cause instanceof ApiError ? cause.venueConflict : undefined,
        );
        setError(notifyError(cause, "Unable to use the latest version."));
      }
    } finally {
      if (ticket === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  async function moreHistory() {
    if (
      !state ||
      state.historyNextCursor === null ||
      refreshing ||
      historyBusy ||
      locked.current
    )
      return;

    const ticket = generation.current;
    setHistoryBusy(true);
    setError("");
    setVenueConflict(undefined);
    setErrorSection("history");

    try {
      const page = await getInquiryWorkflow(
        organizerId,
        inquiryId,
        state.historyNextCursor,
      );

      if (ticket === generation.current)
        setState((current) =>
          current
            ? {
                ...current,
                history: [...current.history, ...page.history],
                historyNextCursor: page.historyNextCursor,
              }
            : current,
        );
    } catch (cause) {
      if (ticket === generation.current)
        setError(notifyError(cause, "Unable to load more history."));
    } finally {
      if (ticket === generation.current) setHistoryBusy(false);
    }
  }

  const feedback = (section?: WorkflowSection) => {
    if (errorSection !== section) return null;

    if (venueConflict)
      return (
        <VenueConflictAlert
          conflict={venueConflict}
          timeZone={state?.bookingTimeZone ?? "Asia/Manila"}
        />
      );

    if (!error) return null;

    return (
      <div className="inquiry-workflow-error">
        <p role="alert">{error}</p>
        <Button
          variant="secondary"
          size="small"
          pending={pending}
          onClick={reload}
        >
          Reload workflow
        </Button>
      </div>
    );
  };

  const overview = (notice: ReactNode) => (
    <>
      {notice}
      {manageBlocked && <p id={overviewLine}>{manageBlocked}</p>}
      <BlockedLineContext.Provider
        value={manageBlocked ? overviewLine : undefined}
      >
        <InquiryOverviewWorkflow
          state={state}
          eventType={eventType}
          pending={pending}
          feedback={feedback}
          save={save}
          moreHistory={moreHistory}
          record={record}
        />
      </BlockedLineContext.Provider>
    </>
  );

  if (!state) {
    const status = error ? (
      <div className="inquiry-workflow-error">
        <p role="alert">{error}</p>
        <Button variant="secondary" onClick={reload}>
          Reload workflow
        </Button>
      </div>
    ) : (
      <p role="status">Loading workflow…</p>
    );

    return children({
      overview: overview(status),
      planning: status,
      saving: false,
    });
  }

  const planningContent = (
    <BlockedLineContext.Provider
      value={manageBlocked ? planningLine : undefined}
    >
      <section
        ref={planningRef}
        className="inquiry-workflow"
        aria-label="Event planning"
      >
        {manageBlocked && <p id={planningLine}>{manageBlocked}</p>}
        {feedback()}
        {state.terminalState && state.terminalState !== "confirmed" && (
          <p className="planning-muted">
            Planning is read-only for {state.terminalState} inquiries.
          </p>
        )}
        {editor ? (
          <InquiryDayEditor
            manageBlocked={manageBlocked}
            organizerSlug={organizerSlug}
            organizerId={organizerId}
            inquiryId={inquiryId}
            state={state}
            day={day}
            move={editor.kind === "move"}
            pending={pending}
            feedback={feedback("days")}
            navigationRef={editorNavigationRef}
            onUseLatestVersion={(input) => void useLatestVersion(input)}
            onSave={(action) => void save("days", action)}
            onCancel={() => {
              setError("");
              setVenueConflict(undefined);
              closeDayCommand();
            }}
          />
        ) : (
          <InquiryPlanning
            state={state}
            organizerId={organizerId}
            inquiryId={inquiryId}
            selectedDayId={selectedDayId}
            onSelectDay={(id) => {
              setError("");
              setVenueConflict(undefined);
              onSelectDay(id);
            }}
            pending={pending}
            confirming={confirming}
            feedback={feedback("decision")}
            onDayCommand={(command, trigger) => {
              if (!canOpenDayCommand(state, command)) return;

              dayOpener.current = {
                trigger,
                menu: trigger
                  .closest(".customer-day-menu")
                  ?.querySelector("summary"),
              };
              setError("");
              setVenueConflict(undefined);
              setDayCommand(command);
            }}
            onConfirm={(eventDayId) => {
              setConfirming(true);
              void save("decision", {
                kind: "confirm_day",
                eventDayId,
              }).finally(() => setConfirming(false));
            }}
          />
        )}
        {dayCommand &&
          dayCommand.kind !== "add" &&
          dayCommand.kind !== "edit" &&
          dayCommand.kind !== "move" && (
            <InquiryDayActionDialog
              kind={dayCommand.kind}
              day={day}
              last={
                !state.days.some(
                  ({ id, status }) =>
                    id !== day?.id &&
                    (status === "requested" ||
                      status === "scheduled" ||
                      status === "postponed"),
                )
              }
              customerName={customerName}
              pending={pending}
              feedback={
                <>
                  {feedback("days")}
                  {dayCommand.kind === "remove" &&
                    errorSection === "days" &&
                    error.toLowerCase().includes("quotation history") && (
                      <p>
                        To keep the day in the booking record, close this dialog
                        and choose Decline.
                      </p>
                    )}
                </>
              }
              onClose={() => {
                setError("");
                setVenueConflict(undefined);
                closeDayCommand();
              }}
              onSave={(action) => void save("days", action)}
            />
          )}
      </section>
    </BlockedLineContext.Provider>
  );

  return children({
    overview: overview(feedback()),
    planning: planningContent,
    workflow: state,
    saving: busy,
  });
}
