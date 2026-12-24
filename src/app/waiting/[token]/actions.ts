"use server";

import { revalidatePath } from "next/cache";
import { workSoon } from "@/app/soon";
import { failed, saved, type FormState } from "@/core/form-state";
import { leaveWaitlist } from "@/services/waitlist";

export async function leave(token: string): Promise<FormState> {
  const result = await leaveWaitlist(token);
  if (!result.ok) return failed("This link no longer works.");
  workSoon(result.shopId);
  revalidatePath(`/waiting/${encodeURIComponent(token)}`);
  return saved("You've left the waitlist.");
}
