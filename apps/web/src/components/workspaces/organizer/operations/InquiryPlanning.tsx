import type { InquiryWorkflow } from "@event-management/contracts/inquiry-workflow";
import { Button } from "@event-management/ui";
import type { ReactNode } from "react";
import { InquiryDayDetails } from "./InquiryDayDetails";
import { InquiryDayRail, isPastPlanningDay } from "./InquiryDayRail";
import { canPlanDays } from "./planning-access";
import "../../../../styles/workspaces/organizer/inquiry-planning.css";

export type DayCommand =
  | { kind: "add" }
  | { kind: "cancel-booking" }
  | { kind: "edit"; dayId: string }
  | { kind: "move"; dayId: string }
  | { kind: "remove"; dayId: string }
  | { kind: "postpone"; dayId: string }
  | { kind: "cancel"; dayId: string }
  | { kind: "decline"; dayId: string };

export function InquiryPlanning({
  state,
  organizerId,
  inquiryId,
  selectedDayId,
  onSelectDay,
  pending,
  confirming,
  feedback,
  onDayCommand,
  onConfirm,
}: {
  state: InquiryWorkflow;
  organizerId: string;
  inquiryId: string;
  selectedDayId?: string;
  onSelectDay: (id: string) => void;
  pending: boolean;
  confirming: boolean;
  feedback: ReactNode;
  onDayCommand: (command: DayCommand, trigger: HTMLElement) => void;
  onConfirm: (id: string) => void;
}) {
  const day =
    state.days.find(({ id }) => id === selectedDayId) ??
    state.days.find((item) => !isPastPlanningDay(item)) ??
    state.days[0];

  const visible =
    day && isPastPlanningDay(day)
      ? state.days
      : state.days.filter((item) => !isPastPlanningDay(item));

  const canCancel =
    canPlanDays(state) &&
    state.days.some(
      ({ status }) => status === "scheduled" || status === "postponed",
    );

  return (
    <div className="planning-layout">
      <InquiryDayRail
        state={state}
        selectedId={day?.id}
        pending={pending}
        onSelect={onSelectDay}
        onCommand={onDayCommand}
      />
      {day ? (
        <InquiryDayDetails
          day={day}
          state={state}
          position={visible.indexOf(day) + 1}
          total={visible.length}
          organizerId={organizerId}
          inquiryId={inquiryId}
          pending={pending}
          confirming={confirming}
          feedback={feedback}
          onCommand={onDayCommand}
          onConfirm={() => onConfirm(day.id)}
          onSelectDay={onSelectDay}
        />
      ) : (
        <p className="planning-muted">No event days yet.</p>
      )}
      {canCancel && (
        <div className="planning-cancel-booking">
          <Button
            variant="link"
            disabled={pending}
            onClick={(event) =>
              onDayCommand({ kind: "cancel-booking" }, event.currentTarget)
            }
          >
            Cancel booking
          </Button>
        </div>
      )}
    </div>
  );
}
