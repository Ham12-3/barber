"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { workSoon } from "@/app/soon";
import { failed, saved, type FormState } from "@/core/form-state";
import { claimOffer, declineOffer } from "@/services/offers";

export async function takeOffer(token: string): Promise<FormState> {
  const result = await claimOffer(token, new Date());
  if (!result.ok) {
    revalidatePath(`/offer/${encodeURIComponent(token)}`);
    return failed("Sorry, this time is no longer held for you.");
  }
  workSoon(result.shopId);
  redirect(`/b/${result.bookingToken}`);
}

export async function refuseOffer(token: string): Promise<FormState> {
  const result = await declineOffer(token);
  if (result.ok) workSoon(result.shopId);
  revalidatePath(`/offer/${encodeURIComponent(token)}`);
  return saved("Thanks for letting us know.");
}
