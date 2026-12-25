import { ListingCard } from "@event-management/ui";
import type { CatalogRecommendation } from "@event-management/contracts/messages";
import { packageImageSrc } from "../../lib/data/catalog/packages";
import {
  priceLabel,
} from "../../lib/utils/formatting/money";
import { serviceListingLabels } from "../../lib/utils/catalog/organizer-catalog";
import "../../styles/messages/catalog-recommendations.css";

function RecommendationLink({
  recommendation,
  price,
  detail,
}: {
  recommendation: CatalogRecommendation;
  price: string;
  detail: string;
}) {
  const kind = recommendation.type;
  const href =
    recommendation.url ??
    `/${kind === "package" ? "packages" : "services"}/${encodeURIComponent(recommendation.slug)}?catalogId=${encodeURIComponent(recommendation.id)}`;

  return (
    <ListingCard
      title={recommendation.name}
      titleAs="span"
      image={packageImageSrc(recommendation.imageUrl)}
      metadata={
        <span className="message-catalog-recommendation-terms">
          <span>{price}</span>
          {detail && <span>{detail}</span>}
        </span>
      }
      link={{
        href,
        target: "_blank",
        rel: "noopener noreferrer",
        label: `View ${kind}: ${recommendation.name} (opens in a new tab)`,
      }}
    />
  );
}

export function CatalogRecommendations({
  recommendations,
}: {
  recommendations?: CatalogRecommendation[];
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
                recommendation={recommendation}
                price={priceLabel(recommendation.price)}
                detail={`Up to ${recommendation.maxGuests} guests`}
              />
            </li>
          );
        }

        const pricing = serviceListingLabels(recommendation);

        return (
          <li key={`${recommendation.type}-${recommendation.id}`}>
            <RecommendationLink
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
