import { useEffect, useState } from "react";
import type { InquiryCatalogItem } from "@event-management/contracts/inquiry-desk";
import { MAX_CATALOG_SEARCH_LENGTH } from "@event-management/contracts/limits/catalog";
import { CatalogThumbnail } from "@event-management/ui";
import { getInquiryCatalog } from "../../lib/data/booking-requests/organizer-operations";
import { getBookingPackage } from "../../lib/data/booking-requests/packages";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import { catalogPlaceholderIcons } from "../../lib/utils/formatting/catalog-icons";

type CatalogPhoto = Pick<InquiryCatalogItem, "id" | "photoUrl">;

export function InquiryCatalogThumbnail({
  organizerId,
  inquiryId,
  id,
  kind,
  name,
  item,
  eventDayId,
  customer = false,
}: {
  customer?: boolean;
  organizerId: string;
  inquiryId: string;
  id: string | null;
  name: string;
  item?: CatalogPhoto;
} & (
  | { kind: "package"; eventDayId: string }
  | { kind: "venue" | "service"; eventDayId?: never }
)) {
  const [resolved, setResolved] = useState<CatalogPhoto>();

  useEffect(() => {
    if (!id || item) return;

    async function loadPhoto() {
      if (eventDayId) {
        const result = await getBookingPackage(
          inquiryId,
          eventDayId,
          !customer,
          customer ? undefined : organizerId,
        ).catch(() => null);

        const match = [result?.package, result?.customPackage].find(
          (candidate) => candidate?.id === id,
        );

        if (match) return { id: match.id, photoUrl: match.imageUrl };
      }

      if (customer) return undefined;

      const { items } = await getInquiryCatalog(
        organizerId,
        inquiryId,
        kind,
        name.slice(0, MAX_CATALOG_SEARCH_LENGTH),
      );

      return items.find((entry) => entry.id === id);
    }

    let active = true;
    void loadPhoto().then(
      (photo) => {
        if (active) setResolved(photo);
      },
      () => undefined,
    );

    return () => {
      active = false;
    };
  }, [eventDayId, id, inquiryId, item, kind, name, organizerId, customer]);

  const selection = item ?? resolved;
  const photo = selection?.id === id ? selection?.photoUrl : null;

  return (
    <CatalogThumbnail
      src={photo && catalogMediaSrc(photo)}
      fallbackIcon={catalogPlaceholderIcons[kind]}
    />
  );
}
