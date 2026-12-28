import { requiredSubscriptionAction } from "./subscription.js";
import {
  inactiveSubscription,
  organizerAllows,
} from "../data/subscriptions/access.js";
import { z } from "zod";
import { listOrganizerInquiryMembershipsData } from "../data/auth/list-organizer-inquiry-memberships.js";
import { sql } from "kysely";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { HonoEnv } from "../types/hono.js";
import { getFirebaseAuth } from "../utils/firebase-admin.js";
import { clearSessionCookie, SESSION_COOKIE } from "../utils/session.js";
import { resolveSessionService } from "../services/auth/resolve-session.js";
import { initialOrganizerId } from "../constants/organizers.js";
import { listAdminOrganizerMembershipsData } from "../data/auth/list-admin-organizer-memberships.js";
import { activeOrganizerManager } from "../data/auth/can-admin-access-organizer.js";

export const requireFirebaseAuth = createMiddleware<HonoEnv>(
  async (c, next) => {
    const token = c.req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];

    if (!token) {
      return c.json({ error: "Missing Firebase ID token" }, 401);
    }

    let auth;

    try {
      auth = await getFirebaseAuth();
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "Firebase Admin is not configured",
        },
        503,
      );
    }

    try {
      const decoded = await auth.verifyIdToken(token, true);
      c.set("firebase", {
        uid: decoded.uid,
        email: decoded.email ?? "",
        name: decoded.name ?? null,
        emailVerified: decoded.email_verified === true,
        authTime: decoded.auth_time,
      });
    } catch {
      return c.json({ error: "Invalid or expired Firebase ID token" }, 401);
    }

    await next();
  },
);

export const requireSession = createMiddleware<HonoEnv>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);

  if (!token) {
    return c.json({ error: "Not signed in" }, 401);
  }

  const result = await resolveSessionService(c.get("db"), token);

  if (result.kind === "not-found") {
    // An in-flight request may still carry the token just replaced by rotation.
    // A late 401 must not clear the replacement cookie in that browser.
    return c.json({ error: "Session not found" }, 401);
  }

  if (result.kind === "expired") {
    clearSessionCookie(c);

    return c.json({ error: "Session expired" }, 401);
  }

  if (result.kind === "user-not-found") {
    clearSessionCookie(c);

    return c.json({ error: "Session user not found" }, 401);
  }

  c.set("session", result.session);

  await next();
});

// Legacy administrative handlers assume a single store. Only the
// membership-scoped handlers can serve a multi-organizer database.
export const requireSystemAdmin = createMiddleware<HonoEnv>(async (c, next) => {
  const user = c.get("session").user;

  const selectedSlug = c.req.header("X-Organizer-Slug");
  const memberships = await listAdminOrganizerMembershipsData(
    c.get("db"),
    user.id,
  );

  if (
    user.role === "super_admin" ||
    !memberships.some(
      (organizer) =>
        organizer.id === initialOrganizerId &&
        (selectedSlug === undefined || selectedSlug === organizer.slug),
    )
  )
    return c.json({ error: "Admin access required" }, 403);

  const otherOrganizer = await c
    .get("db")
    .selectFrom("organizers")
    .select("id")
    .where("id", "!=", initialOrganizerId)
    .where(
      sql<boolean>`not (
      organizers.published_at is null
      and exists (select 1 from organizer_memberships owner where owner.organizer_id = organizers.id and owner.role = 'owner' and owner.activated_at is null)
      and not exists (select 1 from organizer_memberships membership where membership.organizer_id = organizers.id and ${activeOrganizerManager("membership")})
      and not exists (select 1 from organizer_subscriptions subscription where subscription.organizer_id = organizers.id and subscription.plan_code is not null)
    )`,
    )
    .executeTakeFirst();

  if (otherOrganizer)
    return c.json({ error: "Open your organizer workspace" }, 403);

  const action = requiredSubscriptionAction(c.req.method, c.req.path);

  if (
    action &&
    !(await organizerAllows(c.get("db"), initialOrganizerId, action))
  )
    return c.json(inactiveSubscription, 403);

  await next();
});

async function resolveOrganizerAdmin(c: import("hono").Context<HonoEnv>) {
  const { user } = c.get("session");

  if (user.role === "super_admin") return;

  const [organizer] = await listAdminOrganizerMembershipsData(
    c.get("db"),
    user.id,
    c.req.param("slug") ?? c.req.header("X-Organizer-Slug"),
  );

  return (
    organizer && {
      id: organizer.id,
      slug: organizer.slug,
      name: organizer.name,
    }
  );
}

export const requireOrganizerAdmin = createMiddleware<HonoEnv>(
  async (c, next) => {
    const organizer = await resolveOrganizerAdmin(c);

    if (!organizer)
      return c.json({ error: "Organizer admin access required" }, 403);

    c.set("organizer", organizer);
    const action = requiredSubscriptionAction(c.req.method, c.req.path);

    if (action && !(await organizerAllows(c.get("db"), organizer.id, action)))
      return c.json(inactiveSubscription, 403);

    await next();
  },
);

export const requireOrganizerInquiryMember = createMiddleware<HonoEnv>(
  async (c, next) => {
    const { user } = c.get("session");
    const path = c.req.param("slug");
    const id = c.req.header("X-Organizer-Id");
    const slug = c.req.header("X-Organizer-Slug");
    const selected = path ?? id ?? slug;

    if (!selected || (id !== undefined && !z.uuid().safeParse(id).success))
      return c.json({ error: "Organizer membership required" }, 403);

    const byId = z.uuid().safeParse(selected).success;
    let query = listOrganizerInquiryMembershipsData(
      c.get("db"),
      user.id,
      user.role,
    ).where(
      byId ? "o.id" : "o.slug",
      "=",
      byId ? selected.toLowerCase() : selected,
    );

    if (slug !== undefined) query = query.where("o.slug", "=", slug);

    if (id !== undefined) query = query.where("o.id", "=", id);

    const organizer = await query.executeTakeFirst();

    if (!organizer)
      return c.json({ error: "Organizer membership required" }, 403);

    const action = requiredSubscriptionAction(c.req.method, c.req.path);

    if (action && !(await organizerAllows(c.get("db"), organizer.id, action)))
      return c.json(inactiveSubscription, 403);

    c.set("organizer", {
      ...organizer,
      inquiryOnly: organizer.role === "customer",
    });
    await next();
  },
);

export const requireSuperAdmin = createMiddleware<HonoEnv>(async (c, next) => {
  if (c.get("session").user.role !== "super_admin")
    return c.json({ error: "Super Admin access required" }, 403);

  await next();
});
