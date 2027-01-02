import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  adminVenueSchema,
  catalogCollectionSchema,
  organizerCatalogDetailSchema,
  organizerCatalogSchema,
  venueEventLimitSchema,
  venueInputSchema,
  venueLookupInputSchema,
  venueLookupResultSchema,
  venueUpdateSchema,
} from "@event-management/contracts/organizer-catalog";
import {
  requireOrganizerAdmin,
  requireSession,
} from "../../middleware/auth.js";
import type { HonoEnv } from "../../types/hono.js";
import { openapiJson } from "../../utils/openapi.js";
import {
  findAdminVenueData,
  findVenueEventLimitData,
  listAdminVenuesData,
  setVenueEventLimitData,
} from "../../data/venues/venue-queries.js";
import {
  adminVenueDto,
  saveVenueService,
} from "../../services/venues/save-venue.js";
import { archiveVenueService } from "../../services/venues/archive-venue.js";
import { config } from "../../env.js";
import {
  allowVenueLookup,
  lookupVenueAddress,
} from "../../services/venues/lookup-address.js";
import {
  catalogCard,
  findStorefrontOrganizer,
  getPublicCatalogListing,
  listOrganizerCatalog,
} from "../../services/venues/organizer-catalog.js";

const routes = new OpenAPIHono<HonoEnv>({
  defaultHook: (result, c) => {
    if (!result.success)
      return c.json(
        {
          error: result.error.issues
            .map(({ path, message }) => `${path.join(".")}: ${message}`)
            .join("; "),
        },
        400,
      );
  },
});

const tags = ["Organizer catalog"];

const jsonResponse = <Schema extends z.ZodType>(
  schema: Schema,
  description: string,
) => ({
  content: openapiJson(schema),
  description,
});

const errors = {
  400: jsonResponse(z.object({ error: z.string() }), "Invalid input"),
  401: jsonResponse(z.object({ error: z.string() }), "Sign-in required"),
  403: jsonResponse(
    z.object({ error: z.string() }),
    "Organizer admin access required",
  ),
  404: jsonResponse(
    z.object({ error: z.string() }),
    "Listing or storefront not found",
  ),
  409: jsonResponse(z.object({ error: z.string() }), "Venue conflict"),
};

const idParams = z.object({ id: z.guid().toLowerCase() });

const slug = z.string().min(1).max(160);

const organizerParams = z.object({ slug });

const venueListSchema = z.object({
  venues: z.array(adminVenueSchema.omit({ updatedAt: true })),
});

routes.use("/admin/venues", requireSession, requireOrganizerAdmin);
routes.use("/admin/venues/*", requireSession, requireOrganizerAdmin);
routes.use("/admin/organizer-catalog", requireSession, requireOrganizerAdmin);

routes.openapi(
  createRoute({
    method: "post",
    path: "/admin/venues/lookup",
    tags,
    request: {
      body: { content: openapiJson(venueLookupInputSchema), required: true },
    },
    responses: {
      200: jsonResponse(venueLookupResultSchema, "Address lookup result"),
      429: jsonResponse(
        z.object({ error: z.string() }),
        "Lookup rate limit reached",
      ),
      503: jsonResponse(
        z.object({ error: z.string() }),
        "Address lookup unavailable",
      ),
      ...errors,
    },
  }),
  async (c) => {
    if (!allowVenueLookup(c.get("organizer").id))
      return c.json(
        { error: "Too many address lookup requests. Try again later." },
        429,
      );

    const result = await lookupVenueAddress(
      c.req.valid("json").address,
      config.GEOAPIFY_API_KEY,
    );

    if (result.kind === "unavailable")
      return c.json(
        { error: "Address lookup is unavailable. Place the pin manually." },
        503,
      );

    return c.json({ pin: result.pin }, 200);
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/admin/venues",
    tags,
    responses: {
      200: jsonResponse(venueListSchema, "Organizer venues"),
      ...errors,
    },
  }),
  async (c) => {
    const venues = await listAdminVenuesData(
      c.get("db"),
      c.get("organizer").id,
    );

    return c.json(
      {
        venues: venues.map((venue) => ({
          ...catalogCard(venue),
          locationPin: venue.location_pin,
          fixedPricePesos: venue.fixed_price_pesos,
        })),
      },
      200,
    );
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/admin/venues/{id}",
    tags,
    request: { params: idParams },
    responses: {
      200: jsonResponse(adminVenueSchema, "Organizer venue"),
      ...errors,
    },
  }),
  async (c) => {
    const db = c.get("db");
    const venue = await findAdminVenueData(
      db,
      c.get("organizer").id,
      c.req.valid("param").id,
    );

    if (!venue) return c.json({ error: "Venue not found." }, 404);

    return c.json(adminVenueDto(venue), 200);
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: "/admin/venues",
    tags,
    request: {
      body: { content: openapiJson(venueInputSchema), required: true },
    },
    responses: {
      201: jsonResponse(adminVenueSchema, "Created venue"),
      ...errors,
    },
  }),
  async (c) => {
    const result = await saveVenueService(
      c.get("db"),
      c.get("organizer").id,
      c.get("session").user.id,
      c.req.valid("json"),
    );

    if ("status" in result)
      return c.json({ error: result.message }, result.status);

    return c.json(result, 201);
  },
);

routes.openapi(
  createRoute({
    method: "put",
    path: "/admin/venues/{id}",
    tags,
    request: {
      params: idParams,
      body: { content: openapiJson(venueUpdateSchema), required: true },
    },
    responses: {
      200: jsonResponse(adminVenueSchema, "Saved venue"),
      ...errors,
    },
  }),
  async (c) => {
    const { expectedUpdatedAt, ...input } = c.req.valid("json");
    const result = await saveVenueService(
      c.get("db"),
      c.get("organizer").id,
      c.get("session").user.id,
      input,
      { id: c.req.valid("param").id, expectedUpdatedAt },
    );

    if ("status" in result)
      return c.json({ error: result.message }, result.status);

    return c.json(result, 200);
  },
);

const eventLimitPath = "/admin/venues/{id}/event-limit";

// Null means the organizer has not set a limit, so none is enforced.
const eventLimitResponse = jsonResponse(
  z.object({
    maxSimultaneousEvents:
      venueEventLimitSchema.shape.maxSimultaneousEvents.nullable(),
  }),
  "Maximum simultaneous events",
);

routes.openapi(
  createRoute({
    method: "get",
    path: eventLimitPath,
    tags,
    request: { params: idParams },
    responses: { 200: eventLimitResponse, ...errors },
  }),
  async (c) => {
    const limit = await findVenueEventLimitData(
      c.get("db"),
      c.get("organizer").id,
      c.req.valid("param").id,
    );

    return limit
      ? c.json(limit, 200)
      : c.json({ error: "Venue not found." }, 404);
  },
);

routes.openapi(
  createRoute({
    method: "put",
    path: eventLimitPath,
    tags,
    request: {
      params: idParams,
      body: { content: openapiJson(venueEventLimitSchema), required: true },
    },
    responses: { 200: eventLimitResponse, ...errors },
  }),
  async (c) => {
    const limit = await setVenueEventLimitData(
      c.get("db"),
      c.get("organizer").id,
      c.req.valid("param").id,
      c.req.valid("json").maxSimultaneousEvents,
    );

    return limit
      ? c.json(limit, 200)
      : c.json({ error: "Venue not found." }, 404);
  },
);

routes.openapi(
  createRoute({
    method: "post",
    path: "/admin/venues/{id}/archive",
    tags,
    request: { params: idParams },
    responses: {
      200: jsonResponse(adminVenueSchema, "Archived venue"),
      ...errors,
    },
  }),
  async (c) => {
    const result = await archiveVenueService(
      c.get("db"),
      c.get("organizer").id,
      c.req.valid("param").id,
    );

    if ("status" in result)
      return c.json({ error: result.message }, result.status);

    return c.json(result, 200);
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/admin/organizer-catalog",
    tags,
    responses: {
      200: jsonResponse(organizerCatalogSchema, "Organizer catalog"),
      ...errors,
    },
  }),
  async (c) => {
    const organizer = c.get("organizer");
    const items = await listOrganizerCatalog(c.get("db"), organizer.id, false);

    return c.json({ organizer, items }, 200);
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizers/{slug}/catalog",
    tags,
    request: { params: organizerParams },
    responses: {
      200: jsonResponse(organizerCatalogSchema, "Published organizer catalog"),
      ...errors,
    },
  }),
  async (c) => {
    const db = c.get("db");
    const organizer = await findStorefrontOrganizer(
      db,
      c.req.valid("param").slug,
      true,
    );

    if (!organizer) return c.json({ error: "Storefront not found." }, 404);

    const items = await listOrganizerCatalog(db, organizer.id, true);

    return c.json({ organizer, items }, 200);
  },
);

routes.openapi(
  createRoute({
    method: "get",
    path: "/organizers/{slug}/catalog/{collection}/{listingSlug}",
    tags,
    request: {
      params: organizerParams.extend({
        collection: catalogCollectionSchema,
        listingSlug: slug,
      }),
    },
    responses: {
      200: jsonResponse(organizerCatalogDetailSchema, "Published listing"),
      ...errors,
    },
  }),
  async (c) => {
    const db = c.get("db");
    const { slug, collection, listingSlug } = c.req.valid("param");
    const organizer = await findStorefrontOrganizer(db, slug, true);

    if (!organizer) return c.json({ error: "Storefront not found." }, 404);

    const listing = await getPublicCatalogListing(
      db,
      organizer.id,
      collection,
      listingSlug,
    );

    if (!listing) return c.json({ error: "Listing not found." }, 404);

    return c.json(listing, 200);
  },
);

export default routes;
