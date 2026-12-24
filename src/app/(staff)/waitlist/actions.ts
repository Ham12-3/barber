"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { workSoon } from "@/app/soon";
import { requireOwner } from "@/auth/session";
import { failed, saved, type FormState } from "@/core/form-state";
import { removeFromWaitlist } from "@/services/waitlist";

export async function remove(id: string): Promise<FormState> {
  const owner = await requireOwner();
  const result = await removeFromWaitlist(owner, z.uuid().parse(id));
  revalidatePath("/waitlist");
  if (!result.ok) return failed("They're no longer on the list.");
  workSoon(owner.shop_id);
  return saved("Removed.");
}
