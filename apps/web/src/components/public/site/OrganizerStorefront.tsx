import type { ComponentProps } from "react";
import {
  ActionLink,
  Brand,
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
import type { PublicPackage } from "../../../lib/data/catalog/packages";
import type { PublicService } from "../../../lib/data/catalog/services";
import { storefrontCustomerPath } from "../../../lib/navigation/workspace-navigation";
import {
  capacityLabel,
  organizerListingPrice,
  serviceListingLabels,
} from "../../../lib/utils/catalog/organizer-catalog";
import { type StorefrontIntent } from "../../../lib/services/salikha/storefront-intent";
import { AccountLink } from "../../auth/PublicAccountLink";
import { customerPaths } from "../../app/routes";
import { CatalogListingCard } from "../../catalog/CatalogListingCards";
import {
  CatalogReferenceBase,
  PackageDetail,
  ServiceDetail,
  VenueDetail,
} from "../../catalog/CatalogContent";
import {
  hasOrganizerContact,
  organizerContactId,
  OrganizerStorefrontFooter,
} from "./OrganizerStorefrontFooter";
import { ShowcaseCover } from "./ShowcaseCard";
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
  packageItem?: PublicPackage | null;
  serviceItem?: PublicService | null;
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
  packageItem,
  serviceItem,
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
  const inquiry = (
    <StorefrontInquiry
      organizer={organizer}
      listing={listing ?? undefined}
      items={items}
      resume={resume}
    />
  );

  const heroImage = items.find(({ imageUrl }) => imageUrl)?.imageUrl;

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
  } else if (listing && listing.collection !== "showcases") {
    const detail: Pick<
      ComponentProps<typeof PackageDetail>,
      "organizerName" | "bookingAction"
    > = {
      organizerName: organizer.name,
      bookingAction: (estimateChoices, renderActions) => (
        <StorefrontInquiry
          organizer={organizer}
          listing={listing}
          items={items}
          resume={resume}
          estimateChoices={estimateChoices}
          renderActions={renderActions}
        />
      ),
    };

    content = (
      <div className="catalog-detail-storefront">
        <CatalogReferenceBase.Provider value={base}>
          {listing.collection === "packages" && packageItem && (
            <PackageDetail key={listing.id} item={packageItem} {...detail} />
          )}
          {listing.collection === "services" && serviceItem && (
            <ServiceDetail key={listing.id} item={serviceItem} {...detail} />
          )}
          {listing.collection === "venues" && (
            <VenueDetail
              key={listing.id}
              item={venueContent(listing)}
              {...detail}
            />
          )}
        </CatalogReferenceBase.Provider>
      </div>
    );
  } else if (listing) {
    content = (
      <article>
        <div className="salikha-wrap salikha-section salikha-listing">
          <div>
            <ActionLink href={`${base}/showcases`}>All showcases</ActionLink>
            <h1>{listing.name}</h1>
            <p>{listing.description}</p>
            {listing.location && <p>{listing.location}</p>}
            {inquiry}
          </div>
          <CatalogThumbnail
            src={
              listing.imageUrl ? catalogMediaSrc(listing.imageUrl) : undefined
            }
          />
        </div>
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

const venueContent = (listing: OrganizerCatalogDetail) => ({
  id: listing.id,
  name: listing.name,
  description: listing.description,
  location: listing.location,
  maxGuests: listing.maxGuests,
  fixedPricePesos: listing.pricePesos,
  imageUrl: listing.imageUrl,
  gallery: listing.gallery.filter(({ kind }) => kind === "image"),
  ...listing.venueDetails,
});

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
                secondary={
                  item.collection === "services"
                    ? (serviceListingLabels(item).excess ?? undefined)
                    : capacityLabel(item.maxGuests, item.collection)
                }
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
