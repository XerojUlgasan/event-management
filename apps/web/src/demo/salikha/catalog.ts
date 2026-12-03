import type { CatalogSection } from "@event-management/contracts/catalog";
import type { DemoOrganizer } from "./organizers";

export const storefrontCollections = {
  packages: "Packages",
  services: "Services",
  venues: "Venues",
  showcases: "Showcases",
} as const;

export type DemoCollection = keyof typeof storefrontCollections;

export type DemoListing = {
  slug: string;
  title: string;
  description: string;
  image: string;
  summary?: string;
  sections?: CatalogSection[];
};

const catalogs: Record<string, Record<DemoCollection, DemoListing[]>> = {
  "styled-by-amac": {
    packages: [
      {
        slug: "the-garden-reception",
        title: "The Garden Reception",
        description:
          "Seasonal florals, linen tables and a beautifully paced dinner for up to 80 guests.",
        summary: "From ₱85,000",
        image: "/images/catalog-greenery.jpg",
      },
      {
        slug: "an-intimate-celebration",
        title: "An Intimate Celebration",
        description:
          "A styled dining experience with thoughtful details for your closest family and friends.",
        summary: "From ₱48,000",
        image: "/images/dinner.jpg",
      },
    ],
    services: [
      {
        slug: "event-styling",
        title: "Event styling",
        description:
          "A cohesive look for your venue, from the welcome table to the last floral detail.",
        image: "/images/wedding.jpg",
      },
      {
        slug: "on-the-day-coordination",
        title: "On-the-day coordination",
        description:
          "A dedicated team brings your timeline, venue and suppliers together on the day.",
        image: "/images/catalog-conference.jpg",
      },
    ],
    venues: [
      {
        slug: "the-grand-ballroom",
        title: "The Grand Ballroom",
        description:
          "A flexible indoor setting for formal receptions and milestone celebrations in Metro Manila.",
        image: "/images/catalog-ballroom.jpg",
      },
    ],
    showcases: [
      {
        slug: "an-evening-in-bloom",
        title: "An Evening in Bloom",
        description:
          "Candlelight, layered greenery and an easy evening of celebration.",
        image: "/images/hero.jpg",
      },
    ],
  },
  "luna-events": {
    packages: [
      {
        slug: "the-coastal-weekend",
        title: "The Coastal Weekend",
        description:
          "A relaxed destination celebration with a seaside ceremony and sunset dinner.",
        summary: "From ₱78,000",
        image: "/images/catalog-coastal.jpg",
      },
    ],
    services: [
      {
        slug: "destination-planning",
        title: "Destination planning",
        description:
          "Local planning support for guest logistics, venue coordination and the event schedule.",
        image: "/images/wedding.jpg",
      },
    ],
    venues: [
      {
        slug: "the-seaside-terrace",
        title: "The Seaside Terrace",
        description:
          "An open-air terrace for intimate dinners overlooking the Cebu coast.",
        image: "/images/catalog-coastal.jpg",
      },
    ],
    showcases: [
      {
        slug: "dinner-by-the-sea",
        title: "Dinner by the Sea",
        description:
          "A warm coastal reception with long tables and soft evening light.",
        image: "/images/dinner.jpg",
      },
    ],
  },
};

export function getDemoListings(
  organizer: Pick<DemoOrganizer, "id" | "catalog">,
  collection: DemoCollection,
): DemoListing[] {
  return (
    organizer.catalog?.[collection] ??
    catalogs[organizer.id]?.[collection] ??
    []
  );
}
