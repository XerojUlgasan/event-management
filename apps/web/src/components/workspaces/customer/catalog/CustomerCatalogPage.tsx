import { useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Icon, Select, Tabs } from "@event-management/ui";
import { customerPaths } from "../../../app/routes";
import {
  navigateWorkspace,
  storefrontCustomerPath,
} from "../../../../lib/navigation/workspace-navigation";
import {
  discoveryOrder,
  emptyFilters,
  keyOf,
  matches,
  offer,
  setupsFor,
  type Product,
  type Setup,
} from "../../../../lib/utils/catalog/customer-discovery";
import { CatalogReferenceBase } from "../../../catalog/CatalogContent";
import { CatalogDetailPreview } from "../../../catalog/CatalogDetailPreview";
import { CatalogPreviewContent } from "../../../catalog/CatalogPreviewContent";
import { OrganizerDirectory } from "../../../catalog/OrganizerDirectory";
import { StorefrontInquiry } from "../../../booking-requests/StorefrontInquiry";
import { OfferCard, useDiscovery } from "./CustomerCatalogDiscovery";
import { CatalogShowcase, SetupDialog } from "./CatalogShowcase";
import { CatalogFilters } from "./CatalogFilters";
import { Shortlist, ComparePackages, useShortlist } from "./CatalogShortlist";
import "../../../../styles/workspaces/customer/catalog-discovery.css";

const categories = [
  ["packages", "Packages", "box"],
  ["services", "Services", "spark"],
  ["venues", "Venues", "location"],
  ["organizers", "Organizers", "users"],
] as const;

type Panel =
  | { kind: "setup"; setup: Setup }
  | { kind: "saved" }
  | { kind: "compare"; products: Product[] }
  | { kind: "product"; product: Product };

export function CustomerCatalogPage({
  search,
  storefrontSlug,
  profileId = "",
  savedSlot,
}: {
  search: string;
  storefrontSlug?: string;
  profileId?: string;
  savedSlot?: HTMLElement | null;
}) {
  const id = useId();

  const items = categories.map(([value, title, icon]) => ({
    value,
    label: (
      <>
        <Icon name={icon} size={18} />
        {title}
      </>
    ),
    id: id + value,
    panelId: id + value + "-panel",
  }));

  const value = new URLSearchParams(search).get("catalog");

  const kind = items.find((item) => item.value === value)?.value ?? "packages";

  const { data, retry } = useDiscovery();
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const saved = useShortlist(profileId);
  const active = {
    ...filters,
    guests: kind === "packages" || kind === "venues" ? filters.guests : 0,
    budget: kind === "organizers" ? 0 : filters.budget,
    event: kind === "venues" ? "" : filters.event,
  };
  const filtered = !!(
    active.query.trim() ||
    active.event ||
    active.guests ||
    active.budget
  );

  const { products, setups } = useMemo(() => {
    const catalogs = data?.catalogs ?? [];

    return {
      products: catalogs.flatMap((catalog) =>
        catalog.items
          .filter((item) => item.collection !== "showcases")
          .map((listing) => ({ catalog, listing })),
      ),
      setups: setupsFor(catalogs),
    };
  }, [data]);

  const shortlist = products.filter((p) => saved.ids.includes(keyOf(p)));

  const offers = useMemo(
    () =>
      products
        .filter((p) => p.listing.collection === kind)
        .map((p) => offer(p, active.guests)),
    [products, kind, active.guests],
  );

  const results = discoveryOrder(offers.filter((p) => matches(p, active)));

  if (sort)
    results.sort((a, b) =>
      a.minor === null
        ? Number(b.minor !== null)
        : b.minor === null
          ? -1
          : (a.minor - b.minor) * (sort === "high" ? -1 : 1),
    );
  else if (active.query.trim()) {
    const phrase = active.query.trim().toLowerCase();

    const rank = (name: string) =>
      name.toLowerCase() === phrase
        ? 0
        : name.toLowerCase().includes(phrase)
          ? 1
          : 2;

    results.sort((a, b) => rank(a.listing.name) - rank(b.listing.name));
  }

  const directory =
    kind !== "organizers"
      ? []
      : (data?.organizers ?? []).filter((o) => {
          if (!filtered) return true;

          const terms = [o.name, o.location, o.description]
            .join(" ")
            .toLowerCase();

          return (
            (!active.event &&
              terms.includes(active.query.trim().toLowerCase())) ||
            products.some(
              (p) =>
                p.catalog.organizer.slug === o.slug &&
                matches(offer(p, 0), active),
            )
          );
        });

  const count = kind === "organizers" ? directory.length : results.length;

  const view = (product: Product) => setPanel({ kind: "product", product });

  const close = () => setPanel(null);

  const compare = (products: Product[]) =>
    setPanel({ kind: "compare", products });

  const savedButton = (
    <Button
      variant="plain"
      className="discovery-saved"
      onClick={() => setPanel({ kind: "saved" })}
    >
      <Icon name="heart" size={20} />
      Saved{shortlist.length ? " (" + shortlist.length + ")" : ""}
    </Button>
  );

  const failed = data === null || data?.catalogFailed;

  return (
    <div className="customer-content customer-catalog discovery">
      {savedSlot ? createPortal(savedButton, savedSlot) : savedButton}
      <CatalogFilters kind={kind} filters={filters} change={setFilters} />
      {!filtered && (
        <CatalogShowcase
          setups={setups}
          open={(setup) => setPanel({ kind: "setup", setup })}
          view={view}
        />
      )}
      <div className="discovery-nav">
        <Tabs
          role="tablist"
          aria-label="Catalog categories"
          active={kind}
          items={items}
          onChange={(next) =>
            navigateWorkspace(
              storefrontCustomerPath(
                customerPaths.Catalogs + "?catalog=" + next,
                storefrontSlug,
              ),
            )
          }
        />
        <div className="discovery-summary">
          <span role="status">
            {data && count + " " + (count === 1 ? kind.slice(0, -1) : kind)}
          </span>
          {kind !== "organizers" && (
            <label>
              <span aria-hidden="true">⇅</span>
              {sort === "low"
                ? "Lowest price"
                : sort === "high"
                  ? "Highest price"
                  : "Sort by"}
              <Icon name="chevron" size={13} />
              <Select
                aria-label="Sort by"
                variant="plain"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="">Default order</option>
                <option value="low">Lowest price</option>
                <option value="high">Highest price</option>
              </Select>
            </label>
          )}
        </div>
      </div>
      {items.map((item) => (
        <div
          key={item.value}
          role="tabpanel"
          id={item.panelId}
          aria-labelledby={item.id}
          hidden={item.value !== kind}
          tabIndex={0}
        >
          {item.value === kind && (
            <>
              {data === undefined && <p role="status">Loading {kind}…</p>}
              {failed && (
                <p role="alert">
                  Some catalogs couldn’t be loaded.{" "}
                  <Button variant="secondary" onClick={retry}>
                    Try again
                  </Button>
                </p>
              )}
              {(filtered || (kind === "packages" && count === 2)) && (
                <div className="discovery-reset">
                  {kind === "packages" && count === 2 && (
                    <Button onClick={() => compare(results)}>
                      Compare both packages{" "}
                      <Icon name="arrowUpRight" size={16} />
                    </Button>
                  )}
                  {filtered && (
                    <Button
                      variant="plain"
                      onClick={() => setFilters(emptyFilters)}
                    >
                      Clear filters <Icon name="close" size={15} />
                    </Button>
                  )}
                </div>
              )}
              {data && count === 0 && !failed && (
                <p className="discovery-empty" role="status">
                  {filtered
                    ? "No " +
                      kind +
                      " match your filters. Try a different search or clear your filters."
                    : "No " + kind + " are published yet."}
                </p>
              )}
              {count > 0 &&
                (kind === "organizers" ? (
                  <OrganizerDirectory
                    organizers={directory}
                    gridClassName="discovery-grid"
                  />
                ) : (
                  <div className="discovery-grid">
                    {results.map((row) => (
                      <OfferCard
                        key={keyOf(row)}
                        row={row}
                        view={() => view(row)}
                        saved={saved.ids.includes(keyOf(row))}
                        toggle={() => saved.toggle(row)}
                      />
                    ))}
                  </div>
                ))}
            </>
          )}
        </div>
      ))}
      {panel?.kind === "setup" && (
        <SetupDialog setup={panel.setup} view={view} onClose={close} />
      )}
      {panel?.kind === "saved" && (
        <Shortlist
          products={shortlist}
          temporary={saved.temporary}
          compare={compare}
          remove={saved.toggle}
          view={view}
          onClose={close}
        />
      )}
      {panel?.kind === "compare" && (
        <ComparePackages
          products={panel.products}
          guests={filters.guests}
          view={view}
          onClose={close}
        />
      )}
      {panel?.kind === "product" && (
        <ProductPreview
          product={panel.product}
          guests={filters.guests}
          onClose={close}
          signedIn={!!profileId}
        />
      )}
    </div>
  );
}

function ProductPreview({
  product: { listing, catalog },
  guests,
  onClose,
  signedIn,
}: {
  product: Product;
  guests: number;
  onClose: () => void;
  signedIn: boolean;
}) {
  const { organizer, items } = catalog;
  const entity =
    listing.collection === "venues"
      ? "venue"
      : listing.collection === "packages"
        ? "package"
        : "service";

  return (
    <CatalogDetailPreview
      entity={entity}
      publicDetailLayout="catalog"
      onClose={onClose}
    >
      <CatalogReferenceBase.Provider value={"/o/" + organizer.slug}>
        <CatalogPreviewContent
          selection={{
            entity,
            id: listing.id,
            slug: listing.slug,
            organizerSlug: organizer.slug,
          }}
          detailProps={{
            organizerName: organizer.name,
            initialGuests: guests,
            bookingAction: signedIn
              ? (choices, render) => (
                  <StorefrontInquiry
                    organizer={organizer}
                    listing={listing}
                    items={items}
                    estimateChoices={choices}
                    renderActions={(hero, estimate) =>
                      render(
                        guests && entity === "package"
                          ? (estimate ?? hero)
                          : hero,
                        estimate,
                      )
                    }
                  />
                )
              : undefined,
          }}
        />
      </CatalogReferenceBase.Provider>
    </CatalogDetailPreview>
  );
}
