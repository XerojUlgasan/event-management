import { useEffect, useState } from "react";
import {
  ActionLink,
  Button,
  Panel,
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
import { CatalogCard, CatalogCardActions } from "../../../catalog/CatalogCard";
import { VenueEditor } from "./VenueEditor";

const collections = Object.keys(
  catalogCollections,
) as OrganizerCatalogCollection[];

export function OrganizerCatalogWorkspace({
  organizerSlug,
}: {
  organizerSlug: string;
}) {
  return (
    <OrganizerCatalogContent
      key={organizerSlug}
      organizerSlug={organizerSlug}
    />
  );
}

function OrganizerCatalogContent({ organizerSlug }: { organizerSlug: string }) {
  const { notifyError } = useNotifications();
  const [category, setCategory] = useState("all");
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
              : "Catalog could not be loaded.",
          );
      },
    );

    return () => {
      current = false;
    };
  }, [organizerSlug, revision]);

  async function openVenue(id: string) {
    setEditingId(id);

    try {
      setEdit(await getAdminVenue(organizerSlug, id));
    } catch (cause) {
      notifyError(cause, "Venue could not be loaded.");
    } finally {
      setEditingId(null);
    }
  }

  const visible = items?.filter(
    ({ collection }) => category === "all" || collection === category,
  );

  return (
    <Panel
      as="section"
      title="Your catalog"
      action={
        <Button
          icon="plus"
          disabled={!items || !!editingId}
          onClick={() => setEdit("create")}
        >
          Add venue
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
            ...collections.map((value) => ({
              value,
              label: catalogCollections[value],
            })),
          ]}
        />
        {error ? (
          <div role="alert">
            <p>{error}</p>
            <Button
              variant="secondary"
              onClick={() => setRevision((value) => value + 1)}
            >
              Retry
            </Button>
          </div>
        ) : !visible ? (
          <p role="status">Loading catalog…</p>
        ) : visible.length ? (
          <div className="pe-cards">
            {visible.map((item) => {
              const price = organizerListingPrice(item);
              const capacity = capacityLabel(item.maxGuests);
              const href = `/o/${encodeURIComponent(organizerSlug)}/${item.collection}/${encodeURIComponent(item.slug)}`;

              return (
                <CatalogCard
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
                    item.collection === "venues" ? (
                      <CatalogCardActions
                        name={item.name}
                        status={
                          item.publishedAt
                            ? { label: "Published", tone: "success" }
                            : { label: "Draft", tone: "neutral" }
                        }
                        disabled={!!editingId}
                        onEdit={() => void openVenue(item.id)}
                      />
                    ) : item.publishedAt ? (
                      <ActionLink href={href}>View listing</ActionLink>
                    ) : (
                      <span>Draft</span>
                    )
                  }
                />
              );
            })}
          </div>
        ) : (
          <p>No listings yet.</p>
        )}
      </div>
      {edit && (
        <VenueEditor
          organizerSlug={organizerSlug}
          venue={edit === "create" ? undefined : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            setCategory("venues");
            setRevision((value) => value + 1);
          }}
        />
      )}
    </Panel>
  );
}
