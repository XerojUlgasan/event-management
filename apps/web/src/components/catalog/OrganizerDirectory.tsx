import { useEffect, useRef, useState } from "react";
import {
  Button,
  FormField,
  Icon,
  Input,
  ListingCard,
  Pagination,
} from "@event-management/ui";
import type { DirectoryOrganizer } from "../../lib/data/catalog/public-discovery";
import { catalogMediaSrc } from "../../lib/data/catalog/media";

const directoryPageSize = 12;

export function OrganizerDirectory({
  organizers,
  searchable = false,
  gridClassName = "salikha-card-grid",
}: {
  organizers: DirectoryOrganizer[];
  searchable?: boolean;
  gridClassName?: string;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const results = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const focusResults = useRef(false);

  const search = query.trim().toLocaleLowerCase();

  const matches = organizers.filter((organizer) =>
    `${organizer.name} ${organizer.location} ${organizer.description}`
      .toLocaleLowerCase()
      .includes(search),
  );

  const visible = searchable
    ? matches.slice((page - 1) * directoryPageSize, page * directoryPageSize)
    : matches;

  useEffect(() => {
    if (!focusResults.current) return;

    focusResults.current = false;
    results.current?.querySelector("a")?.focus();
  }, [page]);

  function changeQuery(next: string) {
    setQuery(next);
    setPage(1);
  }

  function changePage(next: number) {
    focusResults.current = true;
    setPage(next);
  }

  return (
    <div>
      {searchable && (
        <div className="salikha-search">
          <FormField label="Search organizers">
            {(props) => (
              <Input
                {...props}
                ref={searchInput}
                type="search"
                placeholder="Business name or location"
                value={query}
                onChange={(event) => changeQuery(event.target.value)}
              />
            )}
          </FormField>
        </div>
      )}
      {visible.length ? (
        <div className={gridClassName} ref={results}>
          {visible.map((organizer) => {
            return (
              <ListingCard
                variant="directory"
                key={organizer.id}
                title={organizer.name}
                titleAs={searchable ? "h2" : "h3"}
                titleId={`organizer-${organizer.id}`}
                image={
                  organizer.imageUrl && catalogMediaSrc(organizer.imageUrl)
                }
                metadata={organizer.location}
                link={{
                  href: `/o/${encodeURIComponent(organizer.slug)}`,
                  cue: (
                    <>
                      Visit storefront <Icon name="arrow" size={16} />
                    </>
                  ),
                }}
              />
            );
          })}
        </div>
      ) : (
        <div role="status" className="salikha-empty">
          {organizers.length
            ? "No organizers match your search."
            : "There are no published organizers to show yet."}
          {organizers.length > 0 && (
            <>
              {" "}
              <Button
                variant="secondary"
                onClick={() => {
                  changeQuery("");
                  searchInput.current?.focus();
                }}
              >
                Clear search
              </Button>
            </>
          )}
        </div>
      )}
      {searchable && matches.length > directoryPageSize && (
        <Pagination
          page={page}
          label="Organizer pages"
          hasNextPage={page * directoryPageSize < matches.length}
          onPrevious={() => changePage(page - 1)}
          onNext={() => changePage(page + 1)}
        />
      )}
    </div>
  );
}
