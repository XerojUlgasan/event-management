import { z } from "zod";
import {
  bookingDraftFieldsSchema,
  phoneNumberSchema,
  requestedDaysSchema,
} from "./booking-draft.js";

const fields = bookingDraftFieldsSchema.shape;

const id = z.string().uuid().toLowerCase();

export const organizerInquirySchema = z.strictObject({
  submissionKey: id,
  conversationId: id.optional(),
  expectedCustomerId: id.optional(),
  eventType: fields.eventType.unwrap(),
  contactName: fields.contactName.unwrap(),
  phoneNumber: phoneNumberSchema,
  timeZone: fields.timeZone.unwrap(),
  requestedDays: requestedDaysSchema,
  notes: fields.specialRequests,
  budget: fields.budget,
});

export const inquiryDetailsSchema = z.strictObject({
  contact: z.strictObject({
    name: fields.contactName.unwrap(),
    phoneNumber: phoneNumberSchema,
  }),
  notes: fields.specialRequests.unwrap().nullable(),
  budget: fields.budget.unwrap().nullable(),
});

export type OrganizerInquiryInput = z.infer<typeof organizerInquirySchema>;

export type InquiryDetails = z.infer<typeof inquiryDetailsSchema>;
