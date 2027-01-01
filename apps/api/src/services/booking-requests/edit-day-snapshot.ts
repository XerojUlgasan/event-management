import {
  editDaySnapshotSchema,
  type BookingEventDay,
} from "@event-management/contracts/booking-requests";

// Snapshots are made from the authorized reader, never client-supplied labels.
export function editDaySnapshot(day: BookingEventDay) {
  if (day.unavailablePackageAddonCount)
    throw new Error("Unavailable package add-on");

  const services = day.services.map((service) => ({
    serviceId: service.serviceId,
    versionId: service.serviceVersionId,
    name: service.name,
    requestedHours: service.requestedHours,
    requestedPax: service.requestedPax ?? null,
    notes: null,
    addons: (service.addonQuantities ?? []).map((choice) => {
      const addon = service.addons?.find((item) => item.id === choice.addonId);

      if (!addon) throw new Error("Unavailable service add-on");

      return {
        addonId: choice.addonId,
        name: addon.label,
        quantity: choice.quantity,
      };
    }),
  }));

  return editDaySnapshotSchema.parse({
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
          name: day.packageName,
          addons: day.packageAddons.map((item) => ({
            addonId: item.id,
            name: item.label,
            quantity: item.quantity,
          })),
        }
      : null,
    venue: {
      kind: day.venueKind ?? null,
      id: day.venueId,
      versionId: day.venueVersionId,
      name: day.venueName,
      customerVenue: day.customerVenue ?? null,
      minutes:
        day.venueId && day.venueIncludedMinutes !== null
          ? day.venueIncludedMinutes + day.venueExcessMinutes
          : null,
    },
    services,
  });
}
