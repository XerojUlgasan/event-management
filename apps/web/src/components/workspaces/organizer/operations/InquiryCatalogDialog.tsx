import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";
import {
  Button,
  CatalogThumbnail,
  Dialog,
  FormField,
  Icon,
  Input,
  InputGroup,
  Pagination,
  Tabs,
} from "@event-management/ui";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { MAX_BOOKING_ADDON_SERVICES } from "@event-management/contracts/limits/booking-requests";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { SharedCatalogCard } from "../../../messages/SharedCatalogCard";
import { getInquiryCatalog } from "../../../../lib/data/booking-requests/organizer-operations";
import { catalogMediaSrc } from "../../../../lib/data/catalog/media";
import { usePagination } from "../../../../lib/pagination/use-pagination";
import "../../../../styles/workspaces/organizer/inquiry-planning-picker.css";

const kinds = [
  { value: "package", label: "Packages" },
  { value: "service", label: "Services" },
  { value: "venue", label: "Venues" },
] as const;

type DaySelection =
  | {
      kind: InquiryCatalogItem["kind"];
      selectedId: string | null;
      select: (item: InquiryCatalogItem) => void;
    }
  | {
      kind: "service";
      selectedIds: string[];
      customCount: number;
      apply: (removedIds: string[], additions: InquiryCatalogItem[]) => void;
    };

export function InquiryCatalogDialog({
  organizerId,
  inquiryId,
  pickKind,
  onSelect,
  daySelection,
  dayLabel,
  onClose,
}: {
  organizerId: string;
  inquiryId: string;
  onClose: () => void;
} & (
  | {
      pickKind?: "venue" | "service" | "package";
      onSelect: (item: InquiryCatalogItem) => void;
      daySelection?: never;
      dayLabel?: never;
    }
  | {
      pickKind?: never;
      onSelect?: never;
      daySelection: DaySelection;
      dayLabel: string;
    }
)) {
  const fixedKind = daySelection?.kind ?? pickKind;
  const [kind, setKind] = useState<InquiryCatalogItem["kind"] | undefined>(
    fixedKind,
  );
  const singleSelection =
    daySelection && "select" in daySelection ? daySelection : undefined;

  const serviceSelection =
    daySelection && "apply" in daySelection ? daySelection : undefined;

  const [originalServiceIds] = useState(
    () => serviceSelection?.selectedIds ?? [],
  );

  const [selectedServices, setSelectedServices] = useState(
    () =>
      new Map<string, InquiryCatalogItem | null>(
        originalServiceIds.map((id) => [id, null]),
      ),
  );

  const selectedCount =
    selectedServices.size + (serviceSelection?.customCount ?? 0);
  const canSelectMore = selectedCount < MAX_BOOKING_ADDON_SERVICES;
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<InquiryCatalogItem>();
  const [attempt, setAttempt] = useState(0);
  const attachButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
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
  }, [organizerId, inquiryId, kind, search, page.cursor, key]);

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

  const response = result?.key === key ? result : undefined;

  function chooseItem(item: InquiryCatalogItem) {
    if (singleSelection) {
      singleSelection.select(item);
    } else if (serviceSelection) {
      setSelectedServices((previous) => {
        const next = new Map(previous);

        if (next.has(item.id)) next.delete(item.id);
        else if (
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
        singleSelection
          ? `Choose a ${singleSelection.kind}`
          : serviceSelection
            ? "Choose services"
            : pickKind
              ? `Choose a catalog ${pickKind}`
              : "Share from catalog"
      }
      intro={dayLabel}
      className={daySelection ? "inquiry-planning-picker" : undefined}
      initialFocus={daySelection ? searchInput : undefined}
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
              Apply services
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
                {pickKind ? `Use this ${pickKind}` : "Attach to reply"}
              </Button>
            </div>
          </section>
        ) : (
          kind && (
            <>
              <form className="inquiry-catalog-search" onSubmit={submitSearch}>
                <FormField
                  label={
                    daySelection
                      ? `Search ${daySelection.kind}s`
                      : "Find a published listing"
                  }
                >
                  {(field) => {
                    const input = (
                      <Input
                        {...field}
                        variant={daySelection ? "plain" : undefined}
                        type="search"
                        name="catalog-search"
                        placeholder={
                          daySelection ? "Search by name…" : undefined
                        }
                        autoComplete="off"
                        ref={searchInput}
                        maxLength={MAX_CATALOG_SEARCH_LENGTH}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                      />
                    );

                    return daySelection ? (
                      <InputGroup leading={<Icon name="search" size={18} />}>
                        {input}
                      </InputGroup>
                    ) : (
                      input
                    );
                  }}
                </FormField>
                {!daySelection && (
                  <Button variant="secondary" type="submit">
                    Search
                  </Button>
                )}
              </form>
              {!response && (
                <p
                  className={daySelection ? "inquiry-picker-state" : undefined}
                  role="status"
                >
                  Loading catalog…
                </p>
              )}
              {response?.error && (
                <div
                  className={daySelection ? "inquiry-picker-state" : undefined}
                  role="alert"
                >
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
                  {response.data.items.length ? (
                    <ul
                      className={
                        daySelection
                          ? "inquiry-planning-picker-results"
                          : "inquiry-catalog-results"
                      }
                    >
                      {response.data.items.map((item) => {
                        const selected = singleSelection
                          ? singleSelection.selectedId === item.id
                          : selectedServices.has(item.id);

                        return (
                          <li key={item.id}>
                            {daySelection ? (
                              <Button
                                variant="plain"
                                className="inquiry-planning-picker-result"
                                aria-pressed={selected}
                                disabled={
                                  !!serviceSelection &&
                                  !selected &&
                                  !canSelectMore
                                }
                                onClick={() => chooseItem(item)}
                              >
                                <CatalogThumbnail
                                  src={
                                    item.photoUrl &&
                                    catalogMediaSrc(item.photoUrl)
                                  }
                                />
                                <span className="inquiry-picker-copy">
                                  <strong>{item.name}</strong>
                                  {item.summary && (
                                    <small>{item.summary}</small>
                                  )}
                                </span>
                                <Icon
                                  className="inquiry-picker-result-icon"
                                  name={
                                    selected
                                      ? "check"
                                      : singleSelection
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
                        daySelection ? "inquiry-picker-state" : undefined
                      }
                      role="status"
                    >
                      No published listings match your search.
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
