import { initialOrganizerId } from "../../constants/organizers.js";
import { isOrganizerExpiredData } from "../../data/organizer-subscriptions/is-organizer-expired.js";
import {
  businessInformationSchema,
  legacyBusinessInformation,
} from "@event-management/contracts/business-information";
import type { Kysely } from "kysely";
import { getBusinessInformationData } from "../../data/business-information/get-business-information.js";
import type { DB } from "../../db/types.js";

export async function getBusinessInformationService(db: Kysely<DB>) {
  const row = await getBusinessInformationData(db);

  return {
    information: businessInformationSchema.parse(
      legacyBusinessInformation(row?.information ?? {}),
    ),
    updatedAt: row?.updated_at.toISOString() ?? null,
  };
}

export async function getPublicBusinessInformationService(db: Kysely<DB>) {
  if (await isOrganizerExpiredData(db, initialOrganizerId))
    return {
      information: businessInformationSchema.parse({}),
      updatedAt: null,
    };

  return getBusinessInformationService(db);
}
