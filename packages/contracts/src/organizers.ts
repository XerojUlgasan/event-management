import { z } from "zod";

export const organizerSlugHeader = "X-Organizer-Slug";

export const organizerSchema = z.object({
  slug: z
    .string()
    .max(63)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string(),
});

export type Organizer = z.infer<typeof organizerSchema>;

export type OrganizerBooking<TBooking> = TBooking & {
  organizer: Organizer;
  href: string;
};
