import { createMiddleware } from "hono/factory";
import {
  organizerSchema,
  organizerSlugHeader,
} from "@event-management/contracts/organizers";
import type { Kysely } from "kysely";
import { findOrganizer } from "../data/organizers/organizer-access.js";
import { withOrganizerDatabase } from "../db/organizer-database.js";
import type { DB } from "../db/types.js";
import type { HonoEnv } from "../types/hono.js";

export { organizerSlugHeader };

export function organizerDatabaseMiddleware(database: Kysely<DB>) {
  return createMiddleware<HonoEnv>(async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Vary", organizerSlugHeader, { append: true });
    c.set("db", database);
    c.set("organizer", null);

    const path = c.req.path.replace(/^\/v1(?=\/|$)/, "");
    const slug = c.req.header(organizerSlugHeader);

    if (path === "/account/bookings") {
      if (slug !== undefined)
        return c.json(
          { error: "Use the global account endpoint without an organizer" },
          400,
        );

      return next();
    }

    if (slug !== undefined) {
      if (!organizerSchema.shape.slug.safeParse(slug).success) {
        return c.json({ error: "Invalid organizer slug" }, 400);
      }

      const organizer = await findOrganizer(database, slug);

      if (!organizer) return c.json({ error: "Organizer not found" }, 404);

      c.set("organizer", organizer);
    }

    // Credentials and the shared session are global. The role in an organizer
    // workspace still comes from its organizer membership.
    if (
      path === "/organizer" ||
      path === "/health" ||
      (path.startsWith("/auth/") && path !== "/auth/realtime-token")
    )
      return next();

    return withOrganizerDatabase(
      database,
      c.get("organizer")?.id ?? null,
      next,
    );
  });
}
