import { insertIfNew, scenarioId, type SeedDb } from "./context.js";

type PreparationInput = {
  bookingId: string;
  eventType: string;
  confirmedAt: Date;
  now: Date;
  cancelledDayId?: string;
  days: { id: string; startsAt: Date; endsAt: Date }[];
};

const copy: Record<string, { focus: string; program: string; guest: string }> =
  {
    wedding: {
      focus: "ceremony and reception details",
      program: "Ceremony and couple entrance",
      guest: "Wedding party and guest list",
    },
    corporate: {
      focus: "agenda and presentation requirements",
      program: "Keynote and presentations",
      guest: "Attendee and speaker list",
    },
    graduation: {
      focus: "recognition program and certificates",
      program: "Graduate recognition",
      guest: "Graduate and guest list",
    },
    birthday: {
      focus: "celebrant preferences and activities",
      program: "Birthday program and cake",
      guest: "Birthday guest list",
    },
    debut: {
      focus: "debut traditions and program",
      program: "Debut traditions and presentations",
      guest: "Entourage and guest list",
    },
    christening: {
      focus: "ceremony and family reception",
      program: "Family reception and blessings",
      guest: "Family and sponsor list",
    },
    other: {
      focus: "event program and special requests",
      program: "Main event program",
      guest: "Guest and participant list",
    },
  };

export async function seedPreparation(
  db: SeedDb,
  input: PreparationInput,
): Promise<void> {
  const { bookingId, confirmedAt, now } = input;
  const details = copy[input.eventType.toLowerCase()] ?? copy.other;

  const days = [...input.days].sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  );

  if (days.length === 0) return;

  const firstStart = days[0].startsAt.getTime();
  const confirmed = confirmedAt.getTime();
  const current = now.getTime();

  const between = (fraction: number) =>
    new Date(confirmed + Math.max(0, firstStart - confirmed) * fraction);

  const completedAt = (fraction: number, enabled: boolean) => {
    const date = between(fraction);

    return enabled && date.getTime() <= current ? date : null;
  };

  const tasks = [
    `Review ${details.focus}`,
    "Confirm venue access and setup schedule",
    "Coordinate catering and dietary needs",
    "Check sound, lighting, and power requirements",
    "Prepare signage and guest reception area",
    "Complete final supplier walkthrough",
  ];

  for (let i = 0; i < tasks.length; i++) {
    await insertIfNew(db, "event_checklist_items", {
      id: scenarioId(`preparation:${bookingId}:checklist:${i}`),
      booking_id: bookingId,
      task: tasks[i],
      notes: null,
      is_required: i !== 4,
      is_customer_visible: i === 0 || i === 2 || i === 5,
      due_at: between(0.35 + i * 0.1),
      completed_at: completedAt(
        0.15 + i * 0.08,
        i < 3 || firstStart <= current,
      ),
      created_at: confirmedAt,
      updated_at:
        completedAt(0.15 + i * 0.08, i < 3 || firstStart <= current) ??
        confirmedAt,
    });
  }

  const requirements = [
    details.guest,
    "Final program and contact person",
    "Dietary restrictions and accessibility requests",
  ];

  for (let i = 0; i < requirements.length; i++) {
    const received = completedAt(
      0.25 + i * 0.1,
      i === 0 || firstStart <= current,
    );
    await insertIfNew(db, "event_customer_requirements", {
      id: scenarioId(`preparation:${bookingId}:requirement:${i}`),
      booking_id: bookingId,
      requirement: requirements[i],
      description: null,
      notes: null,
      is_required: i !== 2,
      is_customer_visible: true,
      due_at: between(0.55 + i * 0.1),
      received_at: received,
      received_via: received ? "Email" : null,
      created_at: confirmedAt,
      updated_at: received ?? confirmedAt,
    });
  }

  for (const day of days) {
    const activities = [
      "Venue setup and supplier arrival",
      "Technical and final readiness check",
      "Guest arrival and registration",
      details.program,
      "Meal and guest activities",
      "Closing and venue turnover",
    ];
    const duration = Math.max(0, day.endsAt.getTime() - day.startsAt.getTime());

    for (let i = 0; i < activities.length; i++) {
      const scheduled = new Date(day.startsAt.getTime() + (duration * i) / 6);
      const finished = new Date(
        day.startsAt.getTime() + (duration * (i + 1)) / 6,
      );
      const isCompleted =
        day.id !== input.cancelledDayId && finished.getTime() <= current;
      await insertIfNew(db, "event_timeline_items", {
        id: scenarioId(`preparation:${day.id}:timeline:${i}`),
        event_day_id: day.id,
        activity: activities[i],
        description: null,
        scheduled_at: scheduled,
        status: isCompleted ? "completed" : "pending",
        finished_at: isCompleted ? finished : null,
        is_customer_visible: i >= 2 && i <= 4,
        created_at: confirmedAt,
        updated_at: isCompleted ? finished : confirmedAt,
      });
    }
  }
}
