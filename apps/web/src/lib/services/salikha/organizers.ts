import {
  seedInquiries,
  seedOrganizers,
  type DemoInquiry,
  type DemoOrganizer,
  type DemoPlan,
} from "../../../demo/salikha/organizers";
import type { DemoWorkspaceOwnerId } from "../../../demo/salikha/person";

const organizerKey = "salikha.demo.organizers.v1";
const inquiryKey = "salikha.demo.inquiries.v1";
const changeEvent = "salikha:demo-changed";

const browserCache = new Map<string, { raw: string; value: unknown[] }>();

function readList<T>(key: string, seed: T[]): T[] {
  if (typeof window === "undefined") return seed;

  try {
    const raw = window.localStorage.getItem(key);

    if (raw === null) return seed;

    const cached = browserCache.get(key);

    if (cached?.raw === raw) return cached.value as T[];

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) return seed;

    browserCache.set(key, { raw, value: parsed });

    return parsed as T[];
  } catch {
    return seed;
  }
}

function writeList<T>(key: string, value: T[]): void {
  window.localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event(changeEvent));
}

export function getDemoOrganizers(): DemoOrganizer[] {
  return readList(organizerKey, seedOrganizers);
}

export function saveDemoOrganizers(organizers: DemoOrganizer[]): void {
  writeList(organizerKey, organizers);
}

export function subscribeDemoOrganizers(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  function onStorage(event: StorageEvent) {
    if (
      event.key === null ||
      event.key === organizerKey ||
      event.key === inquiryKey
    )
      listener();
  }

  window.addEventListener(changeEvent, listener);
  window.addEventListener("storage", onStorage);

  return () => {
    window.removeEventListener(changeEvent, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function updateDemoOrganizer(
  id: string,
  patch: Partial<DemoOrganizer>,
): void {
  saveDemoOrganizers(
    getDemoOrganizers().map((organizer) =>
      organizer.id === id ? { ...organizer, ...patch, id } : organizer,
    ),
  );
}

export function changeDemoOrganizer(
  id: string,
  patch: Partial<DemoOrganizer>,
  message: string,
) {
  const current = getDemoOrganizers().find((item) => item.id === id);

  if (!current) return false;

  updateDemoOrganizer(id, {
    ...patch,
    activity: [
      { message, date: new Date().toISOString() },
      ...current.activity,
    ],
  });

  return true;
}

export function createDemoOrganizer(
  name: string,
  requestedPlan?: DemoPlan,
  ownerId: DemoWorkspaceOwnerId = "visitor",
): DemoOrganizer {
  const organizer: DemoOrganizer = {
    id: window.crypto.randomUUID(),
    ownerId,
    name: name.trim(),
    requestedPlan,
    slug: null,
    preferredSlug: "",
    tagline: "",
    description: "",
    location: "",
    image: "/images/wedding.jpg",
    verification: "draft",
    verificationNote: "",
    plan: null,
    pendingPlan: null,
    slugHoldUntil: null,
    published: false,
    suspended: false,
    activity: [
      { message: "Workspace created", date: new Date().toISOString() },
    ],
  };
  saveDemoOrganizers([...getDemoOrganizers(), organizer]);

  return organizer;
}

export function isPublicDemoOrganizer(organizer: DemoOrganizer): boolean {
  return Boolean(
    organizer.slug &&
    organizer.plan &&
    organizer.verification === "approved" &&
    organizer.published &&
    !organizer.suspended,
  );
}

export function getDemoInquiries(organizerId: string): DemoInquiry[] {
  return readList(inquiryKey, seedInquiries).filter(
    (item) => item.organizerId === organizerId,
  );
}

export function createDemoInquiry(
  inquiry: Pick<
    DemoInquiry,
    "organizerId" | "name" | "event" | "details" | "collection" | "listingSlug"
  >,
): void {
  const organizer = getDemoOrganizers().find(
    (item) => item.id === inquiry.organizerId,
  );

  if (!organizer || !isPublicDemoOrganizer(organizer))
    throw new Error("This storefront is unavailable.");

  writeList(inquiryKey, [
    {
      ...inquiry,
      id: window.crypto.randomUUID(),
      date: new Date().toISOString(),
      status: "new",
    },
    ...readList(inquiryKey, seedInquiries),
  ]);
}

export function markDemoInquiryReviewed(id: string): void {
  writeList(
    inquiryKey,
    readList(inquiryKey, seedInquiries).map((item) =>
      item.id === id ? { ...item, status: "reviewed" } : item,
    ),
  );
}
