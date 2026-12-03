import { useState, useSyncExternalStore } from "react";
import { ActionLink, FormField, Input } from "@event-management/ui";
import {
  getDemoOrganizers,
  isPublicDemoOrganizer,
  subscribeDemoOrganizers,
} from "../../../lib/services/salikha/organizers";
import { seedOrganizers } from "../../../demo/salikha/organizers";

export function OrganizerDirectory({
  searchable = false,
}: {
  searchable?: boolean;
}) {
  const [query, setQuery] = useState("");

  const organizers = useSyncExternalStore(
    subscribeDemoOrganizers,
    getDemoOrganizers,
    () => seedOrganizers,
  );

  const search = query.trim().toLocaleLowerCase();

  const visible = organizers.filter(
    (organizer) =>
      isPublicDemoOrganizer(organizer) &&
      `${organizer.name} ${organizer.location} ${organizer.description}`
        .toLocaleLowerCase()
        .includes(search),
  );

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
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
          </FormField>
        </div>
      )}
      {visible.length ? (
        <div className="salikha-card-grid">
          {visible.map((organizer) => {
            const href = `/o/${organizer.slug}`;

            return (
              <article className="salikha-photo-card" key={organizer.id}>
                <a
                  className="salikha-card-image"
                  href={href}
                  aria-label={`View ${organizer.name}`}
                  tabIndex={-1}
                >
                  <img
                    src={organizer.image}
                    alt=""
                    width="680"
                    height="440"
                    loading="lazy"
                  />
                </a>
                <div className="salikha-card-content">
                  {organizer.location && (
                    <p className="salikha-eyebrow">{organizer.location}</p>
                  )}
                  {searchable ? (
                    <h2>{organizer.name}</h2>
                  ) : (
                    <h3>{organizer.name}</h3>
                  )}
                  <p>{organizer.description || organizer.tagline}</p>
                  <ActionLink href={href}>Visit {organizer.name}</ActionLink>
                </div>
              </article>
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
    </div>
  );
}
