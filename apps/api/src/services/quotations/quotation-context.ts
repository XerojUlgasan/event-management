import { pesosToCentavos } from "@event-management/contracts/money";
import { quotationItemSchema } from "@event-management/contracts/quotations";
import { z } from "@hono/zod-openapi";
import { serviceError } from "../../utils/service-result.js";

export const failure = (message: string, status: 400 | 404 | 409) =>
  serviceError(message, status);

export const basePrice = (price: number) => pesosToCentavos(price);

export const quotationItems = (items: unknown) =>
  z.array(quotationItemSchema).parse(items);

export {
  quotationDto as dto,
  quotationDto as customerDto,
} from "./review-quotation.js";
