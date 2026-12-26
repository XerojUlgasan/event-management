import { Icon } from "@event-management/ui";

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

  return (
    <div className="booking-progress">
      <ol aria-label="Booking progress">
        {steps.map((label, index) => {
          const position = index + 1;

          return (
            <li
              key={label}
              aria-current={step === position ? "step" : undefined}
              data-done={step > position}
            >
              <span aria-hidden="true">
                {step > position ? <Icon name="check" size={14} /> : position}
              </span>
              {label}
            </li>
          );
        })}
      </ol>
      <p
        className="booking-progress-mobile"
        aria-current={step <= steps.length ? "step" : undefined}
      >
        {step <= steps.length
          ? `Step ${step} of ${steps.length} · ${steps[step - 1]}`
          : "Booking confirmed"}
      </p>
    </div>
  );
}
