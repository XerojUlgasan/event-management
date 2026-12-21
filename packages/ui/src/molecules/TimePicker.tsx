import { useState, type ReactNode } from "react";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { FormField } from "./FormField";

const clockFormatter = new Intl.DateTimeFormat("en-PH", {
  timeZone: "UTC",
  hour: "numeric",
  minute: "2-digit",
});

function clockLabel(time: string) {
  return clockFormatter.format(new Date(`2000-01-01T${time}Z`));
}

export function TimePicker({
  label,
  name,
  time: controlledTime,
  defaultTime = "",
  choices = [],
  required,
  onChange,
  readOnly,
  error,
}: {
  label: string;
  name: string;
  time?: string;
  defaultTime?: string;
  choices?: readonly string[];
  required?: boolean;
  onChange?: (time: string) => void;
  readOnly?: boolean;
  error?: ReactNode;
}) {
  const [uncontrolledTime, setTime] = useState(defaultTime);
  const time = controlledTime ?? uncontrolledTime;

  function select(next: string) {
    setTime(next);
    onChange?.(next);
  }

  const field = (
    <FormField label={readOnly ? label : "Exact time"} error={error}>
      {(field) => (
        <Input
          {...field}
          name={name}
          type="time"
          required={required}
          readOnly={readOnly}
          autoComplete="off"
          value={time}
          onChange={(event) => select(event.target.value)}
        />
      )}
    </FormField>
  );

  if (readOnly) return field;

  return (
    <fieldset className="ui-time-picker">
      <legend>{label}</legend>
      {choices.length > 0 && (
        <div className="ui-picker-choices ui-time-picker-options">
          {choices.map((choice) => (
            <Button
              key={choice}
              size="small"
              variant="secondary"
              aria-pressed={choice === time}
              onClick={() => select(choice)}
            >
              {clockLabel(choice)}
            </Button>
          ))}
        </div>
      )}
      {field}
    </fieldset>
  );
}
