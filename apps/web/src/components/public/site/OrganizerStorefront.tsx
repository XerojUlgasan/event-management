import { useSyncExternalStore } from "react";
import {
  ActionLink,
  Badge,
  Brand,
  CatalogCanvas,
  CatalogSections,
  Icon,
} from "@event-management/ui";
import {
  getDemoListings,
  storefrontCollections,
  type DemoCollection,
} from "../../../demo/salikha/catalog";
import {
  seedOrganizers,
  type DemoOrganizer,
} from "../../../demo/salikha/organizers";
import {
  getDemoOrganizers,
  isPublicDemoOrganizer,
  subscribeDemoOrganizers,
} from "../../../lib/services/salikha/organizers";
import { OrganizerListingCard } from "../catalog/OrganizerCatalog";
import { storefrontIntentHref } from "../../../lib/services/salikha/storefront-intent";
import { StorefrontInquiry } from "./StorefrontInquiry";

const collections = Object.entries(storefrontCollections) as [
  DemoCollection,
  string,
][];

export function OrganizerStorefront({
  slug,
  path,
  resume,
}: {
  slug: string;
  path: string;
  resume: boolean;
}) {
  const organizers = useSyncExternalStore(
    subscribeDemoOrganizers,
    getDemoOrganizers,
    () => seedOrganizers,
  );

  const organizer = organizers.find(
    (item) => item.slug === slug && isPublicDemoOrganizer(item),
  );

  const [section, listingSlug, ...rest] = path.split("/").filter(Boolean);

  const collection = collections.find(([key]) => key === section);

  if (!organizer) {
    return (
      <section className="salikha-wrap salikha-section salikha-page-intro">
        <h1>Storefront unavailable</h1>
        <p>
          This organizer’s storefront is currently private or the link has
          changed.
        </p>
        <ActionLink href="/organizers">Find an organizer</ActionLink>
      </section>
    );
  }

  const base = `/o/${slug}`;

  const listing =
    collection && listingSlug
      ? getDemoListings(organizer, collection[0]).find(
          (item) => item.slug === listingSlug,
        )
      : undefined;

  const intent =
    listing && collection
      ? {
          organizerId: organizer.id,
          collection: collection[0],
          listingSlug: listing.slug,
        }
      : { organizerId: organizer.id };
  const loginHref = storefrontIntentHref(intent) ?? "/login";

  let content;

  if (rest.length || (section && !collection) || (listingSlug && !listing)) {
    content = (
      <section className="salikha-wrap salikha-section salikha-page-intro">
        <h1>Page unavailable</h1>
        <p>Browse this organizer’s published work from their storefront.</p>
        <ActionLink href={base}>Return to {organizer.name}</ActionLink>
      </section>
    );
  } else if (listing && collection) {
    content = (
      <article>
        <div className="salikha-wrap salikha-section salikha-listing">
          <div>
            <ActionLink href={`${base}/${collection[0]}`}>
              All {collection[1].toLowerCase()}
            </ActionLink>
            <h1>{listing.title}</h1>
            <p>{listing.description}</p>
            {listing.summary && (
              <p className="salikha-card-price">{listing.summary}</p>
            )}
            <StorefrontInquiry
              organizer={organizer}
              listing={listing.title}
              intent={intent}
              resume={resume}
            />
          </div>
          <img src={listing.image} alt="" width="760" height="760" />
        </div>
        {!!listing.sections?.some(({ widgets }) => widgets.length) && (
          <CatalogCanvas>
            <CatalogSections sections={listing.sections} />
          </CatalogCanvas>
        )}
      </article>
    );
  } else if (collection) {
    content = (
      <StorefrontCollection organizer={organizer} collection={collection[0]} />
    );
  } else {
    content = (
      <>
        <section className="amac-hero">
          <div className="amac-hero-copy">
            <h1>{organizer.tagline || organizer.name}</h1>
            <p>{organizer.description}</p>
            <div className="amac-hero-actions">
              <a className="button button-primary" href={`${base}/packages`}>
                Explore packages <Icon name="arrow" size={18} />
              </a>
              <StorefrontInquiry
                organizer={organizer}
                intent={intent}
                resume={resume}
              />
            </div>
          </div>
          <figure className="amac-hero-photo">
            <img
              src={organizer.image}
              width="960"
              height="1120"
              alt=""
              fetchPriority="high"
            />
            {organizer.location && (
              <figcaption>{organizer.location}</figcaption>
            )}
          </figure>
        </section>
        {collections.map(([key]) => (
          <StorefrontCollection
            key={key}
            organizer={organizer}
            collection={key}
            preview
          />
        ))}
        <section className="salikha-band" id="about">
          <div className="salikha-wrap salikha-band-inner">
            <h2>About {organizer.name}</h2>
            <div>
              <p>
                {organizer.description || "Get in touch to discuss your event."}
              </p>
              <StorefrontInquiry organizer={organizer} intent={intent} />
            </div>
          </div>
        </section>
      </>
    );
  }

  return (
    <div
      className={`public-site salikha-storefront${organizer.id === "luna-events" ? " salikha-storefront-luna" : ""}`}
    >
      <header className="public-header">
        <a href={base} className="salikha-storefront-brand">
          {organizer.id === "styled-by-amac" &&
          organizer.name === "Styled by AMAC" ? (
            <Brand />
          ) : (
            organizer.name
          )}
        </a>
        <nav className="public-nav" aria-label="Storefront navigation">
          {collections.map(([key, label]) => (
            <a
              href={`${base}/${key}`}
              key={key}
              aria-current={section === key ? "page" : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
        <div className="header-actions">
          <a href={loginHref} className="button button-link">
            Sign in
          </a>
          <details className="public-mobile-nav">
            <summary aria-label="Open storefront navigation">
              <Icon name="menu" />
            </summary>
            <nav aria-label="Mobile storefront navigation">
              {collections.map(([key, label]) => (
                <a href={`${base}/${key}`} key={key}>
                  {label}
                </a>
              ))}
              <a href={loginHref}>Sign in</a>
            </nav>
          </details>
        </div>
      </header>
      {content}
      <footer className="salikha-footer">
        <div className="salikha-wrap salikha-footer-inner">
          <div>
            <strong>{organizer.name}</strong> <Badge>Demo storefront</Badge>
            <p>{organizer.location}</p>
          </div>
          <nav aria-label="Storefront footer">
            <a href="/organizers">Explore SALIKHA organizers</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function StorefrontCollection({
  organizer,
  collection,
  preview = false,
}: {
  organizer: DemoOrganizer;
  collection: DemoCollection;
  preview?: boolean;
}) {
  const items = getDemoListings(organizer, collection);
  const label = storefrontCollections[collection];

  if (preview && !items.length) return null;

  return (
    <section
      className={`section ${collection === "packages" ? "packages" : ""}`}
    >
      <div className="section-heading">
        {preview ? (
          <h2 className="section-title small">{label}</h2>
        ) : (
          <h1 className="section-title">{label}</h1>
        )}
        {preview && (
          <ActionLink href={`/o/${organizer.slug}/${collection}`}>
            View all {label.toLowerCase()}
          </ActionLink>
        )}
      </div>
      {items.length ? (
        <div className="catalog-grid">
          {(preview ? items.slice(0, 3) : items).map((listing) => (
            <OrganizerListingCard
              organizer={organizer}
              collection={collection}
              listing={listing}
              key={listing.slug}
            />
          ))}
        </div>
      ) : (
        <p className="salikha-empty">
          There are no published {label.toLowerCase()} yet.
        </p>
      )}
    </section>
  );
}
