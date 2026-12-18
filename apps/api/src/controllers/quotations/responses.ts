import { z } from "@hono/zod-openapi";
import {
  quotationHistorySchema,
  quotationPreparationSchema,
  quotationSchema,
} from "@event-management/contracts/quotations";
import { json } from "../booking-requests/http.js";

export const quoteResult = {
  content: json(z.object({ quotation: quotationSchema })),
  description: "Quotation",
};

export const listResult = {
  content: json(quotationHistorySchema),
  description: "Quotation history",
};

export const preparationResult = {
  content: json(z.object({ preparation: quotationPreparationSchema })),
  description: "Daily quotation preparation",
};
