import type { DemoCollection, DemoListing } from "./catalog";
import type { DemoWorkspaceOwnerId } from "./person";

export type DemoPlan = "starter" | "studio";

export type DemoOrganizer = {
  id: string;
  ownerId?: DemoWorkspaceOwnerId;
  name: string;
  slug: string | null;
  preferredSlug: string;
  tagline: string;
  description: string;
  location: string;
  image: string;
  verification: "draft" | "pending" | "approved" | "changes-requested";
  verificationNote: string;
  plan: DemoPlan | null;
  requestedPlan?: DemoPlan;
  catalog?: Partial<Record<DemoCollection, DemoListing[]>>;
  pendingPlan: DemoPlan | null;
  slugHoldUntil: number | null;
  published: boolean;
  suspended: boolean;
  activity: { message: string; date: string }[];
};

export type DemoInquiry = {
  id: string;
  organizerId: string;
  name: string;
  event: string;
  details: string;
  date: string;
  status: "new" | "reviewed";
  collection?: DemoCollection;
  listingSlug?: string;
};

export const demoPlans = [
  {
    id: "starter",
    name: "Starter",
    description: "For independent organizers ready to put their work online.",
    features: [
      "Branded storefront",
      "Packages, services and showcases",
      "Inquiry inbox and calendar",
    ],
  },
  {
    id: "studio",
    name: "Studio",
    description: "For growing event businesses with a larger catalog and team.",
    features: [
      "Everything in Starter",
      "AI-assisted catalog discovery",
      "Supporting documents and AI controls",
    ],
  },
] as const;

export const seedOrganizers: DemoOrganizer[] = [
  {
    id: "styled-by-amac",
    name: "Styled by AMAC",
    slug: "styled-by-amac",
    preferredSlug: "styled-by-amac",
    tagline: "Thoughtful details. Beautiful celebrations.",
    description:
      "From intimate dinners to grand weddings, we style and coordinate celebrations with a warm, personal touch.",
    location: "Metro Manila",
    image: "/images/hero.jpg",
    verification: "approved",
    verificationNote: "",
    plan: "studio",
    pendingPlan: null,
    slugHoldUntil: null,
    published: true,
    suspended: false,
    activity: [
      { message: "Storefront published", date: "2026-11-26T09:00:00+08:00" },
    ],
  },
  {
    id: "luna-events",
    name: "Luna Events",
    slug: "luna-events",
    preferredSlug: "luna-events",
    tagline: "Gatherings worth travelling for.",
    description:
      "We help you plan destination celebrations, from garden ceremonies to warm weekends on the coast.",
    location: "Cebu",
    image: "/images/catalog-coastal.jpg",
    verification: "approved",
    verificationNote: "",
    plan: "starter",
    pendingPlan: null,
    slugHoldUntil: null,
    published: true,
    suspended: false,
    activity: [
      { message: "Storefront published", date: "2026-11-27T14:00:00+08:00" },
    ],
  },
  {
    id: "haraya-gatherings",
    name: "Haraya Gatherings",
    slug: null,
    preferredSlug: "",
    tagline: "Intimate gatherings with a personal touch.",
    description:
      "We plan small celebrations and private dinners around Laguna.",
    location: "Laguna",
    image: "/images/wedding.jpg",
    verification: "pending",
    verificationNote: "",
    plan: null,
    pendingPlan: null,
    slugHoldUntil: null,
    published: false,
    suspended: false,
    activity: [
      {
        message: "Submitted business details for verification",
        date: "2026-12-02T09:30:00+08:00",
      },
    ],
  },
];

export const seedInquiries: DemoInquiry[] = [
  {
    id: "amac-inquiry-01",
    organizerId: "styled-by-amac",
    name: "Ana Reyes",
    event: "Garden wedding",
    details: "An outdoor reception for 80 guests with warm, neutral styling.",
    date: "2026-12-01T03:00:00.000Z",
    status: "new",
  },
  {
    id: "luna-inquiry-01",
    organizerId: "luna-events",
    name: "Jamie Flores",
    event: "Coastal celebration",
    details: "A sunset dinner for 30 guests in Cebu.",
    date: "2026-12-01T08:00:00.000Z",
    status: "new",
  },
];
