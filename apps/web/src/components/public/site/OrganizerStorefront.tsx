import {
  ActionLink,
  Brand,
  CatalogCanvas,
  CatalogSections,
  CatalogThumbnail,
  Icon,
  NotificationProvider,
} from "@event-management/ui";
import {
  catalogCollections,
  type OrganizerCatalog,
  type OrganizerCatalogCollection,
  type OrganizerCatalogDetail,
} from "@event-management/contracts/organizer-catalog";
import type { ReactNode } from "react";
import type { OrganizerDetails } from "@event-management/contracts/organizer-details";
import { AuthProvider } from "../../../lib/auth/AuthProvider";
import { catalogMediaSrc } from "../../../lib/data/catalog/media";
import { formatPesosFromMinor } from "../../../lib/utils/formatting/money";
import { storefrontCustomerPath } from "../../../lib/navigation/workspace-navigation";
import {
  capacityLabel,
  organizerListingPrice,
} from "../../../lib/utils/catalog/organizer-catalog";
import {
  storefrontIntentHref,
  type StorefrontIntent,
} from "../../../lib/services/salikha/storefront-intent";
import { AccountLink } from "../../auth/PublicAccountLink";
import { customerPaths } from "../../app/routes";
import { CatalogListingCard } from "../../catalog/CatalogListingCards";
import { resolveSections } from "../../catalog/CatalogContent";
import {
  hasOrganizerContact,
  organizerContactId,
  OrganizerStorefrontFooter,
} from "./OrganizerStorefrontFooter";
import { ShowcaseCover } from "./ShowcaseCard";
import "../../../styles/catalog/studio-editor.css";
import { ShowcaseGallery } from "./ShowcaseGallery";
import { StorefrontInquiry } from "../../booking-requests/StorefrontInquiry";
import PublicChat from "./PublicChat";

const collections = Object.entries(catalogCollections) as [
  OrganizerCatalogCollection,
  string,
][];

type OrganizerStorefrontProps = {
  catalog: OrganizerCatalog | null;
  details?: OrganizerDetails | null;
  collection?: OrganizerCatalogCollection;
  listing: OrganizerCatalogDetail | null;
  unavailable: boolean;
  resume: boolean;
  inquiryIntent?: StorefrontIntent;
};

export function OrganizerStorefront(props: OrganizerStorefrontProps) {
  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <OrganizerStorefrontContent {...props} />
      </AuthProvider>
    </NotificationProvider>
  );
}

function OrganizerStorefrontContent({
  catalog,
  details = null,
  collection,
  listing,
  unavailable,
  resume,
  inquiryIntent,
}: OrganizerStorefrontProps) {
  if (!catalog) {
    return (
      <section className="salikha-wrap salikha-section salikha-page-intro">
        <h1>Storefront unavailable</h1>
        <p>
          This organizer’s storefront is currently private or the link has
          changed.
        </p>
        {inquiryIntent && (
          <StorefrontInquiry
            unavailableIntent={inquiryIntent}
            resume={resume}
          />
        )}
        <ActionLink href="/organizers">Find an organizer</ActionLink>
      </section>
    );
  }

  const { organizer, items } = catalog;
  const introduction = details?.introduction || organizer.profile?.introduction;
  const contactLink = hasOrganizerContact(details) ? (
    <a href={`#${organizerContactId}`}>Contact</a>
  ) : null;
  const base = `/o/${encodeURIComponent(organizer.slug)}`;
  const intent = {
    organizerSlug: organizer.slug,
    ...(listing
      ? { listing: { collection: listing.collection, slug: listing.slug } }
      : {}),
  };
  const loginHref = storefrontIntentHref(intent) ?? "/login";
  const inquiry = (
    <StorefrontInquiry
      organizer={organizer}
      listing={listing ?? undefined}
      items={items}
      resume={resume}
    />
  );

  const heroImage = items.find(({ imageUrl }) => imageUrl)?.imageUrl;

  const price = listing ? organizerListingPrice(listing) : undefined;
  let content;

  if (unavailable) {
    content = (
      <section className="salikha-wrap salikha-section salikha-page-intro">
        <h1>Page unavailable</h1>
        <p>Browse this organizer’s published work from their storefront.</p>
        {inquiryIntent && (
          <StorefrontInquiry
            organizer={organizer}
            items={items}
            unavailableIntent={inquiryIntent}
            resume={resume}
          />
        )}
        <ActionLink href={base}>Return to {organizer.name}</ActionLink>
      </section>
    );
  } else if (listing) {
    const label = catalogCollections[listing.collection];
    const capacity = capacityLabel(listing.maxGuests);
    content = (
      <article>
        <div className="salikha-wrap salikha-section salikha-listing">
          <div>
            <ActionLink href={`${base}/${listing.collection}`}>
              All {label.toLowerCase()}
            </ActionLink>
            <h1>{listing.name}</h1>
            <p>{listing.description}</p>
            {listing.location && <p>{listing.location}</p>}
            {capacity && <p>{capacity}</p>}
            {price && <p className="salikha-card-price">{price}</p>}
            {inquiry}
          </div>
          <CatalogThumbnail
            src={
              listing.imageUrl ? catalogMediaSrc(listing.imageUrl) : undefined
            }
          />
        </div>
        <ListingStructuredDetails listing={listing} />
        {!!listing.sections.some(({ widgets }) => widgets.length) && (
          <CatalogCanvas>
            <CatalogSections
              sections={resolveSections(listing.sections)}
              includedServices={listing.collection === "packages"}
              referenceBase={base}
            />
          </CatalogCanvas>
        )}
        {!!listing.gallery.length && (
          <section
            className="salikha-wrap salikha-section"
            aria-label="Gallery"
          >
            <ShowcaseGallery media={listing.gallery} videoMode="click" />
          </section>
        )}
      </article>
    );
  } else if (collection) {
    content = (
      <StorefrontCollection
        catalog={catalog}
        collection={collection}
        inquiry={inquiry}
      />
    );
  } else {
    content = (
      <>
        <section className="amac-hero">
          <div className="amac-hero-copy">
            <h1>{organizer.profile?.tagline || organizer.name}</h1>
            {introduction && <p>{introduction}</p>}
            <div className="amac-hero-actions">
              <a
                className="button button-primary"
                href={`${base}/${items[0]?.collection ?? "packages"}`}
              >
                Explore{" "}
                {catalogCollections[
                  items[0]?.collection ?? "packages"
                ].toLowerCase()}{" "}
                <Icon name="arrow" size={18} />
              </a>
              {inquiry}
              <PublicChat
                organizerId={organizer.id}
                organizerSlug={organizer.slug}
                organizerName={organizer.name}
              />
            </div>
          </div>
          <figure className="amac-hero-photo">
            <CatalogThumbnail
              src={heroImage ? catalogMediaSrc(heroImage) : undefined}
            />
            {organizer.profile?.location && (
              <figcaption>{organizer.profile.location}</figcaption>
            )}
          </figure>
        </section>
        {collections.map(([key]) => (
          <StorefrontCollection
            key={key}
            catalog={catalog}
            collection={key}
            preview
          />
        ))}
        {organizer.profile?.description && (
          <section className="salikha-band" id="about">
            <div className="salikha-wrap salikha-band-inner">
              <h2>About {organizer.name}</h2>
              <p>{organizer.profile.description}</p>
            </div>
          </section>
        )}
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
            <Brand name={organizer.name} amacLogo />
          ) : (
            organizer.name
          )}
        </a>
        <nav className="public-nav" aria-label="Storefront navigation">
          {collections.map(([key, label]) => (
            <a
              href={`${base}/${key}`}
              key={key}
              aria-current={collection === key ? "page" : undefined}
            >
              {label}
            </a>
          ))}
          {contactLink}
        </nav>
        <div className="header-actions">
          <AccountLink
            loginHref={loginHref}
            customerHref={storefrontCustomerPath(
              customerPaths.Home,
              organizer.slug,
            )}
            className="button button-link"
          />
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
              {contactLink && (
                <a
                  href={`#${organizerContactId}`}
                  onClick={(event) =>
                    event.currentTarget
                      .closest("details")
                      ?.removeAttribute("open")
                  }
                >
                  Contact
                </a>
              )}
            </nav>
          </details>
        </div>
      </header>
      {content}
      <OrganizerStorefrontFooter
        name={organizer.name}
        details={details}
        showIntroduction={Boolean(collection || listing)}
      />
    </div>
  );
}

const hours = (minutes: number) =>
  minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} minutes`;

function VenueStructuredDetails({
  details,
}: {
  details: NonNullable<OrganizerCatalogDetail["venueDetails"]>;
}) {
  const rows: [string, string][] = [];

  if (details.includedMinutes != null)
    rows.push(["Included time", hours(details.includedMinutes)]);

  if (details.overtimeRateMinor != null)
    rows.push([
      "Overtime rate",
      `${formatPesosFromMinor(details.overtimeRateMinor)} / hour`,
    ]);

  if (details.setupMinutes != null)
    rows.push(["Setup buffer", `${details.setupMinutes} minutes`]);

  if (details.cleanupMinutes != null)
    rows.push(["Cleanup buffer", `${details.cleanupMinutes} minutes`]);

  if (!rows.length && !details.houseRules.length) return null;

  return (
    <section className="salikha-wrap salikha-section salikha-listing-details">
      {rows.length > 0 && (
        <div>
          <h2>Rates &amp; timing</h2>
          <dl className="salikha-detail-rows">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {details.houseRules.length > 0 && (
        <div>
          <h2>House rules</h2>
          <ol className="salikha-house-rules">
            {details.houseRules.map((rule, index) => (
              <li key={index}>
                <strong>{rule.title}</strong>
                <span>{rule.rule}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function ServiceStructuredDetails({
  details,
}: {
  details: NonNullable<OrganizerCatalogDetail["serviceDetails"]>;
}) {
  const rows: [string, string][] = [];

  if (details.availableQuantity != null)
    rows.push([
      "Availability",
      `${details.availableQuantity}${details.availableUnit ? ` ${details.availableUnit}` : ""}`,
    ]);

  if (details.minimumLeadDays)
    rows.push([
      "Lead time",
      `${details.minimumLeadDays} day${details.minimumLeadDays === 1 ? "" : "s"}`,
    ]);

  if (details.pricingMode === "fixed") rows.push(["Pricing", "Fixed price"]);
  else if (details.pricingMode === "base_excess")
    rows.push(["Pricing", "Base price + excess"]);

  const limits: string[] = [];

  if (details.maximumPax != null)
    limits.push(`up to ${details.maximumPax} guests`);

  if (details.maximumMinutes != null)
    limits.push(`up to ${hours(details.maximumMinutes)}`);

  if (limits.length)
    rows.push([
      "Limits",
      `Ends when whichever maximum is reached first — ${limits.join(" or ")}.`,
    ]);

  const excess: string[] = [];

  if (details.extraPaxRateMinor != null)
    excess.push(
      `${formatPesosFromMinor(details.extraPaxRateMinor)} / extra guest`,
    );

  if (details.extraHourRateMinor != null)
    excess.push(
      `${formatPesosFromMinor(details.extraHourRateMinor)} / extra hour`,
    );

  if (excess.length) rows.push(["Excess rates", excess.join(" · ")]);

  if (!rows.length) return null;

  return (
    <section className="salikha-wrap salikha-section salikha-listing-details">
      <dl className="salikha-detail-rows">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function PackageStructuredDetails({
  details,
}: {
  details: NonNullable<OrganizerCatalogDetail["packageDetails"]>;
}) {
  if (!details.inclusions.length && !details.venue) return null;

  return (
    <section className="salikha-wrap salikha-section salikha-listing-details">
      {details.inclusions.length > 0 && (
        <div>
          <h2>What&apos;s included</h2>
          <ul className="salikha-inclusion-list">
            {details.inclusions.map((inclusion, index) => (
              <li key={index}>
                <strong>
                  {inclusion.type === "service"
                    ? (inclusion.name ?? "Included service")
                    : inclusion.type === "item"
                      ? inclusion.name
                      : inclusion.text}
                </strong>
                {inclusion.type !== "note" && (
                  <span>
                    {inclusion.type === "service"
                      ? [
                          inclusion.pax != null
                            ? `${inclusion.pax} guests`
                            : null,
                          inclusion.minutes != null
                            ? `${Math.round(inclusion.minutes / 60)} hours`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Included service"
                      : `${inclusion.quantity} ${inclusion.unit}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {details.venue && (
        <div>
          <h2>Venue</h2>
          <p>
            <strong>{details.venue.name}</strong>
            {details.venue.location ? ` · ${details.venue.location}` : ""}
          </p>
        </div>
      )}
    </section>
  );
}

function ListingStructuredDetails({
  listing,
}: {
  listing: OrganizerCatalogDetail;
}) {
  if (listing.venueDetails)
    return <VenueStructuredDetails details={listing.venueDetails} />;

  if (listing.serviceDetails)
    return <ServiceStructuredDetails details={listing.serviceDetails} />;

  if (listing.packageDetails)
    return <PackageStructuredDetails details={listing.packageDetails} />;

  return null;
}

function StorefrontCollection({
  catalog,
  collection,
  preview = false,
  inquiry,
}: {
  catalog: OrganizerCatalog;
  collection: OrganizerCatalogCollection;
  preview?: boolean;
  inquiry?: ReactNode;
}) {
  const items = catalog.items.filter((item) => item.collection === collection);

  const label = catalogCollections[collection];
  const base = `/o/${encodeURIComponent(catalog.organizer.slug)}/${collection}`;

  if (preview && !items.length) return null;

  return (
    <section
      className={`section${collection === "packages" ? " packages" : ""}${preview ? " salikha-discovery" : ""}`}
    >
      <div className="section-heading">
        {preview ? (
          <h2 className="section-title small">{label}</h2>
        ) : (
          <h1 className="section-title">{label}</h1>
        )}
        {preview ? (
          <ActionLink href={base}>View all {label.toLowerCase()}</ActionLink>
        ) : (
          inquiry
        )}
      </div>
      {items.length ? (
        <div className="catalog-grid">
          {(preview ? items.slice(0, 3) : items).map((item) => {
            const href = `${base}/${encodeURIComponent(item.slug)}`;

            if (collection === "showcases")
              return (
                <ShowcaseCover
                  key={item.id}
                  title={item.name}
                  image={catalogMediaSrc(item.imageUrl ?? "")}
                  href={href}
                />
              );

            return (
              <CatalogListingCard
                key={item.id}
                item={item}
                kind={
                  collection === "venues"
                    ? "venue"
                    : collection === "packages"
                      ? "package"
                      : "service"
                }
                price={
                  organizerListingPrice(item) ?? item.location ?? undefined
                }
                secondary={capacityLabel(item.maxGuests)}
                action={{ href }}
              />
            );
          })}
        </div>
      ) : (
        <p className="salikha-empty">
          There are no published {label.toLowerCase()} yet.
        </p>
      )}
    </section>
  );
}
