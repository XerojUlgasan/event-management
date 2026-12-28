import { archiveServiceData } from "../../data/services/archive-service.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { lockServiceData } from "../../data/services/lock-service.js";
import { error, nextUpdate } from "../packages/package-rules.js";
import { serviceDto } from "./service-response.js";
import { findServiceContentsReferencesData } from "../../data/catalog/structured-catalog-references.js";

export async function archiveServiceService(db: Kysely<DB>, id: string, organizerId?: string) {
  const outcome = await db.transaction().execute(async (trx) => {
    const s = await lockServiceData(trx, id, organizerId);

    if (!s) return error("Service not found", 404);

    if (await findServiceContentsReferencesData(trx, id))
      return error(
        "Services included in active packages cannot be archived; remove the inclusion first",
        409,
      );

    const updated = await archiveServiceData(
      trx,
      id,
      s.archived_at ?? new Date(),
      nextUpdate(s.updated_at),
    );

    return serviceDto({ ...s, ...updated }, { versioned: true });
  });

  return outcome;
}
