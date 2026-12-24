"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { workSoon } from "@/app/soon";
import { marketingWording } from "@/core/consent";
import { failed, invalid, type FormState } from "@/core/form-state";
import { formatPence } from "@/core/money";
import { slotHref } from "@/core/slot-query";
import { formatDate, formatTime, londonDate } from "@/core/time";
import { bookOnline } from "@/services/bookings";
import { visitorAddress } from "@/auth/visitor-address";
import { requireShop } from "../shop";
import { bookingForm } from "./forms";

export async function submitBooking(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const shop = await requireShop(slug);
  const input = bookingForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const { service, barber, at, pence, key, invite, name, email, marketing } = input.data;

  const result = await bookOnline(shop.id, {
    serviceId: service, barberId: barber, startsAt: at, shownPence: pence, name, email, formKey: key, invite,
    marketingWording: marketing ? marketingWording(shop.name) : null, address: await visitorAddress(),
  }, new Date());
  if (result.ok) {
    workSoon(shop.id);
    redirect(`/b/${result.token}`);
  }

  const base = `/s/${shop.slug}/book`;
  switch (result.error) {
    case "refused":
      return failed("We can't take this booking online. Please contact the shop.");
    case "not_offered":
      return { ...failed("That isn't available any more."), links: [{ href: slotHref(base, { invite }), label: "Start again" }] };
    case "price_changed":
      revalidatePath(base);
      return failed(`The price has just changed to ${formatPence(result.pence)}. If that's fine, press the button again.`);
    case "slot_taken": {
      const again = { href: slotHref(base, { service, barber, invite, date: londonDate(at) }), label: "See all times" };
      const wait = { href: slotHref(`/s/${shop.slug}/waitlist`, { service, barber, date: londonDate(at) }), label: "Join the waitlist" };
      if (result.next.length === 0) return { ...failed("Sorry, that time has just gone."), links: [again, wait] };
      return {
        ...failed("Sorry, that time has just gone. The next free times are:"),
        links: [...result.next.map((slot) => ({
          href: slotHref(base, { service, barber, invite, at: slot.starts_at.toISOString(), with: slot.barber_id }),
          label: londonDate(slot.starts_at) === londonDate(at)
            ? formatTime(slot.starts_at) : `${formatDate(slot.starts_at)}, ${formatTime(slot.starts_at)}`,
        })), again, wait],
      };
    }
  }
}
