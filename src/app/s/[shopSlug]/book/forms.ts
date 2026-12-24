import { z } from "zod";

export const bookingForm = z.object({
  service: z.uuid(),
  barber: z.uuid(),
  at: z.iso.datetime().transform((value) => new Date(value)),
  pence: z.coerce.number().int().nonnegative(),
  key: z.uuid(),
  /** Only affects who gets the credit, so a bad one is ignored. */
  invite: z.string().regex(/^[\w-]{43}$/).optional().catch(undefined),
  name: z.string().trim().min(1, "Enter your name.").max(120, "Keep this under 120 characters."),
  email: z.string().trim().toLowerCase().max(254, "That email address is too long.")
    .pipe(z.email("Enter an email address, such as name@example.com.")),
  marketing: z.literal("on").optional().transform((value) => value === "on"),
});
