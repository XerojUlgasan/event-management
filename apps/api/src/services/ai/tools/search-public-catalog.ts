import { tool } from "ai";
import type { AssistantToolContext } from "./assistant-tool-context.js";
import { startToolCallData } from "../../../data/ai/start-tool-call.js";
import { finishToolCallData } from "../../../data/ai/finish-tool-call.js";
import {
  CatalogSearchPhotoUnavailable,
  PUBLIC_CATALOG_SEARCH_PAGE_SIZE,
  searchPublicCatalogInputSchema,
  searchPublicCatalogService,
  type CatalogSearchPhotoReader,
} from "../search-public-catalog.js";

export function createSearchPublicCatalogTool({
  db,
  customerMessageId,
  organizerCatalog,
  turnId,
  assertActive,
  onPersistenceFailure,
  canRecord = () => true,
  canExecute = () => true,
  readPhoto,
}: AssistantToolContext & { readPhoto?: CatalogSearchPhotoReader }) {
  async function persist<T>(operation: Promise<T>): Promise<T> {
    try {
      return await operation;
    } catch {
      onPersistenceFailure();
      throw new Error("Catalog search tracking is unavailable");
    }
  }

  return tool({
    description:
      "Search customer-visible catalog packages or services. Choose catalogType. " +
      "Use package pax for the customer's total guest count. Package results report includedGuests. Use minPricePesos/maxPricePesos for package prices only when the customer explicitly says the budget is for the package. An event budget or 'my budget is PHP 80,000' is not necessarily a package budget: omit both price filters and ask which scope applies. " +
      "For service price filters choose pricingType: fixed (one base price), " +
      "base_excess (base price plus per-pax and per-hour charges beyond the included pax and minutes, up to the maximum pax and minutes) " +
      "or rate (a price per pax or per hour, shown as the result's price unit; price filters compare the rate itself). " +
      "Pax matches packages that include enough guests or offer a per-guest add-on. For services it matches the service maximum pax, treating an unset maximum as unlimited. " +
      "For explicit visual matching, set photoAttachmentId to one eligible reference from the saved chat image observations. " +
      "Optional query focuses that photo search, or ranks text search when no photo is selected. Omit both fields for exact filters without embeddings. " +
      `Returns up to ${PUBLIC_CATALOG_SEARCH_PAGE_SIZE} unique listings of the selected type per page. Pass nextCursor as cursor with the same catalogType, photoAttachmentId, query, and filters to continue. ` +
      "Use only catalog keywords in query, without customer contact information. " +
      "Results are catalog terms, not quotations, availability checks or booking confirmation.",
    inputSchema: searchPublicCatalogInputSchema,
    execute: async (input, { toolCallId, abortSignal }) => {
      if (!canRecord()) {
        onPersistenceFailure();
        throw new Error("The catalog search call budget was exceeded");
      }

      const call = await persist(
        startToolCallData(db, {
          turnId,
          toolCallId,
          toolName: "searchPublicCatalog",
          customerMessageId,
          input,
        }),
      );
      let errorCode = "search_unavailable";

      try {
        if (!canExecute()) {
          errorCode = "call_limit";
          throw new Error("Search call limit reached");
        }

        errorCode = "turn_inactive";
        await assertActive();
        abortSignal?.throwIfAborted();
        errorCode = "search_unavailable";

        const output = await searchPublicCatalogService({
          db,
          organizerCatalog,
          input,
          readPhoto:
            readPhoto &&
            (async (id, signal) => {
              const photo = await readPhoto(id, signal);

              if (photo) {
                errorCode = "turn_inactive";
                await assertActive();
                signal?.throwIfAborted();
                errorCode = "search_unavailable";
              }

              return photo;
            }),
          abortSignal,
        });

        errorCode = "turn_inactive";
        await assertActive();
        abortSignal?.throwIfAborted();
        await persist(
          finishToolCallData(db, { id: call.id, status: "succeeded", output }),
        );

        return output;
      } catch (error) {
        if (error instanceof CatalogSearchPhotoUnavailable)
          errorCode = "photo_unavailable";

        if (abortSignal?.aborted) errorCode = "cancelled";

        await persist(
          finishToolCallData(db, {
            id: call.id,
            status: "failed",
            errorCode,
          }),
        );
        // SDK tool errors enter model context. Never forward provider or DB errors.
        throw new Error(
          errorCode === "photo_unavailable"
            ? "That reference photo is unavailable for visual search. You can use catalog text search from relevant saved observations if available. Explain which search you could run."
            : "Catalog search is unavailable for this call. Do not treat this as no matching items or invent catalog facts.",
        );
      }
    },
    toModelOutput: ({ output }) => ({
      type: "json",
      value: {
        ...output,
        results: output.results.map(({ capacity, ...result }) => ({
          ...result,
          ...(result.type === "package"
            ? { includedGuests: capacity }
            : { maximumGuestCapacity: capacity }),
        })),
      },
    }),
  });
}
