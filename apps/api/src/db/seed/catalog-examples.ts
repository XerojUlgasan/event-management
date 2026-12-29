import type { EventType } from "@event-management/contracts/catalog-filters";
import { curatedPackages } from "./package-collection.js";
import { curatedServices } from "./service-collection.js";
import { seedVenueListings } from "./venues.js";

const organizers = [
  { name: "Hiraya", city: "Tagaytay, Cavite" },
  { name: "Dapithapon", city: "San Juan, Batangas" },
  { name: "Luntian", city: "Quezon City, Metro Manila" },
];

const packageTypes: EventType[] = [
  "Wedding",
  "Wedding",
  "Debut",
  "Birthday",
  "Corporate",
  "Corporate",
  "Graduation",
  "Christening",
  "Corporate",
  "Other",
];

const serviceTypes: EventType[] = [
  "Wedding",
  "Birthday",
  "Corporate",
  "Other",
  "Wedding",
  "Debut",
  "Corporate",
  "Christening",
  "Wedding",
  "Graduation",
  "Birthday",
  "Corporate",
  "Other",
];

const venueNames = [
  "Courtyard",
  "Lakeside Room",
  "Celebration Hall",
  "Terrace",
];

const showcaseExamples = [
  {
    title: "Garden Vows and Dinner",
    description:
      "A garden ceremony led into a relaxed dinner with low floral arrangements and room for family portraits. The photographs are illustrative.",
    cover: "garden-ceremony.jpg",
    gallery: [
      "garden-bouquet.jpg",
      "garden-reception.jpg",
      "garden-place-settings.jpg",
    ],
  },
  {
    title: "Ideas Shared on Stage",
    description:
      "A small gathering of creative teams paired short talks with audience discussion and time for notes. The photographs are illustrative.",
    cover: "studio-audience.jpg",
    gallery: ["studio-stage.jpg", "studio-notes.jpg", "studio-discussion.jpg"],
  },
  {
    title: "An Evening Around the Table",
    description:
      "Family and friends celebrated a milestone over shared courses and a candlelit toast. The photographs are illustrative.",
    cover: "anniversary-long-table.jpg",
    gallery: [
      "anniversary-dining-room.jpg",
      "anniversary-place-card.jpg",
      "anniversary-first-course.jpg",
    ],
  },
];

/** Additional fictional catalog examples; persistence and IDs belong to the caller. */
export function catalogExamples(index: number) {
  const organizer = organizers[index];

  if (!organizer) throw new RangeError("Unknown catalog organizer index");

  const packages = curatedPackages.map((item, position) => ({
    ...item,
    name: `${organizer.name} Collection: ${item.name}`,
    eventType: packageTypes[position],
    price: item.price + index * 2500,
  }));

  const services = Array.from({ length: 13 }, (_, position) => {
    const item = curatedServices[position % curatedServices.length];
    const variant = position >= curatedServices.length;

    return {
      ...item,
      name: `${organizer.name} ${variant ? "Small Gathering " : "Collection: "}${item.name}`,
      eventType: serviceTypes[position],
      basePriceMinor:
        item.basePriceMinor + index * 50000 + (variant ? 100000 : 0),
    };
  });

  const venues = venueNames.map((name, position) => {
    const example =
      seedVenueListings[(index + position) % seedVenueListings.length];

    return {
      ...example,
      name: `${organizer.name} ${name}`,
      location: organizer.city,
      description: `A fictional event space in ${organizer.city} for gatherings of up to ${60 + position * 40} guests. The sample photos are illustrative and do not depict this property.`,
      maxGuests: 60 + position * 40,
      fixedPricePesos: 18000 + position * 6000 + index * 1000,
    };
  });

  const showcases = showcaseExamples.map((item) => ({
    ...item,
    title: `${organizer.name}: ${item.title}`,
  }));

  return { packages, services, venues, showcases };
}
