import { useRef, useState } from "react";
import {
  organizerDetailsLimits as limits,
  organizerDetailsSchema,
  organizerSocialPlatforms as platforms,
  type OrganizerDetails,
  type OrganizerSocialPlatform,
} from "@event-management/contracts/organizer-details";
import { Button, FormField, Icon, Input, Select } from "@event-management/ui";

type Links = OrganizerDetails["socialLinks"];

type Link = Links[number];

const choices: OrganizerSocialPlatform[] = [
  "instagram",
  "facebook",
  "linkedin",
  "youtube",
];

const linkSchema = organizerDetailsSchema.shape.socialLinks.unwrap().element;

function summary(link: Link) {
  const url = new URL(link.url);
  const path = url.pathname.replace(/^\/|\/$/g, "");

  if (
    (link.platform === "instagram" || link.platform === "facebook") &&
    /^[\w.]+$/.test(path) &&
    !url.search
  )
    return `@${path}`;

  if (link.platform === "youtube" && /^@[^/]+$/.test(path)) return path;

  return (
    url.host.replace(/^www\./, "") +
    (path ? "/" + path : "") +
    url.search +
    url.hash
  );
}

export function OrganizerSocialLinks({
  links,
  onChange,
  errors,
}: {
  links: Links;
  onChange: (links: Links) => void;
  errors: Record<string, string>;
}) {
  const [editing, setEditing] = useState<number[]>([]);
  const [removed, setRemoved] = useState<{ link: Link; index: number }>();
  const [checked, setChecked] = useState<number>();
  const container = useRef<HTMLDivElement>(null);
  const undo = useRef<HTMLButtonElement>(null);

  const used = new Set(links.map((item) => item.platform));

  function focus(
    index: number,
    target: "edit" | "platform" | "url" | "invalid",
  ) {
    requestAnimationFrame(() => {
      const selector =
        target === "invalid"
          ? '[aria-invalid="true"]'
          : `[data-target="${target}"]`;
      container.current
        ?.querySelector<HTMLElement>(
          `[data-row="${index}"]${target === "edit" ? "" : " " + selector}`,
        )
        ?.focus();
    });
  }

  function add() {
    const platform = choices.find((value) => !used.has(value));

    const index = links.length;
    setRemoved(undefined);
    setEditing([...editing, index]);
    onChange([
      ...links,
      { platform, label: platform ? platforms[platform] : "", url: "" },
    ]);
    focus(index, "platform");
  }

  function remove(index: number) {
    setRemoved({ link: links[index], index });
    setChecked(undefined);
    setEditing(
      editing.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)),
    );
    onChange(links.filter((_, i) => i !== index));
    requestAnimationFrame(() => undo.current?.focus());
  }

  function restore() {
    if (!removed) return;

    const { index, link } = removed;
    const next = [...links];
    next.splice(index, 0, link);
    setRemoved(undefined);
    setChecked(undefined);
    setEditing(editing.map((i) => (i >= index ? i + 1 : i)));
    onChange(next);
    focus(index, linkSchema.safeParse(link).success ? "edit" : "platform");
  }

  return (
    <div className="details-social-list" ref={container}>
      {links.map((link, index) => {
        const path = `socialLinks.${index}`;
        const result = linkSchema.safeParse(link);
        const label = link.platform ? platforms[link.platform] : link.label;

        const error = (key: keyof Link) =>
          errors[`${path}.${key}`] ??
          (checked === index && !result.success
            ? result.error.issues.find((issue) => issue.path[0] === key)
                ?.message
            : undefined);

        const update = (next: Link) => {
          if (!editing.includes(index)) setEditing([...editing, index]);

          if (next.platform !== link.platform) setRemoved(undefined);

          setChecked(undefined);
          onChange(links.map((item, i) => (i === index ? next : item)));
        };

        if (result.success && !editing.includes(index) && !error("platform"))
          return (
            <Button
              key={index}
              data-row={index}
              variant="plain"
              className="details-social-row"
              aria-label={`Edit ${label}`}
              onClick={() => {
                setEditing([...editing, index]);
                focus(index, "url");
              }}
            >
              <span className="details-platform" data-platform={link.platform}>
                <Icon name={link.platform ?? "globe"} size={24} />
              </span>
              <span className="details-social-text">
                <strong>{label}</strong>
                <span>{summary(link)}</span>
              </span>
              <span className="details-soft-action">
                <Icon name="edit" size={14} /> Edit
              </span>
            </Button>
          );

        return (
          <div
            key={index}
            data-row={index}
            className="details-social-edit"
            role="group"
            aria-label={`Social link ${index + 1}`}
          >
            <FormField
              label={
                <>
                  <Icon name={link.platform ?? "globe"} />
                  Platform
                </>
              }
              className="details-field"
              error={error("platform")}
            >
              {(field) => (
                <Select
                  {...field}
                  variant="plain"
                  data-target="platform"
                  name={path + ".platform"}
                  value={link.platform ?? ""}
                  onChange={(event) => {
                    const platform = event.target.value as
                      OrganizerSocialPlatform | "";
                    update(
                      platform
                        ? { ...link, platform, label: platforms[platform] }
                        : { label: "", url: link.url },
                    );
                  }}
                >
                  {choices.map((item) => (
                    <option
                      key={item}
                      value={item}
                      disabled={item !== link.platform && used.has(item)}
                    >
                      {platforms[item]}
                    </option>
                  ))}
                  <option value="">Website or custom link</option>
                </Select>
              )}
            </FormField>
            {!link.platform && (
              <FormField
                label={
                  <>
                    <Icon name="text" />
                    Link label
                  </>
                }
                className="details-field"
                error={error("label")}
              >
                {(field) => (
                  <Input
                    {...field}
                    variant="plain"
                    name={path + ".label"}
                    required
                    autoComplete="off"
                    maxLength={limits.text}
                    placeholder="Website"
                    value={link.label}
                    onChange={(event) =>
                      update({ ...link, label: event.target.value })
                    }
                  />
                )}
              </FormField>
            )}
            <FormField
              label={
                <>
                  <Icon name="link" />
                  {link.platform ? "Profile URL" : "Website URL"}
                </>
              }
              className="details-field"
              error={error("url")}
            >
              {(field) => (
                <Input
                  {...field}
                  variant="plain"
                  data-target="url"
                  name={path + ".url"}
                  type="url"
                  required
                  autoComplete="off"
                  maxLength={limits.url}
                  placeholder="https://"
                  value={link.url}
                  onChange={(event) =>
                    update({ ...link, url: event.target.value })
                  }
                />
              )}
            </FormField>
            <div className="details-between">
              <Button
                variant="link"
                icon="trash"
                className="details-remove"
                onClick={() => remove(index)}
              >
                Remove
              </Button>
              <Button
                variant="secondary"
                icon="check"
                size="small"
                onClick={() => {
                  if (!result.success) {
                    setChecked(index);
                    focus(index, "invalid");

                    return;
                  }

                  setChecked(undefined);
                  setEditing(editing.filter((i) => i !== index));
                  focus(index, "edit");
                }}
              >
                Done
              </Button>
            </div>
          </div>
        );
      })}
      {removed && (
        <div className="details-between" role="status">
          <span>{removed.link.label || "Link"} removed</span>
          <Button ref={undo} variant="link" icon="undo" onClick={restore}>
            Undo
          </Button>
        </div>
      )}
      <Button
        className="details-add details-soft-action"
        variant="plain"
        icon="plus"
        onClick={add}
        disabled={links.length >= limits.socialLinks}
      >
        {links.length >= limits.socialLinks
          ? `Limit of ${limits.socialLinks} links reached`
          : "Add link"}
      </Button>
    </div>
  );
}
