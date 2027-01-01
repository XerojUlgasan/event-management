import {
  venuePinSchema,
  type VenueLookupResult,
} from "@event-management/contracts/organizer-catalog";

// This protects each process/instance only. Enforce a shared limit at the gateway
// if a deployment needs a limit across replicas.
const attempts = new Map<string, { count: number; expiresAt: number }>();

const windowMs = 60_000;
const maxKeys = 10_000;

export function allowVenueLookup(organizerId: string): boolean {
  const now = Date.now();
  let entry = attempts.get(organizerId);

  if (!entry || entry.expiresAt <= now) {
    if (attempts.size >= maxKeys) {
      for (const [key, value] of attempts) {
        if (value.expiresAt <= now) attempts.delete(key);
      }

      if (attempts.size >= maxKeys) return false;
    }

    entry = { count: 0, expiresAt: now + windowMs };
    attempts.set(organizerId, entry);
  }

  return ++entry.count <= 20;
}

type LookupResult =
  ({ kind: "ok" } & VenueLookupResult) | { kind: "unavailable" };

export async function lookupVenueAddress(
  address: string,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<LookupResult> {
  if (!apiKey?.trim()) return { kind: "unavailable" };

  const url = new URL("https://api.geoapify.com/v1/geocode/search");
  url.searchParams.set("text", address);
  url.searchParams.set("bias", "countrycode:ph");
  url.searchParams.set("limit", "1");
  url.searchParams.set("apiKey", apiKey.trim());
  const controller = new AbortController();

  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetcher(url, { signal: controller.signal });

    if (!response.ok) return { kind: "unavailable" };

    const data: unknown = await response.json();

    if (
      !data ||
      typeof data !== "object" ||
      !("features" in data) ||
      !Array.isArray(data.features)
    )
      return { kind: "unavailable" };

    if (data.features.length === 0) return { kind: "ok", pin: null };

    const coordinates: unknown = data.features[0]?.geometry?.coordinates;

    if (!Array.isArray(coordinates) || coordinates.length < 2)
      return { kind: "unavailable" };

    const [longitude, latitude] = coordinates;
    const pin = venuePinSchema.safeParse({ latitude, longitude });

    return pin.success
      ? { kind: "ok", pin: pin.data }
      : { kind: "unavailable" };
  } catch {
    return { kind: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}
