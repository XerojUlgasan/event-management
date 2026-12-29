import { useId, useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  Panel,
  PageHeader,
  type IconName,
  Select,
  Textarea,
  Toast,
} from "@event-management/ui";
import {
  organizerDetailsLimits as limits,
  organizerDetailsSaveSchema,
  organizerDetailsSchema,
  type OrganizerDetails,
  type OrganizerDetailsResponse,
} from "@event-management/contracts/organizer-details";
import {
  loadOrganizerDetails,
  saveOrganizerDetails,
} from "../../../../lib/data/organizers/organizer-details";
import { ApiError } from "../../../../lib/http/request";
import "../../../../styles/workspaces/organizer/details.css";
import { useWriteAccess } from "../subscription/write-access";

import { OrganizerDetailsPreview } from "./OrganizerDetailsPreview";
import { OrganizerSocialLinks } from "./OrganizerSocialLinks";

const contactLabels = {
  email: "Email",
  phone: "Phone",
  url: "Direct messaging link",
} as const;

const contactInputs = {
  email: { type: "email", autoComplete: "email", maxLength: limits.email },
  phone: { type: "tel", autoComplete: "tel", maxLength: limits.text },
  url: { type: "url", autoComplete: "off", maxLength: limits.url },
} as const;

type Contact = OrganizerDetails["primaryContact"];

type ContactKey = "primaryContact" | "backupContact";

type TextKey = {
  [Key in keyof OrganizerDetails]: OrganizerDetails[Key] extends string
    ? Key
    : never;
}[keyof OrganizerDetails];

type TextField = {
  key: TextKey;
  label: string;
  icon: IconName;
  placeholder?: string;
  multiline?: boolean;
  required?: boolean;
  type?: "url";
  autoComplete?: string;
};

const essentials: TextField[] = [
  {
    key: "name",
    label: "Public business name",
    icon: "storefront",
    autoComplete: "organization",
    placeholder: "Your business name",
    required: true,
  },
  {
    key: "introduction",
    label: "Short introduction",
    icon: "text",
    multiline: true,
    placeholder: "What do you plan, and for whom?",
    required: true,
  },
  {
    key: "serviceArea",
    label: "Service area",
    icon: "location",
    multiline: true,
    placeholder: "Cities or regions you serve",
    required: true,
  },
];

const inquiryFields: TextField[] = [
  {
    key: "inquiryHours",
    label: "Inquiry hours",
    icon: "clock",
    multiline: true,
    placeholder: "Monday to Friday, 9 AM to 5 PM PHT",
  },
  {
    key: "replyTime",
    label: "Typical reply time",
    icon: "message",
    placeholder: "Within two business days",
  },
];

const visitFields: TextField[] = [
  {
    key: "outOfTownGuidance",
    label: "Out-of-town guidance",
    icon: "globe",
    multiline: true,
    placeholder: "What should customers ask about travel?",
  },
  {
    key: "officeAddress",
    label: "Public office address",
    icon: "location",
    multiline: true,
    placeholder: "Where customers can visit you",
  },
  {
    key: "mapUrl",
    label: "Public map link",
    icon: "link",
    type: "url",
    placeholder: "https://",
  },
  {
    key: "appointmentInstructions",
    label: "Public appointment instructions",
    icon: "calendar",
    multiline: true,
    placeholder: "How to arrange a visit",
  },
];

export function OrganizerDetailsPage({
  slug,
  onSaved,
  showCatalog = false,
}: {
  slug: string;
  showCatalog?: boolean;
  onSaved: (name: string) => void;
}) {
  const lineId = useId();
  const [saved, setSaved] = useState<OrganizerDetailsResponse>();
  const [draft, setDraft] = useState<OrganizerDetails>();
  const [expanded, setExpanded] = useState(false);
  const [discarded, setDiscarded] = useState<OrganizerDetails>();
  const [linkRevision, setLinkRevision] = useState(0);
  const [linksOpen, setLinksOpen] = useState(true);
  const undo = useRef<HTMLButtonElement>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<"saved" | "conflict" | "error" | null>(
    null,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const dirty = Boolean(
    saved && JSON.stringify(saved.details) !== JSON.stringify(draft),
  );

  useEffect(() => {
    let active = true;

    loadOrganizerDetails(slug).then(
      (result) => {
        if (!active) return;

        setSaved(result);
        setDraft(result.details);
      },
      () => {
        if (active) setLoadError(true);
      },
    );

    return () => {
      active = false;
    };
  }, [slug, loadAttempt]);

  useEffect(() => {
    if (!dirty) return;

    const warn = (event: BeforeUnloadEvent) => event.preventDefault();

    window.addEventListener("beforeunload", warn);

    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function edit<Key extends keyof OrganizerDetails>(
    key: Key,
    value: OrganizerDetails[Key],
  ) {
    setDiscarded(undefined);
    setDraft((current) => current && { ...current, [key]: value });
    setStatus((current) => (current === "conflict" ? current : null));
    setErrors((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([path]) => path !== key && !path.startsWith(`${key}.`),
        ),
      ),
    );
  }

  const { manageBlocked } = useWriteAccess();

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (manageBlocked) return;

    if (saving || !draft || !saved) return;

    const result = organizerDetailsSaveSchema.safeParse({
      details: draft,
      expectedVersion: saved.version,
    });

    setStatus(null);

    if (!result.success) {
      const nextErrors: Record<string, string> = {};

      for (const issue of result.error.issues) {
        const path = issue.path.slice(1).join(".");
        nextErrors[path] ??= issue.message;
      }

      setExpanded(false);

      if (
        nextErrors.socialLinks ||
        Object.keys(nextErrors).some((key) => key.startsWith("socialLinks."))
      )
        setLinksOpen(true);

      setErrors(nextErrors);
      requestAnimationFrame(() => {
        const invalid = form.current?.querySelectorAll<HTMLElement>(
          "[aria-invalid='true']",
        );
        invalid?.forEach((field) =>
          field.closest("details")?.setAttribute("open", ""),
        );
        invalid?.[0]?.focus();
      });

      return;
    }

    setSaving(true);
    setErrors({});

    try {
      const next = await saveOrganizerDetails(slug, result.data);
      setSaved(next);
      setDraft(next.details);
      setDiscarded(undefined);
      setLinkRevision((revision) => revision + 1);
      setStatus("saved");
      onSaved(next.details.name);
    } catch (error) {
      setStatus(
        error instanceof ApiError && error.status === 409
          ? "conflict"
          : "error",
      );
    } finally {
      setSaving(false);
    }
  }

  if (!draft || !saved) {
    return loadError ? (
      <Panel className="organizer-details">
        <p role="alert">
          Organizer details couldn’t load. Check your connection and try again.
        </p>
        <Button
          onClick={() => {
            setLoadError(false);
            setLoadAttempt((attempt) => attempt + 1);
          }}
        >
          Try again
        </Button>
      </Panel>
    ) : (
      <p role="status">Loading organizer details…</p>
    );
  }

  function renderField({
    key,
    label,
    icon,
    placeholder,
    multiline,
    required,
    type,
    autoComplete,
  }: TextField) {
    const Control = multiline ? Textarea : Input;

    return (
      <FormField
        key={key}
        className="details-field"
        label={
          <>
            <Icon name={icon} />
            {label}
          </>
        }
        error={errors[key]}
      >
        {(field) => (
          <Control
            {...field}
            variant="plain"
            name={key}
            type={type}
            rows={multiline ? (key === "introduction" ? 3 : 1) : undefined}
            autoComplete={autoComplete ?? "off"}
            placeholder={placeholder}
            maxLength={
              key === "name"
                ? limits.name
                : type === "url"
                  ? limits.url
                  : multiline
                    ? limits.prose
                    : limits.text
            }
            required={required}
            value={draft?.[key]}
            onChange={(event) => edit(key, event.target.value)}
          />
        )}
      </FormField>
    );
  }

  function renderContact(key: ContactKey, contact: Contact) {
    const primary = key === "primaryContact";
    const label = primary ? "Preferred contact" : "Backup contact";
    const type = contact?.type ?? (primary ? "email" : "");
    const valuePath = `${key}.value`;

    return (
      <div className="details-field details-contact" data-method={type}>
        <FormField
          className="details-method"
          label={
            <>
              <Icon
                name={
                  type === "phone"
                    ? "phone"
                    : type === "url"
                      ? "message"
                      : "mail"
                }
              />
              {label}
            </>
          }
          error={errors[key] ?? errors[`${key}.type`]}
        >
          {(field) => (
            <span className="details-select">
              <Select
                {...field}
                variant="plain"
                autoComplete="off"
                name={key}
                value={type}
                onChange={(event) => {
                  const nextType = event.target.value as
                    NonNullable<Contact>["type"] | "";
                  edit(key, nextType ? { type: nextType, value: "" } : null);
                }}
              >
                {!primary && <option value="">No backup contact</option>}
                {Object.entries(contactLabels).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </Select>
              <Icon name="chevron" size={13} />
            </span>
          )}
        </FormField>
        {type && (
          <FormField
            className="details-contact-value"
            label={`${label} ${contactLabels[type].toLowerCase()}`}
            error={errors[valuePath]}
          >
            {(field) => (
              <Input
                {...field}
                {...contactInputs[type]}
                variant="plain"
                name={valuePath}
                spellCheck={false}
                required={primary}
                placeholder={
                  type === "phone"
                    ? "Phone number"
                    : type === "url"
                      ? "https://"
                      : "Email address"
                }
                value={contact?.value ?? ""}
                onChange={(event) =>
                  edit(key, { type, value: event.target.value })
                }
              />
            )}
          </FormField>
        )}
      </div>
    );
  }

  function replaceDraft(value: OrganizerDetails, previous?: OrganizerDetails) {
    setDraft(value);
    setDiscarded(previous);
    setErrors({});
    setStatus(null);
    setLinkRevision((revision) => revision + 1);
    setExpanded(false);
    requestAnimationFrame(() => {
      if (previous) undo.current?.focus();
      else
        form.current?.querySelector<HTMLInputElement>('[name="name"]')?.focus();
    });
  }

  const complete =
    essentials.filter(
      ({ key }) =>
        draft[key].trim() &&
        (key !== "name" || draft.name.trim().length <= limits.name),
    ).length +
    Number(
      !!draft.primaryContact &&
        organizerDetailsSchema.shape.primaryContact.safeParse(
          draft.primaryContact,
        ).success,
    );

  const toggle = () => setExpanded(!expanded);

  const hours = [draft.inquiryHours, draft.replyTime]
    .filter(Boolean)
    .join(" · ");
  const visits =
    draft.officeAddress ||
    draft.outOfTownGuidance ||
    draft.appointmentInstructions ||
    draft.mapUrl;

  return (
    <form
      ref={form}
      className="organizer-details"
      data-expanded={expanded}
      noValidate
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) setExpanded(false);
      }}
      onSubmit={(event) => void submit(event)}
    >
      <PageHeader
        title="Organizer Details"
        description="Manage what customers see on your storefront."
        actions={
          <div className="details-actions">
            <Button
              className="details-mobile-toggle"
              variant="secondary"
              onClick={toggle}
              aria-expanded={expanded}
              icon={expanded ? "edit" : "eye"}
            >
              {expanded ? "Edit" : "Preview"}
            </Button>
            <Button
              type="submit"
              pending={saving}
              disabled={!!manageBlocked}
              aria-describedby={manageBlocked ? lineId : undefined}
            >
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        }
      />
      {manageBlocked && <p id={lineId}>{manageBlocked}</p>}
      <div className="details-notice" aria-live="polite">
        {status === "conflict" ? (
          <Toast tone="danger" placement="inline">
            Someone saved newer details. Copy any edits you want to keep, then
            reload to review the latest version.
          </Toast>
        ) : status === "error" ? (
          <Toast tone="danger" placement="inline">
            Organizer details couldn’t save. Try again.
          </Toast>
        ) : status === "saved" ? (
          <Toast tone="success" placement="inline">
            Organizer details saved.
          </Toast>
        ) : Object.keys(errors).length > 0 ? (
          <p>Check the highlighted fields and save again.</p>
        ) : dirty ? (
          <span>Unsaved changes</span>
        ) : (
          discarded && <span>Changes discarded</span>
        )}
        {dirty && (
          <Button
            variant="link"
            disabled={saving}
            onClick={() => replaceDraft(saved.details, draft)}
          >
            Discard changes
          </Button>
        )}
        {discarded && (
          <Button
            variant="link"
            ref={undo}
            disabled={saving}
            icon="undo"
            onClick={() => replaceDraft(discarded)}
          >
            Undo
          </Button>
        )}
      </div>
      <div className="details-layout">
        <fieldset
          className="organizer-details-fields"
          disabled={saving}
          aria-label="Public organizer details"
          aria-busy={saving}
        >
          <section className="details-essentials">
            <div className="details-between">
              <h2>Profile essentials</h2>
              <span className="details-count" data-complete={complete === 4}>
                {complete === 4 && <Icon name="check" size={14} />} {complete}{" "}
                of 4 required
              </span>
            </div>
            {essentials.map(renderField)}
            {renderContact("primaryContact", draft.primaryContact)}
          </section>
          <details
            className="details-social"
            open={linksOpen}
            onToggle={(event) => setLinksOpen(event.currentTarget.open)}
          >
            <summary>
              <Icon name="link" />
              <span>
                Social links &amp; website
                <small>
                  {draft.socialLinks
                    .map((link) => link.label)
                    .filter(Boolean)
                    .join(" · ") || "Add a website or social profile"}
                </small>
              </span>
              <Icon name="chevron" size={16} />
            </summary>
            <OrganizerSocialLinks
              key={linkRevision}
              links={draft.socialLinks}
              errors={errors}
              onChange={(links) => edit("socialLinks", links)}
            />
          </details>
          <details>
            <summary>
              <Icon name="clock" />
              <span>
                Inquiry hours &amp; backup contact
                <small>
                  {hours || "Add your hours or another way to reach you"}
                </small>
              </span>
              <Icon name="chevron" size={16} />
            </summary>
            <div className="details-extra">
              {inquiryFields.map(renderField)}
              {renderContact("backupContact", draft.backupContact)}
            </div>
          </details>
          <details>
            <summary>
              <Icon name="location" />
              <span>
                Travel &amp; office visits
                <small>
                  {visits || "Add travel guidance or a public address"}
                </small>
              </span>
              <Icon name="chevron" size={16} />
            </summary>
            <div className="details-extra">
              <p>Only share an address you want customers to see.</p>
              {visitFields.map(renderField)}
            </div>
          </details>
        </fieldset>
        <OrganizerDetailsPreview
          details={draft}
          catalogSlug={showCatalog ? slug : undefined}
          expanded={expanded}
          onToggle={toggle}
        />
      </div>
    </form>
  );
}
