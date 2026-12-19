import { useEffect, useRef, useState } from "react";
import {
  ActionLink,
  Badge,
  Button,
  FormField,
  Panel,
  Select,
  Tabs,
  useNotifications,
} from "@event-management/ui";
import {
  catalogCollections,
  type AdminVenue,
  type OrganizerCatalogCollection,
  type OrganizerCatalogItem,
} from "@event-management/contracts/organizer-catalog";
import {
  getAdminVenue,
  listAdminOrganizerCatalog,
} from "../../../../lib/data/catalog/organizer-catalog";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import {
  capacityLabel,
  organizerListingPrice,
} from "../../../../lib/utils/catalog/organizer-catalog";
import { CatalogCard } from "../../../catalog/CatalogCard";
import { VenueEditor } from "./VenueEditor";
import "../../../../styles/workspaces/organizer/catalog.css";

const categories = [
  { value: "all", label: "All" },
  ...Object.entries(catalogCollections).map(([value, label]) => ({
    value,
    label,
  })),
];

type PublicationFilter = "all" | "published" | "draft";

export function OrganizerCatalogWorkspace({
  organizerSlug,
  storefrontPublic = false,
}: {
  organizerSlug: string;
  storefrontPublic?: boolean;
}) {
  return (
    <OrganizerCatalogContent
      key={organizerSlug}
      organizerSlug={organizerSlug}
      storefrontPublic={storefrontPublic}
    />
  );
}

function OrganizerCatalogContent({
  organizerSlug,
  storefrontPublic,
}: {
  organizerSlug: string;
  storefrontPublic: boolean;
}) {
  const { notifyError } = useNotifications();
  const statusControl = useRef<HTMLSelectElement>(null);
  const [category, setCategory] = useState("all");
  const [publication, setPublication] = useState<PublicationFilter>("all");
  const [items, setItems] = useState<OrganizerCatalogItem[] | null>(null);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<AdminVenue | "create" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setError("");
    void listAdminOrganizerCatalog(organizerSlug).then(
      ({ items }) => {
        if (current) setItems(items);
      },
      (cause: unknown) => {
        if (current)
          setError(
            cause instanceof Error
              ? cause.message
              : "Try again to reload your listings.",
          );
      },
    );

    return () => {
      current = false;
    };
  }, [organizerSlug, revision]);

  async function openVenue(id: string) {
    if (editingId) return;

    setEditingId(id);

    try {
      setEdit(await getAdminVenue(organizerSlug, id));
    } catch (cause) {
      notifyError(cause, "Venue could not be loaded.");
    } finally {
      setEditingId(null);
    }
  }

  const showAddVenue = category === "all" || category === "venues";

  const categoryItems =
    category === "all"
      ? items
      : items?.filter(({ collection }) => collection === category);

  const visible = categoryItems?.filter(
    ({ publishedAt }) =>
      publication === "all" ||
      Boolean(publishedAt) === (publication === "published"),
  );

  const categoryLabel =
    category === "all"
      ? "listings"
      : catalogCollections[
          category as OrganizerCatalogCollection
        ].toLowerCase();
  const resultCount = visible?.length ?? 0;

  return (
    <Panel
      as="section"
      aria-label="Catalog listings"
      className="organizer-catalog"
    >
      <div className="organizer-catalog-toolbar">
        <Tabs
          className="organizer-catalog-tabs"
          aria-label="Catalog categories"
          active={category}
          onChange={setCategory}
          items={categories}
        />
        {showAddVenue && (
          <Button
            icon="plus"
            disabled={!items || !!editingId || !!error}
            onClick={() => setEdit("create")}
          >
            Add venue
          </Button>
        )}
      </div>
      <div className="organizer-catalog-filters">
        <FormField label="Publication status">
          {(field) => (
            <Select
              {...field}
              ref={statusControl}
              value={publication}
              onChange={(event) =>
                setPublication(event.target.value as PublicationFilter)
              }
            >
              <option value="all">All statuses</option>
              <option value="published">Published</option>
              <option value="draft">Draft</option>
            </Select>
          )}
        </FormField>
        <p className="organizer-catalog-count" role="status">
          {error
            ? ""
            : !visible
              ? "Loading catalog…"
              : `${resultCount} ${resultCount === 1 ? "listing" : "listings"}`}
        </p>
      </div>
      {!storefrontPublic &&
        visible?.some(({ publishedAt }) => publishedAt) &&
        !error && (
          <p className="organizer-catalog-note">
            Your storefront is private. Customers can see published listings
            once the storefront is public.
          </p>
        )}
      {error ? (
        <div className="organizer-catalog-state">
          <h2>Catalog could not be loaded</h2>
          <p role="alert">{error}</p>
          <Button
            variant="secondary"
            onClick={() => {
              statusControl.current?.focus();
              setRevision((value) => value + 1);
            }}
          >
            Retry
          </Button>
        </div>
      ) : (
        visible &&
        (visible.length ? (
          <div className="pe-cards organizer-catalog-grid">
            {visible.map((item) => {
              const price = organizerListingPrice(item);
              const capacity = capacityLabel(item.maxGuests);
              const published = Boolean(item.publishedAt);
              const opening = editingId === item.id;

              return (
                <CatalogCard
                  variant="organizer-catalog"
                  key={`${item.collection}/${item.id}`}
                  image={
                    item.imageUrl ? catalogMediaSrc(item.imageUrl) : undefined
                  }
                  eyebrow={catalogCollections[item.collection]}
                  title={item.name}
                  description={item.description}
                  metadata={[
                    ...(item.location
                      ? [{ label: "Location", value: item.location }]
                      : []),
                    ...(capacity
                      ? [{ label: "Capacity", value: capacity }]
                      : []),
                    ...(price ? [{ label: "Price", value: price }] : []),
                  ]}
                  action={
                    <div className="organizer-catalog-card-footer">
                      <Badge tone={published ? "success" : "neutral"}>
                        {published ? "Published" : "Draft"}
                      </Badge>
                      {item.collection === "venues" ? (
                        <Button
                          variant="secondary"
                          aria-label={
                            opening
                              ? `Opening ${item.name}`
                              : `Edit ${item.name}`
                          }
                          aria-busy={opening}
                          aria-disabled={opening}
                          disabled={!!editingId && !opening}
                          onClick={() => void openVenue(item.id)}
                        >
                          {opening ? "Opening…" : "Edit"}
                        </Button>
                      ) : (
                        published &&
                        storefrontPublic && (
                          <ActionLink
                            href={`/o/${encodeURIComponent(organizerSlug)}/${item.collection}/${encodeURIComponent(item.slug)}`}
                          >
                            View listing
                            <span className="sr-only"> for {item.name}</span>
                          </ActionLink>
                        )
                      )}
                    </div>
                  }
                />
              );
            })}
          </div>
        ) : (
          <div className="organizer-catalog-state">
            {categoryItems?.length ? (
              <>
                <h2>
                  No {publication} {categoryLabel}
                </h2>
                <p>
                  Change the publication filter to see more {categoryLabel}.
                </p>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPublication("all");
                    statusControl.current?.focus();
                  }}
                >
                  Show all statuses
                </Button>
              </>
            ) : (
              <>
                <h2>No {categoryLabel} yet</h2>
                <p>
                  {showAddVenue
                    ? "Use Add venue to create a venue listing for this workspace."
                    : "Choose All to browse the rest of this workspace’s catalog."}
                </p>
              </>
            )}
          </div>
        ))
      )}
      {edit && (
        <VenueEditor
          organizerSlug={organizerSlug}
          venue={edit === "create" ? undefined : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            setCategory("venues");
            setPublication("all");
            setRevision((value) => value + 1);
          }}
        />
      )}
    </Panel>
  );
}
