import { CatalogHeadline, PhotoGallery } from "@event-management/ui";
import { showcaseMediaSrc } from "../../lib/data/showcases/showcases";
import { ShowcaseGallery } from "../public/site/ShowcaseGallery";
import type { ShowcaseDraft } from "./ShowcaseMediaFields";
import "../../styles/catalog/catalog-detail.css";
import "../../styles/showcases/public.css";

export function ShowcasePreview({ draft }: { draft: ShowcaseDraft }) {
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
