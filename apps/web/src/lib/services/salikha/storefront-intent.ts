import {
  getDemoListings,
  storefrontCollections,
  type DemoCollection,
} from "../../../demo/salikha/catalog";
import { getDemoOrganizers, isPublicDemoOrganizer } from "./organizers";

export type DemoStorefrontIntent = {
  organizerId: string;
  organizerSlug?: string;
  collection?: DemoCollection;
  listingSlug?: string;
};

export type StorefrontInquiryFields = {
  name: string;
  event: string;
  details: string;
  date?: string;
  phone?: string;
};

type SavedDraft = {
  version: 1;
  intent: DemoStorefrontIntent;
  fields: StorefrontInquiryFields;
};

const draftStoragePrefix = "salikha.demo.storefront-inquiry.v1";

const intentCollections = Object.keys(
  storefrontCollections,
) as DemoCollection[];

function isCollection(value: string | null): value is DemoCollection {
  return value !== null && intentCollections.includes(value as DemoCollection);
}

function validatedIntent(
  value: DemoStorefrontIntent,
): DemoStorefrontIntent | null {
  const { collection, listingSlug, organizerSlug } = value;

  if (organizerSlug !== undefined) {
    const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

    if (organizerSlug.length > 160 || !slug.test(organizerSlug)) return null;

    if (collection === undefined && listingSlug === undefined)
      return { organizerId: organizerSlug, organizerSlug };

    if (
      !collection ||
      !intentCollections.includes(collection) ||
      !listingSlug ||
      listingSlug.length > 160 ||
      !slug.test(listingSlug)
    )
      return null;

    return {
      organizerId: organizerSlug,
      organizerSlug,
      collection,
      listingSlug,
    };
  }

  const organizer = getDemoOrganizers().find(
    (item) => item.id === value.organizerId && isPublicDemoOrganizer(item),
  );

  if (!organizer) return null;

  if ((collection === undefined) !== (listingSlug === undefined)) return null;

  if (collection === undefined) return { organizerId: organizer.id };

  if (!intentCollections.includes(collection)) return null;

  if (!listingSlug || listingSlug.length > 160) return null;

  const listing = getDemoListings(organizer, collection).find(
    (item) => item.slug === listingSlug,
  );

  if (!listing) return null;

  return {
    organizerId: organizer.id,
    collection,
    listingSlug: listing.slug,
  };
}

function storageKey(intent: DemoStorefrontIntent): string {
  return [
    intent.organizerSlug ? "salikha.storefront-inquiry.v1" : draftStoragePrefix,
    encodeURIComponent(intent.organizerSlug ?? intent.organizerId),
    encodeURIComponent(intent.collection ?? "overview"),
    encodeURIComponent(intent.listingSlug ?? "_"),
  ].join(":");
}

function paramsFor(intent: DemoStorefrontIntent): URLSearchParams | null {
  const validated = validatedIntent(intent);

  if (!validated) return null;

  const params = new URLSearchParams({ storefront: validated.organizerId });

  if (validated.organizerSlug) params.set("persisted", "1");

  if (validated.collection && validated.listingSlug) {
    params.set("collection", validated.collection);
    params.set("listing", validated.listingSlug);
  }

  return params;
}

export function storefrontIntentHref(
  intent: DemoStorefrontIntent,
): string | null {
  const params = paramsFor(intent);

  return params ? `/login?${params}` : null;
}

export function parseStorefrontIntent(
  search: string | URLSearchParams,
): DemoStorefrontIntent | null {
  let params: URLSearchParams;

  try {
    params =
      search instanceof URLSearchParams
        ? search
        : new URLSearchParams(
            search.startsWith("?") ? search.slice(1) : search,
          );
  } catch {
    return null;
  }

  const organizerId = params.get("storefront");
  const collection = params.get("collection");
  const listingSlug = params.get("listing");
  const persisted = params.get("persisted") === "1";

  if (!organizerId || organizerId.length > 160) return null;

  if (collection === null && listingSlug === null)
    return validatedIntent({
      organizerId,
      ...(persisted ? { organizerSlug: organizerId } : {}),
    });

  if (!isCollection(collection) || !listingSlug) return null;

  return validatedIntent({
    organizerId,
    collection,
    listingSlug,
    ...(persisted ? { organizerSlug: organizerId } : {}),
  });
}

export function storefrontResumeHref(
  intent: DemoStorefrontIntent,
): string | null {
  const validated = validatedIntent(intent);

  if (!validated) return null;

  const slug =
    validated.organizerSlug ??
    getDemoOrganizers().find((item) => item.id === validated.organizerId)?.slug;

  if (!slug) return null;

  const path =
    validated.collection && validated.listingSlug
      ? `/o/${encodeURIComponent(slug)}/${validated.collection}/${encodeURIComponent(validated.listingSlug)}`
      : `/o/${encodeURIComponent(slug)}`;

  return `${path}?inquiry=resume`;
}

export function saveStorefrontInquiryDraft(
  intent: DemoStorefrontIntent,
  fields: StorefrontInquiryFields,
): boolean {
  if (typeof window === "undefined") return false;

  try {
    const validated = validatedIntent(intent);

    if (!validated) return false;

    const key = storageKey(validated);
    window.sessionStorage.setItem(
      key,
      JSON.stringify({
        version: 1,
        intent: validated,
        fields: {
          name: fields.name.slice(0, 100),
          event: fields.event.slice(0, 120),
          details: fields.details.slice(0, 1500),
          ...(validated.organizerSlug
            ? {
                date: fields.date?.slice(0, 10),
                phone: fields.phone?.slice(0, 100),
              }
            : {}),
        },
      } satisfies SavedDraft),
    );

    return true;
  } catch {
    return false;
  }
}

export function readStorefrontInquiryDraft(
  intent: DemoStorefrontIntent,
): StorefrontInquiryFields | null {
  if (typeof window === "undefined") return null;

  try {
    const key = storageKey(intent);
    const raw = window.sessionStorage.getItem(key);

    if (!raw) return null;

    const validIntent = validatedIntent(intent);

    if (!validIntent) {
      window.sessionStorage.removeItem(key);

      return null;
    }

    const parsed: unknown = JSON.parse(raw);

    if (!parsed || typeof parsed !== "object") {
      window.sessionStorage.removeItem(key);

      return null;
    }

    const saved = parsed as Partial<SavedDraft>;
    const fields = saved.fields;

    if (
      saved.version !== 1 ||
      !validIntent ||
      JSON.stringify(saved.intent) !== JSON.stringify(validIntent) ||
      !fields ||
      typeof fields.name !== "string" ||
      typeof fields.event !== "string" ||
      typeof fields.details !== "string"
    ) {
      window.sessionStorage.removeItem(key);

      return null;
    }

    return {
      name: fields.name.slice(0, 100),
      event: fields.event.slice(0, 120),
      details: fields.details.slice(0, 1500),
      ...(validIntent.organizerSlug
        ? {
            date:
              typeof fields.date === "string" ? fields.date.slice(0, 10) : "",
            phone:
              typeof fields.phone === "string"
                ? fields.phone.slice(0, 100)
                : "",
          }
        : {}),
    };
  } catch {
    return null;
  }
}

export function clearStorefrontInquiryDraft(
  intent: DemoStorefrontIntent,
): void {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.removeItem(storageKey(intent));
  } catch {
    // Storage may be unavailable; the draft remains scoped to this tab.
  }
}
