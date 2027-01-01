import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";
import { getAdminVenue } from "../../lib/data/catalog/organizer-catalog";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type SubmitEvent,
  type ReactNode,
} from "react";
import {
  Button,
  CatalogThumbnail,
  Dialog,
  FormField,
  Icon,
  Input,
  Pagination,
  SearchField,
  Tabs,
} from "@event-management/ui";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { MAX_BOOKING_ADDON_SERVICES } from "@event-management/contracts/limits/booking-requests";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { SharedCatalogCard } from "../messages/SharedCatalogCard";
import { getInquiryCatalog } from "../../lib/data/booking-requests/organizer-operations";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { usePagination } from "../../lib/pagination/use-pagination";
import { catalogPlaceholderIcons } from "../../lib/utils/formatting/catalog-icons";

const kinds = [
  { value: "package", label: "Packages" },
  { value: "service", label: "Services" },
  { value: "venue", label: "Venues" },
] as const;

type DaySelection =
  | {
      kind: "venue" | "package";
      selectedId: string | null;
      select: (item: InquiryCatalogItem) => void;
      capacity?: { organizerSlug: string; required: number };
      venueChoices?: ReactNode;
      includedVenueIds?: string[];
    }
  | {
      kind: "service";
      selectedIds: string[];
      lockedIds?: string[];
      customCount: number;
      apply: (removedIds: string[], additions: InquiryCatalogItem[]) => void;
    };

export function InquiryCatalogDialog({
  organizerId,
  inquiryId,
  customerCatalog,
  onSelect,
  daySelection,
  dayLabel,
  onClose,
}: {
  organizerId: string;
  inquiryId: string;
  customerCatalog?: OrganizerCatalog;
  onClose: () => void;
} & (
  | {
      onSelect: (item: InquiryCatalogItem) => void;
      daySelection?: never;
      dayLabel?: never;
    }
  | {
      onSelect?: never;
      daySelection: DaySelection;
      dayLabel: string;
    }
)) {
  const fixedKind = daySelection?.kind;
  const [kind, setKind] = useState<InquiryCatalogItem["kind"] | undefined>(
    fixedKind,
  );
  const serviceSelection =
    daySelection?.kind === "service" ? daySelection : undefined;

  const [originalServiceIds] = useState(
    () => serviceSelection?.selectedIds ?? [],
  );

  const [selectedServices, setSelectedServices] = useState(
    () =>
      new Map<string, InquiryCatalogItem | null>(
        originalServiceIds.map((id) => [id, null]),
      ),
  );

  const searchLabel =
    kind === "service"
      ? "Search services"
      : kind === "venue"
        ? "Search venues"
        : "Search packages";

  const selectedCount =
    selectedServices.size + (serviceSelection?.customCount ?? 0);
  const canSelectMore = selectedCount < MAX_BOOKING_ADDON_SERVICES;
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<InquiryCatalogItem>();
  const [attempt, setAttempt] = useState(0);
  const attachButton = useRef<HTMLButtonElement>(null);
  const searchArea = useRef<HTMLDivElement>(null);
  const previewId = useId();
  const previewOpener = useRef<string>(undefined);

  useLayoutEffect(() => {
    if (preview) {
      attachButton.current?.focus();
    } else if (previewOpener.current) {
      document.getElementById(previewOpener.current)?.focus();
      previewOpener.current = undefined;
    }
  }, [preview]);
  const page = usePagination(
    JSON.stringify([organizerId, inquiryId, kind, search]),
  );
  const key = JSON.stringify([
    organizerId,
    inquiryId,
    kind,
    search,
    page.cursor,
    attempt,
  ]);
  const [result, setResult] = useState<{
    key: string;
    data?: Awaited<ReturnType<typeof getInquiryCatalog>>;
    error?: string;
  }>();

  useEffect(() => {
    if (!kind) return;

    if (customerCatalog) {
      const collection =
        kind === "package"
          ? "packages"
          : kind === "service"
            ? "services"
            : "venues";

      const items = customerCatalog.items
        .filter(
          (item) =>
            item.collection === collection &&
            item.name.toLowerCase().includes(search.toLowerCase()),
        )
        .map((item) => ({
          id: item.id,
          kind,
          name: item.name,
          organizerName: customerCatalog.organizer.name,
          photoUrl: item.imageUrl,
          summary: item.description || null,
        }));

      setResult({ key, data: { items, nextCursor: null } });

      return;
    }

    let current = true;
    getInquiryCatalog(organizerId, inquiryId, kind, search, page.cursor).then(
      (data) => {
        if (current) setResult({ key, data });
      },
      (cause: unknown) => {
        if (current)
          setResult({
            key,
            error:
              cause instanceof Error
                ? cause.message
                : "Unable to load catalog options.",
          });
      },
    );

    return () => {
      current = false;
    };
  }, [organizerId, inquiryId, kind, search, page.cursor, key, customerCatalog]);

  const capacityConfig =
    daySelection?.kind === "venue" ? daySelection.capacity : undefined;
  const [capacities, setCapacities] = useState<Record<string, number | null>>(
    {},
  );
  useEffect(() => {
    if (!capacityConfig || !result?.data || result.key !== key) return;

    if (customerCatalog) {
      setCapacities(
        Object.fromEntries(
          customerCatalog.items
            .filter((item) => item.collection === "venues")
            .map((item) => [item.id, item.maxGuests]),
        ),
      );

      return;
    }

    let active = true;
    setCapacities({});

    for (const item of result.data.items) {
      getAdminVenue(capacityConfig.organizerSlug, item.id)
        .then((venue) => {
          if (active)
            setCapacities((current) => ({
              ...current,
              [item.id]: venue.maxGuests,
            }));
        })
        .catch(() => {
          if (active)
            setCapacities((current) => ({ ...current, [item.id]: null }));
        });
    }

    return () => {
      active = false;
    };
  }, [capacityConfig?.organizerSlug, result, key, customerCatalog]);

  useEffect(() => {
    if (!daySelection || draft.trim() === search) return;

    const timer = setTimeout(() => setSearch(draft.trim()), 250);

    return () => clearTimeout(timer);
  }, [daySelection, draft, search]);

  function submitSearch(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    page.reset();
    setSearch(draft.trim());
    setAttempt((value) => value + 1);
  }

  useLayoutEffect(() => {
    if (fixedKind) searchArea.current?.querySelector("input")?.focus();
  }, [fixedKind]);

  const response = result?.key === key ? result : undefined;

  const displayItems = response?.data?.items.filter(
    (item) =>
      daySelection?.kind !== "venue" ||
      !daySelection.includedVenueIds?.includes(item.id),
  );

  function chooseItem(item: InquiryCatalogItem) {
    if (daySelection && daySelection.kind !== "service") {
      daySelection.select(item);
    } else if (serviceSelection) {
      setSelectedServices((previous) => {
        const next = new Map(previous);

        if (next.has(item.id)) {
          if (!serviceSelection.lockedIds?.includes(item.id))
            next.delete(item.id);
        } else if (
          next.size + serviceSelection.customCount <
          MAX_BOOKING_ADDON_SERVICES
        )
          next.set(item.id, item);

        return next;
      });
    }
  }

  return (
    <Dialog
      title={
        daySelection
          ? daySelection.kind === "service"
            ? "Choose services"
            : `Choose a ${daySelection.kind}`
          : "Share from catalog"
      }
      intro={dayLabel}
      className={daySelection ? "inquiry-planning-picker" : undefined}
      onClose={onClose}
      actions={
        serviceSelection && (
          <>
            <span role="status">{selectedCount} selected</span>
            <Button
              onClick={() =>
                serviceSelection.apply(
                  originalServiceIds.filter((id) => !selectedServices.has(id)),
                  [...selectedServices.values()].filter(
                    (item): item is InquiryCatalogItem =>
                      item !== null && !originalServiceIds.includes(item.id),
                  ),
                )
              }
            >
              {originalServiceIds.length ? "Update services" : "Add services"}
            </Button>
          </>
        )
      }
    >
      <div className="inquiry-catalog">
        {!fixedKind && (
          <Tabs
            aria-label="Catalog item type"
            items={[...kinds]}
            active={kind ?? ""}
            onChange={(value) => {
              setKind(kinds.find((option) => option.value === value)?.value);
              setDraft("");
              setSearch("");
              setPreview(undefined);
            }}
          />
        )}
        {preview ? (
          <section
            className="inquiry-catalog"
            aria-label="Catalog item preview"
          >
            <SharedCatalogCard item={preview} />
            <div className="inquiry-toolbar">
              <Button variant="secondary" onClick={() => setPreview(undefined)}>
                Back to results
              </Button>
              <Button ref={attachButton} onClick={() => onSelect?.(preview)}>
                Attach to reply
              </Button>
            </div>
          </section>
        ) : (
          kind && (
            <>
              {daySelection?.kind === "venue" && daySelection.venueChoices}
              {daySelection ? (
                <div className="planning-picker-search" ref={searchArea}>
                  <SearchField
                    type="search"
                    placeholder={searchLabel}
                    value={draft}
                    onChange={(event) => {
                      setDraft(
                        event.target.value.slice(0, MAX_CATALOG_SEARCH_LENGTH),
                      );
                    }}
                  />
                </div>
              ) : (
                <form
                  className="inquiry-catalog-search"
                  onSubmit={submitSearch}
                >
                  <FormField label="Find a published listing">
                    {(field) => (
                      <Input
                        {...field}
                        type="search"
                        name="catalog-search"
                        autoComplete="off"
                        maxLength={MAX_CATALOG_SEARCH_LENGTH}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                      />
                    )}
                  </FormField>
                  <Button variant="secondary" type="submit">
                    Search
                  </Button>
                </form>
              )}
              {!response && (
                <p
                  className={daySelection ? "planning-picker-empty" : undefined}
                  role="status"
                >
                  Loading catalog…
                </p>
              )}
              {response?.error && (
                <div role="alert">
                  <p>{response.error}</p>
                  <Button
                    variant="secondary"
                    onClick={() => setAttempt((value) => value + 1)}
                  >
                    Try again
                  </Button>
                </div>
              )}
              {response?.data && (
                <>
                  {displayItems?.length ? (
                    <ul
                      className={
                        daySelection
                          ? "inquiry-planning-picker-results"
                          : "inquiry-catalog-results"
                      }
                    >
                      {displayItems.map((item) => {
                        const selected =
                          daySelection && daySelection.kind !== "service"
                            ? daySelection.selectedId === item.id
                            : selectedServices.has(item.id);

                        const capacity = capacities[item.id];
                        const capacityReason = capacityConfig
                          ? capacity === undefined
                            ? "Checking capacity…"
                            : capacity === null
                              ? "Capacity unavailable"
                              : capacity < capacityConfig.required
                                ? `Capacity ${capacity}; requires ${capacityConfig.required} guests`
                                : undefined
                          : undefined;

                        return (
                          <li key={item.id}>
                            {daySelection ? (
                              <Button
                                variant="plain"
                                className="inquiry-planning-picker-result"
                                aria-pressed={selected}
                                disabled={
                                  !!serviceSelection?.lockedIds?.includes(
                                    item.id,
                                  ) ||
                                  (!!serviceSelection &&
                                    !selected &&
                                    !canSelectMore) ||
                                  !!capacityReason
                                }
                                onClick={() => chooseItem(item)}
                              >
                                <CatalogThumbnail
                                  src={
                                    item.photoUrl &&
                                    catalogMediaSrc(item.photoUrl)
                                  }
                                  fallbackIcon={
                                    catalogPlaceholderIcons[daySelection.kind]
                                  }
                                />
                                <span>
                                  <strong>{item.name}</strong>
                                  {serviceSelection?.lockedIds?.includes(
                                    item.id,
                                  ) && <small>Included in package</small>}
                                  {item.summary && (
                                    <small>{item.summary}</small>
                                  )}
                                  {capacityReason && (
                                    <small>{capacityReason}</small>
                                  )}
                                </span>
                                <Icon
                                  name={
                                    selected
                                      ? "check"
                                      : daySelection.kind !== "service"
                                        ? "chevron"
                                        : "plus"
                                  }
                                  size={17}
                                />
                              </Button>
                            ) : (
                              <Button
                                variant="secondary"
                                id={`${previewId}-${item.id}`}
                                onClick={(event) => {
                                  previewOpener.current =
                                    event.currentTarget.id;
                                  setPreview(item);
                                }}
                              >
                                Preview {item.name}
                              </Button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p
                      className={
                        daySelection ? "planning-picker-empty" : undefined
                      }
                    >
                      {daySelection && !search
                        ? `No published ${kind}s yet.`
                        : "No published listings match your search."}
                    </p>
                  )}
                  {(page.page > 1 || response.data.nextCursor) && (
                    <Pagination
                      label="Catalog pages"
                      page={page.page}
                      hasNextPage={!!response.data.nextCursor}
                      onPrevious={page.previous}
                      onNext={() =>
                        page.next(response.data?.nextCursor ?? null)
                      }
                    />
                  )}
                </>
              )}
            </>
          )
        )}
      </div>
    </Dialog>
  );
}
