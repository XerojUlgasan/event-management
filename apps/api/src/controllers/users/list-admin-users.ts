import { createRoute, z } from "@hono/zod-openapi";
import { createPage } from "@event-management/contracts/pagination";
import type { AppRouteHandler } from "../../types/hono.js";
import {
  listUsersData,
  userDirectoryStats,
} from "../../data/auth/list-users.js";
import { openapiJson as json } from "../../utils/openapi.js";
import { withGlobalDatabase } from "../../db/organizer-database.js";
import {
  encodePageCursor,
  parsePageCursor,
  paginationQuerySchema,
} from "../../utils/pagination.js";

const errorSchema = z.object({ error: z.string() });

const userSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string().nullable(),
  email: z.string(),
  role: z.literal("customer"),
  createdAt: z.string(),
});

const statsSchema = z.object({
  customerTotal: z.number(),
  customerJoined: z.number(),
});

const querySchema = paginationQuerySchema.extend({
  search: z.string().max(200).default(""),
});

const positionSchema = z.object({ name: z.string(), id: z.string().uuid() });

export const listAdminUsersRoute = createRoute({
  method: "get",
  path: "/admin/users",
  tags: ["Users"],
  request: { query: querySchema },
  responses: {
    200: {
      content: json(
        z.object({
          customers: z.array(userSchema),
          nextCursor: z.string().nullable(),
          stats: statsSchema,
        }),
      ),
      description: "Directory page and population statistics",
    },
    400: { content: json(errorSchema), description: "Invalid query" },
    401: { content: json(errorSchema), description: "Not signed in" },
    403: { content: json(errorSchema), description: "Admin access required" },
  },
});

export const listAdminUsersRouteHandler: AppRouteHandler<
  typeof listAdminUsersRoute
> = async (c) => {
  const { search: rawSearch, cursor, limit } = c.req.valid("query");
  const search = rawSearch.trim().toLowerCase();
  const organizerId = c.get("organizer")?.id;
  const scope = JSON.stringify(
    organizerId ? ["customers", organizerId, search] : ["customers", search],
  );
  const position = parsePageCursor(cursor, positionSchema, scope);

  const loadDirectory = () =>
    Promise.all([
      listUsersData(c.get("db"), { search, position, limit, organizerId }),
      userDirectoryStats(c.get("db"), organizerId),
    ]);

  // The legacy directory checks whether an account has any organizer memberships.
  // Scoped directories only select records from their own organizer.
  const [rows, stats] = await (organizerId
    ? loadDirectory()
    : withGlobalDatabase(loadDirectory));

  const page = createPage(rows, limit, (row) =>
    encodePageCursor(scope, { name: row.cursor_name, id: row.id }),
  );

  const users = page.items.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    role: "customer" as const,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  return c.json(
    {
      customers: users,
      nextCursor: page.nextCursor,
      stats,
    },
    200,
  );
};
