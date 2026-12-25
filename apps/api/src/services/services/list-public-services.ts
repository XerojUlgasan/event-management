import { listPublicServicesData } from "../../data/services/list-public-services.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import { serviceDto } from "./service-response.js";

export async function listPublicServicesService(db: Kysely<DB>, id: string) {
  return Promise.all(
    (await listPublicServicesData(db, id)).map((v) => serviceDto(v)),
  );
}
