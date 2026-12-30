import { useEffect, useId, useRef, useState } from "react";
import {
  Badge,
  CatalogThumbnail,
  Button,
  FormField,
  Input,
  Icon,
  Textarea,
  NativeDialog,
  useNotifications,
  notificationErrorMessage,
} from "@event-management/ui";
import {
  MAX_SHOWCASE_DESCRIPTION_LENGTH,
  MAX_SHOWCASE_TITLE_LENGTH,
} from "@event-management/contracts/limits/showcase";
import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { organizerListingPrice } from "../../lib/utils/catalog/organizer-catalog";
import type { ShowcaseRecord } from "@event-management/contracts/showcase";
import {
  createShowcase,
  updateShowcase,
} from "../../lib/data/showcases/showcases";
import { lockCatalogScroll } from "./catalog-scroll-lock";
import { CatalogStudioEditor } from "./CatalogStudioEditor";
import {
  ShowcaseMediaFields,
  type ShowcaseDraft,
  type ShowcaseErrors,
  type Uploading,
} from "./ShowcaseMediaFields";
import { ShowcasePreview } from "./ShowcasePreview";
import "../../styles/showcases/editor.css";

function draftFrom(
  initial: ShowcaseRecord | null,
  listings: OrganizerCatalogItem[],
): ShowcaseDraft {
  return {
    listingLinks:
      initial?.listingLinks?.filter((link) =>
        listings.some(
          (item) => item.id === link.id && item.collection === link.collection,
        ),
      ) ?? [],
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    cover: initial
      ? {
          id: initial.coverMediaId,
          kind: "image",
          mimeType: initial.coverMimeType,
          url: initial.coverUrl,
        }
      : null,
    gallery: initial?.media ?? [],
  };
}

export function ShowcaseEditor({
  initial,
  listings = [],
  organizerSlug,
  blockedReason,
  onClose,
  onSaved,
}: {
  initial: ShowcaseRecord | null;
  listings?: OrganizerCatalogItem[];
  organizerSlug?: string;
  blockedReason?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify } = useNotifications();
  const errorId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const fieldsRef = useRef<HTMLFieldSetElement>(null);

  const published = listings.filter(
    (item) =>
      item.publishedAt && !item.archivedAt && item.collection !== "showcases",
  );

  const [draft, setDraft] = useState(() => draftFrom(initial, published));

  const [query, setQuery] = useState("");

  const [uploading, setUploading] = useState<Uploading>(null);
  const [saving, setSaving] = useState(false);
  const busy = saving || !!uploading;
  const [failure, setFailure] = useState("");
  const [errors, setErrors] = useState<ShowcaseErrors>({});
  const studio = organizerSlug !== undefined;

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    const trigger = document.activeElement;
    const unlockScroll = lockCatalogScroll();
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("#sc-title")?.focus();

    return () => {
      dialog.close();
      unlockScroll();

      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, []);

  function clearError(field: keyof ShowcaseErrors) {
    setErrors((current) => ({ ...current, [field]: "" }));
  }

  function validate({ title, description, cover }: ShowcaseDraft) {
    const e: ShowcaseErrors = {};

    if (!title.trim()) e.title = "Title is required.";
    else if (title.trim().length > MAX_SHOWCASE_TITLE_LENGTH)
      e.title = `Title must be ${MAX_SHOWCASE_TITLE_LENGTH} characters or fewer.`;

    if (!description.trim()) e.description = "Description is required.";
    else if (description.trim().length > MAX_SHOWCASE_DESCRIPTION_LENGTH)
      e.description = `Description must be ${MAX_SHOWCASE_DESCRIPTION_LENGTH} characters or fewer.`;

    if (!cover) e.cover = "A cover image is required.";

    setErrors(e);

    if (Object.keys(e).length)
      fieldsRef.current
        ?.querySelector<HTMLElement>(
          e.title
            ? "#sc-title"
            : e.description
              ? "#sc-desc"
              : ".showcase-editor-upload-btn",
        )
        ?.focus();

    return Object.keys(e).length ? false : undefined;
  }

  async function save({
    title,
    description,
    cover,
    gallery,
    listingLinks,
  }: ShowcaseDraft) {
    if (!cover) throw new Error("A cover image is required.");

    setFailure("");

    const payload = {
      title: title.trim(),
      description: description.trim(),
      coverMediaId: cover.id,
      ...(studio && { listingLinks }),
      mediaIds: gallery.map((m) => m.id),
    };

    if (initial) {
      await updateShowcase(
        initial.id,
        { ...payload, expectedUpdatedAt: initial.updatedAt },
        organizerSlug,
      );
    } else {
      await createShowcase(payload, organizerSlug);
    }

    notify(initial ? "Showcase updated." : "Showcase created as draft.");
  }

  async function saveAdmin() {
    if (busy || blockedReason || validate(draft) === false) return;

    setSaving(true);

    try {
      await save(draft);
      onSaved();
    } catch (err) {
      setFailure(notificationErrorMessage(err, "Save failed. Try again."));
    } finally {
      setSaving(false);
    }
  }

  function renderFields(
    draft: ShowcaseDraft,
    change: (next: ShowcaseDraft) => void,
  ) {
    const matches = published.filter((item) =>
      (item.collection + " " + item.name)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );

    const details = (
      <>
        <FormField
          className="full"
          label={
            <>
              Title <span aria-hidden="true">*</span>
            </>
          }
          htmlFor="sc-title"
          description={
            !studio &&
            !errors.title &&
            `Up to ${MAX_SHOWCASE_TITLE_LENGTH} characters.`
          }
          error={errors.title && <span role="alert">{errors.title}</span>}
        >
          {(control) => (
            <Input
              {...control}
              data-editor-name
              name="title"
              autoComplete="off"
              value={draft.title}
              maxLength={MAX_SHOWCASE_TITLE_LENGTH}
              required
              onChange={(e) => {
                change({ ...draft, title: e.target.value });
                clearError("title");
              }}
            />
          )}
        </FormField>
        <FormField
          className="full"
          label={
            <>
              Description <span aria-hidden="true">*</span>
            </>
          }
          htmlFor="sc-desc"
          description={
            !studio &&
            !errors.description &&
            `Up to ${MAX_SHOWCASE_DESCRIPTION_LENGTH} characters.`
          }
          error={
            errors.description && <span role="alert">{errors.description}</span>
          }
        >
          {(control) => (
            <Textarea
              {...control}
              name="description"
              autoComplete="off"
              value={draft.description}
              maxLength={MAX_SHOWCASE_DESCRIPTION_LENGTH}
              rows={studio ? 4 : 3}
              required
              onChange={(e) => {
                change({ ...draft, description: e.target.value });
                clearError("description");
              }}
            />
          )}
        </FormField>
      </>
    );

    const media = (
      <ShowcaseMediaFields
        draft={draft}
        change={change}
        organizerSlug={organizerSlug}
        errors={errors}
        setErrors={setErrors}
        uploading={uploading}
        setUploading={setUploading}
        setFailure={setFailure}
      />
    );

    return (
      <fieldset
        ref={fieldsRef}
        className="showcase-editor-fields"
        disabled={busy || !!blockedReason}
      >
        {studio ? (
          <>
            <section className="pes-section">
              <h3>Showcase details</h3>
              <div className="form-grid">{details}</div>
            </section>
            <section className="pes-section">
              <h3>Photos and videos</h3>
              {media}
            </section>
            <section className="pes-section">
              <h3>Tag this showcase</h3>
              <p>
                Choose published listings customers can open from this setup.
                Prices follow your catalog.
              </p>
              {published.length ? (
                <>
                  <Input
                    type="search"
                    aria-label="Find listings to tag"
                    placeholder="Search packages, services or venues"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <div className="showcase-tag-list">
                    {!matches.length && (
                      <p>No published listings match this search.</p>
                    )}
                    {matches.map(({ collection, id, ...item }) => {
                      if (collection === "showcases") return null;

                      const links = draft.listingLinks ?? [];

                      const selected = links.find(
                        (link) =>
                          link.id === id && link.collection === collection,
                      );

                      return (
                        <label key={collection + id}>
                          <CatalogThumbnail
                            src={
                              item.imageUrl && catalogMediaSrc(item.imageUrl)
                            }
                          />
                          <span>
                            {item.name}
                            <small>
                              {collection.slice(0, -1)} ·{" "}
                              {organizerListingPrice({ ...item, collection }) ??
                                "Price on request"}
                            </small>
                          </span>
                          <Input
                            variant="plain"
                            type="checkbox"
                            checked={!!selected}
                            onChange={() =>
                              change({
                                ...draft,
                                listingLinks: selected
                                  ? links.filter((link) => link !== selected)
                                  : [...links, { collection, id }],
                              })
                            }
                          />
                        </label>
                      );
                    })}
                  </div>
                  <small role="status">
                    {draft.listingLinks?.length ?? 0} tagged
                  </small>
                </>
              ) : (
                <p>Publish a package, service or venue to tag it here.</p>
              )}
              {failure && (
                <p className="showcase-editor-error" role="alert">
                  {failure}
                </p>
              )}
            </section>
          </>
        ) : (
          <>
            {details}
            {media}
          </>
        )}
      </fieldset>
    );
  }

  if (studio) {
    return (
      <CatalogStudioEditor
        entity="showcase"
        initial={draft}
        isNew={!initial}
        saveLabel={initial ? "Save changes" : "Save draft"}
        badge={
          <Badge tone={initial?.publishedAt ? "success" : "neutral"}>
            {initial?.publishedAt ? "Published" : "Draft"}
          </Badge>
        }
        onClose={onClose}
        onSave={save}
        onSaved={onSaved}
        validate={validate}
        uploading={!!uploading}
        blockedReason={blockedReason}
        onDiscard={() => {
          setQuery("");
          setErrors({});
          setFailure("");
        }}
        renderFields={renderFields}
        renderPreview={(draft) => (
          <ShowcasePreview
            draft={draft}
            listings={published.filter((item) =>
              draft.listingLinks?.some(
                (link) =>
                  link.collection === item.collection && link.id === item.id,
              ),
            )}
          />
        )}
      />
    );
  }

  return (
    <NativeDialog
      ref={dialogRef}
      className="showcase-editor-dialog"
      onClose={onClose}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      aria-label={initial ? "Edit showcase" : "Create showcase"}
    >
      <div className="showcase-editor-inner">
        <div className="showcase-editor-header">
          <h2>{initial ? "Edit showcase" : "Create showcase"}</h2>
          <Button
            variant="plain"
            size="icon"
            aria-label="Close"
            disabled={busy}
            onClick={() => dialogRef.current?.close()}
          >
            <Icon name="close" />
          </Button>
        </div>

        <div className="showcase-editor-body">
          {renderFields(draft, setDraft)}
        </div>
        {(blockedReason || failure) && (
          <p id={errorId} className="showcase-editor-error" role="alert">
            {blockedReason || failure}
          </p>
        )}
        <div className="showcase-editor-footer">
          <Button
            variant="secondary"
            onClick={() => dialogRef.current?.close()}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            onClick={() => void saveAdmin()}
            pending={saving}
            disabled={busy || !!blockedReason}
            aria-describedby={blockedReason || failure ? errorId : undefined}
          >
            {saving ? "Saving…" : initial ? "Save changes" : "Save draft"}
          </Button>
        </div>
      </div>
    </NativeDialog>
  );
}
