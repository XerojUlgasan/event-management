import { useId, useEffect, useRef, useState } from "react";
import {
  ActionLink,
  Badge,
  Button,
  Dialog,
  FormField,
  notificationErrorMessage,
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
  archiveAdminOrganizerPackage,
  archiveAdminOrganizerService,
  archiveAdminVenue,
  createAdminOrganizerPackage,
  createAdminOrganizerService,
  deleteAdminOrganizerPackage,
  deleteAdminOrganizerService,
  getAdminOrganizerPackage,
  getAdminOrganizerService,
  getAdminVenue,
  listAdminOrganizerCatalog,
  updateAdminOrganizerPackage,
  updateAdminOrganizerService,
} from "../../../../lib/data/catalog/organizer-catalog";
import type { AdminPackage } from "../../../../lib/data/catalog/packages";
import type { AdminService } from "../../../../lib/data/catalog/services";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import { ApiError } from "../../../../lib/http/request";
import {
  capacityLabel,
  organizerListingPrice,
  serviceListingLabels,
} from "../../../../lib/utils/catalog/organizer-catalog";
import { CatalogCard, CatalogCardMenu } from "../../../catalog/CatalogCard";
import { packageReferenceOptions } from "../../../../lib/utils/catalog/package-references";
import { PackageEditor } from "../../../catalog/PackageEditor";
import { ServiceEditor } from "../../../catalog/ServiceEditor";
import { VenueEditor } from "./VenueEditor";
import "../../../../styles/workspaces/organizer/catalog.css";
import { useWriteAccess } from "../subscription/write-access";

const categories = [
  { value: "all", label: "All" },
  ...Object.entries(catalogCollections).map(([value, label]) => ({
    value,
    label,
  })),
];

type PublicationFilter = "all" | "published" | "draft";

type EditableCollection = "packages" | "services" | "venues";

type ListingAction = {
  id: string;
  name: string;
  collection: EditableCollection;
  action: "archive" | "delete";
};

type EditorState =
  | { collection: EditableCollection; record: null }
  | { collection: "packages"; record: AdminPackage }
  | { collection: "services"; record: AdminService }
  | { collection: "venues"; record: AdminVenue };

const createActions: { collection: EditableCollection; label: string }[] = [
  { collection: "packages", label: "Add package" },
  { collection: "services", label: "Add service" },
  { collection: "venues", label: "Add venue" },
];

const singularLabels: Record<EditableCollection, string> = {
  packages: "Package",
  services: "Service",
  venues: "Venue",
};

function isEditableCollection(
  collection: OrganizerCatalogCollection,
): collection is EditableCollection {
  return (
    collection === "packages" ||
    collection === "services" ||
    collection === "venues"
  );
}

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
  const { notify, notifyError } = useNotifications();
  const statusControl = useRef<HTMLSelectElement>(null);
  const [category, setCategory] = useState("all");
  const [publication, setPublication] = useState<PublicationFilter>("all");
  const [items, setItems] = useState<OrganizerCatalogItem[] | null>(null);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<EditorState | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [confirmation, setConfirmation] = useState<ListingAction | null>(null);
  const [actionError, setActionError] = useState("");
  const [savingAction, setSavingAction] = useState(false);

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

  async function openListing(item: OrganizerCatalogItem) {
    if (openingKey || !isEditableCollection(item.collection)) return;

    setOpeningKey(`${item.collection}/${item.id}`);

    try {
      if (item.collection === "packages") {
        setEdit({
          collection: "packages",
          record: await getAdminOrganizerPackage(organizerSlug, item.id),
        });
      } else if (item.collection === "services") {
        setEdit({
          collection: "services",
          record: await getAdminOrganizerService(organizerSlug, item.id),
        });
      } else {
        setEdit({
          collection: "venues",
          record: await getAdminVenue(organizerSlug, item.id),
        });
      }
    } catch (cause) {
      notifyError(
        cause,
        `${singularLabels[item.collection]} could not be loaded.`,
      );
    } finally {
      setOpeningKey(null);
    }
  }

  function handleSaved(savedCollection: EditableCollection, created: boolean) {
    setEdit(null);
    setCategory((current) =>
      !created && current === "all" ? "all" : savedCollection,
    );
    setPublication("all");
    setRevision((value) => value + 1);
  }

  const { manageBlocked } = useWriteAccess();
  const lineId = useId();
  const dialogLine = useId();

  async function applyListingAction() {
    if (!confirmation || savingAction || manageBlocked) return;

    const { collection, id, action } = confirmation;
    setSavingAction(true);
    setActionError("");

    try {
      if (collection === "venues") await archiveAdminVenue(organizerSlug, id);
      else if (collection === "packages") {
        const run =
          action === "archive"
            ? archiveAdminOrganizerPackage
            : deleteAdminOrganizerPackage;

        await run(organizerSlug, id);
      } else {
        const run =
          action === "archive"
            ? archiveAdminOrganizerService
            : deleteAdminOrganizerService;

        await run(organizerSlug, id);
      }

      setItems(
        (current) =>
          current?.filter(
            (item) => item.id !== id || item.collection !== collection,
          ) ?? null,
      );
      setConfirmation(null);
      setRevision((value) => value + 1);
      notify(
        `${singularLabels[collection]} ${action === "archive" ? "archived" : "deleted"}.`,
      );
    } catch (cause) {
      const fallback = `Could not ${action} this listing.`;
      const reportError =
        action === "delete" && cause instanceof ApiError && cause.status === 409
          ? notificationErrorMessage
          : notifyError;

      setActionError(reportError(cause, fallback));
    } finally {
      setSavingAction(false);
    }
  }

  const visibleCreateActions = createActions.filter(
    ({ collection }) => category === "all" || category === collection,
  );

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
        {manageBlocked && <p id={lineId}>{manageBlocked}</p>}
        {visibleCreateActions.length > 0 && (
          <div className="organizer-catalog-toolbar-actions">
            {visibleCreateActions.map(({ collection, label }) => (
              <Button
                key={collection}
                icon="plus"
                disabled={!items || !!openingKey || !!error || !!manageBlocked}
                aria-describedby={manageBlocked ? lineId : undefined}
                onClick={() => setEdit({ collection, record: null })}
              >
                {label}
              </Button>
            ))}
          </div>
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
      {(!storefrontPublic || manageBlocked) &&
        visible?.some(({ publishedAt }) => publishedAt) &&
        !error && (
          <p className="organizer-catalog-note">
            {storefrontPublic
              ? "Your storefront is closed. Customers can see published listings again once your subscription is active."
              : "Your storefront is private. Customers can see published listings once the storefront is public."}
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
              const capacity = capacityLabel(item.maxGuests, item.collection);
              const published = Boolean(item.publishedAt);
              const key = `${item.collection}/${item.id}`;
              const opening = openingKey === key;
              const collection = item.collection;
              const canEdit = isEditableCollection(collection);
              const canView = published && storefrontPublic && !manageBlocked;

              const listingActions = canEdit
                ? (["archive", "delete"] as const)
                    .filter(
                      (action) =>
                        action === "archive" || collection !== "venues",
                    )
                    .map((action) => ({
                      label: action === "archive" ? "Archive" : "Delete",
                      onSelect: () => {
                        setActionError("");
                        setConfirmation({
                          id: item.id,
                          name: item.name,
                          collection,
                          action,
                        });
                      },
                    }))
                : [];

              return (
                <CatalogCard
                  variant="organizer-catalog"
                  key={key}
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
                    ...(item.collection === "services" &&
                    serviceListingLabels(item).excess
                      ? [
                          {
                            label: "Extra rates",
                            value: serviceListingLabels(item).excess!,
                          },
                        ]
                      : []),
                  ]}
                  action={
                    <div className="organizer-catalog-card-footer">
                      <Badge tone={published ? "success" : "neutral"}>
                        {published ? "Published" : "Draft"}
                      </Badge>
                      {(canView || canEdit) && (
                        <div className="organizer-catalog-card-actions">
                          {canView && (
                            <ActionLink
                              href={`/o/${encodeURIComponent(organizerSlug)}/${item.collection}/${encodeURIComponent(item.slug)}`}
                            >
                              View listing
                              <span className="sr-only"> for {item.name}</span>
                            </ActionLink>
                          )}
                          {canEdit && (
                            <Button
                              variant="secondary"
                              aria-label={
                                opening
                                  ? `Opening ${item.name}`
                                  : `Edit ${item.name}`
                              }
                              aria-busy={opening}
                              aria-disabled={opening}
                              disabled={
                                (!!openingKey && !opening) || !!manageBlocked
                              }
                              aria-describedby={
                                manageBlocked ? lineId : undefined
                              }
                              onClick={() => void openListing(item)}
                            >
                              {opening ? "Opening…" : "Edit"}
                            </Button>
                          )}
                          <CatalogCardMenu
                            describedBy={manageBlocked ? lineId : undefined}
                            name={item.name}
                            actions={listingActions}
                            disabled={
                              !!openingKey || savingAction || !!manageBlocked
                            }
                          />
                        </div>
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
                {category === "showcases" && (
                  <p>
                    Choose All to browse the rest of this workspace’s catalog.
                  </p>
                )}
              </>
            )}
          </div>
        ))
      )}
      {confirmation && (
        <Dialog
          title={`${confirmation.action === "archive" ? "Archive" : "Delete"} ${confirmation.name}?`}
          intro="The listing will be removed from the catalog."
          onClose={() => {
            if (!savingAction) setConfirmation(null);
          }}
          actions={
            <>
              <Button
                variant="secondary"
                disabled={savingAction}
                onClick={() => setConfirmation(null)}
              >
                Cancel
              </Button>
              {manageBlocked && <p id={dialogLine}>{manageBlocked}</p>}
              <Button
                variant={
                  confirmation.action === "delete" ? "danger" : "primary"
                }
                pending={savingAction}
                disabled={!!manageBlocked}
                aria-describedby={manageBlocked ? dialogLine : undefined}
                onClick={() => void applyListingAction()}
              >
                {confirmation.action === "archive" ? "Archive" : "Delete"}
              </Button>
            </>
          }
        >
          {actionError && <p role="alert">{actionError}</p>}
        </Dialog>
      )}
      {edit?.collection === "packages" && (
        <PackageEditor
          blockedReason={manageBlocked}
          initial={edit.record}
          organizerSlug={organizerSlug}
          catalogScope="organizer"
          onClose={() => setEdit(null)}
          onSaved={() => handleSaved("packages", !edit.record)}
          onSave={async (content, thumbnailMediaId) => {
            if (manageBlocked) throw new Error(manageBlocked);

            if (edit.record)
              await updateAdminOrganizerPackage(
                organizerSlug,
                edit.record.id,
                content,
                edit.record.updatedAt,
                thumbnailMediaId,
              );
            else
              await createAdminOrganizerPackage(
                organizerSlug,
                content,
                thumbnailMediaId,
              );
          }}
          references={packageReferenceOptions(
            items ?? [],
            (item) => organizerListingPrice(item) ?? "Price on request",
          )}
        />
      )}
      {edit?.collection === "services" && (
        <ServiceEditor
          blockedReason={manageBlocked}
          initial={edit.record}
          organizerSlug={organizerSlug}
          catalogScope="organizer"
          onClose={() => setEdit(null)}
          onSaved={() => handleSaved("services", !edit.record)}
          onSave={async (content, thumbnailMediaId, confirmedPackageIds) => {
            if (manageBlocked) throw new Error(manageBlocked);

            if (edit.record)
              await updateAdminOrganizerService(
                organizerSlug,
                edit.record.id,
                content,
                edit.record.updatedAt,
                thumbnailMediaId,
                confirmedPackageIds,
              );
            else
              await createAdminOrganizerService(
                organizerSlug,
                content,
                thumbnailMediaId,
              );
          }}
        />
      )}
      {edit?.collection === "venues" && (
        <VenueEditor
          organizerSlug={organizerSlug}
          venue={edit.record ?? undefined}
          onClose={() => setEdit(null)}
          onSaved={() => handleSaved("venues", !edit.record)}
        />
      )}
    </Panel>
  );
}
