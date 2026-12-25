import { useState } from "react";
import {
  Button,
  CatalogCanvas,
  CatalogSections,
  FormField,
  Input,
  Panel,
  Select,
  Tabs,
  Textarea,
  useNotifications,
} from "@event-management/ui";
import type { CatalogSection } from "@event-management/contracts/catalog";
import {
  getDemoListings,
  storefrontCollections,
  type DemoCollection,
  type DemoListing,
} from "../../../../demo/salikha/catalog";
import type { DemoOrganizer } from "../../../../demo/salikha/organizers";
import {
  removeDemoListing,
  saveDemoListing,
} from "../../../../lib/services/salikha/catalog";
import { CatalogCard } from "../../../catalog/CatalogCard";
import { CatalogCreateDialog } from "../../../catalog/CatalogCreateDialog";
import { CatalogStudioEditor } from "../../../catalog/CatalogStudioEditor";
import { newCatalogSection } from "../../../catalog/catalog-section-utils";

const categories = Object.keys(storefrontCollections) as DemoCollection[];

const nameMaxLength = 120;

type ListingDraft = {
  collection: DemoCollection;
  name: string;
  description: string;
  image: string;
  summary: string;
  sections: CatalogSection[];
};

type Edit = {
  slug?: string;
  initial: ListingDraft;
  stage: "details" | "editor";
};

function validateListing(draft: ListingDraft) {
  if (!draft.name.trim()) return "Enter a listing name.";

  if (!draft.description.trim()) return "Enter a description.";
}

function listingFields(
  draft: ListingDraft,
  onChange: (draft: ListingDraft) => void,
  creating: boolean,
) {
  return (
    <div className="form-grid">
      {creating && (
        <FormField className="full" label="Collection">
          {(field) => (
            <Select
              {...field}
              value={draft.collection}
              onChange={(event) =>
                onChange({
                  ...draft,
                  collection: event.target.value as DemoCollection,
                })
              }
            >
              {categories.map((key) => (
                <option key={key} value={key}>
                  {storefrontCollections[key]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      )}
      <FormField className="full" label="Description *">
        {(field) => (
          <Textarea
            {...field}
            required
            rows={3}
            maxLength={500}
            value={draft.description}
            onChange={(event) =>
              onChange({ ...draft, description: event.target.value })
            }
          />
        )}
      </FormField>
      {(draft.collection === "packages" || draft.collection === "services") && (
        <FormField className="full" label="Sample price (optional)">
          {(field) => (
            <Input
              {...field}
              maxLength={60}
              value={draft.summary}
              onChange={(event) =>
                onChange({ ...draft, summary: event.target.value })
              }
            />
          )}
        </FormField>
      )}
    </div>
  );
}

export function DemoOrganizerCatalog({
  organizer,
}: {
  organizer: DemoOrganizer;
}) {
  const { notify, notifyError } = useNotifications();
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Edit | null>(null);
  const query = search.trim().toLowerCase();

  const items = categories.flatMap((collection) =>
    getDemoListings(organizer, collection).map((listing) => ({
      ...listing,
      collection,
    })),
  );

  const visible = items.filter(
    ({ collection, title, description }) =>
      (category === "all" || collection === category) &&
      `${title} ${description}`.toLowerCase().includes(query),
  );

  function openEditor(collection: DemoCollection, listing?: DemoListing) {
    setEdit({
      slug: listing?.slug,
      initial: {
        collection,
        name: listing?.title ?? "",
        description: listing?.description ?? "",
        image: listing?.image ?? organizer.image,
        summary: listing?.summary ?? "",
        sections: listing?.sections?.length
          ? listing.sections
          : [newCatalogSection()],
      },
      stage: listing ? "editor" : "details",
    });
  }

  function removeListing() {
    if (
      !edit?.slug ||
      !window.confirm(`Remove “${edit.initial.name}” from this demo catalog?`)
    )
      return;

    try {
      removeDemoListing(organizer.id, edit.initial.collection, edit.slug);
      setEdit(null);
      notify("Listing removed.");
    } catch (cause) {
      notifyError(cause, "The listing couldn't be removed in this browser.");
    }
  }

  return (
    <Panel
      as="section"
      title="Your catalog"
      description="Manage the listings shown on this business’s published storefront."
      action={
        <Button
          icon="plus"
          disabled={organizer.suspended}
          onClick={() =>
            openEditor(
              categories.find((item) => item === category) ?? "packages",
            )
          }
        >
          Add listing
        </Button>
      }
    >
      <div className="demo-stack">
        <Tabs
          aria-label="Catalog categories"
          active={category}
          onChange={setCategory}
          items={[
            { value: "all", label: "All" },
            ...categories.map((key) => ({
              value: key,
              label: storefrontCollections[key],
            })),
          ]}
        />
        <Input
          aria-label="Search catalog"
          placeholder="Search listings"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {visible.length ? (
          <div className="pe-cards">
            {visible.map((listing) => (
              <CatalogCard
                key={`${listing.collection}/${listing.slug}`}
                image={listing.image}
                eyebrow={storefrontCollections[listing.collection]}
                title={listing.title}
                description={listing.description}
                metadata={
                  listing.summary
                    ? [{ label: "Sample price", value: listing.summary }]
                    : []
                }
                action={
                  <Button
                    variant="secondary"
                    aria-label={`Edit ${listing.title}`}
                    disabled={organizer.suspended}
                    onClick={() => openEditor(listing.collection, listing)}
                  >
                    Edit listing
                  </Button>
                }
              />
            ))}
          </div>
        ) : (
          <p className="demo-muted">
            {items.length
              ? "No listings match this view."
              : "No listings yet. Add a demo listing to get started."}
          </p>
        )}
      </div>
      {edit?.stage === "details" && (
        <CatalogCreateDialog
          entity="listing"
          nameMaxLength={nameMaxLength}
          initial={edit.initial}
          onClose={() => setEdit(null)}
          onContinue={(initial) => setEdit({ initial, stage: "editor" })}
          validate={validateListing}
          renderDetails={(draft, onChange) =>
            listingFields(draft, onChange, true)
          }
        />
      )}
      {edit?.stage === "editor" && (
        <CatalogStudioEditor<ListingDraft>
          initial={edit.initial}
          entity="listing"
          isNew={!edit.slug}
          saveLabel="Save listing"
          validate={validateListing}
          onClose={() => setEdit(null)}
          onSaved={() => setEdit(null)}
          onSave={async (draft) => {
            saveDemoListing(
              organizer.id,
              draft.collection,
              {
                title: draft.name,
                description: draft.description.trim(),
                image: draft.image,
                summary: draft.summary.trim() || undefined,
                sections: draft.sections,
              },
              edit.slug,
            );
            setCategory(draft.collection);
            setSearch("");
          }}
          renderFields={(draft, setDraft) => (
            <section className="pes-section">
              <h3>Listing details</h3>
              <FormField className="full" label="Listing name">
                {(field) => (
                  <Input
                    {...field}
                    data-editor-name
                    maxLength={nameMaxLength}
                    value={draft.name}
                    onChange={(event) =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                  />
                )}
              </FormField>
              {listingFields(draft, setDraft, !edit.slug)}
              {edit.slug && (
                <Button variant="danger" onClick={removeListing}>
                  Remove listing
                </Button>
              )}
            </section>
          )}
          renderPreview={(draft) => (
            <div className="demo-stack">
              <CatalogCard
                image={draft.image}
                eyebrow={storefrontCollections[draft.collection]}
                title={draft.name}
                description={draft.description}
                metadata={
                  draft.summary
                    ? [{ label: "Sample price", value: draft.summary }]
                    : []
                }
              />
              <CatalogCanvas>
                <div className="catalog-detail-intro">
                  <h2>{draft.name}</h2>
                  <p>{draft.description}</p>
                  {draft.summary && <p>{draft.summary}</p>}
                </div>
                <CatalogSections sections={draft.sections} />
              </CatalogCanvas>
            </div>
          )}
        />
      )}
    </Panel>
  );
}
