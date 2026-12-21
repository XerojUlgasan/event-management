import { calendarDateInTimeZone } from "@event-management/contracts/calendar-date";
import {
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type SubmitEvent,
} from "react";
import {
  PREPARATION_LIMITS,
  type EventPreparation,
  type PreparationAction,
} from "@event-management/contracts/event-preparation";
import {
  Button,
  DatePicker,
  Dialog,
  FormField,
  Input,
  Textarea,
  TimePicker,
  notificationErrorMessage,
} from "@event-management/ui";
import { ApiError } from "../../../../lib/http/request";
import {
  localInput,
  zonedInstant,
} from "../../../../lib/utils/event-days/event-day-time";
import {
  formatEnPhDate,
  formatEnPhDateTime,
} from "../../../../lib/utils/formatting/dates";

type Task = EventPreparation["tasks"][number];

type Requirement = EventPreparation["requirements"][number];

type Activity = EventPreparation["activities"][number];

type Day = EventPreparation["days"][number];

export type PreparationEditor =
  | { kind: "task"; item?: Task }
  | { kind: "requirement"; item?: Requirement }
  | { kind: "activity"; day: Day; item?: Activity };

const titles = {
  task: { add: "Add task", edit: "Edit task", save: "Save task" },
  requirement: {
    add: "Add requirement",
    edit: "Edit requirement",
    save: "Save requirement",
  },
  activity: {
    add: "Add activity",
    edit: "Edit activity",
    save: "Save activity",
  },
};

class InvalidField extends Error {
  constructor(
    public field: string,
    message: string,
  ) {
    super(message);
  }
}

function textValue(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

function titleValue(form: FormData, label: string) {
  const title = textValue(form, "title");

  if (!title) throw new InvalidField("title", `Enter ${label}.`);

  return title;
}

function dateValue(
  value: string,
  name: string,
  zone: string,
  previous: string | null = null,
) {
  if (previous && localInput(previous, zone) === value) return previous;

  try {
    return zonedInstant(value, zone);
  } catch (cause) {
    throw new InvalidField(
      name,
      notificationErrorMessage(cause, "Enter a valid date and time."),
    );
  }
}

function submission(
  editor: PreparationEditor,
  form: FormData,
  timeZone: string,
): PreparationAction {
  switch (editor.kind) {
    case "task":
    case "requirement": {
      const deadline = textValue(form, "deadline");
      const common = {
        notes: textValue(form, "notes") || null,
        dueAt: deadline
          ? dateValue(deadline, "deadline", timeZone, editor.item?.dueAt)
          : null,
        isRequired: form.has("required"),
        isCustomerVisible: form.has("isCustomerVisible"),
      };

      if (editor.kind === "task") {
        const task = titleValue(form, "a task");

        return editor.item
          ? {
              kind: "edit_task",
              id: editor.item.id,
              expectedUpdatedAt: editor.item.updatedAt,
              task,
              ...common,
            }
          : { kind: "add_task", task, ...common };
      }

      const requirement = titleValue(form, "a requirement");
      const description = textValue(form, "description") || null;

      return editor.item
        ? {
            kind: "edit_requirement",
            id: editor.item.id,
            expectedUpdatedAt: editor.item.updatedAt,
            requirement,
            description,
            ...common,
          }
        : { kind: "add_requirement", requirement, description, ...common };
    }
    case "activity": {
      const { day, item } = editor;
      const activity = titleValue(form, "an activity");
      const scheduled = textValue(form, "scheduledAt");
      const scheduledAt = dateValue(
        `${day.day}T${scheduled}`,
        "scheduledAt",
        timeZone,
        item?.scheduledAt,
      );
      const fields = {
        activity,
        scheduledAt,
        description: textValue(form, "description") || null,
        eventDayId: day.id,
        isCustomerVisible: form.has("isCustomerVisible"),
      };

      return item
        ? {
            kind: "edit_activity",
            id: item.id,
            expectedUpdatedAt: item.updatedAt,
            ...fields,
          }
        : { kind: "add_activity", ...fields };
    }
  }
}

export function PreparationDialog({
  editor,
  timeZone,
  saving,
  onSave,
  onClose,
  onReload,
}: {
  editor: PreparationEditor;
  timeZone: string;
  saving: boolean;
  onSave: (action: PreparationAction) => Promise<void>;
  onClose: () => void;
  onReload: () => void;
}) {
  const focus = useRef<HTMLInputElement>(null);
  const deadlineTrigger = useRef<HTMLButtonElement>(null);
  const initialDeadline =
    editor.kind === "activity"
      ? ""
      : localInput(editor.item?.dueAt ?? null, timeZone);
  const [deadlineDate, setDeadlineDate] = useState(
    initialDeadline.slice(0, 10),
  );
  const [deadlineTime, setDeadlineTime] = useState(initialDeadline.slice(11));
  const [fieldError, setFieldError] = useState<InvalidField>();
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const labels = titles[editor.kind];

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (saving) return;

    const form = event.currentTarget;
    setError("");
    setFieldError(undefined);
    setStale(false);

    try {
      await onSave(submission(editor, new FormData(form), timeZone));
    } catch (cause) {
      if (cause instanceof InvalidField) {
        setFieldError(cause);
        const input = form.elements.namedItem(cause.field);

        if (cause.field === "deadline") deadlineTrigger.current?.focus();
        else if (input instanceof HTMLElement) input.focus();
      } else {
        setStale(cause instanceof ApiError && cause.status === 409);
        setError(notificationErrorMessage(cause, "Unable to save. Try again."));
      }
    }
  }

  function field(
    label: string,
    input: ComponentProps<typeof Input> & { name: string },
  ) {
    return (
      <FormField
        label={label}
        error={
          fieldError?.field === input.name ? (
            <span role="alert">{fieldError.message}</span>
          ) : undefined
        }
      >
        {(props) => <Input {...props} {...input} />}
      </FormField>
    );
  }

  function longText(
    label: string,
    name: string,
    value: string | null | undefined,
    maxLength: number,
  ) {
    return (
      <FormField label={label}>
        {(props) => (
          <Textarea
            {...props}
            name={name}
            defaultValue={value ?? ""}
            maxLength={maxLength}
            rows={3}
          />
        )}
      </FormField>
    );
  }

  let intro = `Times use ${timeZone}.`;
  let fields: ReactNode;

  switch (editor.kind) {
    case "task":
    case "requirement": {
      const item = editor.item;
      const task = editor.kind === "task";
      const name =
        editor.kind === "task" ? editor.item?.task : editor.item?.requirement;

      fields = (
        <>
          {field(task ? "Task" : "Requirement", {
            name: "title",
            ref: focus,
            defaultValue: name,
            maxLength: PREPARATION_LIMITS.title,
            required: true,
          })}
          {editor.kind === "requirement" &&
            longText(
              "Description",
              "description",
              editor.item?.description,
              PREPARATION_LIMITS.description,
            )}
          <div className="preparation-deadline">
            <Input
              name="deadline"
              type="hidden"
              value={
                deadlineDate || deadlineTime
                  ? `${deadlineDate}T${deadlineTime}`
                  : ""
              }
            />
            <DatePicker
              label={task ? "Due date" : "Deadline date"}
              date={deadlineDate}
              today={calendarDateInTimeZone(new Date(), timeZone)}
              presentation="disclosure"
              clearable
              triggerRef={deadlineTrigger}
              error={
                fieldError?.field === "deadline"
                  ? fieldError.message
                  : undefined
              }
              onChange={(date) => {
                setDeadlineDate(date);

                if (!date) setDeadlineTime("");

                setFieldError(undefined);
              }}
            />
            <TimePicker
              label={task ? "Due time" : "Deadline time"}
              name="deadlineTime"
              time={deadlineTime}
              choices={["09:00", "12:00", "17:00"]}
              onChange={(time) => {
                setDeadlineTime(time);
                setFieldError(undefined);
              }}
            />
          </div>
          <label className="preparation-required">
            <Input
              type="checkbox"
              variant="plain"
              name="required"
              defaultChecked={item?.isRequired}
            />
            Required
          </label>
          {longText("Notes", "notes", item?.notes, PREPARATION_LIMITS.notes)}
          {editor.kind === "requirement" && editor.item?.receivedAt && (
            <p className="preparation-receipt-detail">
              Received{" "}
              <time dateTime={editor.item.receivedAt}>
                {formatEnPhDateTime(new Date(editor.item.receivedAt), timeZone)}
              </time>
            </p>
          )}
        </>
      );
      break;
    }
    case "activity": {
      const date = formatEnPhDate(
        new Date(`${editor.day.day}T00:00:00Z`),
        "UTC",
      );
      intro = `${date} · ${timeZone}`;
      fields = (
        <>
          {field("Activity", {
            name: "title",
            ref: focus,
            defaultValue: editor.item?.activity,
            maxLength: PREPARATION_LIMITS.title,
            required: true,
          })}
          <TimePicker
            label="Scheduled time"
            name="scheduledAt"
            defaultTime={localInput(
              editor.item?.scheduledAt ?? editor.day.startsAt,
              timeZone,
            ).slice(11)}
            choices={["09:00", "12:00", "15:00", "18:00"]}
            required
            error={
              fieldError?.field === "scheduledAt"
                ? fieldError.message
                : undefined
            }
            onChange={() => setFieldError(undefined)}
          />
          {longText(
            "Description",
            "description",
            editor.item?.description,
            PREPARATION_LIMITS.description,
          )}
        </>
      );
      break;
    }
  }

  return (
    <Dialog
      title={editor.item ? labels.edit : labels.add}
      intro={intro}
      onClose={onClose}
      initialFocus={focus}
      className="preparation-dialog"
    >
      <form
        autoComplete="off"
        onSubmit={submit}
        onInput={() => {
          if (fieldError) setFieldError(undefined);
        }}
      >
        <fieldset className="preparation-fields" disabled={saving}>
          {fields}
          <label className="preparation-required">
            <Input
              type="checkbox"
              variant="plain"
              name="isCustomerVisible"
              defaultChecked={editor.item?.isCustomerVisible ?? false}
            />
            Show to customer
          </label>
        </fieldset>
        {error && (
          <div className="preparation-feedback">
            <p role="alert">{error}</p>
            {stale && (
              <Button variant="secondary" onClick={onReload}>
                Reload preparation
              </Button>
            )}
          </div>
        )}
        <div className="form-actions">
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" pending={saving}>
            {saving ? "Saving…" : labels.save}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
