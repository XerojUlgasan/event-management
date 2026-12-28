import { useId, useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  Panel,
  Select,
  Textarea,
  Toast,
} from "@event-management/ui";
import {
  organizerDetailsLimits as limits,
  organizerDetailsSaveSchema,
  organizerSocialPlatforms,
  type OrganizerDetails,
  type OrganizerDetailsResponse,
  type OrganizerSocialPlatform,
} from "@event-management/contracts/organizer-details";
import {
  loadOrganizerDetails,
  saveOrganizerDetails,
} from "../../../../lib/data/organizers/organizer-details";
import { ApiError } from "../../../../lib/http/request";
import "../../../../styles/workspaces/organizer/details.css";
import { useWriteAccess } from "../subscription/write-access";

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

type SocialLink = OrganizerDetails["socialLinks"][number];

const socialPlatforms = Object.keys(
  organizerSocialPlatforms,
) as OrganizerSocialPlatform[];

type TextKey = {
  [Key in keyof OrganizerDetails]: OrganizerDetails[Key] extends string
    ? Key
    : never;
}[keyof OrganizerDetails];

type TextField = {
  key: TextKey;
  label: string;
  description?: string;
  multiline?: boolean;
  required?: boolean;
  type?: "url";
  autoComplete?: string;
};

const businessFields: TextField[] = [
  {
    key: "name",
    label: "Public business name",
    autoComplete: "organization",
    required: true,
  },
  {
    key: "introduction",
    label: "Short introduction",
    description: "Introduce your business and the events you work on.",
    multiline: true,
    required: true,
  },
];

const inquiryFields: TextField[] = [
  {
    key: "inquiryHours",
    label: "Inquiry hours",
    description: "For example, Monday–Friday, 9 AM–5 PM PHT.",
    multiline: true,
  },
  {
    key: "replyTime",
    label: "Typical reply time",
    description:
      "Use a timeframe you can usually meet, such as within two business days.",
  },
];

const serviceFields: TextField[] = [
  {
    key: "serviceArea",
    label: "Service area",
    description: "List the cities or regions you usually serve.",
    multiline: true,
    required: true,
  },
  {
    key: "outOfTownGuidance",
    label: "Out-of-town guidance",
    description:
      "Tell customers what to ask about for events outside your usual area.",
    multiline: true,
  },
];

const officeFields: TextField[] = [
  { key: "officeAddress", label: "Public office address", multiline: true },
  { key: "mapUrl", label: "Public map link", type: "url" },
  {
    key: "appointmentInstructions",
    label: "Public appointment instructions",
    multiline: true,
  },
];

export function OrganizerDetailsPage({
  slug,
  onSaved,
}: {
  slug: string;
  onSaved: (name: string) => void;
}) {
  const lineId = useId();
  const [saved, setSaved] = useState<OrganizerDetailsResponse>();
  const [draft, setDraft] = useState<OrganizerDetails>();
  const [serviceCoverageOpen, setServiceCoverageOpen] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<"saved" | "conflict" | "error" | null>(
    null,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const addSocialLink = useRef<HTMLButtonElement>(null);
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
        setServiceCoverageOpen(!result.details.serviceArea.trim());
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
    setDraft((current) => current && { ...current, [key]: value });
    setStatus((current) => (current === "saved" ? null : current));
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

  function renderField(
    {
      key,
      label,
      description,
      multiline,
      required,
      type,
      autoComplete,
    }: TextField,
    stacked = false,
  ) {
    const Control = multiline ? Textarea : Input;

    return (
      <FormField
        key={key}
        className={stacked ? undefined : "organizer-details-row"}
        label={label}
        description={description}
        error={errors[key]}
      >
        {(field) => (
          <Control
            {...field}
            name={key}
            type={type}
            rows={multiline ? 2 : undefined}
            autoComplete={autoComplete ?? "off"}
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
      <div className="organizer-details-row organizer-details-contact">
        <FormField
          className="organizer-details-contact-method"
          label={label}
          error={errors[key] ?? errors[`${key}.type`]}
          description={
            primary
              ? "Choose a business contact you check regularly."
              : undefined
          }
        >
          {(field) => (
            <Select
              {...field}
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
          )}
        </FormField>
        {type && (
          <FormField
            className="organizer-details-contact-value"
            label={`${label} ${contactLabels[type].toLowerCase()}`}
            error={errors[valuePath]}
          >
            {(field) => (
              <Input
                {...field}
                {...contactInputs[type]}
                name={valuePath}
                spellCheck={false}
                required={primary}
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

  const socialLinks = draft.socialLinks;

  const usedPlatforms = new Set(socialLinks.map(({ platform }) => platform));

  function editSocialLink(index: number, link: SocialLink) {
    edit(
      "socialLinks",
      socialLinks.map((item, itemIndex) => (itemIndex === index ? link : item)),
    );
  }

  function renderSocialField(
    link: SocialLink,
    index: number,
    key: "label" | "url",
    label: string,
  ) {
    const path = `socialLinks.${index}.${key}`;

    return (
      <FormField
        className={`organizer-details-social-${key}`}
        label={label}
        error={errors[path]}
      >
        {(field) => (
          <Input
            {...field}
            name={path}
            type={key === "url" ? "url" : "text"}
            autoComplete="off"
            maxLength={key === "url" ? limits.url : limits.text}
            required
            value={link[key]}
            onChange={(event) =>
              editSocialLink(index, { ...link, [key]: event.target.value })
            }
          />
        )}
      </FormField>
    );
  }

  const addLink = (
    <Button
      ref={addSocialLink}
      variant="link"
      disabled={socialLinks.length >= limits.socialLinks}
      onClick={() => {
        const name = `socialLinks.${socialLinks.length}.platform`;

        const platform = socialPlatforms.find(
          (item) => !usedPlatforms.has(item),
        );

        const link = platform
          ? { platform, label: organizerSocialPlatforms[platform], url: "" }
          : { label: "", url: "" };

        edit("socialLinks", [...socialLinks, link]);
        requestAnimationFrame(() => {
          const field = form.current?.elements.namedItem(name);

          if (field instanceof HTMLElement) field.focus();
        });
      }}
    >
      Add social link
    </Button>
  );

  return (
    <form
      ref={form}
      className="organizer-details"
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      <fieldset
        className="organizer-details-fields"
        disabled={saving}
        aria-label="Public organizer details"
        aria-busy={saving}
      >
        <section className="organizer-details-section">
          <h2>Business profile</h2>
          {businessFields.map((field) => renderField(field))}
        </section>
        <section>
          <div className="organizer-details-section">
            <h2>Contact and availability</h2>
            {renderContact("primaryContact", draft.primaryContact)}
          </div>
          <details className="organizer-details-more-contact">
            <summary>
              <span>More contact options</span>
              <span
                className="organizer-details-summary-note"
                title={draft.inquiryHours}
              >
                {draft.inquiryHours}
              </span>
              <Icon name="chevron" size={16} />
            </summary>
            <div className="organizer-details-section">
              {renderContact("backupContact", draft.backupContact)}
              <div
                className="organizer-details-row"
                role="group"
                aria-label="Availability"
              >
                <span aria-hidden="true">Availability</span>
                <div className="organizer-details-availability">
                  {inquiryFields.map((field) => renderField(field, true))}
                </div>
              </div>
            </div>
          </details>
        </section>
        <details
          open={serviceCoverageOpen}
          onToggle={(event) => setServiceCoverageOpen(event.currentTarget.open)}
        >
          <summary>
            <span>Service coverage</span>
            <span
              className="organizer-details-summary-note"
              title={saved.details.serviceArea}
            >
              {saved.details.serviceArea}
            </span>
            <Icon name="chevron" size={16} />
          </summary>
          <div className="organizer-details-section">
            {serviceFields.map((field) => renderField(field))}
          </div>
        </details>
        <section className="organizer-details-links">
          <div className="organizer-details-links-heading">
            <h2>Social and website links</h2>
            {socialLinks.length === 0 && addLink}
          </div>
          {socialLinks.map((link, index) => (
            <div
              className="organizer-details-social"
              role="group"
              aria-label={`Social link ${index + 1}`}
              key={index}
            >
              <FormField
                className="organizer-details-social-platform"
                label="Platform"
                error={errors[`socialLinks.${index}.platform`]}
              >
                {(field) => (
                  <Select
                    {...field}
                    name={`socialLinks.${index}.platform`}
                    value={link.platform ?? ""}
                    onChange={(event) => {
                      const platform = event.target.value as
                        OrganizerSocialPlatform | "";

                      editSocialLink(
                        index,
                        platform
                          ? {
                              ...link,
                              platform,
                              label: organizerSocialPlatforms[platform],
                            }
                          : { label: "", url: link.url },
                      );
                    }}
                  >
                    {socialPlatforms.map((platform) => (
                      <option
                        key={platform}
                        value={platform}
                        disabled={
                          platform !== link.platform &&
                          usedPlatforms.has(platform)
                        }
                      >
                        {organizerSocialPlatforms[platform]}
                      </option>
                    ))}
                    <option value="">Website or custom link</option>
                  </Select>
                )}
              </FormField>
              {!link.platform &&
                renderSocialField(link, index, "label", "Link label")}
              {renderSocialField(
                link,
                index,
                "url",
                link.platform ? "Profile URL" : "Link URL",
              )}
              <Button
                className="organizer-details-social-remove"
                variant="link"
                onClick={() => {
                  edit(
                    "socialLinks",
                    socialLinks.filter((_, itemIndex) => itemIndex !== index),
                  );
                  requestAnimationFrame(() => addSocialLink.current?.focus());
                }}
                aria-label={`Remove social link ${index + 1}`}
              >
                Remove
              </Button>
            </div>
          ))}
          {socialLinks.length > 0 && (
            <div className="organizer-details-links-add">{addLink}</div>
          )}
        </section>
        <details>
          <summary>
            <span>Office visits</span>
            <span className="organizer-details-summary-note">
              Address, map, and appointments
            </span>
            <Icon name="chevron" size={16} />
          </summary>
          <div className="organizer-details-section">
            {officeFields.map((field) => renderField(field))}
          </div>
        </details>
      </fieldset>
      <div className="organizer-details-actions">
        <div aria-live="polite">
          {Object.keys(errors).length > 0 && (
            <p>Check the highlighted fields and save again.</p>
          )}
          {status === "saved" && (
            <Toast tone="success" placement="inline">
              Organizer details saved.
            </Toast>
          )}
          {status === "error" && (
            <Toast tone="danger" placement="inline">
              Organizer details couldn’t save. Try again.
            </Toast>
          )}
          {status === "conflict" && (
            <Toast tone="danger" placement="inline">
              Someone saved newer details. Copy any edits you want to keep, then
              reload to review the latest version.
            </Toast>
          )}
        </div>
        {manageBlocked && <p id={lineId}>{manageBlocked}</p>}
        <Button
          type="submit"
          pending={saving}
          disabled={!!manageBlocked}
          aria-describedby={manageBlocked ? lineId : undefined}
        >
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
