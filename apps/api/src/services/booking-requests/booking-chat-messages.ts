import type { BookingDraftFields } from "@event-management/contracts/booking-draft";
import { suggestedReplySchema } from "@event-management/contracts/messages";
import { z } from "zod";
import type { resolveBookingDraft } from "./resolve-booking-draft.js";
import {
  fallbackReplyLanguage,
  withOrganizerName,
} from "../messages/suggested-reply-copy.js";

const plainText = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[^\r\n\p{N}\p{Sc}]+$/u);

const copyText = plainText.regex(/^[^?¿؟？]+$/u);

const template = (placeholder: string) =>
  copyText.refine((value) => {
    const parts = value.split(placeholder);

    return parts.length === 2 && !/\[\[|\]\]/u.test(parts.join(""));
  });

export const bookingReviewCopySchema = z.object({
  introduction: copyText,
  event: copyText,
  duration: copyText,
  oneDay: copyText,
  multipleDays: copyText,
  dates: copyText,
  timeZone: copyText,
  contact: copyText,
  phone: copyText,
  guestCount: copyText,
  location: copyText,
  package: copyText,
  packageCapacity: template("[[capacity]]"),
  noPackage: copyText,
  budget: copyText,
  specialRequests: copyText,
  services: copyText,
  oneHour: template("[[hours]]"),
  multipleHours: template("[[hours]]"),
  included: copyText,
  capacityWarning: template("[[capacity]]"),
  signIn: copyText,
  confirmation: plainText.regex(/^¿?[^?¿؟？]+[?؟？]$/u),
  corrections: copyText,
});

export type BookingReviewCopy = z.infer<typeof bookingReviewCopySchema>;

const englishBookingReviewCopy: BookingReviewCopy = {
  introduction: "Please review your booking request.",
  event: "Event",
  duration: "Duration",
  oneDay: "One day",
  multipleDays: "Multiple days",
  dates: "Requested dates",
  timeZone: "Event time zone",
  contact: "Contact name",
  phone: "Phone",
  guestCount: "Guest count",
  location: "Preferred location",
  package: "Package",
  packageCapacity: "up to [[capacity]] guests",
  noPackage: "No package selected",
  budget: "Budget",
  specialRequests: "Special requests",
  services: "Requested services",
  oneHour: "[[hours]] hour",
  multipleHours: "[[hours]] hours",
  included: "Included in package",
  capacityWarning:
    "Your guest count exceeds this package’s listed capacity of [[capacity]]. SALIKHA will review the fit.",
  signIn: "Sign in to continue and review the request again before submitting.",
  confirmation: "Should I send this request to SALIKHA for review?",
  corrections: "If anything needs changing, tell me what to update.",
};

export const bookingChatStyleSchema = z.enum(["en", "taglish", "fil", "other"]);

export const bookingReviewPresets = {
  en: englishBookingReviewCopy,
  taglish: {
    ...englishBookingReviewCopy,
    introduction: "Ito yung details ng booking request mo.",
    dates: "Event dates",
    phone: "Phone number",
    guestCount: "Guests",
    location: "Preferred venue",
    packageCapacity: "hanggang [[capacity]] guests",
    noPackage: "Walang napiling package",
    included: "Kasama sa package",
    capacityWarning:
      "Mas marami ang guests mo kaysa sa capacity na [[capacity]]. Iche-check ng SALIKHA team kung fit yung package.",
    signIn: "Mag-sign in muna para ma-check mo ulit ang details bago i-send.",
    confirmation: "I-send ko na sa SALIKHA team para ma-review?",
    corrections: "Sabihin mo lang kung may papalitan.",
  },
  fil: {
    introduction:
      "Heto ang mga detalye ng request mo. Tingnan mo kung tama lahat.",
    event: "Okasyon",
    duration: "Tagal",
    oneDay: "Isang araw",
    multipleDays: "Ilang araw",
    dates: "Mga petsang gusto mo",
    timeZone: "Time zone ng event",
    contact: "Pangalan ng contact",
    phone: "Numero ng telepono",
    guestCount: "Dami ng bisita",
    location: "Lugar na gusto mo",
    package: "Package",
    packageCapacity: "hanggang [[capacity]] bisita",
    noPackage: "Walang napiling package",
    budget: "Badyet",
    specialRequests: "Iba pang gusto mo",
    services: "Mga serbisyong gusto mo",
    oneHour: "[[hours]] oras",
    multipleHours: "[[hours]] oras",
    included: "Kasama sa package",
    capacityWarning:
      "Lampas sa [[capacity]] ang dami ng bisita mo. Titingnan ng SALIKHA team kung kasya sa package.",
    signIn:
      "Mag-sign in muna para matingnan mo ulit ang mga detalye bago ipadala.",
    confirmation: "Ipadala ko na ba ito sa SALIKHA para matingnan nila?",
    corrections: "Sabihin mo lang kung may papalitan.",
  },
} satisfies Record<
  Exclude<z.infer<typeof bookingChatStyleSchema>, "other">,
  BookingReviewCopy
>;

export const bookingReceiptModelCopySchema = z.object({
  style: bookingChatStyleSchema.optional(),
  receipt: z.string().nullable().optional(),
  changesGuidance: z.string().nullable().optional(),
  nextReply: suggestedReplySchema.optional().catch(undefined),
});

export type BookingReceiptCopy = z.infer<typeof bookingReceiptModelCopySchema>;

export const bookingReceiptTemplateSchema = template("[[reference]]");

export const englishBookingReceiptTemplate =
  "Booking request [[reference]] submitted for SALIKHA review. Your requested dates are preferences.";

export const englishBookingChangesGuidance =
  "For package or add-on changes, message SALIKHA staff here in this chat.";

const receiptPresets = {
  en: `${englishBookingReceiptTemplate} ${englishBookingChangesGuidance}`,
  taglish:
    "Na-send na sa SALIKHA team ang booking request [[reference]] para ma-review. Preferred dates pa lang yung nilagay mo. Para sa changes sa package o add-ons, i-message ang SALIKHA staff dito sa chat na ito.",
  fil: "Naipadala na sa SALIKHA ang request [[reference]] para matingnan ng team. Mga gusto mong petsa pa lang ang nakalagay. Para sa pagbabago sa package o add-ons, mag-message sa SALIKHA staff dito sa chat na ito.",
};

function quoteBookingChatText(value: string | number) {
  return String(value)
    .replace(/[!#&()*+\-.<>[\]_`|~\\]/gu, "\\$&")
    .replace(/\r?\n/gu, "  \n  ");
}

const organizerReceiptCopy = {
  en: {
    submitted: (reference: string, name: string) =>
      `Inquiry ${reference} sent to ${name} for review.`,
    open: "Open inquiry",
    guidance:
      "Message the organizer in the inquiry conversation about changes.",
  },
  taglish: {
    submitted: (reference: string, name: string) =>
      `Na-send na sa ${name} ang inquiry ${reference} para ma-review.`,
    open: "Buksan ang inquiry",
    guidance: "I-message ang organizer sa inquiry chat kung may babaguhin.",
  },
  fil: {
    submitted: (reference: string, name: string) =>
      `Naipadala na sa ${name} ang kahilingan ${reference} para matingnan.`,
    open: "Buksan ang kahilingan",
    guidance:
      "Magpadala ng mensahe sa usapan ng kahilingan kung may babaguhin.",
  },
  es: {
    submitted: (reference: string, name: string) =>
      `La solicitud ${reference} se ha enviado a ${name} para su revisión.`,
    open: "Abrir solicitud",
    guidance:
      "Para hacer cambios, escribe al organizador en la conversación de la solicitud.",
  },
};

export function bookingRequestReceipt(
  reference: string,
  copy?: BookingReceiptCopy,
  recipient?: { organizerName: string; conversationId?: string },
) {
  const style = copy?.style ?? "other";

  if (recipient?.conversationId) {
    const language =
      style === "other"
        ? fallbackReplyLanguage([copy?.receipt ?? "", copy?.nextReply ?? ""])
        : style;
    const { submitted, open, guidance } = organizerReceiptCopy[language];
    const href = `/app/messages?conversation=${encodeURIComponent(recipient.conversationId)}`;

    const summary = quoteBookingChatText(
      submitted("[[reference]]", recipient.organizerName),
    ).replace(quoteBookingChatText("[[reference]]"), () => reference);

    return `${summary}\n\n[${open}](${href})\n\n${quoteBookingChatText(guidance)}`;
  }

  const changesGuidance = copy?.changesGuidance
    ? copyText.safeParse(copy.changesGuidance).data
    : undefined;
  const receipt =
    style === "other"
      ? `${bookingReceiptTemplateSchema.parse(copy?.receipt)} ${changesGuidance ?? englishBookingChangesGuidance}`
      : receiptPresets[style];

  return quoteBookingChatText(
    withOrganizerName(receipt, recipient?.organizerName),
  ).replace(quoteBookingChatText("[[reference]]"), () => reference);
}

type ReviewedDetails = Pick<
  Awaited<ReturnType<typeof resolveBookingDraft>>,
  "selectedPackage" | "requestedServices" | "exceedsGuestCapacity"
> &
  Partial<
    Pick<
      Awaited<ReturnType<typeof resolveBookingDraft>>,
      "selectedVenue" | "organizer"
    >
  >;

export function bookingReviewBody(
  fields: BookingDraftFields,
  resolved: ReviewedDetails,
  guest: boolean,
  copy: BookingReviewCopy,
  organizerName = resolved.organizer?.name,
) {
  const {
    selectedPackage,
    selectedVenue,
    requestedServices,
    exceedsGuestCapacity,
    organizer,
  } = resolved;
  const quote = quoteBookingChatText;

  const withOrganizer = (value: string) =>
    withOrganizerName(value, organizerName);

  const language =
    copy === bookingReviewPresets.taglish
      ? "taglish"
      : copy === bookingReviewPresets.fil
        ? "fil"
        : fallbackReplyLanguage([copy.confirmation, copy.corrections]);
  const labels = {
    en: {
      flexible: "Flexible",
      outside: "Outside venue",
      needed: "Help finding a venue",
    },
    taglish: {
      flexible: "Flexible",
      outside: "Venue na hindi nasa catalog",
      needed: "Kailangan ng tulong sa paghahanap ng venue",
    },
    fil: {
      flexible: "Maaaring baguhin",
      outside: "Lugar na wala sa katalogo",
      needed: "Humihingi ng tulong sa paghahanap ng lugar",
    },
    es: {
      flexible: "Fechas flexibles",
      outside: "Lugar fuera del catálogo",
      needed: "Ayuda para encontrar un lugar",
    },
  }[language];
  const dates = [
    ...(fields.requestedDates ?? []),
    ...(fields.dateFlexible ? [labels.flexible] : []),
    ...(fields.datePreference ? [fields.datePreference] : []),
  ];
  const venues = [
    ...(selectedVenue ? [selectedVenue.name, selectedVenue.location] : []),
    ...(fields.venueMode === "outside" ? [labels.outside] : []),
    ...(fields.venueMode === "need_venue" ? [labels.needed] : []),
    fields.preferredVenueLocation,
  ].filter(Boolean);

  const line = (label: string, value: string | number) =>
    `- **${quote(label)}** · ${quote(value)}`;

  const lines = [
    quote(withOrganizer(copy.introduction)),
    ...(organizer ? [`**${quote(organizer.name)}**`] : []),
    "",
    line(copy.event, fields.eventType!),
    ...(fields.requestedDates?.length
      ? [
          line(
            copy.duration,
            fields.requestedDates.length === 1
              ? copy.oneDay
              : copy.multipleDays,
          ),
        ]
      : []),
    ...(dates.length ? [line(copy.dates, dates.join(", "))] : []),
    line(copy.timeZone, fields.timeZone!),
    line(copy.contact, fields.contactName!),
    line(copy.phone, fields.phoneNumber!),
    ...(fields.guestCount ? [line(copy.guestCount, fields.guestCount)] : []),
    ...(venues.length ? [line(copy.location, venues.join(" · "))] : []),
    line(
      copy.package,
      selectedPackage
        ? `${selectedPackage.name} · ₱${selectedPackage.price.toLocaleString("en-PH")} · ${copy.packageCapacity.replace("[[capacity]]", String(selectedPackage.maxGuests))}`
        : copy.noPackage,
    ),
    ...(fields.budget ? [line(copy.budget, fields.budget)] : []),
    ...(fields.specialRequests
      ? [line(copy.specialRequests, fields.specialRequests)]
      : []),
    ...(requestedServices.length
      ? [
          "",
          `**${quote(copy.services)}**`,
          ...requestedServices.map(({ name, hours, included, notes }) => {
            const duration = hours === 1 ? copy.oneHour : copy.multipleHours;
            const details = [name];

            if (hours !== null)
              details.push(duration.replace("[[hours]]", String(hours)));

            if (included) details.push(copy.included);

            if (notes) details.push(notes);

            return `- ${details.map(quote).join(" · ")}`;
          }),
        ]
      : []),
    ...(exceedsGuestCapacity && selectedPackage
      ? [
          "",
          quote(
            withOrganizer(copy.capacityWarning).replace(
              "[[capacity]]",
              String(selectedPackage.maxGuests),
            ),
          ),
        ]
      : []),
    "",
    ...(guest
      ? [quote(withOrganizer(copy.signIn))]
      : [
          quote(withOrganizer(copy.corrections)),
          quote(withOrganizer(copy.confirmation)),
        ]),
  ];

  return lines.join("\n");
}
