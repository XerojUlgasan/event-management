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

const socialPlatform = z.enum(["facebook", "linkedin", "instagram", "youtube"]);

export type OrganizerSocialPlatform = z.infer<typeof socialPlatform>;

export const organizerSocialPlatforms = {
  facebook: "Facebook",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  youtube: "YouTube",
} as const satisfies Record<OrganizerSocialPlatform, string>;

const platformHosts = {
  facebook: ["facebook.com", "www.facebook.com", "m.facebook.com"],
  linkedin: ["linkedin.com", "www.linkedin.com"],
  instagram: ["instagram.com", "www.instagram.com"],
  youtube: ["youtube.com", "www.youtube.com", "m.youtube.com"],
} satisfies Record<OrganizerSocialPlatform, string[]>;

const socialLink = z
  .strictObject({
    platform: socialPlatform.optional(),
    label: short.refine(Boolean, "Enter a label."),
    url: url.refine(Boolean, "Enter a URL."),
  })
  .superRefine((link, ctx) => {
    if (!link.platform || !link.url || !url.safeParse(link.url).success) return;

    const { hostname, port } = new URL(link.url);

    if (port || !platformHosts[link.platform].includes(hostname)) {
      ctx.addIssue({
        code: "custom",
        path: ["url"],
        message: `Enter a ${organizerSocialPlatforms[link.platform]} profile URL.`,
      });
    }
  });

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
  socialLinks: z.array(socialLink).max(MAX_BUSINESS_LINKS).default([]),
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
    })
    .superRefine(({ socialLinks }, ctx) => {
      const used = new Set<OrganizerSocialPlatform>();

      socialLinks.forEach(({ platform }, index) => {
        if (!platform) return;

        if (used.has(platform)) {
          ctx.addIssue({
            code: "custom",
            path: ["socialLinks", index, "platform"],
            message: `Use ${organizerSocialPlatforms[platform]} only once.`,
          });
        }

        used.add(platform);
      });
    }),
  expectedVersion: z.string().max(1000),
});

export type OrganizerDetails = z.infer<typeof organizerDetailsSchema>;

export type OrganizerDetailsResponse = z.infer<
  typeof organizerDetailsResponseSchema
>;

export type OrganizerDetailsSave = z.infer<typeof organizerDetailsSaveSchema>;
