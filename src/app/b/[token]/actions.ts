"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { workSoon } from "@/app/soon";
import { marketingWording } from "@/core/consent";
import { failed, saved, type FormState } from "@/core/form-state";
import { formatPence } from "@/core/money";
import { slotHref } from "@/core/slot-query";
import { formatDate, formatTime } from "@/core/time";
import { cancelByLink, findBookingByLink, moveByLink, setMarketing } from "@/services/booking-links";

const problems = {
  not_found: "This link no longer works. Please contact the shop.",
  not_open: "This booking is already finished or cancelled.",
  too_late: "It's too close to the appointment to change it here. Please contact the shop.",
  too_many: "This booking has been changed too many times. Try again in an hour, or contact the shop.",
  not_offered: "That barber doesn't offer this any more. Go back and choose another time.",
};

const moveForm = z.object({
  barber: z.uuid(),
  at: z.iso.datetime().transform((value) => new Date(value)),
  pence: z.coerce.number().int().nonnegative(),
});

const page = (token: string) => `/b/${encodeURIComponent(token)}`;

export async function moveOwnBooking(token: string, _: FormState, form: FormData): Promise<FormState> {
  const input = moveForm.safeParse(Object.fromEntries(form));
  const booking = await findBookingByLink(token);
  if (!booking) return failed(problems.not_found);
  if (!input.success) return failed("Go back and choose a time.");
  const { barber, at, pence } = input.data;
  const result = await moveByLink(token, { barberId: barber, startsAt: at, shownPence: pence }, new Date());
  if (result.ok) {
    workSoon(booking.shop_id);
    redirect(page(token));
  }
  const base = `${page(token)}/move`;
  switch (result.error) {
    case "price_changed":
      revalidatePath(base);
      return failed(`The price has just changed to ${formatPence(result.pence)}. If that's fine, press the button again.`);
    case "slot_taken":
      return {
        ...failed(result.next.length > 0 ? "Sorry, that time has just gone. The next free times are:" : "Sorry, that time has just gone."),
        links: [
          ...result.next.map((slot) => ({
            href: slotHref(base, { barber, at: slot.starts_at.toISOString(), with: slot.barber_id }),
            label: `${formatDate(slot.starts_at)}, ${formatTime(slot.starts_at)}`,
          })),
          { href: slotHref(base, { barber }), label: "See all times" },
        ],
      };
    default:
      return failed(problems[result.error]);
  }
}

export async function cancelOwnBooking(token: string): Promise<FormState> {
  const booking = await findBookingByLink(token);
  const result = await cancelByLink(token, new Date());
  if (!result.ok) return failed(problems[result.error]);
  if (booking) workSoon(booking.shop_id);
  revalidatePath(page(token));
  return saved("Cancelled.");
}

export async function chooseMarketing(token: string, on: boolean): Promise<FormState> {
  const booking = await findBookingByLink(token);
  if (!booking) return failed(problems.not_found);
  const result = await setMarketing(token, z.boolean().parse(on), marketingWording(booking.shop_name), new Date());
  if (!result.ok) return failed(problems.not_found);
  revalidatePath(page(token));
  return saved();
}
