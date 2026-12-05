import type { RouteConfig, RouteHandler } from "@hono/zod-openapi";
import type { Kysely, Selectable } from "kysely";
import type { DB, Users } from "../db/types.js";

export type Role = "admin" | "customer" | "super_admin";

export type FirebaseUser = {
  uid: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
  authTime: number;
};

export type SessionContext = {
  sessionId: string;
  expiresAt: Date;
  user: Selectable<Users>;
};

export type HonoEnv = {
  Variables: {
    db: Kysely<DB>;
    firebase: FirebaseUser;
    session: SessionContext;
    organizer: {
      id: string;
      slug: string;
      name: string;
      inquiryOnly?: boolean;
    };
  };
};

export type AppRouteHandler<R extends RouteConfig> = RouteHandler<R, HonoEnv>;
