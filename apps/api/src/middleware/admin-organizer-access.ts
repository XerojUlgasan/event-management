import { z } from "zod";
import { createMiddleware } from "hono/factory";
import type { HonoEnv } from "../types/hono.js";
import {
  findManagedBooking,
  managedConversationScope,
} from "../data/organizers/admin-organizer-access.js";
import { jsonError } from "../utils/service-result.js";

const uuid = z.string().uuid();

export const authorizeManagedBooking = createMiddleware<HonoEnv>(
  async (c, next) => {
    const id = uuid.safeParse(c.req.param("id"));

    if (
      id.success &&
      !(await findManagedBooking(
        c.get("db"),
        id.data,
        c.get("session").user.id,
      ))
    )
      return jsonError(c, "Booking request not found", 404);

    await next();
  },
);

export const authorizeManagedConversation = createMiddleware<HonoEnv>(
  async (c, next) => {
    const id = uuid.safeParse(c.req.param("id"));

    if (
      id.success &&
      !(await c
        .get("db")
        .selectFrom("conversations as c")
        .select("c.id")
        .where("c.id", "=", id.data)
        .where(managedConversationScope(c.get("session").user.id))
        .executeTakeFirst())
    )
      return jsonError(c, "Conversation not found", 404);

    await next();
  },
);
