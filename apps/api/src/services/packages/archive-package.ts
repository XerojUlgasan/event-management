import type { Kysely } from "kysely";
import type { DB } from "../../db/types.js";
import { archivePackageData } from "../../data/packages/archive-package.js";
import { lockPackageData } from "../../data/packages/lock-package.js";
import { packageDto } from "./package-response.js";
import { error, nextUpdate } from "./package-rules.js";

export async function archivePackageService(db: Kysely<DB>, id: string, organizerId?: string) {
  return db.transaction().execute(async (trx) => {
    const current = await lockPackageData(trx, id, organizerId);

    if (!current) return error("Package not found", 404);

    const row = await archivePackageData(
      trx,
      id,
      current.archived_at ?? new Date(),
      nextUpdate(current.updated_at),
    );

    return packageDto(
      trx,
      { ...current, ...row },
      { serviceVersions: true },
    );
  });
}
