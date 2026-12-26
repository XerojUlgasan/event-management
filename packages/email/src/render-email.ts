import { themeColors } from "@event-management/theme/tokens";

export type EmailContent = {
  brandName: string;
  subject: string;
  previewText: string;
  status: { label: string; tone: "success" | "warning" | "danger" | "info" };
  heading: string;
  recipientName?: string | null;
  paragraphs: (string | { text: string; strong: boolean }[])[];
  details: { label: string; value: string | null }[];
  quote?: { label: string; text: string | null };
  action: { label: string; url: string };
  note?: string;
  footer: string[];
};

// Email clients cannot read CSS variables, so these are inlined as values.
const colors = {
  page: themeColors.surfaceSubtle,
  card: themeColors.surfaceBase,
  brand: themeColors.schedulePine,
  onBrand: themeColors.surfaceBase,
  text: themeColors.textPrimary,
  muted: themeColors.textMuted,
  line: themeColors.line,
};

const tones = {
  success: themeColors.statusSuccessDark,
  warning: themeColors.statusWarningDark,
  danger: themeColors.statusDangerDark,
  info: themeColors.statusInfoText,
};

const sans = "Arial,Helvetica,sans-serif";

const serif = "Georgia,serif";

const cell = `padding:10px 0;border-top:1px solid ${colors.line};font:15px/1.5 ${sans}`;

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const header = (s: string) => s.replace(/[\s\x00-\x1f\x7f-\x9f]+/g, " ").trim();

const paragraphText = (p: EmailContent["paragraphs"][number]) =>
  typeof p === "string" ? p : p.map((part) => part.text).join("");

const paragraphHtml = (p: EmailContent["paragraphs"][number]) =>
  typeof p === "string"
    ? escapeHtml(p)
    : p
        .map((part) =>
          part.strong
            ? `<strong style="font-weight:bold">${escapeHtml(part.text)}</strong>`
            : escapeHtml(part.text),
        )
        .join("");

export function renderEmail(content: EmailContent): {
  subject: string;
  html: string;
  text: string;
} {
  let url: URL;

  try {
    url = new URL(content.action.url);
  } catch {
    throw new Error("Action URL must be an absolute http(s) URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("Action URL must be an absolute http(s) URL");

  const subject = header(content.subject);
  const preview = header(content.previewText);

  const details = content.details.filter(
    (row) => row.value != null && row.value.trim() !== "",
  );

  const quote = content.quote?.text?.trim() ? content.quote : undefined;
  const greeting =
    content.recipientName === undefined
      ? []
      : [
          `Hi${content.recipientName?.trim() ? ` ${content.recipientName.trim()}` : ""},`,
        ];
  const paragraphs = [...greeting, ...content.paragraphs];

  const rows = details
    .map(
      ({ label, value }) => `
              <tr>
                <th scope="row" width="36%" align="left" valign="top" style="${cell};padding-right:12px;font-weight:normal;color:${colors.muted}">${escapeHtml(label)}</th>
                <td valign="top" style="${cell};color:${colors.text};word-break:break-word">${escapeHtml(value!)}</td>
              </tr>`,
    )
    .join("");

  const detailsHtml =
    rows &&
    `<table width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin:20px 0;border-collapse:collapse;border-bottom:1px solid ${colors.line}">${rows}
            </table>`;

  const quoteHtml =
    quote &&
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 18px">
              <tr>
                <td style="padding:14px 16px;border-radius:6px;word-break:break-word;background:${colors.page};font:16px/1.5 ${sans};color:${colors.text}">
                  <span style="font-size:14px;color:${colors.muted}">${escapeHtml(quote.label)}</span><br>
                  ${escapeHtml(quote.text!).replace(/\r\n|\r|\n/g, "<br>")}
                </td>
              </tr>
            </table>`;

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(subject)}</title>
    <style>
      @media only screen and (max-width:480px) {
        .card { padding:22px 18px !important }
        .heading { font-size:23px !important }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:${colors.page}">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(preview)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:${colors.page}">
      <tr>
        <td align="center" style="padding:28px 16px">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;text-align:left">
            <tr>
              <td style="padding:0 0 16px;font:bold 19px/1.3 ${serif};color:${colors.brand}">${escapeHtml(content.brandName)}</td>
            </tr>
            <tr>
              <td class="card" style="padding:28px;border:1px solid ${colors.line};border-radius:8px;background:${colors.card}">
            <p style="margin:0 0 8px;font:bold 14px/1.5 ${sans};color:${tones[content.status.tone]}">${escapeHtml(content.status.label)}</p>
            <h1 class="heading" style="margin:0 0 16px;font:bold 26px/1.25 ${serif};color:${colors.brand}">${escapeHtml(content.heading)}</h1>
            ${paragraphs.map((p) => `<p style="margin:0 0 14px;font:16px/1.55 ${sans};color:${colors.text}">${paragraphHtml(p)}</p>`).join("\n            ")}
            ${detailsHtml}
            ${quoteHtml ?? ""}
            <table role="presentation" cellpadding="0" cellspacing="0">
              <tr>
                <td bgcolor="${colors.brand}" style="border-radius:6px;background:${colors.brand}">
                  <a href="${escapeHtml(url.href)}" style="display:inline-block;padding:12px 22px;font:bold 16px/1.5 ${sans};color:${colors.onBrand};text-decoration:none">${escapeHtml(content.action.label)}</a>
                </td>
              </tr>
            </table>
            ${content.note ? `<p style="margin:18px 0 0;font:14px/1.55 ${sans};color:${colors.muted}">${escapeHtml(content.note)}</p>` : ""}
              </td>
            </tr>
            <tr>
              <td style="padding:18px 0 0">
                ${content.footer.map((line) => `<p style="margin:0 0 6px;font:13px/1.55 ${sans};color:${colors.muted}">${escapeHtml(line)}</p>`).join("\n                ")}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    content.brandName,
    content.status.label,
    content.heading,
    ...paragraphs.map(paragraphText),
    ...(details.length
      ? [details.map((row) => `${row.label}: ${row.value}`).join("\n")]
      : []),
    ...(quote ? [`${quote.label}:\n${quote.text}`] : []),
    `${content.action.label}: ${url.href}`,
    ...(content.note ? [content.note] : []),
    ...content.footer,
  ].join("\n\n");

  return { subject, html, text };
}
