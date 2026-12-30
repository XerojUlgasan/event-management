import { useId, useEffect, useRef, useState } from "react";
import {
  ActionLink,
  Button,
  Dialog,
  notificationErrorMessage,
  PageHeader,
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

import { ApiError } from "../../../../lib/http/request";
import { organizerListingPrice } from "../../../../lib/utils/catalog/organizer-catalog";
import {
  CatalogListings,
  listingKey,
  useCatalogPhone,
} from "./CatalogListings";
import { CatalogMenu } from "./CatalogMenu";
import { packageReferenceOptions } from "../../../../lib/utils/catalog/package-references";
import { PackageEditor } from "../../../catalog/PackageEditor";
import { ServiceEditor } from "../../../catalog/ServiceEditor";
import type { ShowcaseRecord } from "@event-management/contracts/showcase";
import {
  getAdminShowcase,
  publishShowcase,
  unpublishShowcase,
} from "../../../../lib/data/showcases/showcases";
import { ShowcaseEditor } from "../../../catalog/ShowcaseEditor";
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

type ListingAction = {
  id: string;
  name: string;
  collection: Exclude<OrganizerCatalogCollection, "showcases">;
  action: "archive" | "delete";
};

type EditorState =
  | { collection: OrganizerCatalogCollection; record: null }
  | { collection: "packages"; record: AdminPackage }
  | { collection: "services"; record: AdminService }
  | { collection: "venues"; record: AdminVenue }
  | { collection: "showcases"; record: ShowcaseRecord };

const createIcons = {
  packages: "box",
  services: "spark",
  venues: "location",
  showcases: "camera",
} as const;

const createActions: {
  collection: OrganizerCatalogCollection;
  label: string;
}[] = [
  { collection: "packages", label: "Add package" },
  { collection: "services", label: "Add service" },
  { collection: "venues", label: "Add venue" },
  { collection: "showcases", label: "Add showcase" },
];

const singularLabels: Record<OrganizerCatalogCollection, string> = {
  packages: "Package",
  services: "Service",
  venues: "Venue",
  showcases: "Showcase",
};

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
    if (openingKey || savingAction || manageBlocked) return;

    setOpeningKey(listingKey(item));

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
      } else if (item.collection === "showcases") {
        setEdit({
          collection: "showcases",
          record: await getAdminShowcase(item.id, organizerSlug),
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

  function handleSaved(
    savedCollection: OrganizerCatalogCollection,
    created: boolean,
  ) {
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

  async function changeShowcasePublication(item: OrganizerCatalogItem) {
    if (savingAction || manageBlocked || openingKey) return;

    setSavingAction(true);

    try {
      const save = item.publishedAt ? unpublishShowcase : publishShowcase;
      const saved = await save(item.id, organizerSlug);
      setItems(
        (current) =>
          current?.map((row) =>
            row.collection === "showcases" && row.id === saved.id
              ? { ...row, publishedAt: saved.publishedAt }
              : row,
          ) ?? null,
      );
      notify(
        saved.publishedAt
          ? "Showcase published."
          : "Showcase unpublished. It’s now a draft.",
      );
    } catch (cause) {
      notifyError(cause, "Could not change showcase visibility. Try again.");
    } finally {
      setSavingAction(false);
    }
  }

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

  const phone = useCatalogPhone();
  // The server renders the filters before the browser can handle a selection.
  const initialLoad = items === null && !error && revision === 0;
  const createBlocked =
    !items || !!openingKey || !!error || !!manageBlocked || savingAction;
  const reasonId = manageBlocked ? lineId : undefined;

  function listingActions(item: OrganizerCatalogItem) {
    const collection = item.collection;
    const view =
      item.publishedAt && storefrontPublic && !manageBlocked ? (
        <ActionLink
          variant="text"
          href={`/o/${encodeURIComponent(organizerSlug)}/${collection}/${encodeURIComponent(item.slug)}`}
        >
          View listing<span className="sr-only"> for {item.name}</span>
        </ActionLink>
      ) : null;

    const opening = openingKey === listingKey(item);
    const blocked = !!openingKey || savingAction || !!manageBlocked;

    return (
      <>
        <Button
          icon={opening ? "spinner" : "edit"}
          aria-label={opening ? `Opening ${item.name}` : `Edit ${item.name}`}
          aria-busy={opening}
          aria-disabled={opening}
          disabled={
            (!!openingKey && !opening) || savingAction || !!manageBlocked
          }
          aria-describedby={reasonId}
          onClick={() => void openListing(item)}
        >
          {opening
            ? "Opening…"
            : `Edit ${singularLabels[collection].toLowerCase()}`}
        </Button>
        <CatalogMenu
          listingName={item.name}
          describedBy={reasonId}
          disabled={blocked}
        >
          {(close) => (
            <>
              {view}
              {collection === "showcases" ? (
                <Button
                  variant="plain"
                  disabled={blocked}
                  onClick={() => {
                    close();
                    void changeShowcasePublication(item);
                  }}
                >
                  {item.publishedAt ? "Unpublish" : "Publish"}
                </Button>
              ) : (
                (["archive", "delete"] as const).map((action) =>
                  action === "delete" && collection === "venues" ? null : (
                    <Button
                      variant="plain"
                      key={action}
                      disabled={blocked}
                      onClick={() => {
                        close();
                        setActionError("");
                        setConfirmation({
                          id: item.id,
                          name: item.name,
                          collection,
                          action,
                        });
                      }}
                    >
                      {action === "archive" ? "Archive" : "Delete"}
                    </Button>
                  ),
                )
              )}
            </>
          )}
        </CatalogMenu>
      </>
    );
  }

  const createButton = (
    collection: OrganizerCatalogCollection,
    label: string,
    close?: () => void,
  ) => (
    <Button
      key={collection}
      variant={close ? "plain" : "primary"}
      icon={close ? createIcons[collection] : "plus"}
      disabled={createBlocked}
      aria-describedby={reasonId}
      onClick={() => {
        close?.();
        setEdit({ collection, record: null });
      }}
    >
      {label}
    </Button>
  );

  return (
    <section aria-label="Catalog listings" className="organizer-catalog">
      <PageHeader
        className="organizer-catalog-heading"
        title="Catalog"
        description={
          <span role="status">
            {error
              ? ""
              : !visible
                ? "Loading catalog…"
                : `${resultCount} ${resultCount === 1 ? "listing" : "listings"}`}
          </span>
        }
        actions={
          category === "all" ? (
            <CatalogMenu disabled={createBlocked} describedBy={reasonId}>
              {(close) =>
                createActions.map(({ collection, label }) =>
                  createButton(collection, label, close),
                )
              }
            </CatalogMenu>
          ) : (
            createActions
              .filter(({ collection }) => collection === category)
              .map(({ collection, label }) => createButton(collection, label))
          )
        }
      />
      {manageBlocked && <p id={lineId}>{manageBlocked}</p>}
      <div className="organizer-catalog-filters">
        {phone ? (
          <Select
            aria-label="Category"
            disabled={initialLoad}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            {categories.map(({ value, label }) => (
              <option key={value} value={value}>
                {value === "all" ? "All categories" : label}
              </option>
            ))}
          </Select>
        ) : (
          <Tabs
            className="organizer-catalog-tabs"
            aria-label="Catalog categories"
            active={category}
            onChange={setCategory}
            items={
              initialLoad
                ? categories.map((item) => ({ ...item, disabled: true }))
                : categories
            }
          />
        )}
        <Select
          aria-label="Publication status"
          disabled={initialLoad}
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
          <CatalogListings
            items={visible}
            all={category === "all"}
            phone={phone}
            actions={listingActions}
          />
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
                    Add photos or videos of a past event to share your work.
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
      {edit?.collection === "showcases" && (
        <ShowcaseEditor
          listings={items ?? []}
          initial={edit.record}
          organizerSlug={organizerSlug}
          blockedReason={manageBlocked}
          onClose={() => setEdit(null)}
          onSaved={() => handleSaved("showcases", !edit.record)}
        />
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
    </section>
  );
}
