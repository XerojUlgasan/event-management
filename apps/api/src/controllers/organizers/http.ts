import type { z } from "@hono/zod-openapi";
import { openapiJson } from "../../utils/openapi.js";

export const response = <T extends z.ZodType>(
  schema: T,
  description: string,
) => ({
  content: openapiJson(schema),
  description,
});
