import { Button, FormField, Input } from "@event-management/ui";
import { formatClockTime } from "../../../../lib/utils/formatting/dates";

export function InquiryTimePicker({
  label,
  name,
  time,
  choices,
  required,
  onChange,
}: {
  label: string;
  name: string;
  time: string;
  choices: readonly string[];
  required?: boolean;
  onChange: (time: string) => void;
}) {
  return (
    <fieldset className="inquiry-time-picker">
      <legend>{label}</legend>
      <div className="inquiry-consultation-options inquiry-consultation-slots">
        {choices.map((choice) => (
          <Button
            key={choice}
            size="small"
            variant="secondary"
            aria-pressed={choice === time}
            onClick={() => onChange(choice)}
          >
            {formatClockTime(choice)}
          </Button>
        ))}
      </div>
      <FormField label="Exact time">
        {(field) => (
          <Input
            {...field}
            name={name}
            type="time"
            required={required}
            value={time}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </FormField>
    </fieldset>
  );
}
