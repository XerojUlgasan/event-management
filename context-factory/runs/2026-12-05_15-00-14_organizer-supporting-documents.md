# Organizer Supporting Documents

Started: 2026-12-05T14:32:20+08:00
Updated: 2026-12-05T15:00:14+08:00
Status: complete locally
Scope: Organizer document library, indexing ownership, and retrieval tester
Checkout: `main`, with chief commit `6885b37b` integrated. Existing platform edits remain separate.
Continues: [Supporting Documents API structure](2026-11-22_22-47-07_supporting-documents-api-structure.md)

## Result

- The organizer workspace opens [Supporting Documents](../../apps/web/src/components/salikha/SupportingDocumentsPage.tsx) at `/app/organizers/:id/supporting-documents`. It shares the document screen and flask dialog with the legacy admin workspace. Organizer controls filter the library by filename and status.
- [Workspace document routes](../../apps/api/src/controllers/supporting-documents/organizer-routes.ts) resolve membership and organizer ID. Upload and indexing jobs carry that ID. Retry and delete validate document ownership. The tester filters by organizer before ranking passages.
- AMAC's chat tool continues to use its existing lookup. This work needed no schema migration.

## Verification

- In the chief's isolated stack, two organizers uploaded and indexed distinct PDFs through the worker and live embeddings. The tester returned their own passages. Authorization, job ownership, retry after provider failure, and deletion from storage and search were verified.
- After integration, the API and web served the main checkout against the same isolated local database and worker. Chromium at 390 px verified both workspaces, upload through Ready, reload, filters, search isolation, passage details, keyboard actions, and confirmed deletion.
- The integrated document and queue suites passed 27 tests. The web navigation and client suites passed 16 tests. API and web type checks, scoped lint, and design and web structure checks passed. The assigned worktree's Edge build passed.

## Resume here

Follow the live organizer sidebar to **Supporting Documents** and select **Test search**. For the current contract, read the [product section](../business/product.md#supporting-documents) and the [document integration tests](../../apps/api/tests/supporting-documents.test.ts). Hosted rollout and changes to the AMAC tool are separate work.
