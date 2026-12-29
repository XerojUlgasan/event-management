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
import { landingPreview } from "../../../lib/services/catalog/landing-preview";
import { PublicLanding } from "./PublicLanding";
import { ShowcaseCover } from "./ShowcaseCard";
import { ShowcaseGallery } from "./ShowcaseGallery";
import { StorefrontInquiry } from "../../booking-requests/StorefrontInquiry";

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
  const base = `/o/${encodeURIComponent(organizer.slug)}`;
  const inquiry = (
    <StorefrontInquiry
      organizer={organizer}
      listing={listing ?? undefined}
      items={items}
      resume={resume}
    />
  );

  const isLanding = !unavailable && !listing && !collection;
  const hasContact = hasOrganizerContact(details);
  const hasAbout = introduction || organizer.profile?.description;

  const links = isLanding
    ? [
        ...(items.some((item) => item.collection === "showcases")
          ? [{ href: "#showcases", label: "Our work" }]
          : []),
        ...(items.some((item) => item.collection !== "showcases")
          ? [{ href: "#catalog", label: "Our catalog" }]
          : []),
        { href: "#how-it-works", label: "How it works" },
        ...(hasAbout
          ? [
              {
                href: "#about",
                label: hasContact ? "About & contact" : "About us",
              },
            ]
          : hasContact
            ? [{ href: `#${organizerContactId}`, label: "Contact" }]
            : []),
      ]
    : [
        ...collections.map(([key, label]) => ({
          href: `${base}/${key}`,
          label,
        })),
        ...(hasContact
          ? [{ href: `#${organizerContactId}`, label: "Contact" }]
          : []),
      ];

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
        <PublicLanding
          base={base}
          name={organizer.name}
          tagline={organizer.profile?.tagline}
          location={organizer.profile?.location}
          sections={landingPreview([catalog])}
          inquiry={inquiry}
        />
        {hasAbout && (
          <section id="about" className="salikha-wrap landing-about">
            <h2>About {organizer.name}</h2>
            <div>
              {introduction && <p>{introduction}</p>}
              {organizer.profile?.description && (
                <p>{organizer.profile.description}</p>
              )}
            </div>
          </section>
        )}
      </>
    );
  }

  const header = (
    <>
      <a href={base} className="salikha-storefront-brand">
        {organizer.slug === "styled-by-amac" &&
        organizer.name === "Styled by AMAC" ? (
          <Brand name={organizer.name} amacLogo />
        ) : (
          organizer.name
        )}
      </a>
      <nav
        className={isLanding ? "salikha-desktop-nav" : "public-nav"}
        aria-label="Storefront navigation"
      >
        {links.map(({ href, label }) => (
          <a
            href={href}
            key={href}
            aria-current={href === `${base}/${collection}` ? "page" : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      <div className={isLanding ? "salikha-header-actions" : "header-actions"}>
        <AccountLink
          customerHref={storefrontCustomerPath(
            customerPaths.Home,
            organizer.slug,
          )}
          className={isLanding ? "salikha-sign-in" : "button button-link"}
        />
        <details
          className={isLanding ? "salikha-mobile-nav" : "public-mobile-nav"}
        >
          <summary aria-label="Open storefront navigation">
            <Icon name="menu" />
          </summary>
          <nav aria-label="Mobile storefront navigation">
            {links.map(({ href, label }) => (
              <a
                href={href}
                key={href}
                onClick={(event) =>
                  event.currentTarget
                    .closest("details")
                    ?.removeAttribute("open")
                }
              >
                {label}
              </a>
            ))}
          </nav>
        </details>
      </div>
    </>
  );

  return (
    <div
      className={`public-site salikha-storefront${organizer.slug === "luna-events" ? " salikha-storefront-luna" : ""}`}
    >
      <header className={isLanding ? "salikha-header" : "public-header"}>
        {isLanding ? (
          <div className="salikha-wrap salikha-header-inner">{header}</div>
        ) : (
          header
        )}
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
  inquiry,
}: {
  catalog: OrganizerCatalog;
  collection: OrganizerCatalogCollection;
  inquiry?: ReactNode;
}) {
  const items = catalog.items.filter((item) => item.collection === collection);

  const label = catalogCollections[collection];
  const base = `/o/${encodeURIComponent(catalog.organizer.slug)}/${collection}`;

  return (
    <section
      className={`section${collection === "packages" ? " packages" : ""}`}
    >
      <div className="section-heading">
        <h1 className="section-title">{label}</h1>
        {inquiry}
      </div>
      {items.length ? (
        <div className="catalog-grid">
          {items.map((item) => {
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
