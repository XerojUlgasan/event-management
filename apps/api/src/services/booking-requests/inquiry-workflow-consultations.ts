import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  zonedFormat,
  zonedPartValues,
} from "@event-management/contracts/calendar-date";
import type {
  InquiryConsultation,
  InquiryWorkflow,
  InquiryWorkflowAction,
} from "@event-management/contracts/inquiry-workflow";
import type { ConsultationChange } from "../../data/booking-requests/inquiry-workflow-records.js";
import {
  scopeDetail,
  type WorkflowScopeDetail,
} from "./inquiry-workflow-scope.js";

export type PrivateUpdate = {
  summary: string;
  note?: string | null;
  scope?: WorkflowScopeDetail[];
  milestone?: { kind: string; body: string };
  consultationChange?: ConsultationChange;
};

export const conflict = (error: string) => ({ error, status: 409 as const });

export function detailText(details: WorkflowScopeDetail[]) {
  return details.map(({ label, value }) => `${label}: ${value}`).join("\n");
}

// Resolve wall time in the appointment's zone. A gap has no matching instant,
// and a repeated clock has two. Neither can be silently moved to another time.
export function consultationInstant(
  date: string,
  time: string,
  timeZone: string,
) {
  const format = zonedFormat(timeZone, "second");
  const wall = Date.parse(`${date}T${time}:00Z`);

  const localTime = (instant: number) => {
    const p = zonedPartValues(format, new Date(instant));

    return Date.parse(
      `${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`,
    );
  };

  const offsets = new Set<number>();

  for (const hours of [-36, 0, 36]) {
    const sample = wall + hours * 3_600_000;
    offsets.add(localTime(sample) - sample);
  }

  const matches = [...offsets]
    .map((offset) => wall - offset)
    .filter((instant) => localTime(instant) === wall);

  return matches.length === 1 ? new Date(matches[0]!) : null;
}

function consultationScope(consultation: InquiryConsultation) {
  return [
    scopeDetail(
      "Type",
      consultation.kind === "call" ? "Video call" : "Site visit",
    ),
    scopeDetail("Date", consultation.date),
    scopeDetail("Time", `${consultation.time} ${consultation.timeZone}`),
    scopeDetail(
      consultation.kind === "call" ? "Meeting link" : "Venue address",
      consultation.location,
    ),
  ];
}

export function applyConsultation(
  state: InquiryWorkflow,
  action: Extract<
    InquiryWorkflowAction,
    {
      kind:
        | "schedule_consultation"
        | "reschedule_consultation"
        | "cancel_consultation"
        | "record_consultation_outcome";
    }
  >,
): PrivateUpdate | ReturnType<typeof conflict> | null {
  const previous =
    action.kind === "schedule_consultation"
      ? undefined
      : state.consultations.find(
          (entry) =>
            entry.id === action.consultationId && entry.status === "scheduled",
        );

  if (action.kind !== "schedule_consultation" && !previous)
    return conflict("This consultation is not scheduled for this inquiry");

  if (
    action.kind === "schedule_consultation" ||
    action.kind === "reschedule_consultation"
  ) {
    const appointment: InquiryConsultation = {
      id: previous?.id ?? randomUUID(),
      kind: action.type,
      date: action.date,
      time: action.time,
      timeZone: previous?.timeZone ?? state.timeZone,
      location: action.location,
      status: "scheduled",
      decisions: null,
    };

    if (isDeepStrictEqual(previous, appointment)) return null;

    const scheduledAt = consultationInstant(
      appointment.date,
      appointment.time,
      appointment.timeZone,
    );

    if (!scheduledAt)
      return conflict(
        `Choose a time outside the clock change in ${appointment.timeZone}.`,
      );

    const scope = consultationScope(appointment);

    if (previous) {
      const type = previous.kind === "call" ? "Video call" : "Site visit";
      scope.unshift(
        scopeDetail(
          "Previously",
          `${type} · ${previous.date} · ${previous.time} ${previous.timeZone} · ${previous.location}`,
        ),
      );
    }

    const summary = previous
      ? "Consultation rescheduled"
      : "Consultation scheduled";

    return {
      summary,
      scope,
      consultationChange: {
        kind: previous ? "move" : "add",
        appointment,
        scheduledAt,
      },
      milestone: {
        kind: previous ? "consultation_rescheduled" : "consultation_scheduled",
        body: `${summary}\n${detailText(scope)}`,
      },
    };
  }

  const scope = consultationScope(previous!);

  if (action.kind === "cancel_consultation") {
    const summary = "Consultation cancelled";

    return {
      summary,
      scope,
      consultationChange: {
        kind: "finish",
        appointment: { ...previous!, status: "cancelled" },
      },
      milestone: {
        kind: "consultation_cancelled",
        body: `${summary}\n${detailText(scope)}`,
      },
    };
  }

  state.followUp = {
    action: action.nextAction,
    dueOn: action.dueOn,
    timeZone: state.timeZone,
  };
  scope.push(scopeDetail("Next action", action.nextAction));

  if (action.dueOn)
    scope.push(scopeDetail("Due date", `${action.dueOn} (${state.timeZone})`));

  return {
    summary: "Consultation outcome recorded",
    note: action.decisions,
    scope,
    consultationChange: {
      kind: "finish",
      appointment: {
        ...previous!,
        status: "completed",
        decisions: action.decisions,
      },
    },
  };
}
