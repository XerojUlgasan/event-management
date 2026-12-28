import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { findServiceData } from "../../data/services/find-service.js";
import { error } from "../packages/package-rules.js";
import { serviceDto } from "./service-response.js";

export async function getAdminServiceService(
  db: Kysely<DB>,
  id: string,
  organizerId?: string,
) {
  const s = await findServiceData(db, id, organizerId);

  return s
    ? serviceDto(s, { versioned: true })
    : error("Service not found", 404);
}
