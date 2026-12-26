import { z } from "zod";
import { config } from "../../env.js";

const acceptedSchema = z.object({ id: z.string().min(1) });

const errorSchema = z.object({ name: z.string().max(100) });

type Email = {
  senderName: string;
  to: string;
  subject: string;
  html: string;
  text: string;
};

function sender(name: string) {
  const setting = config.RESEND_FROM_EMAIL?.trim();

  if (!setting) throw new Error("RESEND_FROM_EMAIL is unavailable");

  // The setting may be a plain address or "Name <address>".
  const address = /<([^<>]+)>$/.exec(setting)?.[1] ?? setting;
  const safeName = name.replace(/[\p{Cc}\u2028\u2029"\\<>]/gu, " ").trim();

  return `"${safeName}" <${address}>`;
}

/**
 * Returns Resend's email ID, or null when Resend already accepted this key.
 * Resend remembers a key for 24 hours, well past the queue's last retry.
 */
export async function sendWithResend(
  { senderName, ...email }: Email,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  const key = config.RESEND_API_KEY?.trim();

  if (!key) throw new Error("RESEND_API_KEY is unavailable");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ from: sender(senderName), ...email }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    redirect: "error",
  });

  if (response.ok) return acceptedSchema.parse(await response.json()).id;

  const error = errorSchema.safeParse(await response.json().catch(() => null));

  const name = error.data?.name ?? "unknown_error";

  // The key was already used with different content, so the first email went out.
  if (response.status === 409 && name === "invalid_idempotent_request")
    return null;

  throw new Error(`Resend rejected the email: ${response.status} ${name}`);
}
