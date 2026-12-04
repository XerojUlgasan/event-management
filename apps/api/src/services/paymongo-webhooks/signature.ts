/** PayMongo signs the exact body as `${timestamp}.${rawBody}`. */
export async function verifyPaymongoSignature(
  rawBody: ArrayBuffer,
  header: string | undefined,
  secret: string,
  now = Date.now(),
): Promise<boolean> {
  if (!header || !secret) return false;

  const parts = new Map<string, string>();

  for (const item of header.split(",")) {
    const index = item.indexOf("=");

    if (index < 0) return false;

    const key = item.slice(0, index).trim();

    if (parts.has(key)) return false;

    parts.set(key, item.slice(index + 1).trim());
  }

  const timestamp = parts.get("t");
  const signature = parts.get("te");

  if (
    !timestamp ||
    !/^\d+$/.test(timestamp) ||
    !signature ||
    !/^[a-f\d]{64}$/i.test(signature)
  )
    return false;

  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );

  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) =>
    parseInt(pair, 16),
  );

  const prefix = encoder.encode(`${timestamp}.`);
  const signed = new Uint8Array(prefix.length + rawBody.byteLength);
  signed.set(prefix);
  signed.set(new Uint8Array(rawBody), prefix.length);

  return crypto.subtle.verify("HMAC", key, bytes, signed);
}
