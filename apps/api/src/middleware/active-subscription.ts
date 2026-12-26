import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { initialOrganizerId } from "../constants/organizers.js";
import { isOrganizerExpiredData } from "../data/organizer-subscriptions/is-organizer-expired.js";
import type { HonoEnv } from "../types/hono.js";

const requireActive = (organizerId: (c: Context<HonoEnv>) => string) =>
  createMiddleware<HonoEnv>(async (c, next) => {
    if (await isOrganizerExpiredData(c.get("db"), organizerId(c)))
      return c.json(
        {
          error: "This organizer's subscription has expired. Renew in Billing.",
          code: "subscription_expired",
        },
        403,
      );

    await next();
  });

/** Use after the middleware that resolves the selected organizer. */
export const requireActiveSubscription = requireActive(
  (c) => c.get("organizer").id,
);

/** Legacy single-store admin routes always act on the initial organizer. */
export const requireActiveInitialOrganizer = requireActive(
  () => initialOrganizerId,
);
