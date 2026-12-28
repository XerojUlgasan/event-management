import { renderEmail, type EmailContent } from "../render-email.js";

type CustomerInput = {
  organizerName: string;
  recipientName: string | null;
  url: string;
};

type OrganizerInput = {
  organizerName: string;
  url: string;
  renewToRespond?: boolean;
};

/** Display-ready values. Null means the booking does not have this detail. */
type Fields = Record<
  | "budget"
  | "customerName"
  | "date"
  | "downPayment"
  | "eventType"
  | "guests"
  | "location"
  | "newDate"
  | "newShortDate"
  | "packageName"
  | "previous"
  | "reason"
  | "shortDate"
  | "time"
  | "timezone"
  | "total"
  | "validUntil"
  | "venue"
  | "version",
  string | null
>;

/** Each message names the fields it uses, so callers cannot forget one. */
export type CustomerFields<K extends keyof Fields = never> = CustomerInput &
  Pick<Fields, K>;

export type OrganizerFields<K extends keyof Fields = never> = OrganizerInput &
  Pick<Fields, K>;

type Body = Omit<
  EmailContent,
  "brandName" | "action" | "footer" | "recipientName"
> & { button: string };

export const event = (s: string | null) => s?.trim() || "event";

export const person = (s: string | null) => s?.trim() || "A customer";

export const row = (label: string, value: string | null) => ({
  label,
  value,
});

export const time = (value: string | null, zone: string | null) =>
  value?.trim() ? [value, zone].filter(Boolean).join(" ") : null;

export const version = (value: string | null) =>
  value?.trim() ? `Version ${value}` : null;

export const strong = (first: string, rest: string) => [
  { text: first, strong: true },
  { text: rest, strong: false },
];

export function customer(input: CustomerInput, body: Body) {
  const { button, ...content } = body;

  return renderEmail({
    ...content,
    brandName: input.organizerName,
    recipientName: input.recipientName,
    action: { label: button, url: input.url },
    footer: [
      `You received this because you have a booking with ${input.organizerName} on SALIKHA.`,
      "Please don’t reply to this email. Use the booking chat instead.",
    ],
  });
}

export function organizer(
  input: OrganizerInput,
  body: Body,
  replyNote = "Use the customer chat instead.",
) {
  const { button, ...content } = body;

  return renderEmail({
    ...content,
    brandName: "SALIKHA",
    note: input.renewToRespond
      ? [content.note, "Renew to respond."].filter(Boolean).join(" ")
      : content.note,
    action: { label: button, url: input.url },
    footer: [
      `You received this because you manage ${input.organizerName} on SALIKHA.`,
      `Please don’t reply to this email. ${replyNote}`,
    ],
  });
}
