import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import {
  SMALL_JSON_BODY_LIMIT_BYTES,
  SUPPORTING_DOCUMENT_UPLOAD_BODY_LIMIT_BYTES,
} from "../../constants/http.js";
import { deleteSupportingDocumentService } from "../../services/supporting-documents/delete-supporting-document.js";
import { listSupportingDocumentsService } from "../../services/supporting-documents/list-supporting-documents.js";
import { retrySupportingDocumentService } from "../../services/supporting-documents/retry-supporting-document.js";
import type { HonoEnv } from "../../types/hono.js";
import { jsonError } from "../../utils/service-result.js";
import { resourceParams, slugParams } from "../organizers/schemas.js";
import { deleteSupportingDocumentRoute } from "./delete-supporting-document.js";
import { listSupportingDocumentsRoute } from "./list-supporting-documents.js";
import { retrySupportingDocumentRoute } from "./retry-supporting-document.js";
import {
  searchDocuments,
  searchSupportingDocumentsRoute,
} from "./search-supporting-documents.js";
import {
  uploadDocument,
  uploadSupportingDocumentRoute,
} from "./upload-supporting-document.js";

const path = "/organizer-workspaces/{slug}/supporting-documents";

const tags = ["Organizer supporting documents"];

const forbidden = { description: "Organizer admin access required" };

export function registerOrganizerSupportingDocumentRoutes(
  routes: OpenAPIHono<HonoEnv>,
) {
  const workspacePath = "/organizer-workspaces/:slug/supporting-documents";

  routes.use(`${workspacePath}/*`, async (c, next) => {
    const selected = c.req.header("X-Organizer-Slug");

    if (selected !== undefined && selected !== c.get("organizer").slug)
      return jsonError(c, "Selected organizer does not match workspace", 403);

    await next();
  });
  routes.use(
    workspacePath,
    bodyLimit({
      maxSize: SUPPORTING_DOCUMENT_UPLOAD_BODY_LIMIT_BYTES,
      onError: (c) => c.json({ error: "Choose a PDF up to 25 MB." }, 413),
    }),
  );
  routes.use(
    `${workspacePath}/:id/retry`,
    bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
  );
  routes.use(
    `${workspacePath}/search`,
    bodyLimit({ maxSize: SMALL_JSON_BODY_LIMIT_BYTES }),
  );

  const list = createRoute({
    ...listSupportingDocumentsRoute,
    path,
    tags,
    request: { params: slugParams },
    responses: { ...listSupportingDocumentsRoute.responses, 403: forbidden },
  });
  const upload = createRoute({
    ...uploadSupportingDocumentRoute,
    path,
    tags,
    request: { ...uploadSupportingDocumentRoute.request, params: slugParams },
    responses: { ...uploadSupportingDocumentRoute.responses, 403: forbidden },
  });
  const retry = createRoute({
    ...retrySupportingDocumentRoute,
    path: `${path}/{id}/retry`,
    tags,
    request: { params: resourceParams },
    responses: { ...retrySupportingDocumentRoute.responses, 403: forbidden },
  });
  const remove = createRoute({
    ...deleteSupportingDocumentRoute,
    path: `${path}/{id}`,
    tags,
    request: { params: resourceParams },
    responses: {
      ...deleteSupportingDocumentRoute.responses,
      403: forbidden,
      404: { description: "Document not found" },
    },
  });
  const search = createRoute({
    ...searchSupportingDocumentsRoute,
    path: `${path}/search`,
    tags,
    request: { ...searchSupportingDocumentsRoute.request, params: slugParams },
    responses: { ...searchSupportingDocumentsRoute.responses, 403: forbidden },
  });

  routes.openapi(list, async (c) =>
    c.json(
      {
        documents: await listSupportingDocumentsService(
          c.get("db"),
          c.get("organizer").id,
        ),
      },
      200,
    ),
  );
  routes.openapi(upload, (c) => uploadDocument(c, c.get("organizer").id));
  routes.openapi(retry, async (c) => {
    const result = await retrySupportingDocumentService(
      c.get("db"),
      c.req.valid("param").id,
      c.get("organizer").id,
    );

    if ("status" in result) return jsonError(c, result.message, result.status);

    return c.json(result, 202);
  });
  routes.openapi(remove, async (c) => {
    const result = await deleteSupportingDocumentService(
      c.get("db"),
      c.req.valid("param").id,
      c.get("organizer").id,
    );

    if (result) return jsonError(c, result.message, result.status);

    return c.body(null, 204);
  });
  routes.openapi(search, (c) =>
    searchDocuments(c, c.req.valid("json").query, c.get("organizer").id),
  );
}
