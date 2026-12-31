import { createContext, useEffect, useState } from "react";
import { Button } from "@event-management/ui";
import { getAdminVenue } from "../../../../lib/data/catalog/organizer-catalog";
import { CatalogPreviewContent } from "../../../catalog/CatalogPreviewContent";
import {
  VenueDetail,
  type VenueContent,
} from "../../../catalog/CatalogContent";

export type PlanningPreview = {
  entity: "package" | "service" | "venue";
  id: string;
};

export const PlanningPreviewContext = createContext<
  ((item: PlanningPreview) => void) | undefined
>(undefined);

export function PlanningPreviewPanel({
  item,
  organizerSlug,
  onChat,
}: {
  item: PlanningPreview;
  organizerSlug: string;
  onChat: () => void;
}) {
  const [venue, setVenue] = useState<VenueContent | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (item.entity !== "venue") return;

    let active = true;
    setVenue(null);
    setError(false);
    getAdminVenue(organizerSlug, item.id).then(
      (value) => {
        if (active) setVenue(value);
      },
      () => {
        if (active) setError(true);
      },
    );

    return () => {
      active = false;
    };
  }, [item.entity, item.id, organizerSlug]);

  return (
    <div className="planning-preview">
      <Button variant="plain" icon="chevronLeft" onClick={onChat}>
        Chat
      </Button>
      {item.entity === "venue" ? (
        error ? (
          <p role="alert">Unable to load venue.</p>
        ) : venue ? (
          <VenueDetail item={venue} preview showEstimator={false} />
        ) : (
          <p role="status">Loading venue…</p>
        )
      ) : (
        <CatalogPreviewContent
          inquiry
          selection={{ entity: item.entity, id: item.id }}
        />
      )}
    </div>
  );
}
