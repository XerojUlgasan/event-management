import { z } from "zod";

export const messageImageSchema = z.object({
  id: z.string().uuid(),
  url: z.string(),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  byteSize: z.number().int().positive(),
});

export type MessageImage = z.infer<typeof messageImageSchema>;
