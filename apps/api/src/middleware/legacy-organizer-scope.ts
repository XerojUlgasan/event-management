import type { Kysely } from "kysely";
import { z } from "zod";
import { createMiddleware } from "hono/factory";
import type { DB } from "../db/types.js";
import type { HonoEnv } from "../types/hono.js";
import {
  legacyBookingScope,
  legacyConversationScope,
} from "../data/organizers/legacy-scope.js";

const idSchema = z.string().uuid();

export const findLegacyBooking = (db: Kysely<DB>, id: string) =>
  db
    .selectFrom("booking_requests")
    .select("id")
    .where("id", "=", id)
    .where(legacyBookingScope())
    .executeTakeFirst();

export const requireLegacyBooking = createMiddleware<HonoEnv>(
  async (c, next) => {
    const id = idSchema.safeParse(c.req.param("id"));

    if (!id.success) {
      // The calendar and malformed IDs have their own route validation.
      await next();

      return;
    }

    if (!(await findLegacyBooking(c.get("db"), id.data)))
      return c.json({ error: "Booking request not found" }, 404);

    await next();
  },
);

export const requireLegacyConversation = createMiddleware<HonoEnv>(
  async (c, next) => {
    const id = idSchema.safeParse(c.req.param("id"));

    if (
      id.success &&
      !(await c
        .get("db")
        .selectFrom("conversations as c")
        .select("c.id")
        .where("c.id", "=", id.data)
        .where(legacyConversationScope())
        .executeTakeFirst())
    )
      return c.json({ error: "Conversation not found" }, 404);

    await next();
  },
);
