const steps = [
  "Confirm days",
  "Send quotation",
  "Customer accepts",
  "Confirm booking",
];

export function BookingProgress({
  progress,
  composing = false,
}: {
  progress: number | string;
  composing?: boolean;
}) {
  if (typeof progress === "string")
    return <p className="booking-progress">{progress}</p>;

  const step = composing ? 2 : progress;
  const done = step > steps.length;
  const label = done ? "Booking confirmed" : steps[step - 1];
  const count = done ? "Done" : `Step ${step} of ${steps.length}`;

  return (
    <div className="booking-progress" data-done={done}>
      <p>
        <strong>{label}</strong>
        <span>{count}</span>
      </p>
      <progress
        aria-label="Booking progress"
        aria-valuetext={done ? label : `${count}: ${label}`}
        value={Math.min(step - 1, steps.length)}
        max={steps.length}
      />
    </div>
  );
}
