"use server";

import { revalidatePath } from "next/cache";
import { failed, saved, type FormState } from "@/core/form-state";
import { unsubscribe } from "@/services/consent";

export async function stop(token: string): Promise<FormState> {
  const result = await unsubscribe(token);
  if (!result.ok) return failed("This link doesn't work. Please contact the shop.");
  revalidatePath(`/unsubscribe/${encodeURIComponent(token)}`);
  return saved();
}
