import { Button, FormField, Input } from "@event-management/ui";
import { formatClockTime } from "../../../../lib/utils/formatting/dates";

const quickTimes = {
  start: ["09:00", "12:00", "15:00", "18:00"],
  end: ["12:00", "15:00", "18:00", "21:00"],
};

export function InquiryDayTimeField({
  field,
  value,
  readOnly,
  error,
  required,
  onChange,
}: {
  field: "start" | "end";
  value: string;
  readOnly: boolean;
  error?: string;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const label = field === "start" ? "Start time" : "End time";

  return (
    <div className="inquiry-inline-clock">
      <FormField label={label} error={error}>
        {(props) => (
          <Input
            {...props}
            type="time"
            name={field}
            autoComplete="off"
            value={value}
            readOnly={readOnly}
            required={required}
            onChange={(event) => onChange(event.currentTarget.value)}
          />
        )}
      </FormField>
      {!readOnly && (
        <div
          className="inquiry-inline-options"
          role="group"
          aria-label={`Quick ${label.toLowerCase()}`}
        >
          {quickTimes[field].map((time) => (
            <Button
              key={time}
              size="small"
              variant="secondary"
              aria-pressed={time === value}
              onClick={() => onChange(time)}
            >
              {formatClockTime(time)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
