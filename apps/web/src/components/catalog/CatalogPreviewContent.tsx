import { Button, useNotifications } from "@event-management/ui";
import { useEffect, useState, type ComponentProps } from "react";
import {
  getService,
  type PublicService,
} from "../../lib/data/catalog/services";
import {
  getPackage,
  type PublicPackage,
} from "../../lib/data/catalog/packages";
import { getStorefrontVenue } from "../../lib/data/salikha/storefront";
import {
  PackageDetail,
  ServiceDetail,
  VenueDetail,
  type VenueContent,
} from "./CatalogContent";
import type { CatalogSelection } from "./catalog-navigation-context";

export function CatalogPreviewContent({
  selection,
  inquiry = false,
  detailProps,
}: {
  selection:
    | CatalogSelection
    | { entity: "venue"; id: string; slug: string; organizerSlug: string };
  inquiry?: boolean;
  detailProps?: Pick<
    ComponentProps<typeof PackageDetail>,
    "organizerName" | "bookingAction" | "initialGuests"
  >;
}) {
  const { id, entity } = selection;
  const props = { preview: inquiry, showEstimator: !inquiry, ...detailProps };
  const [detail, setDetail] = useState<
    | { entity: "service"; item: PublicService }
    | { entity: "package"; item: PublicPackage }
    | { entity: "venue"; item: VenueContent }
    | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { notifyError } = useNotifications();

  const organizerSlug =
    selection.entity === "venue" ? selection.organizerSlug : "";
  const slug = selection.entity === "venue" ? selection.slug : "";
  useEffect(() => {
    let active = true;
    setLoading(true);
    setDetail(null);
    setError("");

    const request =
      entity === "venue"
        ? getStorefrontVenue(organizerSlug, slug).then((listing) => {
            if (listing.id !== id || listing.collection !== "venues")
              throw new Error("Venue unavailable.");

            return {
              entity: "venue" as const,
              item: {
                ...listing,
                fixedPricePesos: listing.pricePesos,
                ...listing.venueDetails,
                gallery: listing.gallery.filter(
                  (image) => image.kind === "image",
                ),
              },
            };
          })
        : entity === "package"
          ? getPackage(id).then((item) => ({
              entity: "package" as const,
              item,
            }))
          : getService(id).then((item) => ({
              entity: "service" as const,
              item,
            }));

    request
      .then((result) => {
        if (active) setDetail(result);
      })
      .catch((reason) => {
        if (active) setError(notifyError(reason, `Unable to load ${entity}.`));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, entity, attempt, notifyError, organizerSlug, slug]);

  return (
    <>
      {loading && (
        <p className="package-preview-state" role="status">
          Loading {entity}…
        </p>
      )}
      {error && (
        <div className="package-preview-state" role="alert">
          <p>{error}</p>
          <Button
            variant="secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </Button>
        </div>
      )}
      {detail?.entity === "venue" && (
        <VenueDetail item={detail.item} {...props} />
      )}
      {detail?.entity === "service" && (
        <ServiceDetail item={detail.item} {...props} />
      )}
      {detail?.entity === "package" && (
        <PackageDetail item={detail.item} {...props} />
      )}
    </>
  );
}
