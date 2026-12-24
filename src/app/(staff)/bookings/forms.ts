import { z } from "zod";

const name = z.string().trim().max(120, "Keep this under 120 characters.");
const when = z.iso.datetime().transform((value) => new Date(value));

export const id = z.uuid();
export const status = z.enum(["confirmed", "completed", "no_show", "cancelled"]);

export const phoneForm = z.object({
  service: z.uuid(),
  barber: z.uuid(),
  at: when,
  name: name.min(1, "Enter the client's name."),
  email: z.union([
    z.string().trim().length(0).transform(() => null),
    z.string().trim().toLowerCase().max(254).pipe(z.email("Enter an email address, or leave this blank.")),
  ]),
});

export const walkInForm = z.object({
  service: z.uuid("Choose a service."),
  barber: z.uuid("Choose a barber."),
  name: name.transform((value) => value || "Walk-in"),
});

export const moveForm = z.object({ barber: z.uuid(), at: when });
