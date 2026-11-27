import { organizerPath } from "../../lib/services/organizers/branding";
import { CatalogThumbnail } from "@event-management/ui";
import type { CatalogRecommendation } from "@event-management/contracts/messages";
import { packageImageSrc } from "../../lib/data/catalog/packages";
import { currentOrganizer } from "../../lib/navigation/organizer";
import {
  priceLabel,
  servicePricingLabels,
} from "../../lib/utils/formatting/money";
import "../../styles/messages/catalog-recommendations.css";

function RecommendationLink({
  recommendation,
  price,
  detail,
  organizer = currentOrganizer() ?? undefined,
}: {
  recommendation: CatalogRecommendation;
  price: string;
  detail: string;
  organizer?: string;
}) {
  const kind = recommendation.type;
  const href = organizerPath(
    organizer,
    `/${kind === "package" ? "packages" : "services"}/${encodeURIComponent(recommendation.slug)}?catalogId=${encodeURIComponent(recommendation.id)}`,
  );

  return (
    <a
      className="message-catalog-recommendation"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`View ${kind}: ${recommendation.name} (opens in a new tab)`}
    >
      <CatalogThumbnail
        src={packageImageSrc(recommendation.imageUrl, organizer)}
      />
      <span className="message-catalog-recommendation-copy">
        <strong>{recommendation.name}</strong>
        <span className="message-catalog-recommendation-terms">
          <span>{price}</span>
          {detail && <span>{detail}</span>}
        </span>
      </span>
      <span className="message-catalog-recommendation-open" aria-hidden="true">
        ↗
      </span>
    </a>
  );
}

export function CatalogRecommendations({
  recommendations,
  organizer,
}: {
  recommendations?: CatalogRecommendation[];
  organizer?: string;
}) {
  if (!recommendations?.length) return null;

  return (
    <ul
      className="message-catalog-recommendations"
      aria-label="Catalog recommendations"
    >
      {recommendations.map((recommendation) => {
        if (recommendation.type === "package") {
          return (
            <li key={`${recommendation.type}-${recommendation.id}`}>
              <RecommendationLink
                organizer={organizer}
                recommendation={recommendation}
                price={priceLabel(recommendation.price)}
                detail={`Up to ${recommendation.maxGuests} guests`}
              />
            </li>
          );
        }

        const pricing = servicePricingLabels(recommendation);

        return (
          <li key={`${recommendation.type}-${recommendation.id}`}>
            <RecommendationLink
              organizer={organizer}
              recommendation={recommendation}
              price={pricing.price}
              detail={pricing.excess ?? ""}
            />
          </li>
        );
      })}
    </ul>
  );
}
