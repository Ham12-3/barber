"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { draftWinback } from "@/ai/winback";
import { workSoon } from "@/app/soon";
import { requireOwner } from "@/auth/session";
import { failed, invalid, saved, type FormState } from "@/core/form-state";
import { LONGEST_MESSAGE } from "@/core/winback";
import { deleteClient, findClients } from "@/services/clients";
import { optOutForClient } from "@/services/consent";
import { approveMessage, dismissClient, factsForDraft, saveDraft } from "@/services/winback";

const GONE = "That client can't be found. Go back and try again.";
const NOT_ALLOWED = "This client can't be messaged any more. They may have booked or opted out.";
const uuid = z.uuid();
const findForm = z.object({ wanted: z.string().trim().min(2, "Type at least 2 letters.").max(120, "That's too long.") });
const messageForm = z.object({
  text: z.string().trim().min(1, "Write a message.").max(LONGEST_MESSAGE, `Keep this under ${LONGEST_MESSAGE} characters.`),
});
const refresh = () => revalidatePath("/", "layout");

/** The search goes in the form, not the address, so names stay out of the host's logs. */
export async function find(_: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = findForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const found = await findClients(owner, input.data.wanted);
  if (found.length === 0) return failed("Nobody matches that.");
  return {
    ...saved(found.length === 20 ? "The first 20 matches:" : ""),
    links: found.map(({ id, name, email }) => ({ href: `/clients/${id}`, label: `${name}, ${email}` })),
  };
}

export async function writeMessage(clientId: string): Promise<FormState> {
  const owner = await requireOwner();
  const id = uuid.parse(clientId);
  const now = new Date();
  // Checked before the AI is asked, so nothing is spent on someone we can't message.
  const facts = await factsForDraft(owner, id, now);
  if (!facts) return failed(NOT_ALLOWED);
  const result = await saveDraft(owner, id, await draftWinback(owner.shop_id, facts, now), new Date());
  refresh();
  return result.ok ? saved("") : failed(NOT_ALLOWED);
}

export async function approve(messageId: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = messageForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const result = await approveMessage(owner, uuid.parse(messageId), input.data.text, new Date());
  if (!result.ok) return failed(result.error === "not_allowed" ? NOT_ALLOWED : "That message has gone. Refresh the page.");
  workSoon(owner.shop_id);
  refresh();
  return saved("");
}

export async function dismiss(clientId: string): Promise<FormState> {
  const owner = await requireOwner();
  const result = await dismissClient(owner, uuid.parse(clientId), new Date());
  refresh();
  if (!result.ok) return failed(GONE);
  redirect("/clients");
}

export async function optOut(clientId: string): Promise<FormState> {
  const result = await optOutForClient(await requireOwner(), uuid.parse(clientId));
  refresh();
  return result.ok ? saved("Turned off.") : failed(GONE);
}

export async function deleteData(clientId: string): Promise<FormState> {
  const owner = await requireOwner();
  const result = await deleteClient(owner, uuid.parse(clientId));
  if (!result.ok) {
    return failed(result.error === "has_booking"
      ? "They have a booking still to come. Cancel it first, so they get an email about it." : GONE);
  }
  // Any time held for them on the waitlist goes to the next person.
  workSoon(owner.shop_id);
  refresh();
  redirect("/clients");
}
