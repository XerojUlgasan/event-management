import { Button, FormField, Input, Pagination } from "@event-management/ui";
import { MAX_CATALOG_FILTER_GUESTS } from "@event-management/contracts/catalog-filters";
import { useEffect, useId, useRef, useState } from "react";
import { OrganizerCatalogCards } from "../../../catalog/OrganizerCatalogCards";
import { OrganizerDirectory } from "../../../catalog/OrganizerDirectory";
import {
  getPublicOrganizerCatalog,
  getPublicOrganizerDirectory,
} from "../../../../lib/data/catalog/public-discovery";
import { collectPublicOrganizerCatalogs } from "../../../../lib/services/catalog/public-discovery";
import {
  discoveryListings,
  type DiscoveryListing,
} from "../../../../lib/utils/catalog/organizer-catalog";

type DiscoveryKind = "venues" | "organizers";

async function loadDiscovery(kind: DiscoveryKind) {
  const organizers = await getPublicOrganizerDirectory();

  if (kind === "organizers") return { kind, organizers } as const;

  const { catalogs, catalogFailed } = await collectPublicOrganizerCatalogs(
    organizers,
    getPublicOrganizerCatalog,
  );

  return {
    kind,
    entries: discoveryListings(catalogs, "venues"),
    catalogFailed,
  } as const;
}

export function CustomerCatalogDiscovery({ kind }: { kind: DiscoveryKind }) {
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Awaited<
    ReturnType<typeof loadDiscovery>
  > | null>();

  useEffect(() => {
    let active = true;

    void loadDiscovery(kind)
      .then((result) => {
        if (active) setData(result);
      })
      .catch(() => {
        if (active) setData(null);
      });

    return () => {
      active = false;
    };
  }, [kind, attempt]);

  const retry = () => {
    setData(undefined);
    setAttempt((previous) => previous + 1);
  };

  if (
    data === null ||
    (data?.kind === "venues" && data.catalogFailed && !data.entries.length)
  ) {
    return (
      <CatalogLoadError message={`Unable to load ${kind}.`} onRetry={retry} />
    );
  }

  if (!data)
    return (
      <p className="catalog-status" role="status">
        Loading {kind}…
      </p>
    );

  if (data.kind === "organizers") {
    return (
      <div className="customer-organizer-directory">
        <OrganizerDirectory
          organizers={data.organizers}
          searchable
          gridClassName="catalog-grid customer-organizer-grid"
        />
      </div>
    );
  }

  return (
    <VenueCatalog
      entries={data.entries}
      incomplete={data.catalogFailed}
      onRetry={retry}
    />
  );
}

function CatalogLoadError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="catalog-status">
      <span role="alert">{message}</span>{" "}
      <Button variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

const venuePageSize = 12;

const emptyFilters = { name: "", location: "", guests: 0 };

const normalize = (value: FormDataEntryValue | null) =>
  String(value ?? "")
    .trim()
    .toLocaleLowerCase();

function VenueCatalog({
  entries,
  incomplete,
  onRetry,
}: {
  entries: DiscoveryListing[];
  incomplete: boolean;
  onRetry: () => void;
}) {
  const filterId = useId();
  const top = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [filters, setFilters] = useState(emptyFilters);
  const [page, setPage] = useState(1);

  const matches = entries.filter(
    ({ listing }) =>
      listing.name.toLocaleLowerCase().includes(filters.name) &&
      (listing.location ?? "").toLocaleLowerCase().includes(filters.location) &&
      (listing.maxGuests ?? 0) >= filters.guests,
  );

  const visible = matches.slice(
    (page - 1) * venuePageSize,
    page * venuePageSize,
  );
  const hasFilters = Boolean(
    filters.name || filters.location || filters.guests,
  );

  function changePage(next: number) {
    setPage(next);
    top.current?.focus({ preventScroll: true });
    top.current?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="catalog-browser" ref={top} tabIndex={-1}>
      {incomplete && (
        <CatalogLoadError
          message="Some venues couldn’t be loaded."
          onRetry={onRetry}
        />
      )}
      <div className="catalog-toolbar">
        <p className="catalog-results-summary" role="status">
          {matches.length} {matches.length === 1 ? "venue" : "venues"}
        </p>
        <Button
          variant="secondary"
          icon="filter"
          aria-expanded={filtersOpen}
          aria-controls={filterId}
          className="catalog-filter-toggle"
          data-active={hasFilters || undefined}
          onClick={() => setFiltersOpen((open) => !open)}
        >
          Filters
        </Button>
      </div>
      <form
        id={filterId}
        className="catalog-filter-fields customer-venue-filters"
        hidden={!filtersOpen}
        onSubmit={(event) => {
          event.preventDefault();
          const input = new FormData(event.currentTarget);
          setFilters({
            name: normalize(input.get("name")),
            location: normalize(input.get("location")),
            guests: Number(input.get("guests")),
          });
          setPage(1);
        }}
        onReset={() => {
          setFilters(emptyFilters);
          setPage(1);
        }}
      >
        <FormField label="Venue name">
          {(props) => (
            <Input
              {...props}
              name="name"
              type="search"
              placeholder="Search venue names"
            />
          )}
        </FormField>
        <FormField label="Location">
          {(props) => (
            <Input
              {...props}
              name="location"
              type="search"
              placeholder="City or area"
            />
          )}
        </FormField>
        <FormField label="Minimum capacity">
          {(props) => (
            <Input
              {...props}
              name="guests"
              type="number"
              min={1}
              max={MAX_CATALOG_FILTER_GUESTS}
              step={1}
              placeholder="Guests"
            />
          )}
        </FormField>
        <div className="customer-venue-filter-actions">
          <Button variant="plain" type="reset">
            Clear
          </Button>
          <Button type="submit">Apply</Button>
        </div>
      </form>
      {visible.length > 0 ? (
        <OrganizerCatalogCards entries={visible} />
      ) : (
        <div className="catalog-status" role="status">
          {entries.length
            ? "No venues match your filters."
            : "No venues have been published yet."}
          {entries.length > 0 && hasFilters && (
            <Button variant="secondary" type="reset" form={filterId}>
              Clear filters
            </Button>
          )}
        </div>
      )}
      {matches.length > venuePageSize && (
        <Pagination
          page={page}
          label="Venue pages"
          hasNextPage={page * venuePageSize < matches.length}
          onPrevious={() => changePage(page - 1)}
          onNext={() => changePage(page + 1)}
        />
      )}
    </div>
  );
}
