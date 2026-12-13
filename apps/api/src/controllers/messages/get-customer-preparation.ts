import { customerEventPreparationSchema } from "@event-management/contracts/event-preparation";
import { createRoute } from "@hono/zod-openapi";
import type { AppRouteHandler } from "../../types/hono.js";
import { getCustomerPreparation } from "../../services/messages/get-customer-preparation.js";
import { jsonError } from "../../utils/service-result.js";
import { errors, idParams, json } from "./http.js";

export const getCustomerPreparationRoute = createRoute({
  method: "get",
  path: "/messages/conversations/{id}/preparation",
  tags: ["Messages"],
  request: { params: idParams },
  responses: {
    200: {
      content: json(customerEventPreparationSchema.nullable()),
      description: "Customer-visible event preparation",
    },
    ...errors,
  },
});

export const getCustomerPreparationRouteHandler: AppRouteHandler<
  typeof getCustomerPreparationRoute
> = async (c) => {
  c.header("Cache-Control", "private, no-store");
  const result = await getCustomerPreparation(
    c.get("db"),
    c.get("session").user.id,
    c.req.valid("param").id,
  );

  return result.found
    ? c.json(result.preparation, 200)
    : jsonError(c, "Conversation not found", 404);
};
