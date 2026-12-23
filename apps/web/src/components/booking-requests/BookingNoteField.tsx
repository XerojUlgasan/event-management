import { useEffect, useRef, useState } from "react";
import { FormField, Textarea } from "@event-management/ui";

export function BookingNoteField({
  subject,
  caption,
  privateNote,
  label,
  name,
  error,
  maxLength,
  placeholder,
  rows = 3,
  value,
  defaultValue,
  onChange,
}: {
  subject?: string;
  caption?: string;
  privateNote?: boolean;
  label: string;
  name?: string;
  error?: string;
  maxLength?: number;
  placeholder?: string;
  rows?: number;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
}) {
  const controlled = value !== undefined;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(defaultValue ?? "");
  const button = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const wasOpen = useRef(open);

  useEffect(() => {
    if (open && !wasOpen.current) area.current?.focus();

    wasOpen.current = open;
  }, [open]);

  const text = controlled ? value : draft;
  const hasNote = Boolean(text.trim());
  const toggleLabel = `${hasNote ? "Edit" : "Add"} ${privateNote ? "private note" : "note"}${subject ? ` for ${subject}` : ""}`;

  const description = [
    caption,
    privateNote ? "Only visible to your team." : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <button
        ref={button}
        type="button"
        className="booking-note-trigger ui-button-plain"
        aria-label={toggleLabel}
        aria-expanded={open}
        data-filled={hasNote || undefined}
        onClick={() => setOpen((current) => !current)}
      >
        {toggleLabel}
      </button>
      <div className="booking-note-panel" hidden={!open}>
        <FormField
          label={label}
          description={description || undefined}
          error={error}
        >
          {(props) => (
            <Textarea
              {...props}
              ref={area}
              name={name}
              rows={rows}
              maxLength={maxLength}
              placeholder={open ? (placeholder ?? (subject ? `Add a note for ${subject}…` : undefined)) : undefined}
              {...(controlled ? { value } : { defaultValue })}
              onChange={(event) => {
                if (!controlled) setDraft(event.target.value);

                onChange?.(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;

                setOpen(false);
                button.current?.focus();
              }}
            />
          )}
        </FormField>
      </div>
    </>
  );
}
