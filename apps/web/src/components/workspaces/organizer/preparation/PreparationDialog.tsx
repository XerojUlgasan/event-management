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
  Dialog,
  FormField,
  Input,
  Textarea,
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
  | { kind: "receipt"; item: Requirement }
  | { kind: "activity"; day: Day; item?: Activity }
  | { kind: "finish"; item: Extract<Activity, { status: "completed" }> };

const titles = {
  task: { add: "Add task", edit: "Edit task", save: "Save task" },
  requirement: {
    add: "Add requirement",
    edit: "Edit requirement",
    save: "Save requirement",
  },
  receipt: {
    add: "Mark received",
    edit: "Mark received",
    save: "Mark received",
  },
  activity: {
    add: "Add activity",
    edit: "Edit activity",
    save: "Save activity",
  },
  finish: {
    add: "Edit finish time",
    edit: "Edit finish time",
    save: "Save finish time",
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
  const notes = textValue(form, "notes") || null;

  switch (editor.kind) {
    case "task":
    case "requirement": {
      const deadline = textValue(form, "deadline");
      const common = {
        notes,
        dueAt: deadline
          ? dateValue(deadline, "deadline", timeZone, editor.item?.dueAt)
          : null,
        isRequired: form.has("required"),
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
    case "receipt":
      return {
        kind: "mark_received",
        id: editor.item.id,
        expectedUpdatedAt: editor.item.updatedAt,
        receivedAt: dateValue(
          textValue(form, "receivedAt"),
          "receivedAt",
          timeZone,
        ),
        receivedVia: textValue(form, "channel") || null,
        notes,
      };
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
    case "finish":
      return {
        kind: "edit_finish_time",
        id: editor.item.id,
        expectedUpdatedAt: editor.item.updatedAt,
        finishedAt: dateValue(
          textValue(form, "finishedAt"),
          "finishedAt",
          timeZone,
          editor.item.finishedAt,
        ),
      };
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

        if (input instanceof HTMLElement) input.focus();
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
          {field(task ? "Due date and time" : "Deadline", {
            name: "deadline",
            type: "datetime-local",
            defaultValue: localInput(item?.dueAt ?? null, timeZone),
          })}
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
              {editor.item.receivedVia && ` via ${editor.item.receivedVia}`}
            </p>
          )}
        </>
      );
      break;
    }
    case "receipt":
      intro = `${editor.item.requirement} · ${timeZone}`;
      fields = (
        <>
          {field("Receipt date and time", {
            name: "receivedAt",
            type: "datetime-local",
            ref: focus,
            defaultValue: localInput(new Date().toISOString(), timeZone),
            required: true,
          })}
          {field("Channel", {
            name: "channel",
            maxLength: PREPARATION_LIMITS.channel,
          })}
          {longText(
            "Notes",
            "notes",
            editor.item.notes,
            PREPARATION_LIMITS.notes,
          )}
        </>
      );
      break;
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
          {field("Scheduled time", {
            name: "scheduledAt",
            type: "time",
            required: true,
            defaultValue: localInput(
              editor.item?.scheduledAt ?? editor.day.startsAt,
              timeZone,
            ).slice(11),
          })}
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
    case "finish":
      intro = `${editor.item.activity} · ${timeZone}`;
      fields = field("Finish date and time", {
        name: "finishedAt",
        type: "datetime-local",
        ref: focus,
        defaultValue: localInput(editor.item.finishedAt, timeZone),
        required: true,
      });
      break;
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
