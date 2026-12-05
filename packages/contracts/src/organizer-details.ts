import { z } from "zod";
import {
  businessUrlSchema,
  MAX_BUSINESS_LINKS,
  MAX_BUSINESS_SHORT_TEXT,
  MAX_BUSINESS_TEXT,
  MAX_BUSINESS_URL,
} from "./business-information.js";
import { MAX_EMAIL_LENGTH } from "./limits/auth.js";

export const organizerDetailsLimits = {
  name: MAX_BUSINESS_SHORT_TEXT,
  text: MAX_BUSINESS_SHORT_TEXT,
  prose: MAX_BUSINESS_TEXT,
  url: MAX_BUSINESS_URL,
  email: MAX_EMAIL_LENGTH,
  socialLinks: MAX_BUSINESS_LINKS,
} as const;

const short = z
  .string()
  .trim()
  .max(MAX_BUSINESS_SHORT_TEXT)
  .refine((v) => !v.includes("\0"), "Invalid text")
  .default("");

const text = z
  .string()
  .trim()
  .max(MAX_BUSINESS_TEXT)
  .refine((v) => !v.includes("\0"), "Invalid text")
  .default("");

const url = businessUrlSchema.refine(
  (value) => !value || /^https?:\/\//i.test(value),
  "Enter a complete http or https URL.",
);

const contact = z
  .strictObject({
    type: z.enum(["email", "phone", "url"]),
    value: z
      .string()
      .trim()
      .min(1, "Enter a contact value.")
      .max(MAX_BUSINESS_URL),
  })
  .superRefine(({ type, value }, ctx) => {
    const valid =
      type === "email"
        ? value.length <= MAX_EMAIL_LENGTH && z.email().safeParse(value).success
        : type === "phone"
          ? /^\+?[\d\s().-]+$/.test(value) &&
            (value.match(/\d/g)?.length ?? 0) >= 7 &&
            (value.match(/\d/g)?.length ?? 0) <= 15
          : url.safeParse(value).success;

    if (!valid)
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message:
          type === "url"
            ? "Enter a valid direct messaging link."
            : `Enter a valid ${type}.`,
      });
  });

export const organizerDetailsSchema = z.strictObject({
  name: z.string().trim().default(""),
  introduction: text,
  serviceArea: text,
  outOfTownGuidance: text,
  primaryContact: contact.nullable().default(null),
  backupContact: contact.nullable().default(null),
  inquiryHours: text,
  replyTime: short,
  officeAddress: text,
  mapUrl: url,
  appointmentInstructions: text,
  socialLinks: z
    .array(
      z.strictObject({
        label: short.refine(Boolean, "Enter a label."),
        url: url.refine(Boolean, "Enter a URL."),
      }),
    )
    .max(MAX_BUSINESS_LINKS)
    .default([]),
});

export const organizerDetailsResponseSchema = z.strictObject({
  details: organizerDetailsSchema,
  version: z.string(),
});

export const publicOrganizerDetailsResponseSchema = z.strictObject({
  details: organizerDetailsSchema,
});

export const organizerDetailsSaveSchema = z.strictObject({
  details: organizerDetailsSchema
    .refine((v) => !!v.name, {
      path: ["name"],
      message: "Enter a business name.",
    })
    .refine((v) => v.name.length <= organizerDetailsLimits.name, {
      path: ["name"],
      message: `Use ${organizerDetailsLimits.name} characters or fewer for the business name.`,
    })
    .refine((v) => !v.name.includes("\0"), {
      path: ["name"],
      message: "Enter a valid business name.",
    })
    .refine((v) => !!v.introduction, {
      path: ["introduction"],
      message: "Enter a short introduction.",
    })
    .refine((v) => !!v.serviceArea, {
      path: ["serviceArea"],
      message: "Enter a service area.",
    })
    .refine((v) => v.primaryContact !== null, {
      path: ["primaryContact", "value"],
      message: "Enter a preferred contact.",
    }),
  expectedVersion: z.string().max(1000),
});

export type OrganizerDetails = z.infer<typeof organizerDetailsSchema>;

export type OrganizerDetailsResponse = z.infer<
  typeof organizerDetailsResponseSchema
>;

export type OrganizerDetailsSave = z.infer<typeof organizerDetailsSaveSchema>;
