import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import {
  canAdminReadMessageImageData,
  findPrivateMessageImageData,
} from "../../data/messages/find-private-message-image.js";
import { resolveSessionService } from "../auth/resolve-session.js";
import { getCatalogMedia } from "../../utils/catalog-media-storage.js";

export async function readMessageImageService(
  db: Kysely<DB>,
  id: string,
  sessionToken?: string,
  abortSignal?: AbortSignal,
) {
  const image = await findPrivateMessageImageData(db, id);

  if (!image) return { kind: "not-found" as const };

  let allowed = false;

  if (sessionToken) {
    const resolved = await resolveSessionService(db, sessionToken);

    if (resolved.kind === "ok") {
      const { user } = resolved.session;
      allowed =
        (user.role !== "super_admin" || image.is_storefront_inquiry) &&
        (user.id === image.customer_id ||
          (image.organizer_id !== null &&
            image.organizer_readable &&
            (await canAdminReadMessageImageData(
              db,
              image.organizer_id,
              user.id,
              image.is_storefront_inquiry,
            ))));
    }
  }

  if (!allowed) return { kind: "not-found" as const };

  try {
    const stream = await getCatalogMedia(
      image.storage_key,
      undefined,
      AbortSignal.any([
        AbortSignal.timeout(30_000),
        ...(abortSignal ? [abortSignal] : []),
      ]),
    );

    return {
      kind: "ok" as const,
      stream,
      mimeType: image.mime_type,
      byteSize: image.byte_size,
    };
  } catch {
    return { kind: "unavailable" as const };
  }
}
