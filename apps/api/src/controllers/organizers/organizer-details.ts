import { createRoute } from "@hono/zod-openapi";
import {
  organizerDetailsResponseSchema,
  organizerDetailsSaveSchema,
  publicOrganizerDetailsResponseSchema,
} from "@event-management/contracts/organizer-details";
import type { AppRouteHandler } from "../../types/hono.js";
import {
  readOrganizerDetails,
  saveOrganizerDetails,
} from "../../services/organizers/organizer-details.js";
import { jsonError } from "../../utils/service-result.js";
import { body, errors } from "../booking-requests/http.js";
import { slugParams } from "./schemas.js";
import { response } from "./http.js";

export const getDetailsRoute = createRoute({
  method: "get",
  path: "/organizer-workspaces/{slug}/details",
  tags: ["Organizers"],
  request: { params: slugParams },
  responses: {
    200: response(organizerDetailsResponseSchema, "Organizer details"),
    ...errors,
  },
});

export const getDetailsHandler: AppRouteHandler<
  typeof getDetailsRoute
> = async (c) => {
  const result = await readOrganizerDetails(
    c.get("db"),
    c.get("organizer").slug,
  );

  return result
    ? c.json(result, 200)
    : jsonError(c, "Organizer not found", 404);
};

export const saveDetailsRoute = createRoute({
  method: "put",
  path: "/organizer-workspaces/{slug}/details",
  tags: ["Organizers"],
  request: { params: slugParams, body: body(organizerDetailsSaveSchema) },
  responses: {
    200: response(organizerDetailsResponseSchema, "Saved organizer details"),
    ...errors,
  },
});

export const saveDetailsHandler: AppRouteHandler<
  typeof saveDetailsRoute
> = async (c) => {
  const result = await saveOrganizerDetails(
    c.get("db"),
    c.get("organizer").id,
    c.req.valid("json"),
  );

  return result
    ? c.json(result, 200)
    : jsonError(c, "Organizer details changed. Refresh and try again", 409);
};

export const getPublicDetailsRoute = createRoute({
  method: "get",
  path: "/public/organizers/{slug}/details",
  tags: ["Organizers"],
  request: { params: slugParams },
  responses: {
    200: response(
      publicOrganizerDetailsResponseSchema,
      "Public organizer details",
    ),
    ...errors,
  },
});

export const getPublicDetailsHandler: AppRouteHandler<
  typeof getPublicDetailsRoute
> = async (c) => {
  const result = await readOrganizerDetails(
    c.get("db"),
    c.req.valid("param").slug,
    true,
  );

  return result
    ? c.json({ details: result.details }, 200)
    : jsonError(c, "Organizer not found", 404);
};
