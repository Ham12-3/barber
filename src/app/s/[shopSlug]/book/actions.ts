"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { failed, invalid, type FormState } from "@/core/form-state";
import { formatPence } from "@/core/money";
import { slotHref } from "@/core/slot-query";
import { formatDate, formatTime, londonDate } from "@/core/time";
import { bookOnline } from "@/services/bookings";
import { requireShop } from "../shop";
import { bookingForm, marketingWording } from "./forms";

export async function submitBooking(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const shop = await requireShop(slug);
  const input = bookingForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const { service, barber, at, pence, key, name, email, marketing } = input.data;

  const result = await bookOnline(shop.id, {
    serviceId: service, barberId: barber, startsAt: at, shownPence: pence, name, email, formKey: key,
    marketingWording: marketing ? marketingWording(shop.name) : null, address: await visitorAddress(),
  }, new Date());
  if (result.ok) redirect(`/b/${result.token}`);

  const base = `/s/${shop.slug}/book`;
  switch (result.error) {
    case "refused":
      return failed("We can't take this booking online. Please contact the shop.");
    case "not_offered":
      return { ...failed("That isn't available any more."), links: [{ href: base, label: "Start again" }] };
    case "price_changed":
      revalidatePath(base);
      return failed(`The price has just changed to ${formatPence(result.pence)}. If that's fine, press the button again.`);
    case "slot_taken": {
      const again = { href: slotHref(base, { service, barber, date: londonDate(at) }), label: "See all times" };
      if (result.next.length === 0) return { ...failed("Sorry, that time has just gone."), links: [again] };
      return {
        ...failed("Sorry, that time has just gone. The next free times are:"),
        links: [...result.next.map((slot) => ({
          href: slotHref(base, { service, barber, at: slot.starts_at.toISOString(), with: slot.barber_id }),
          label: londonDate(slot.starts_at) === londonDate(at)
            ? formatTime(slot.starts_at) : `${formatDate(slot.starts_at)}, ${formatTime(slot.starts_at)}`,
        })), again],
      };
    }
  }
}

/** Set by the hosting platform, which replaces anything the visitor sends. */
async function visitorAddress(): Promise<string> {
  return (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
