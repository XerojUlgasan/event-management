import { useEffect, useRef, useState } from "react";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import type { BookingEventDay } from "@event-management/contracts/booking-requests";
import { Button } from "@event-management/ui";
import { getBookingPackage } from "../../lib/data/booking-requests/packages";
import { getBookingPlanningCatalog } from "../../lib/data/booking-requests/planning-catalog";
import { getMyBookingRequest } from "../../lib/data/booking-requests/requests";
import { getPackage } from "../../lib/data/catalog/packages";
import {
  getService,
  type PublicService,
} from "../../lib/data/catalog/services";
import { getStorefrontVenue } from "../../lib/data/salikha/storefront";
import { ApiError } from "../../lib/http/request";
import type { CatalogPackage } from "@event-management/contracts/catalog";
import {
  PackageDetail,
  ServiceDetail,
  VenueDetail,
  type VenueContent,
} from "../catalog/CatalogContent";
import type { PlanningPreview } from "../booking-requests/planning-preview";
import { serviceChoiceSummary } from "../booking-requests/InquiryServiceRow";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";
import "../../styles/booking-requests/booking-wizard.css";

type Detail =
  | { kind: "package"; item: CatalogPackage }
  | { kind: "service"; item: PublicService }
  | { kind: "venue"; item: VenueContent }
  | { kind: "snapshot"; imageUrl?: string | null };

export function CustomerPlanningPreview({
  bookingId,
  day,
  selection,
  onChat,
  onDetails,
}: {
  bookingId: string;
  day: BookingEventDay;
  selection: PlanningPreview;
  onChat: () => void;
  onDetails: () => void;
}) {
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);

  const savedService = day.services.find(
    (row) => row.serviceId === selection.id,
  );

  const service = selection.draftService ?? savedService;
  const saved =
    selection.entity === "package"
      ? day.packageId === selection.id
      : selection.entity === "venue"
        ? day.venueId === selection.id
        : !!service;

  useEffect(() => {
    (window.matchMedia("(max-width: 679px)").matches
      ? heading.current
      : content.current
    )?.focus({ preventScroll: true });
  }, [selection.entity, selection.id, day.id]);
  useEffect(() => {
    let active = true;
    setDetail(undefined);
    setError(false);
    async function load(): Promise<Detail> {
      if (selection.draftService) return { kind: "snapshot" };

      if (selection.entity === "package" && saved) {
        const result = await getBookingPackage(bookingId, day.id, false);

        return result.package?.id === selection.id
          ? { kind: "package", item: result.package }
          : { kind: "snapshot" };
      }

      if (!saved) {
        const catalog = await getBookingPlanningCatalog(bookingId);
        const collection =
          selection.entity === "package"
            ? "packages"
            : selection.entity === "venue"
              ? "venues"
              : "services";

        const listing = catalog.items.find(
          (row) => row.id === selection.id && row.collection === collection,
        );

        if (!listing) return { kind: "snapshot" };

        if (selection.entity === "package")
          return { kind: "package", item: await getPackage(selection.id) };

        if (selection.entity === "service")
          return { kind: "service", item: await getService(selection.id) };

        const item = await getStorefrontVenue(
          catalog.organizer.slug,
          listing.slug,
        );

        if (item.id !== selection.id || item.collection !== "venues")
          return { kind: "snapshot" };

        return {
          kind: "venue",
          item: {
            ...item,
            fixedPricePesos: item.pricePesos,
            ...item.venueDetails,
            gallery: item.gallery.filter((image) => image.kind === "image"),
          },
        };
      }

      // Included service versions belong to the pinned package, and are not
      // exposed on customer reads. Never infer them from the assignment.
      if (service?.included && selection.entity === "service") {
        const result = await getBookingPackage(bookingId, day.id, false);

        const match =
          result.package?.id === day.packageId
            ? result.package.services.find(
                (item) => item.serviceId === selection.id,
              )
            : undefined;

        return { kind: "snapshot", imageUrl: match?.imageUrl };
      }

      const version =
        selection.entity === "venue"
          ? day.venueVersionId
          : savedService?.serviceVersionId;
      const latest =
        selection.entity === "venue"
          ? day.latestVenueVersionId
          : savedService?.latestServiceVersionId;

      if (!version || version !== latest) return { kind: "snapshot" };

      const catalog = await getBookingPlanningCatalog(bookingId);

      const listing = catalog.items.find(
        (row) =>
          row.id === selection.id &&
          row.collection ===
            (selection.entity === "venue" ? "venues" : "services"),
      );

      if (
        !listing ||
        (selection.entity === "service" &&
          listing.serviceVersionId &&
          listing.serviceVersionId !== version)
      )
        return { kind: "snapshot" };

      let result: Detail;

      try {
        if (selection.entity === "service") {
          const item = await getService(selection.id);

          if (item.id !== selection.id) return { kind: "snapshot" };

          result = { kind: "service", item };
        } else {
          const item = await getStorefrontVenue(
            catalog.organizer.slug,
            listing.slug,
          );

          if (item.id !== selection.id || item.collection !== "venues")
            return { kind: "snapshot" };

          result = {
            kind: "venue",
            item: {
              ...item,
              fixedPricePesos: item.pricePesos,
              ...item.venueDetails,
              gallery: item.gallery.filter((image) => image.kind === "image"),
            },
          };
        }
      } catch (cause) {
        if (
          cause instanceof ApiError &&
          (cause.status === 404 || cause.status === 403)
        )
          return { kind: "snapshot" };

        throw cause;
      }

      // Check again after the public request so changed selections do not display unrelated terms.
      const { bookingRequest } = await getMyBookingRequest(bookingId);

      const current = bookingRequest.eventDays.find((row) => row.id === day.id);

      const selected =
        selection.entity === "venue"
          ? current?.venueVersionId
          : current?.services.find((row) => row.serviceId === selection.id)
              ?.serviceVersionId;

      const currentVersion =
        selection.entity === "venue"
          ? current?.latestVenueVersionId
          : current?.services.find((row) => row.serviceId === selection.id)
              ?.latestServiceVersionId;

      return selected === version && currentVersion === version
        ? result
        : { kind: "snapshot" };
    }
    void load().then(
      (value) => {
        if (active) setDetail(value);
      },
      () => {
        if (active) setError(true);
      },
    );

    return () => {
      active = false;
    };
  }, [
    bookingId,
    day,
    selection.entity,
    selection.id,
    selection.draftService,
    service,
    attempt,
  ]);

  return (
    <div className="customer-planning-preview">
      <div className="customer-preview-navigation">
        <Button ref={heading} variant="plain" icon="message" onClick={onChat}>
          Chat
        </Button>
        <Button
          className="customer-preview-details"
          variant="plain"
          icon="chevronLeft"
          onClick={onDetails}
        >
          Details
        </Button>
      </div>
      <div
        ref={content}
        className="customer-planning-preview-content wizard-preview-page"
        role="region"
        aria-label="Selected listing preview"
        tabIndex={0}
      >
        {!saved && detail && detail.kind !== "snapshot" && (
          <p>Current catalog listing</p>
        )}
        {error ? (
          <div role="alert">
            <p>Unable to load this preview.</p>
            <Button
              variant="secondary"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </Button>
          </div>
        ) : !detail ? (
          <p role="status">Loading preview…</p>
        ) : detail.kind === "package" ? (
          <PackageDetail item={detail.item} preview showEstimator={false} />
        ) : detail.kind === "service" ? (
          <ServiceDetail item={detail.item} preview showEstimator={false} />
        ) : detail.kind === "venue" ? (
          <VenueDetail item={detail.item} preview showEstimator={false} />
        ) : (
          <section className="customer-preview-snapshot">
            {detail.imageUrl && (
              <img
                className="customer-preview-snapshot-image"
                src={catalogMediaSrc(detail.imageUrl)}
                alt=""
              />
            )}
            <p className="customer-preview-kicker">
              {saved
                ? selection.draftService
                  ? "Draft service terms"
                  : "Details saved with this event day"
                : "This listing is no longer available."}
            </p>
            {saved && (
              <>
                <h2>
                  {selection.entity === "venue"
                    ? day.venueName
                    : selection.entity === "package"
                      ? day.packageName
                      : service?.name}
                </h2>
                {selection.entity === "venue" && (
                  <>
                    <p>
                      {day.venueIsSeparate
                        ? "Chosen separately"
                        : "Included in package"}
                    </p>
                    {day.venueMaxGuests != null && (
                      <p>Capacity: {day.venueMaxGuests} guests</p>
                    )}
                    {day.venueIncludedMinutes != null && (
                      <p>{day.venueIncludedMinutes / 60} hours included</p>
                    )}
                    {day.venueExcessMinutes > 0 && (
                      <p>
                        {day.venueExcessMinutes / 60} hours overtime
                        {day.venueOvertimeRateMinor != null
                          ? ` · ${formatQuotationMoney(day.venueOvertimeRateMinor)} per hour`
                          : ""}
                      </p>
                    )}
                  </>
                )}
                {selection.entity === "service" && service && (
                  <>
                    <p>{serviceChoiceSummary(service)}</p>
                    {service.addonQuantities?.map(({ addonId, quantity }) => {
                      const addon = service.addons?.find(
                        (item) => item.id === addonId,
                      );

                      return addon ? (
                        <p key={addonId}>
                          {addon.label} × {quantity}
                        </p>
                      ) : null;
                    })}
                  </>
                )}
                {selection.entity === "package" && (
                  <>
                    {day.packageMaxGuests != null && (
                      <p>{day.packageMaxGuests} guests included</p>
                    )}
                    {day.packageIncludedMinutes != null && (
                      <p>{day.packageIncludedMinutes / 60} hours included</p>
                    )}
                    {day.packageAddons?.map((addon) => (
                      <p key={addon.id}>
                        {addon.label} × {addon.quantity}
                      </p>
                    ))}
                  </>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
