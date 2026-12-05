# Shared limits

Find the canonical value in the [contract exports](../../../../packages/contracts/package.json) and [domain limit modules](../../../../packages/contracts/src/limits/). Inspect the full shared schema for document, collection, or field interactions. The route schema owns enforcement. Browser hints and validation messages should use the same exports.

For persisted catalog-canvas limits, trace [catalog-canvas.ts](../../../../packages/contracts/src/catalog-canvas.ts) through the editor, API, stored-document readers, and seed writers. Verify the affected draft, upload, and complete-document boundaries, including legacy sections.

## API request-body caps

Read [HTTP constants](../../../../apps/api/src/constants/http.ts), the [Node app](../../../../apps/api/src/app.ts), and the [Edge dispatcher](../../../../apps/api/src/edge/server.ts). The API owns transport caps. Check actual route and content type selection, including JSON encoding and multipart overhead. Test total request size independently of per-field or per-file limits.

## Updating a value

1. Change the canonical constant or schema. Add an explicit package export only when callers need a new subpath.
2. Update API schema consumers and mirrored browser controls and error messages. Reuse the exported value wherever the same limit applies.
3. Test the accepted boundary and the first rejected input. For an upload or text body, check encoded size, multi-file totals, and both serving runtimes where affected. See [catalog media](../../api/references/external-image-urls.md) for storage checks.
4. Follow [API and type synchronization](api-type-sync.md) for changed payloads. Report which route and browser behavior you verified.
