import { useEffect, useRef, useState } from "react";
import {
  FormField,
  Icon,
  Input,
  ListingCard,
  Pagination,
} from "@event-management/ui";
import type { DirectoryOrganizer } from "../../../lib/server/catalog/load-organizer-directory";
import { catalogMediaSrc } from "../../../lib/data/catalog/media";

const directoryPageSize = 12;

export function OrganizerDirectory({
  organizers,
  searchable = false,
}: {
  organizers: DirectoryOrganizer[];
  searchable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const results = useRef<HTMLDivElement>(null);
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
                type="search"
                placeholder="Business name or location"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
            )}
          </FormField>
        </div>
      )}
      {visible.length ? (
        <div className="salikha-card-grid" ref={results}>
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
        <p role="status" className="salikha-empty">
          {search
            ? "No organizers match your search."
            : "There are no published organizers to show yet."}
        </p>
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
