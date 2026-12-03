import { useEffect, useState } from "react";
import {
  ActionLink,
  Brand,
  Button,
  CatalogCanvas,
  CatalogSections,
  Icon,
  NotificationProvider,
  Toast,
} from "@event-management/ui";
import {
  getOrganizerCatalog,
  storefrontCollections,
  type OrganizerCatalogResponse,
  type PublicOrganizer,
  type StorefrontCollection as Collection,
  type StorefrontListing,
} from "../../../lib/data/salikha/storefront";
import { packageImageSrc } from "../../../lib/data/catalog/packages";
import { showcaseMediaSrc } from "../../../lib/data/showcases/showcases";
import { AuthProvider } from "../../../lib/auth/AuthProvider";
import { ApiError } from "../../../lib/http/request";
import {
  OrganizerListingCard,
  storefrontListingPrice,
} from "../catalog/OrganizerCatalog";
import { storefrontHref } from "../../../lib/services/salikha/storefront-intent";
import { resolveSections } from "../../catalog/CatalogContent";
import { StorefrontInquiry } from "./StorefrontInquiry";

const collections = Object.entries(storefrontCollections) as [
  Collection,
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
  const [catalog, setCatalog] = useState<OrganizerCatalogResponse | null>(null);
  const [failure, setFailure] = useState<"missing" | "unavailable" | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setFailure(null);
    void getOrganizerCatalog(slug)
      .then((result) => {
        if (active) setCatalog(result);
      })
      .catch((cause) => {
        if (active)
          setFailure(
            cause instanceof ApiError && cause.status === 404
              ? "missing"
              : "unavailable",
          );
      });

    return () => {
      active = false;
    };
  }, [slug, attempt]);

  if (failure)
    return (
      <section className="salikha-wrap salikha-section salikha-page-intro">
        <h1>Storefront unavailable</h1>
        <div className="salikha-feedback">
          {failure === "missing" ? (
            <p>This storefront is private or the link has changed.</p>
          ) : (
            <>
              <Toast tone="danger" placement="inline">
                We couldn’t load this storefront.
              </Toast>
              <Button
                variant="secondary"
                onClick={() => setAttempt((value) => value + 1)}
              >
                Retry
              </Button>
            </>
          )}
          <ActionLink href="/organizers">Browse organizers</ActionLink>
        </div>
      </section>
    );

  if (!catalog || catalog.organizer.slug !== slug)
    return (
      <p role="status" className="salikha-wrap salikha-section salikha-empty">
        Loading storefront…
      </p>
    );

  const { organizer, items } = catalog;
  const base = storefrontHref(slug);
  const [section, listingSlug, ...rest] = path.split("/").filter(Boolean);

  const collection = collections.find(([key]) => key === section);

  const listing = items.find(
    (item) => item.collection === collection?.[0] && item.slug === listingSlug,
  );

  function openListing(collection: Collection, id: string) {
    const item = items.find(
      (entry) => entry.collection === collection && entry.id === id,
    );

    if (item)
      window.location.assign(
        storefrontHref(slug, { collection, slug: item.slug }),
      );
  }

  const organizerImage = packageImageSrc(organizer.imageUrl);
  const listingImage =
    listing?.imageUrl &&
    (listing.collection === "showcases"
      ? showcaseMediaSrc(listing.imageUrl)
      : packageImageSrc(listing.imageUrl));
  const inquiry = (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <StorefrontInquiry
          organizer={organizer}
          listing={listing}
          resume={resume}
        />
      </AuthProvider>
    </NotificationProvider>
  );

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
            <h1>{listing.name}</h1>
            {!!listing.description && <p>{listing.description}</p>}
            {listing.collection !== "showcases" && (
              <p className="salikha-card-price">
                {storefrontListingPrice(listing)}
                {listing.maxGuests != null &&
                  ` · Up to ${listing.maxGuests} guests`}
              </p>
            )}
            {inquiry}
          </div>
          {listingImage && (
            <img src={listingImage} alt="" width="760" height="760" />
          )}
        </div>
        {!!listing.sections?.some(({ widgets }) => widgets.length) && (
          <CatalogCanvas>
            <CatalogSections
              sections={resolveSections(listing.sections)}
              onOpenPackage={(id) => openListing("packages", id)}
              onOpenService={(id) => openListing("services", id)}
            />
          </CatalogCanvas>
        )}
      </article>
    );
  } else if (collection) {
    content = (
      <StorefrontCollection
        organizer={organizer}
        collection={collection[0]}
        items={items}
      />
    );
  } else {
    content = (
      <>
        <section
          className={`amac-hero${organizerImage ? "" : " salikha-hero-without-image"}`}
        >
          <div className="amac-hero-copy">
            {organizer.location && (
              <span className="salikha-eyebrow">{organizer.location}</span>
            )}
            <h1>{organizer.name}</h1>
            {!!organizer.description && <p>{organizer.description}</p>}
            <div className="amac-hero-actions">
              <a className="button button-primary" href={`${base}/packages`}>
                Explore packages <Icon name="arrow" size={18} />
              </a>
              {inquiry}
            </div>
          </div>
          {organizerImage && (
            <figure className="amac-hero-photo">
              <img
                src={organizerImage}
                width="960"
                height="1120"
                alt=""
                fetchPriority="high"
              />
            </figure>
          )}
        </section>
        {collections.map(([key]) => (
          <StorefrontCollection
            key={key}
            organizer={organizer}
            collection={key}
            items={items}
            preview
          />
        ))}
      </>
    );
  }

  return (
    <div
      className={`public-site salikha-storefront${organizer.slug === "luna-events" ? " salikha-storefront-luna" : ""}`}
    >
      <header className="public-header">
        <a href={base} className="salikha-storefront-brand">
          {organizer.slug === "styled-by-amac" &&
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
          <a
            href="/organizers"
            className="button button-link salikha-storefront-directory"
          >
            Browse organizers
          </a>
          <a href="/login" className="button button-link">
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
              <a href="/organizers">Browse organizers</a>
              <a href="/login">Sign in</a>
            </nav>
          </details>
        </div>
      </header>
      {content}
      <footer className="salikha-footer">
        <div className="salikha-wrap salikha-footer-inner">
          <div>
            <strong>{organizer.name}</strong>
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
  items,
  preview = false,
}: {
  organizer: PublicOrganizer;
  collection: Collection;
  items: StorefrontListing[];
  preview?: boolean;
}) {
  const visible = items.filter((item) => item.collection === collection);

  const label = storefrontCollections[collection];

  if (preview && !visible.length) return null;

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
      {visible.length ? (
        <div className="catalog-grid">
          {(preview ? visible.slice(0, 3) : visible).map((listing) => (
            <OrganizerListingCard
              organizerSlug={organizer.slug}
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
