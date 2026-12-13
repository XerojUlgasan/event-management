import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type SubmitEvent,
} from "react";
import {
  Button,
  Dialog,
  FormField,
  Input,
  Pagination,
  Tabs,
} from "@event-management/ui";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { SharedCatalogCard } from "../../../messages/SharedCatalogCard";
import { getInquiryCatalog } from "../../../../lib/data/booking-requests/organizer-operations";
import { usePagination } from "../../../../lib/pagination/use-pagination";

const kinds = [
  { value: "package", label: "Packages" },
  { value: "service", label: "Services" },
  { value: "venue", label: "Venues" },
] as const;

export function InquiryCatalogDialog({
  organizerId,
  inquiryId,
  pickKind,
  onSelect,
  onClose,
}: {
  organizerId: string;
  inquiryId: string;
  pickKind?: "venue" | "service";
  onSelect: (item: InquiryCatalogItem) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<InquiryCatalogItem["kind"] | undefined>(
    pickKind,
  );
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<InquiryCatalogItem>();
  const [attempt, setAttempt] = useState(0);
  const attachButton = useRef<HTMLButtonElement>(null);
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
  const key = JSON.stringify([kind, search, page.cursor, attempt]);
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

  function submitSearch(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    page.reset();
    setSearch(draft.trim());
    setAttempt((value) => value + 1);
  }

  const response = result?.key === key ? result : undefined;

  return (
    <Dialog
      title={pickKind ? `Choose a catalog ${pickKind}` : "Share from catalog"}
      onClose={onClose}
    >
      <div className="inquiry-catalog">
        {!pickKind && (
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
              <Button ref={attachButton} onClick={() => onSelect(preview)}>
                {pickKind ? `Use this ${pickKind}` : "Attach to reply"}
              </Button>
            </div>
          </section>
        ) : (
          kind && (
            <>
              <form className="inquiry-catalog-search" onSubmit={submitSearch}>
                <FormField label="Find a published listing">
                  {(field) => (
                    <Input
                      {...field}
                      type="search"
                      name="catalog-search"
                      autoComplete="off"
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                    />
                  )}
                </FormField>
                <Button variant="secondary" type="submit">
                  Search
                </Button>
              </form>
              {!response && <p role="status">Loading catalog…</p>}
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
                  {response.data.items.length ? (
                    <ul className="inquiry-catalog-results">
                      {response.data.items.map((item) => (
                        <li key={item.id}>
                          <Button
                            variant="secondary"
                            id={`inquiry-preview-${item.id}`}
                            onClick={(event) => {
                              previewOpener.current = event.currentTarget.id;
                              setPreview(item);
                            }}
                          >
                            Preview {item.name}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No published listings match your search.</p>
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
