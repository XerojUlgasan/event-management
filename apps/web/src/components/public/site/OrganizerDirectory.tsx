import { useEffect, useState } from "react";
import {
  ActionLink,
  Button,
  FormField,
  Input,
  Toast,
} from "@event-management/ui";
import {
  getOrganizerDirectory,
  type PublicOrganizer,
} from "../../../lib/data/salikha/storefront";
import { packageImageSrc } from "../../../lib/data/catalog/packages";
import { storefrontHref } from "../../../lib/services/salikha/storefront-intent";

export function OrganizerDirectory({
  searchable = false,
}: {
  searchable?: boolean;
}) {
  const [query, setQuery] = useState("");

  const [organizers, setOrganizers] = useState<PublicOrganizer[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError(false);
    void getOrganizerDirectory()
      .then(({ organizers }) => {
        if (active) setOrganizers(organizers);
      })
      .catch(() => {
        if (active) setError(true);
      });

    return () => {
      active = false;
    };
  }, [attempt]);

  if (error)
    return (
      <div className="salikha-feedback">
        <Toast tone="danger" placement="inline">
          We couldn’t load the organizer directory.
        </Toast>
        <Button
          variant="secondary"
          onClick={() => setAttempt((value) => value + 1)}
        >
          Retry
        </Button>
      </div>
    );

  if (!organizers)
    return (
      <p role="status" className="salikha-empty">
        Loading organizers…
      </p>
    );

  const search = query.trim().toLocaleLowerCase();

  const visible = organizers.filter((organizer) =>
    `${organizer.name} ${organizer.location ?? ""} ${organizer.description ?? ""}`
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
            const href = storefrontHref(organizer.slug);
            const image = packageImageSrc(organizer.imageUrl);

            return (
              <article className="salikha-photo-card" key={organizer.id}>
                {image && (
                  <a
                    className="salikha-card-image"
                    href={href}
                    aria-label={`View ${organizer.name}`}
                    tabIndex={-1}
                  >
                    <img
                      src={image}
                      alt=""
                      width="680"
                      height="440"
                      loading="lazy"
                    />
                  </a>
                )}
                <div className="salikha-card-content">
                  {organizer.location && (
                    <p className="salikha-eyebrow">{organizer.location}</p>
                  )}
                  {searchable ? (
                    <h2>{organizer.name}</h2>
                  ) : (
                    <h3>{organizer.name}</h3>
                  )}
                  {organizer.description && <p>{organizer.description}</p>}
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
