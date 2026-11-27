import type { APIRoute } from "astro";
import {
  organizerSchema,
  organizerSlugHeader,
} from "@event-management/contracts/organizers";
import { getServerApiUrl } from "../../../lib/server/http/api-url";

// Media elements and document links cannot add the organizer request header.
const resources =
  /^(?:catalog-media|showcase-media|message-images)\/[0-9a-f-]{36}$/i;

const requestHeaders = [
  "cookie",
  "range",
  "if-range",
  "if-none-match",
  "if-modified-since",
];

const responseHeaders = [
  "accept-ranges",
  "cache-control",
  "content-disposition",
  "content-range",
  "content-type",
  "etag",
  "last-modified",
  "location",
  "x-content-type-options",
];

export const GET: APIRoute = async ({ params, request }) => {
  const slug = organizerSchema.shape.slug.safeParse(params.organizer);
  const path = params.path;

  if (!slug.success || !path || !resources.test(path))
    return new Response(null, { status: 404 });

  const headers = new Headers({ [organizerSlugHeader]: slug.data });

  for (const name of requestHeaders) {
    const value = request.headers.get(name);

    if (value) headers.set(name, value);
  }

  try {
    const result = await fetch(`${getServerApiUrl()}/${path}`, {
      headers,
      redirect: "manual",
      signal: request.signal,
    });
    const outgoing = new Headers();

    for (const name of responseHeaders) {
      const value = result.headers.get(name);

      if (value) outgoing.set(name, value);
    }

    return new Response(result.body, {
      status: result.status,
      headers: outgoing,
    });
  } catch {
    return new Response(null, { status: 502 });
  }
};
