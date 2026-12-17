import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { getAllowedWebOrigins } from "../constants/http.js";

const allowedOrigins = getAllowedWebOrigins();

export const webCors = cors({
  origin: allowedOrigins,
  credentials: true,
  allowHeaders: [
    "Authorization",
    "Content-Type",
    "X-Organizer-Slug",
    "X-Organizer-Id",
  ],
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
});

export const checkWriteOrigin = createMiddleware(async (c, next) => {
  const origin = c.req.header("origin");

  if (
    ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method) &&
    origin &&
    !allowedOrigins.includes(origin)
  ) {
    return c.json({ error: "Origin is not allowed" }, 403);
  }

  await next();
});
