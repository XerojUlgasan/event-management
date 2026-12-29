import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  Button,
  FormField,
  Textarea,
  type FormFieldControlProps,
} from "@event-management/ui";
import "../../styles/booking-requests/booking-note-field.css";

export function BookingNoteField({
  subject,
  caption,
  iconOnly,
  privateNote,
  label,
  error,
  rows = 3,
  name,
  placeholder,
  maxLength,
  value,
  defaultValue,
  onChange,
}: {
  subject?: string;
  caption?: string;
  iconOnly?: boolean;
  privateNote?: boolean;
  label: string;
  error?: string;
  rows?: number;
  name?: string;
  placeholder?: string;
  maxLength?: number;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
}) {
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const interacted = useRef(false);
  const [open, setOpen] = useState(false);
  const [internalValue, setInternalValue] = useState(defaultValue ?? "");
  const currentValue = value ?? internalValue;

  const action = open || (iconOnly && currentValue) ? "Edit" : "Add";
  const accessibleName = subject
    ? `${action} note for ${subject}`
    : `${action} note`;

  useEffect(() => {
    if (open) textareaRef.current?.focus();
    else if (interacted.current) triggerRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (value === undefined) setInternalValue(defaultValue ?? "");
  }, [defaultValue, value]);

  const toggle = () => {
    interacted.current = true;
    setOpen((current) => !current);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Escape") return;

    event.preventDefault();
    event.stopPropagation();
    interacted.current = true;
    setOpen(false);
  };

  return (
    <div
      className="booking-note-row"
      data-private-note={privateNote || undefined}
    >
      <Button
        ref={triggerRef}
        variant="plain"
        className="booking-note-trigger"
        aria-label={accessibleName}
        title={iconOnly ? accessibleName : undefined}
        aria-expanded={open}
        aria-controls={panelId}
        data-filled={Boolean(currentValue) || undefined}
        onClick={toggle}
        icon={open ? "edit" : iconOnly && currentValue ? "note" : "noteAdd"}
      >
        {!iconOnly && (caption ?? `${action} note`)}
      </Button>
      <div id={panelId} className="booking-note-panel" hidden={!open}>
        <FormField label={label} error={error}>
          {(props: FormFieldControlProps) => (
            <Textarea
              {...props}
              ref={textareaRef}
              name={name}
              rows={rows}
              placeholder={placeholder}
              maxLength={maxLength}
              value={currentValue}
              onChange={(event) => {
                const nextValue = event.target.value;

                if (value === undefined) setInternalValue(nextValue);

                onChange?.(nextValue);
              }}
              onKeyDown={handleKeyDown}
            />
          )}
        </FormField>
      </div>
    </div>
  );
}
