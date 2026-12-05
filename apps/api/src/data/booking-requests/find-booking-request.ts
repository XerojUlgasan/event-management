import { selectSubmittedBookings } from "./select-submitted-bookings.js";
import type { Kysely, Transaction } from "kysely";
import type { DB } from "../../db/types.js";

type Database = Kysely<DB> | Transaction<DB>;

export const findBookingRequestData = (
  db: Database,
  id: string,
  customerId?: string,
  organizerId?: string,
  storefrontOnly = false,
) => {
  let query = selectSubmittedBookings(db).where("id", "=", id);

  if (organizerId) query = query.where("organizer_id", "=", organizerId);

  if (customerId) query = query.where("customer_id", "=", customerId);

  if (storefrontOnly)
    query = query.where("storefront_request_id", "is not", null);

  return query.executeTakeFirst();
};
