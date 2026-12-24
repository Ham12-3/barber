"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOwner } from "@/auth/session";
import { LONGEST_MESSAGE } from "@/core/chat";
import { failed, invalid, saved, type FormState } from "@/core/form-state";
import { replyAsStaff, resumeAssistant } from "@/services/inbox";

const GONE = "That no longer exists. Go back and try again.";
const replyForm = z.object({
  text: z.string().trim().min(1, "Write a reply first.").max(LONGEST_MESSAGE, `Keep this under ${LONGEST_MESSAGE} characters.`),
});

export async function sendReply(id: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = replyForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  if (!(await replyAsStaff(owner, z.uuid().parse(id), input.data.text, new Date()))) return failed(GONE);
  revalidatePath("/", "layout");
  return saved("Sent.");
}

export async function turnAssistantOn(id: string): Promise<FormState> {
  const owner = await requireOwner();
  if (!(await resumeAssistant(owner, z.uuid().parse(id)))) return failed("The assistant is already on.");
  revalidatePath("/", "layout");
  return saved("The assistant is back on.");
}
