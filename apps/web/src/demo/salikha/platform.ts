/** Fictional, browser-only Super Admin prototype data. */
export const DEMO_TODAY = "2026-12-04";

export type PlatformVerification =
  "pending" | "verified" | "changes-requested" | "rejected";

export type PlatformPlan = "starter" | "studio";

export type PlatformAccess = "allowed" | "restricted";

export type PlatformSubscriptionStatus =
  "unassigned" | "expired" | "within-7" | "within-30" | "active";

export type PlatformOrganizer = {
  id: string;
  name: string;
  slug: string;
  verification: PlatformVerification;
  verificationNote: string;
  plan: PlatformPlan | null;
  startsOn: string | null;
  expiresOn: string | null;
  storefront: "live" | "draft";
  access: PlatformAccess;
  profile: {
    description: string;
    email: string;
    phone: string;
    address: string;
  };
  admin: { name: string; email: string };
  documents: { name: string; status: string }[];
};

export type PlatformCase = {
  id: string;
  organizerId: string;
  type: "complaint" | "suspected-fraud" | "flagged-feedback";
  title: string;
  description: string;
  status: "open" | "in-review" | "resolved";
  assignee: string | null;
  evidence: string;
  outcome: string;
};

export type PlatformAudit = {
  id: string;
  actor: string;
  timestamp: string;
  organizerId: string;
  record: string;
  action: string;
  transition: string;
  reason: string;
  caseId?: string;
};

export type PlatformState = {
  organizers: PlatformOrganizer[];
  cases: PlatformCase[];
  audit: PlatformAudit[];
};

function organizer(
  id: string,
  name: string,
  verification: PlatformVerification,
  plan: PlatformPlan | null,
  expiresOn: string | null,
  access: PlatformAccess = "allowed",
): PlatformOrganizer {
  const details: Record<string, [string, string, string]> = {
    "aster-events": [
      "Intimate celebrations and gatherings",
      "Sample Quezon City, Philippines",
      "Mara Santos",
    ],
    "bloom-gatherings": [
      "Garden parties and milestone events",
      "Sample Cebu City, Philippines",
      "Dina Cruz",
    ],
    "copper-celebrations": [
      "Modern weddings and receptions",
      "Sample Davao City, Philippines",
      "Rina Reyes",
    ],
    "dahlia-occasions": [
      "Small family celebrations",
      "Sample Laguna, Philippines",
      "Lea Ramos",
    ],
    "ember-events": [
      "Social event styling",
      "Sample Iloilo City, Philippines",
      "Noel Garcia",
    ],
    "fern-and-fable": [
      "Outdoor event planning",
      "Sample Baguio City, Philippines",
      "Nica Flores",
    ],
  };
  const [description, address, adminName] = details[id] ?? [
    "Event planning",
    "Sample city",
    "Demo admin",
  ];

  return {
    id,
    name,
    slug: id,
    verification,
    verificationNote: "",
    plan,
    startsOn: plan ? "2026-01-01" : null,
    expiresOn,
    storefront: verification === "verified" ? "live" : "draft",
    access,
    profile: {
      description: `Fictional organizer: ${description}.`,
      email: `hello@${id}.example`,
      phone: "+63 900 000 0000",
      address,
    },
    admin: { name: adminName, email: `admin@${id}.example` },
    documents: [
      { name: "Sample business registration", status: "Submitted" },
      { name: "Sample identity document", status: "Submitted" },
    ],
  };
}

export function createPlatformSeed(): PlatformState {
  return {
    organizers: [
      organizer("aster-events", "Aster Events", "pending", null, null),
      organizer(
        "bloom-gatherings",
        "Bloom Gatherings",
        "verified",
        "starter",
        "2026-12-09",
      ),
      organizer(
        "copper-celebrations",
        "Copper Celebrations",
        "verified",
        "studio",
        "2026-12-22",
      ),
      organizer(
        "dahlia-occasions",
        "Dahlia Occasions",
        "changes-requested",
        "starter",
        "2026-11-30",
      ),
      organizer(
        "ember-events",
        "Ember Events",
        "rejected",
        null,
        null,
        "restricted",
      ),
      organizer(
        "fern-and-fable",
        "Fern and Fable",
        "verified",
        "studio",
        "2027-04-30",
      ),
    ],
    cases: [
      {
        id: "case-001",
        organizerId: "bloom-gatherings",
        type: "complaint",
        title: "Sample service complaint",
        description: "A fictional customer reported a service concern.",
        status: "open",
        assignee: null,
        evidence: "Sample customer statement",
        outcome: "",
      },
      {
        id: "case-002",
        organizerId: "ember-events",
        type: "suspected-fraud",
        title: "Sample account concern",
        description: "Fictional account activity requires review.",
        status: "in-review",
        assignee: "Demo reviewer",
        evidence: "Sample account activity notes",
        outcome: "",
      },
      {
        id: "case-003",
        organizerId: "copper-celebrations",
        type: "flagged-feedback",
        title: "Sample flagged feedback",
        description: "Fictional public feedback was flagged.",
        status: "resolved",
        assignee: "Demo reviewer",
        evidence: "Sample feedback excerpt",
        outcome: "Reviewed and closed for this demonstration.",
      },
    ],
    audit: [
      {
        id: "audit-003",
        actor: "Demo Super Admin",
        timestamp: "2026-12-04T01:00:00.000Z",
        organizerId: "ember-events",
        record: "Organizer access",
        action: "Restrict access",
        transition: "Allowed → Restricted",
        reason: "Sample concern under review",
        caseId: "case-002",
      },
      {
        id: "audit-002",
        actor: "Demo Super Admin",
        timestamp: "2026-12-03T07:00:00.000Z",
        organizerId: "copper-celebrations",
        record: "Case case-003",
        action: "Update case",
        transition: "In review → Resolved",
        reason: "Sample review completed",
        caseId: "case-003",
      },
      {
        id: "audit-001",
        actor: "Demo Super Admin",
        timestamp: "2026-12-02T03:00:00.000Z",
        organizerId: "bloom-gatherings",
        record: "Organizer verification",
        action: "Review verification",
        transition: "Pending review → Verified",
        reason: "Sample documents reviewed",
      },
    ],
  };
}

export function getSubscriptionStatus(
  organizer: PlatformOrganizer,
): PlatformSubscriptionStatus {
  if (!organizer.plan || !organizer.expiresOn) return "unassigned";

  const days =
    (Date.parse(`${organizer.expiresOn}T00:00:00Z`) -
      Date.parse(`${DEMO_TODAY}T00:00:00Z`)) /
    86400000;

  if (days < 0) return "expired";

  if (days <= 7) return "within-7";

  if (days <= 30) return "within-30";

  return "active";
}

export type PlatformOrganizerFilters = {
  search?: string;
  verification?: PlatformVerification | "all";
  subscription?: PlatformSubscriptionStatus | "all";
  access?: PlatformAccess | "all";
};

export function filterOrganizers(
  organizers: PlatformOrganizer[],
  filters: PlatformOrganizerFilters = {},
): PlatformOrganizer[] {
  const search = filters.search?.trim().toLowerCase() ?? "";

  return organizers.filter(
    (item) =>
      (!search ||
        [item.name, item.slug].some((value) =>
          value.toLowerCase().includes(search),
        )) &&
      (!filters.verification ||
        filters.verification === "all" ||
        item.verification === filters.verification) &&
      (!filters.subscription ||
        filters.subscription === "all" ||
        getSubscriptionStatus(item) === filters.subscription ||
        (filters.subscription === "within-30" &&
          getSubscriptionStatus(item) === "within-7")) &&
      (!filters.access ||
        filters.access === "all" ||
        item.access === filters.access),
  );
}

export function getPlatformCounts(state: PlatformState) {
  const countStatus = (status: PlatformSubscriptionStatus) =>
    state.organizers.filter((item) => getSubscriptionStatus(item) === status)
      .length;

  return {
    totalOrganizers: state.organizers.length,
    pendingReview: state.organizers.filter(
      (item) => item.verification === "pending",
    ).length,
    verified: state.organizers.filter(
      (item) => item.verification === "verified",
    ).length,
    unassigned: countStatus("unassigned"),
    expired: countStatus("expired"),
    expiringWithin7: countStatus("within-7"),
    expiringWithin30: countStatus("within-7") + countStatus("within-30"),
    activePlans:
      countStatus("active") +
      countStatus("within-7") +
      countStatus("within-30"),
    liveStorefronts: state.organizers.filter(
      (item) => item.storefront === "live",
    ).length,
    restricted: state.organizers.filter((item) => item.access === "restricted")
      .length,
    openCases: state.cases.filter((item) => item.status !== "resolved").length,
    resolvedCases: state.cases.filter((item) => item.status === "resolved")
      .length,
  };
}

export function filterPlatformCases(
  cases: PlatformCase[],
  filter: "all" | "unresolved" | PlatformCase["status"] = "all",
): PlatformCase[] {
  return cases.filter(
    (item) =>
      filter === "all" ||
      (filter === "unresolved"
        ? item.status !== "resolved"
        : item.status === filter),
  );
}
