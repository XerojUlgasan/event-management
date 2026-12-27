import { z } from "zod";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { packageDto } from "../packages/package-response.js";
import { loadPackageServices } from "../../data/packages/load-package-services.js";
import { packageServiceKnowledge } from "./package-service-knowledge.js";
import {
  BookingFactAccessDenied,
  getOwnedBookingPlan,
} from "./get-my-booking-facts.js";

export const getMyPackageInputSchema = z.strictObject({});

export class ProposalAccessDenied extends Error {
  constructor() {
    super("Proposal is unavailable");
  }
}

export async function getMyPackageService({
  db,
  customerId,
  conversationId,
  abortSignal,
}: {
  db: Kysely<DB>;
  customerId: string;
  conversationId: string;
  abortSignal?: AbortSignal;
}) {
  return db
    .transaction()
    .setIsolationLevel("repeatable read")
    .execute(async (trx) => {
      abortSignal?.throwIfAborted();
      let plan: Awaited<ReturnType<typeof getOwnedBookingPlan>>;

      try {
        plan = await getOwnedBookingPlan({
          db: trx,
          customerId,
          conversationId,
        });
      } catch (error) {
        if (error instanceof BookingFactAccessDenied)
          throw new ProposalAccessDenied();

        throw error;
      }

      if (!plan) return { status: "no_linked_request" as const, proposals: [] };

      const rows = await trx
        .selectFrom("event_days_package as dp")
        .innerJoin("event_days as d", "d.id", "dp.event_day_id")
        .innerJoin("packages as p", "p.id", "dp.package_id")
        .selectAll("p")
        .select("d.id as event_day_id")
        .where("d.booking_request_id", "=", plan.booking.id)
        .where("p.organizer_id", "=", plan.booking.organizer_id)
        .where((eb) =>
          eb.or([
            eb("p.package_type", "=", "catalog"),
            eb("p.custom_for_booking_request_id", "=", plan.booking.id),
          ]),
        )
        .execute();

      const proposals = [];

      for (const row of rows) {
        const day = plan.days.find(({ id }) => id === row.event_day_id);

        if (!day) throw new ProposalAccessDenied();

        const pkg = await packageDto(trx, row, { resolveReferences: true });
        const resolved = new Map(
          (await loadPackageServices(trx, [row.id])).map((service) => [
            service.service_id,
            packageServiceKnowledge(service),
          ]),
        );

        proposals.push({
          date: day.date,
          proposal: {
            packageType: pkg.packageType,
            name: day.packageName ?? pkg.name,
            description: pkg.description,
            maxGuests: day.packageMaxGuests ?? pkg.maxGuests,
            price: pkg.price,
            updatedAt: pkg.updatedAt,
            contents: pkg.contents,
            services: pkg.services.map((service) => ({
              ...service,
              ...resolved.get(service.serviceId),
            })),
          },
        });
      }

      abortSignal?.throwIfAborted();

      return proposals.length
        ? { status: "found" as const, proposals }
        : { status: "proposal_not_prepared" as const, proposals: [] };
    });
}

export type MyPackageResult = Awaited<ReturnType<typeof getMyPackageService>>;
