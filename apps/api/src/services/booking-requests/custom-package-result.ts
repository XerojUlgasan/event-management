import type { CatalogItem } from "../../data/catalog/catalog-version.js";
import type { Transaction } from "kysely";
import { createAuditEventData } from "../../data/audit/create-audit-event.js";
import { touchBookingRevisionData } from "../../data/booking-requests/booking-revision.js";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import type { DB } from "../../db/types.js";
import { packageDto } from "../packages/package-response.js";
import { bookingRequestDtos } from "./booking-request-response.js";

type PackageResponse = Awaited<ReturnType<typeof packageDto>>;

const packageSnapshot = (pkg: PackageResponse) => ({
  ...pkg,
  services: pkg.services.map(
    ({ standalone: _standalone, ...service }) => service,
  ),
});

export async function customPackageResult(
  trx: Transaction<DB>,
  input: {
    bookingId: string;
    eventDayId: string;
    actorId: string;
    create: boolean;
    before: PackageResponse | null;
    saved: CatalogItem<"packages">;
  },
) {
  const { bookingId, eventDayId, actorId, create, before, saved } = input;

  await touchBookingRevisionData(trx, bookingId);
  const updatedBooking = await findBookingRequestData(trx, bookingId);

  if (!updatedBooking) throw new Error("Saved booking request is unavailable");

  const pkg = await packageDto(trx, saved, {
    serviceVersions: true,
    resolveReferences: true,
  });
  await createAuditEventData(trx, {
    organizer_id: updatedBooking.organizer_id,
    actor_id: actorId,
    action: create
      ? "booking.custom_package_created"
      : "booking.custom_package_updated",
    entity_type: "booking_request",
    entity_id: bookingId,
    metadata: JSON.stringify({
      eventDayId,
      previousPackageId: before?.id ?? null,
      packageId: saved.id,
      before: before ? packageSnapshot(before) : null,
      after: packageSnapshot(pkg),
    }),
  });
  const [bookingRequest] = await bookingRequestDtos(
    trx,
    [updatedBooking],
    true,
  );

  return { package: pkg, bookingRequest };
}
