import type {
  BookingEventDay,
  EditDaySnapshot,
} from "@event-management/contracts/booking-requests";
import type { EventDayPlan } from "@event-management/contracts/inquiry-workflow";
import type { OrganizerCatalog } from "@event-management/contracts/organizer-catalog";

/** Resolve draft labels from the customer's authorized day and planning catalog. */
export function customerEditSnapshots(
  day: BookingEventDay,
  plan: EventDayPlan,
  catalog: OrganizerCatalog,
) {
  const items = catalog.items;

  const savedService = (id: string) =>
    day.services.find((service) => service.serviceId === id);

  const catalogItem = (
    id: string,
    collection: "packages" | "services" | "venues",
  ) => items.find((item) => item.id === id && item.collection === collection);

  const name = (
    id: string,
    collection: "packages" | "services" | "venues",
    saved?: string | null,
  ) => {
    const result = saved || catalogItem(id, collection)?.name;

    if (!result)
      throw new Error(
        "A selected item is unavailable. Refresh the plan and try again.",
      );

    return result;
  };

  const addonName = (label: string | undefined) => {
    if (!label)
      throw new Error(
        "An add-on is unavailable. Refresh the plan and try again.",
      );

    return label;
  };

  if (day.unavailablePackageAddonCount)
    throw new Error(
      "A package add-on is unavailable. Refresh the plan and try again.",
    );

  const savedAddons = day.packageAddons.map((item) => ({
    addonId: item.id,
    name: item.label,
    quantity: item.quantity,
  }));

  const savedServices = day.services.map((service) => ({
    serviceId: service.serviceId,
    versionId: service.serviceVersionId,
    name: service.name,
    requestedHours: service.requestedHours,
    requestedPax: service.requestedPax ?? null,
    notes: null,
    addons: (service.addonQuantities ?? []).map((choice) => ({
      ...choice,
      name: addonName(
        service.addons?.find((addon) => addon.id === choice.addonId)?.label,
      ),
    })),
  }));

  const savedVenueMinutes =
    day.venueId && day.venueIncludedMinutes != null
      ? day.venueIncludedMinutes + day.venueExcessMinutes
      : null;
  const before: EditDaySnapshot = {
    date: day.date,
    startsAt: day.startsAt,
    endsAt: day.endsAt,
    guestCount: day.guestCount,
    setup: day.setup,
    notes: null,
    package: day.packageId
      ? {
          id: day.packageId,
          versionId: day.packageVersionId,
          name: name(day.packageId, "packages", day.packageName),
          addons: savedAddons,
        }
      : null,
    venue: {
      kind: day.venueKind ?? null,
      id: day.venueId,
      versionId: day.venueVersionId,
      name: day.venueName,
      customerVenue: day.customerVenue ?? null,
      minutes: savedVenueMinutes,
    },
    services: savedServices,
  };
  const samePackage = plan.packageId === day.packageId;
  const packageItem = plan.packageId
    ? catalogItem(plan.packageId, "packages")
    : undefined;

  const afterAddons =
    plan.packageAddons === undefined && samePackage
      ? savedAddons
      : (plan.packageAddons ?? []).map((choice) => ({
          ...choice,
          name: addonName(
            (samePackage
              ? savedAddons.find((addon) => addon.addonId === choice.addonId)
                  ?.name
              : undefined) ??
              packageItem?.packageAddons?.find(
                (addon) => addon.id === choice.addonId,
              )?.label,
          ),
        }));

  const sameVenue = plan.venueId === day.venueId;

  const after: EditDaySnapshot = {
    date: plan.date,
    startsAt: plan.startsAt ?? null,
    endsAt: plan.endsAt ?? null,
    guestCount: plan.guestCount ?? null,
    setup: plan.setup ?? null,
    notes: plan.notes ?? null,
    package: plan.packageId
      ? {
          id: plan.packageId,
          versionId: samePackage ? day.packageVersionId : null,
          name: name(
            plan.packageId,
            "packages",
            samePackage ? day.packageName : null,
          ),
          addons: afterAddons,
        }
      : null,
    venue: {
      kind:
        day.venueKind == null &&
        sameVenue &&
        plan.venueKind ===
          (day.venueId
            ? day.venueIsSeparate
              ? "separate"
              : "included"
            : "none")
          ? null
          : (plan.venueKind ?? null),
      id: plan.venueId ?? null,
      versionId: sameVenue ? day.venueVersionId : null,
      name: plan.venueId
        ? name(plan.venueId, "venues", sameVenue ? day.venueName : null)
        : null,
      customerVenue:
        plan.venueKind === "customer_provided" ? plan.customerVenue : null,
      minutes:
        plan.venueMinutes === undefined
          ? sameVenue
            ? savedVenueMinutes
            : null
          : plan.venueMinutes,
    },
    services: (plan.services ?? []).map((service) => {
      const saved = savedService(service.serviceId);
      const listing = catalogItem(service.serviceId, "services");

      const packageService = packageItem?.packageServices?.find(
        (item) => item.serviceId === service.serviceId,
      );

      const previous = savedServices.find(
        (entry) => entry.serviceId === service.serviceId,
      );

      return {
        serviceId: service.serviceId,
        versionId: saved?.serviceVersionId ?? null,
        name: name(
          service.serviceId,
          "services",
          saved?.name ?? packageService?.name,
        ),
        requestedHours: service.requestedHours ?? null,
        requestedPax: service.requestedPax ?? null,
        notes: service.notes ?? null,
        addons:
          service.addonQuantities === undefined
            ? (previous?.addons ?? [])
            : service.addonQuantities.map((choice) => ({
                ...choice,
                name: addonName(
                  previous?.addons.find(
                    (addon) => addon.addonId === choice.addonId,
                  )?.name ??
                    listing?.serviceAddons?.find(
                      (addon) => addon.id === choice.addonId,
                    )?.label ??
                    packageService?.addons?.find(
                      (addon) => addon.id === choice.addonId,
                    )?.label,
                ),
              })),
      };
    }),
  };

  return { before, after };
}
