import { packageAddonsInputSchema } from "@event-management/contracts/catalog-service-terms";
import { getInquiryTerminalState } from "../../data/inquiries/terminal-state.js";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import { findBookingRequestData } from "../../data/booking-requests/find-booking-request.js";
import { lockBookingRequestData } from "../../data/booking-requests/lock-booking-request.js";
import { resolveBookingPackageData } from "../../data/booking-requests/resolve-booking-package.js";
import { recordDayQuotationReviews } from "../../data/booking-requests/inquiry-workflow-records.js";
import { outdateBookingQuotationData } from "../../data/quotations/outdate-event-day-quotation.js";
import { findCustomPackageData } from "../../data/booking-requests/find-custom-package.js";
import { findAnyPackageData } from "../../data/booking-requests/find-any-package.js";
import { lockAnyPackageData } from "../../data/booking-requests/lock-any-package.js";
import { createCustomPackageData } from "../../data/booking-requests/create-custom-package.js";
import { listOwnerMediaIdsData } from "../../data/catalog-media/catalog-media-ownership.js";
import {
  InvalidCatalogMedia,
  validateCatalogImages,
} from "../catalog-media/validate-catalog-images.js";
import { findCatalogMediaData } from "../../data/catalog-media/find-catalog-media.js";
import { createCatalogMediaData } from "../../data/catalog-media/create-catalog-media.js";
import { replacePackageServices } from "../../data/packages/replace-package-services.js";
import { updatePackageData } from "../../data/packages/update-package.js";
import {
  packageDto,
  parseAddons,
  parseContents,
} from "../packages/package-response.js";
import {
  nextUpdate,
  validateIncludedServices,
} from "../packages/package-rules.js";
import { bookingRequestDtos } from "./booking-request-response.js";
import { customPackageResult } from "./custom-package-result.js";
import { cleanupCatalogMediaService } from "../catalog-media/cleanup-catalog-media.js";
import { pendingCatalogMediaKey } from "../../utils/catalog-media-paths.js";
import { promoteOwnerCatalogMediaService } from "../catalog-media/promote-catalog-media.js";
import { readCatalogMediaService } from "../catalog-media/read-catalog-media.js";
import { putCatalogMedia } from "../../utils/catalog-media-storage.js";
import { serviceError } from "../../utils/service-result.js";

const error = (message: string, status: 400 | 404 | 409 | 502) =>
  serviceError(message, status);

export type CustomPackageInput = Content & {
  eventDayId: string;
  expectedBookingUpdatedAt: string;
  expectedUpdatedAt?: string;
  sourcePackageId?: string;
};

async function stageSourceMedia(
  db: Kysely<DB>,
  sourceId: string,
  content: Content,
  actorId: string,
  stagedIds: string[],
) {
  const sourceIds = await listOwnerMediaIdsData(db, {
    kind: "package",
    id: sourceId,
  });

  const requestedIds = [
    ...new Set([
      ...(content.thumbnailMediaId ? [content.thumbnailMediaId] : []),
      ...(content.galleryMediaIds ?? []),
    ]),
  ].filter((id) => sourceIds.includes(id));

  const replacements = new Map<string, string>();

  for (const sourceMediaId of requestedIds) {
    const source = await findCatalogMediaData(db, sourceMediaId);

    if (!source?.storage_key || !source.mime_type || source.source !== "upload")
      throw new InvalidCatalogMedia(
        "Source media is unavailable. Refresh and try again",
      );

    const id = randomUUID(),
      key = pendingCatalogMediaKey(actorId, id, source.mime_type);
    await createCatalogMediaData(db, {
      id,
      kind: source.kind,
      source: "upload",
      storage_key: key,
      mime_type: source.mime_type,
      byte_size: source.byte_size,
      created_by: actorId,
    });
    stagedIds.push(id);
    const stream = await readCatalogMediaService(
      db,
      sourceMediaId,
      source.storage_key,
      undefined,
      AbortSignal.timeout(30_000),
    );
    await putCatalogMedia(
      key,
      new Uint8Array(await new Response(stream).arrayBuffer()),
      source.mime_type,
    );
    replacements.set(sourceMediaId, id);
  }

  return {
    ...content,
    thumbnailMediaId: content.thumbnailMediaId
      ? (replacements.get(content.thumbnailMediaId) ?? content.thumbnailMediaId)
      : content.thumbnailMediaId,
    galleryMediaIds: content.galleryMediaIds?.map(
      (id) => replacements.get(id) ?? id,
    ),
  };
}

export async function saveCustomPackageService(
  db: Kysely<DB>,
  id: string,
  actorId: string,
  input: CustomPackageInput,
  create: boolean,
  options: { fromScratch?: boolean } = {},
) {
  const stagedIds: string[] = [];
  let previousMediaIds: string[] = [];

  try {
    const booking = await findBookingRequestData(db, id);

    if (!booking) return error("Booking request not found", 404);

    const day = await db
      .selectFrom("event_days")
      .select("status")
      .where("id", "=", input.eventDayId)
      .where("booking_request_id", "=", id)
      .executeTakeFirst();

    if (!day) return error("Event day not found", 404);

    if (day.status !== "requested")
      return error("Only requested days can customize a package", 409);

    const custom = await findCustomPackageData(db, id);
    const selected =
      create && !input.sourcePackageId && !options.fromScratch
        ? await resolveBookingPackageData(db, booking, input.eventDayId)
        : undefined;
    const sourceId = create
      ? (input.sourcePackageId ?? selected?.id)
      : custom?.id;
    const source = sourceId
      ? await findAnyPackageData(db, sourceId)
      : undefined;

    if (sourceId && (!source || source.organizer_id !== booking.organizer_id))
      return error("Package not found", 404);

    if (!create && !source) return error("Package not found", 404);

    if (await getInquiryTerminalState(db, booking))
      return error("Closed booking requests cannot be customized", 409);

    if (
      booking.revision !== input.expectedBookingUpdatedAt ||
      (source && source.updated_at.toISOString() !== input.expectedUpdatedAt)
    )
      return error("Booking or package changed. Refresh and try again", 409);

    if (
      (create && (custom || (source && source.package_type !== "catalog"))) ||
      (!create && (!custom || source?.id !== custom.id))
    )
      return error("Custom package state changed. Refresh and try again", 409);

    if (source?.archived_at)
      return error("Archived packages cannot be customized", 409);

    let content: Content = input;

    if (create && source) {
      const addons = packageAddonsInputSchema.safeParse(
        input.addons ?? parseAddons(source.addons),
      );

      if (!addons.success) return error(addons.error.issues[0].message, 400);

      try {
        content = await stageSourceMedia(
          db,
          source.id,
          {
            ...input,
            contents: input.contents ?? parseContents(source.contents),
            addons: addons.data,
            thumbnailMediaId:
              input.thumbnailMediaId === undefined
                ? source.thumbnail_media_id
                : input.thumbnailMediaId,
            galleryMediaIds: input.galleryMediaIds ?? source.gallery_media_ids,
          },
          actorId,
          stagedIds,
        );
      } catch (cause) {
        if (cause instanceof InvalidCatalogMedia) throw cause;

        await cleanupCatalogMediaService(db, stagedIds);

        return error("Could not copy package media. Try again", 502);
      }
    }

    const outcome = await db.transaction().execute(async (trx) => {
      const currentBooking = await lockBookingRequestData(trx, id);

      if (!currentBooking) return error("Booking request not found", 404);

      // Hold affected day locks before reading offers or changing shared package content.
      const affectedDays = await trx
        .selectFrom("event_days as day")
        .leftJoin(
          "event_days_package as selection",
          "selection.event_day_id",
          "day.id",
        )
        .select(["day.id", "day.status", "selection.package_id"])
        .where("day.booking_request_id", "=", id)
        .where((eb) =>
          eb.or([
            eb("day.id", "=", input.eventDayId),
            ...(!create && custom
              ? [
                  eb.and([
                    eb("day.status", "=", "requested"),
                    eb("selection.package_id", "=", custom.id),
                  ]),
                ]
              : []),
          ]),
        )
        .orderBy("day.id")
        .forUpdate("day")
        .execute();

      const currentDay = affectedDays.find(
        (item) => item.id === input.eventDayId,
      );

      if (!currentDay) return error("Event day not found", 404);

      if (currentDay.status !== "requested")
        return error("Only requested days can customize a package", 409);

      const current = source
        ? await lockAnyPackageData(trx, source.id)
        : undefined;
      const currentCustom = await findCustomPackageData(trx, id);

      if (
        (source &&
          (!current || current.organizer_id !== currentBooking.organizer_id)) ||
        currentBooking.revision !== input.expectedBookingUpdatedAt ||
        (current &&
          current.updated_at.toISOString() !== input.expectedUpdatedAt)
      )
        return error("Booking or package changed. Refresh and try again", 409);

      if (await getInquiryTerminalState(trx, currentBooking))
        return error("Closed booking requests cannot be customized", 409);

      if (
        current?.archived_at ||
        (create
          ? (current && current.package_type !== "catalog") || !!currentCustom
          : !current || currentCustom?.id !== current.id)
      )
        return error(
          "Custom package state changed. Refresh and try again",
          409,
        );

      const before = current ? await packageDto(trx, current) : null;
      const now = current ? nextUpdate(current.updated_at) : new Date();

      if (!create && !current)
        return error(
          "Custom package state changed. Refresh and try again",
          409,
        );

      const existingServices = before?.services ?? [];
      const requestedServices =
        content.services ?? (create && current ? existingServices : undefined);
      const inclusionError = await validateIncludedServices(
        trx,
        requestedServices,
        currentBooking.organizer_id,
        existingServices,
      );

      if (inclusionError) return inclusionError;

      await validateCatalogImages(
        trx,
        actorId,
        // The cover keeps its existing database ownership check.
        { ...content, thumbnailMediaId: undefined },
        create || !current ? undefined : current,
        currentBooking.organizer_id,
      );

      let saved = create
        ? await createCustomPackageData(
            trx,
            id,
            currentBooking.organizer_id,
            content,
            now,
            `private:${randomUUID()}`,
          )
        : current
          ? await updatePackageData(
              trx,
              current.id,
              content,
              current.slug,
              now,
              undefined,
              current,
            )
          : undefined;

      if (!saved) throw new Error("Custom package state is unavailable");

      const serviceRowsChanged =
        requestedServices !== undefined &&
        !isDeepStrictEqual(
          existingServices.map(
            ({ name, slug, imageUrl, standalone, ...row }) => row,
          ),
          requestedServices,
        );
      if (requestedServices && (create || serviceRowsChanged))
        await replacePackageServices(
          trx,
          currentBooking.organizer_id,
          saved.id,
          requestedServices,
        );
      if (saved === current && serviceRowsChanged)
        saved = await trx
          .updateTable("packages")
          .set({ updated_at: now })
          .where("id", "=", saved.id)
          .returningAll()
          .executeTakeFirstOrThrow();

      if (saved === current && !serviceRowsChanged) {
        const [bookingRequest] = await bookingRequestDtos(
          trx,
          [currentBooking],
          true,
        );

        return {
          package: await packageDto(trx, saved, { resolveReferences: true }),
          bookingRequest: bookingRequest!,
        };
      }

      if (!create && current?.thumbnail_media_id)
        previousMediaIds.push(current.thumbnail_media_id);

      if (!create && current)
        previousMediaIds.push(...current.gallery_media_ids);

      const result = await customPackageResult(trx, {
        bookingId: id,
        eventDayId: input.eventDayId,
        actorId,
        create,
        before,
        saved,
      });

      if (!create && before) {
        const fields = [
          "name",
          "description",
          "price",
          "maxGuests",
          "contents",
          "services",
          "addons",
          "gallery",
          "imageUrl",
          "eventType",
          "durationMinutes",
          "defaultDownPaymentMinor",
          "venueId",
          "venueIsOptional",
        ] as const;

        const changed = fields.filter(
          (field) => !isDeepStrictEqual(before[field], result.package[field]),
        );

        if (changed.length) {
          const previous = Object.fromEntries(
            changed.map((field) => [field, before[field]]),
          );

          const current = Object.fromEntries(
            changed.map((field) => [field, result.package[field]]),
          );

          const selectedDays = affectedDays.filter(
            (day) => day.package_id === saved.id,
          );

          for (const day of selectedDays)
            await recordDayQuotationReviews(trx, {
              bookingId: id,
              eventDayId: day.id,
              actorId,
              changes: [
                {
                  type: "package",
                  previous: { packageId: saved.id, ...previous },
                  current: { packageId: saved.id, ...current },
                },
              ],
            });

          if (selectedDays.length) await outdateBookingQuotationData(trx, id);
        }
      }

      return result;
    });

    if (!("status" in outcome))
      await promoteOwnerCatalogMediaService(db, {
        kind: "package",
        id: outcome.package.id,
      });

    await cleanupCatalogMediaService(
      db,
      "status" in outcome ? stagedIds : previousMediaIds,
    );

    return outcome;
  } catch (cause) {
    await cleanupCatalogMediaService(db, stagedIds);

    if (cause instanceof InvalidCatalogMedia) return error(cause.message, 400);

    if (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "23505"
    )
      return error("Custom package already exists. Refresh and try again", 409);

    throw cause;
  }
}
