import type {
  VenueInput,
  VenuePin,
} from "@event-management/contracts/organizer-catalog";
import type { CatalogItem } from "../../data/catalog/catalog-version.js";
import { serviceError } from "../../utils/service-result.js";

type SavedLocation = Pick<
  CatalogItem<"venues">,
  "location" | "latitude" | "longitude" | "published_at"
>;

export function venuePin(
  row: Omit<SavedLocation, "published_at">,
): VenuePin | null {
  const { location, latitude, longitude } = row;

  return location?.trim() && latitude != null && longitude != null
    ? { latitude, longitude }
    : null;
}

/** Resolve against the locked version, including saves from older clients. */
export function resolveVenueLocation(
  input: VenueInput,
  previous?: SavedLocation,
) {
  const savedPin = previous && venuePin(previous);
  const sameAddress = previous?.location?.trim() === input.location?.trim();
  const pin =
    input.locationPin === undefined && sameAddress
      ? savedPin
      : input.locationPin;
  const unchanged =
    sameAddress &&
    savedPin?.latitude === pin?.latitude &&
    savedPin?.longitude === pin?.longitude;

  if (pin && !input.location)
    return serviceError(
      "Enter the venue address before confirming a pin.",
      400,
    );

  if (
    (pin && !unchanged && !input.locationConfirmed) ||
    (input.locationConfirmed && !pin) ||
    (savedPin && !pin)
  )
    return serviceError(
      "Confirm the venue location on the map before saving.",
      400,
    );

  // Keep existing text-only listings editable while requiring a confirmed
  // location on first publication, republication or an address change.
  if (input.published && !pin && !(previous?.published_at && sameAddress))
    return serviceError("Confirm the venue location before publishing.", 400);

  return {
    location: input.location,
    latitude: pin?.latitude ?? null,
    longitude: pin?.longitude ?? null,
  };
}
