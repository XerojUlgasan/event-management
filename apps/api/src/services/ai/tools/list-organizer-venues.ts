import { tool } from "ai";
import { z } from "zod";
import { finishToolCallData } from "../../../data/ai/finish-tool-call.js";
import { startToolCallData } from "../../../data/ai/start-tool-call.js";
import { activeVenues } from "../../../data/venues/venue-queries.js";
import type { OrganizerCatalogScope } from "../organizer-catalog-scope.js";
import type { AssistantToolContext } from "./assistant-tool-context.js";

export function createListOrganizerVenuesTool(
  context: AssistantToolContext & {
    consumeResultCharacters?: (count: number) => boolean;
  },
  organizer: OrganizerCatalogScope,
) {
  const { db, turnId, customerMessageId } = context;

  async function record<T>(operation: Promise<T>) {
    try {
      return await operation;
    } catch {
      context.onPersistenceFailure();
      throw new Error("Venue lookup tracking is unavailable");
    }
  }

  return tool({
    description:
      "Find listed venues from this organizer. Use a name or location in query for a narrower match. A result does not establish availability or a reservation.",
    inputSchema: z.strictObject({
      query: z.string().trim().min(1).max(100).optional(),
    }),
    execute: async (input, { toolCallId, abortSignal }) => {
      if (context.canRecord && !context.canRecord()) {
        context.onPersistenceFailure();
        throw new Error("Venue lookup tracking limit");
      }

      const call = await record(
        startToolCallData(db, {
          turnId,
          toolCallId,
          customerMessageId,
          toolName: "listOrganizerVenues",
          input,
        }),
      );

      let venues;

      try {
        if (context.canExecute && !context.canExecute())
          throw new Error("Call limit");

        await context.assertActive();
        abortSignal?.throwIfAborted();

        const query = input.query;

        const rows = await activeVenues(db, organizer.id)
          .select([
            "id",
            "name",
            "slug",
            "location",
            "max_guests",
            "included_minutes",
          ])
          .where("published_at", "is not", null)
          .where((eb) =>
            eb.exists(
              eb
                .selectFrom("organizers")
                .select("id")
                .where("id", "=", organizer.id)
                .where("published_at", "is not", null),
            ),
          )
          .$if(query !== undefined, (qb) =>
            qb.where((eb) =>
              eb.or([
                eb("name", "ilike", `%${query}%`),
                eb("location", "ilike", `%${query}%`),
              ]),
            ),
          )
          .orderBy("name")
          .orderBy("id")
          .limit(6)
          .execute();

        await context.assertActive();
        abortSignal?.throwIfAborted();
        venues = rows.map(
          ({ id, name, slug, location, max_guests, included_minutes }) => ({
            id,
            name,
            location,
            maxGuests: max_guests,
            includedMinutes: included_minutes,
            url: `/o/${encodeURIComponent(organizer.slug)}/venues/${encodeURIComponent(slug)}`,
          }),
        );

        if (
          context.consumeResultCharacters &&
          !context.consumeResultCharacters(JSON.stringify(venues).length)
        )
          throw new Error("Venue lookup result budget");
      } catch {
        await record(
          finishToolCallData(db, {
            id: call.id,
            status: "failed",
            errorCode: "venue_lookup_unavailable",
          }),
        );
        throw new Error("Could not verify this organizer's venues");
      }

      await record(
        finishToolCallData(db, {
          id: call.id,
          status: "succeeded",
          output: { venues },
        }),
      );

      return { venues };
    },
  });
}
