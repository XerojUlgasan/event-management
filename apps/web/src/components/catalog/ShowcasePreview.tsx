import { CatalogHeadline, PhotoGallery } from "@event-management/ui";
import { showcaseMediaSrc } from "../../lib/data/showcases/showcases";
import { ShowcaseGallery } from "../public/site/ShowcaseGallery";
import type { ShowcaseDraft } from "./ShowcaseMediaFields";
import "../../styles/catalog/catalog-detail.css";
import "../../styles/showcases/public.css";

import type { OrganizerCatalogItem } from "@event-management/contracts/organizer-catalog";
import { organizerListingPrice } from "../../lib/utils/catalog/organizer-catalog";

export function ShowcasePreview({
  draft,
  listings = [],
}: {
  draft: ShowcaseDraft;
  listings?: OrganizerCatalogItem[];
}) {
  const { cover, gallery, description } = draft;
  const title = draft.title.trim() || "Untitled showcase";

  return (
    <div className="catalog-detail catalog-detail-preview">
      <div className="catalog-detail-hero">
        <PhotoGallery
          coverOnly
          emptyLabel="No cover image yet"
          photos={
            cover
              ? [{ id: cover.id, url: showcaseMediaSrc(cover.url), alt: title }]
              : []
          }
        />
        <div className="catalog-detail-copy">
          <CatalogHeadline eyebrow="Past event" title={title} level={2} />
          {description.trim() && (
            <p className="catalog-detail-description">{description.trim()}</p>
          )}
          {!!listings.length && (
            <section className="showcase-preview-links">
              <h3>In this setup</h3>
              {listings.map((item) => (
                <p key={item.collection + item.id}>
                  {item.name} ·{" "}
                  {organizerListingPrice(item) ?? "Price on request"}
                </p>
              ))}
            </section>
          )}
          {gallery.length > 0 && (
            <section aria-label="Gallery">
              <ShowcaseGallery media={gallery} videoMode="click" />
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
