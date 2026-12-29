import { Button, Icon } from "@event-management/ui";
import { includesService } from "@event-management/contracts/booking-day-choices";
import type { StorefrontListing } from "../../lib/data/salikha/storefront";
import { CatalogPreviewContent } from "../catalog/CatalogPreviewContent";
import type { BookingWizardDay } from "./booking-wizard-day";

function PreviewPage({
  item,
  organizerSlug,
  hidden = false,
}: {
  item: StorefrontListing;
  organizerSlug: string;
  hidden?: boolean;
}) {
  const { id, collection, slug } = item;
  const selection =
    collection === "venues"
      ? { entity: "venue" as const, id, slug, organizerSlug }
      : {
          entity:
            collection === "packages"
              ? ("package" as const)
              : ("service" as const),
          id,
        };

  return (
    <div
      className="wizard-preview-page"
      hidden={hidden}
      tabIndex={0}
      role="region"
      aria-label={item.name + " preview"}
    >
      <CatalogPreviewContent inquiry selection={selection} />
    </div>
  );
}

export function BookingPreview({
  home,
  item,
  organizerSlug,
  model,
  onBack,
}: {
  home?: StorefrontListing;
  item?: StorefrontListing;
  organizerSlug: string;
  model: BookingWizardDay;
  onBack: () => void;
}) {
  if (!item)
    return (
      <div className="wizard-preview-empty">
        <Icon name="eye" size={25} />
        <strong>Listing preview</strong>
        <p>
          Choose a package, venue, or service in Selections to see its details
          here.
        </p>
      </div>
    );

  const other = home?.id !== item.id;
  const included =
    item.collection === "services"
      ? includesService(model.pkg, item.id)
      : item.collection === "venues" && model.pkg?.venueId === item.id;

  const selected = [
    model.packageItem,
    model.venueItem,
    ...model.services.map((service) => service.item),
  ].some((entry) => entry?.id === item.id);

  return (
    <>
      {other && (
        <div className="wizard-preview-context">
          {home && (
            <Button variant="plain" icon="chevronLeft" onClick={onBack}>
              Back to{" "}
              {home.collection === "packages"
                ? "package"
                : home.collection === "venues"
                  ? "venue"
                  : "service"}
            </Button>
          )}
          <small>
            {included
              ? "Included in package"
              : selected
                ? "Selected"
                : "Preview only"}
          </small>
        </div>
      )}
      {home && (
        <PreviewPage
          key={home.id}
          hidden={other}
          item={home}
          organizerSlug={organizerSlug}
        />
      )}
      {other && (
        <PreviewPage key={item.id} item={item} organizerSlug={organizerSlug} />
      )}
    </>
  );
}
