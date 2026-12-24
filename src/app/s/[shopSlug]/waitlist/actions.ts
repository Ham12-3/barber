"use server";

import { redirect } from "next/navigation";
import { workSoon } from "@/app/soon";
import { failed, invalid, type FormState } from "@/core/form-state";
import { joinWaitlist } from "@/services/waitlist";
import { visitorAddress } from "@/auth/visitor-address";
import { requireShop } from "../shop";
import { waitlistForm } from "./forms";

const problems = {
  refused: "We can't add you online. Please contact the shop.",
  not_offered: "That barber doesn't offer that service. Choose another, or any barber.",
  bad_dates: "Those dates don't work. Check they include one of your days and aren't too far ahead.",
};

export async function submitWaitlist(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const shop = await requireShop(slug);
  const input = waitlistForm.safeParse({ ...Object.fromEntries(form), weekdays: form.getAll("weekdays") });
  if (!input.success) return invalid(input.error);
  const { service, barber, name, email, ...wanted } = input.data;
  const result = await joinWaitlist(shop.id, {
    serviceId: service, barberId: barber, wanted, name, email, address: await visitorAddress(),
  }, new Date());
  if (!result.ok) return failed(problems[result.error]);
  workSoon(shop.id);
  redirect(`/s/${shop.slug}/waitlist?joined=yes`);
}
