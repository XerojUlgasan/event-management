import { z } from "@hono/zod-openapi";

export {
  quotationItemInputSchema as itemSchema,
  quotationInputItemsSchema,
  saveQuotationDraftSchema as saveDraftBody,
  sendQuotationSchema as sendBody,
  quotationDraftSchema as privateDraftSchema,
  quotationPreparationSchema as preparationSchema,
  quotationSchema,
  quotationItemSchema as quotationReviewItemSchema,
} from "@event-management/contracts/quotations";

export const idParams = z.object({ id: z.string().uuid() });

export const dayQuery = z.object({
  eventDayId: z.string().uuid().toLowerCase(),
});
