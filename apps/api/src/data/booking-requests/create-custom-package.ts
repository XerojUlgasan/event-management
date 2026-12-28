import type { Transaction } from "kysely";
import type { DB } from "../../db/types.js";
import type { Content } from "../../controllers/packages/schemas.js";
import { createPackageData } from "../packages/create-package.js";

export const createCustomPackageData = (
  db: Transaction<DB>,
  bookingId: string,
  organizerId: string,
  content: Content,
  now: Date,
  slug: string,
) => createPackageData(db, content, slug, now, organizerId, bookingId);
