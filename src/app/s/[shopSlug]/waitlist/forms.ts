import { z } from "zod";
import { minutesOf } from "@/core/time";
import { bookingForm } from "../book/forms";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.").transform(minutesOf);
const day = z.iso.date("Choose a date.");

export const waitlistForm = z.object({
  service: z.uuid("Choose a service."),
  barber: z.union([z.literal("").transform(() => null), z.uuid()]),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).min(1, "Choose at least one day."),
  earliest: clock,
  latest: clock,
  from: day,
  to: day,
  name: bookingForm.shape.name,
  email: bookingForm.shape.email,
}).refine((input) => input.latest > input.earliest, { path: ["latest"], message: "This must be later than the earliest time." })
  .refine((input) => input.to >= input.from, { path: ["to"], message: "This must not be before the first date." });
