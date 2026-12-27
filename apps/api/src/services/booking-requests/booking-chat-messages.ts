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
  servicePax: template("[[pax]]").default("[[pax]] pax"),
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
  packageCapacity: "[[capacity]] guests included",
  noPackage: "No package selected",
  budget: "Budget",
  specialRequests: "Special requests",
  services: "Requested services",
  oneHour: "[[hours]] hour",
  multipleHours: "[[hours]] hours",
  servicePax: "[[pax]] pax",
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
    packageCapacity: "kasama ang [[capacity]] guests",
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
    packageCapacity: "apil ang [[capacity]] bisita",
    noPackage: "Walang napiling package",
    budget: "Badyet",
    specialRequests: "Iba pang gusto mo",
    services: "Mga serbisyong gusto mo",
    oneHour: "[[hours]] oras",
    multipleHours: "[[hours]] oras",
    servicePax: "[[pax]] katao",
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

export const bookingReceiptTemplateSchema = copyText.refine(
  (text) => !/\[\[|\]\]/u.test(text),
);

export const englishBookingReceiptTemplate =
  "Booking request submitted for SALIKHA review. Your requested dates are preferences.";

export const englishBookingChangesGuidance =
  "For package or add-on changes, message SALIKHA staff here in this chat.";

const receiptPresets = {
  en: `${englishBookingReceiptTemplate} ${englishBookingChangesGuidance}`,
  taglish:
    "Na-send na sa SALIKHA team ang booking request para ma-review. Preferred dates pa lang yung nilagay mo. Para sa changes sa package o add-ons, i-message ang SALIKHA staff dito sa chat na ito.",
  fil: "Naipadala na sa SALIKHA ang request para matingnan ng team. Mga gusto mong petsa pa lang ang nakalagay. Para sa pagbabago sa package o add-ons, mag-message sa SALIKHA staff dito sa chat na ito.",
};

function quoteBookingChatText(value: string | number) {
  return String(value)
    .replace(/[!#&()*+\-.<>[\]_`|~\\]/gu, "\\$&")
    .replace(/\r?\n/gu, "  \n  ");
}

const organizerReceiptCopy = {
  en: {
    submitted: (name: string) => `Inquiry sent to ${name} for review.`,
    open: "Open inquiry",
    guidance:
      "Message the organizer in the inquiry conversation about changes.",
  },
  taglish: {
    submitted: (name: string) =>
      `Na-send na sa ${name} ang inquiry para ma-review.`,
    open: "Buksan ang inquiry",
    guidance: "I-message ang organizer sa inquiry chat kung may babaguhin.",
  },
  fil: {
    submitted: (name: string) =>
      `Naipadala na sa ${name} ang kahilingan para matingnan.`,
    open: "Buksan ang kahilingan",
    guidance:
      "Magpadala ng mensahe sa usapan ng kahilingan kung may babaguhin.",
  },
  es: {
    submitted: (name: string) =>
      `La solicitud se ha enviado a ${name} para su revisión.`,
    open: "Abrir solicitud",
    guidance:
      "Para hacer cambios, escribe al organizador en la conversación de la solicitud.",
  },
};

export function bookingRequestReceipt(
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

    const summary = quoteBookingChatText(submitted(recipient.organizerName));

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
  );
}

type ReviewedDetails = Awaited<ReturnType<typeof resolveBookingDraft>>;

export function bookingReviewBody(
  fields: BookingDraftFields,
  resolved: ReviewedDetails,
  guest: boolean,
  copy: BookingReviewCopy,
  organizerName = resolved.organizer?.name,
) {
  const quote = quoteBookingChatText;

  const withOrganizer = (value: string) =>
    withOrganizerName(value, organizerName);

  const line = (label: string, value: string | number) =>
    `- **${quote(label)}** · ${quote(value)}`;

  const lines = [
    quote(withOrganizer(copy.introduction)),
    ...(resolved.organizer ? [`**${quote(resolved.organizer.name)}**`] : []),
    "",
    line(copy.event, fields.eventType!),
    line(copy.timeZone, fields.timeZone!),
    line(copy.contact, fields.contactName!),
    line(copy.phone, fields.phoneNumber!),
    ...(fields.budget ? [line(copy.budget, fields.budget)] : []),
    ...(fields.specialRequests
      ? [line(copy.specialRequests, fields.specialRequests)]
      : []),
  ];

  for (const day of resolved.days) {
    lines.push("", `**${quote(copy.dates)} · ${quote(day.date)}**`);

    if (day.guestCount != null)
      lines.push(line(copy.guestCount, day.guestCount));

    if (day.startsAt) lines.push(line("Start", day.startsAt));

    if (day.endsAt) lines.push(line("End", day.endsAt));

    if (day.setup) lines.push(line("Setup", day.setup));

    if (day.notes) lines.push(line(copy.specialRequests, day.notes));

    if (day.selectedVenue)
      lines.push(
        line(
          copy.location,
          `${[day.selectedVenue.name, day.selectedVenue.location, day.venueMinutes == null ? null : `${day.venueMinutes} min`].filter(Boolean).join(" · ")}`,
        ),
      );

    const pkg = day.selectedPackage;
    lines.push(
      line(
        copy.package,
        pkg
          ? `${pkg.name} · ₱${pkg.price.toLocaleString("en-PH")} · ${copy.packageCapacity.replace("[[capacity]]", String(pkg.maxGuests))}`
          : copy.noPackage,
      ),
    );

    for (const addon of pkg?.addons ?? [])
      lines.push(`- ${quote(addon.label)} × ${addon.quantity}`);

    if (day.selectedServices.length) {
      lines.push(`**${quote(copy.services)}**`);

      for (const service of day.selectedServices) {
        const details = [service.name];

        if (service.requestedHours != null) {
          const label =
            service.requestedHours === 1 ? copy.oneHour : copy.multipleHours;
          details.push(
            label.replace("[[hours]]", String(service.requestedHours)),
          );
        }

        if (service.requestedPax != null)
          details.push(
            copy.servicePax.replace("[[pax]]", String(service.requestedPax)),
          );

        if (service.notes) details.push(service.notes);

        lines.push(`- ${details.map(quote).join(" · ")}`);
      }
    }

    if (
      day.selectedPackage &&
      day.guestCount &&
      day.guestCount > day.selectedPackage.maxGuests
    )
      lines.push(
        quote(
          withOrganizer(copy.capacityWarning).replace(
            "[[capacity]]",
            String(day.selectedPackage.maxGuests),
          ),
        ),
      );
  }

  lines.push(
    "",
    ...(guest
      ? [quote(withOrganizer(copy.signIn))]
      : [
          quote(withOrganizer(copy.corrections)),
          quote(withOrganizer(copy.confirmation)),
        ]),
  );

  return lines.join("\n");
}
