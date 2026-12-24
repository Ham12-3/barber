"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/auth/session";
import type { DiaryEntry } from "@/calendar/port";
import { failed, invalid, saved, type FormState } from "@/core/form-state";
import { formatDate, formatTime } from "@/core/time";
import { addBarber, saveBarberServices, updateBarber } from "@/services/barbers";
import { saveHours } from "@/services/hours";
import { inviteBarber, removeBarberLogin } from "@/services/logins";
import { saveService } from "@/services/menu";
import { updateClientRules, updateShopSettings } from "@/services/shop";
import { addClosure, addTimeOff, removeClosure, removeTimeOff } from "@/services/time-off";
import * as forms from "./forms";

const GONE = "That no longer exists. Go back and try again.";
const bookings = (count: number) => (count === 1 ? "1 upcoming booking" : `${count} upcoming bookings`);
const refresh = () => revalidatePath("/", "layout");

export async function saveShop(_: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.shopForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  await updateShopSettings(owner, input.data);
  refresh();
  return saved();
}

export async function saveRules(_: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.rulesForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  await updateClientRules(owner, input.data);
  refresh();
  return saved();
}

export async function saveServiceDetails(serviceId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.serviceForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const result = await saveService(owner, serviceId && forms.id.parse(serviceId), input.data);
  if (!result.ok) {
    return result.error === "name_taken"
      ? { ...failed("Check the highlighted fields."), errors: { name: "You already have a service with this name." } }
      : failed(GONE);
  }
  refresh();
  if (!serviceId) redirect("/settings/services");
  return saved("Saved. Bookings already made keep their old price and length.");
}

export async function createBarber(_: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.newBarberForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const result = await addBarber(owner, input.data.display_name);
  if (!result.ok) {
    return { ...failed("Check the highlighted fields."), errors: { display_name: "You already have a barber with this name." } };
  }
  refresh();
  redirect(`/settings/barbers/${result.id}`);
}

export async function saveBarber(barberId: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.barberForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const result = await updateBarber(owner, forms.id.parse(barberId), input.data, new Date());
  if (!result.ok) {
    return result.error === "name_taken"
      ? { ...failed("Check the highlighted fields."), errors: { display_name: "You already have a barber with this name." } }
      : failed(GONE);
  }
  refresh();
  if (!input.data.active && result.upcoming > 0) {
    return saved(`Saved. No new bookings can be made, but ${bookings(result.upcoming)} stay in the diary.`);
  }
  return saved();
}

export async function saveWeek(barberId: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.readHours(form);
  if ("errors" in input) return { ...failed("Check the highlighted days."), errors: input.errors };
  const result = await saveHours(owner, forms.id.parse(barberId), input.week, new Date());
  if (!result.ok) return failed(GONE);
  refresh();
  if (result.outside > 0) {
    return saved(`Saved. ${bookings(result.outside)} fall outside these hours. They have not been changed.`);
  }
  return saved();
}

export async function saveOffered(barberId: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const errors: Record<string, string> = {};
  const offered: { service_id: string; price_pence: number | null; duration_minutes: number | null }[] = [];
  for (const serviceId of form.getAll("service")) {
    const row = forms.offeredForm.safeParse({
      service_id: serviceId,
      offered: form.get(`offered-${serviceId}`) ?? undefined,
      price_pence: form.get(`price-${serviceId}`),
      duration_minutes: form.get(`minutes-${serviceId}`),
    });
    if (row.success) {
      const { offered: isOffered, ...details } = row.data;
      if (isOffered) offered.push(details);
    } else if (form.get(`offered-${serviceId}`)) {
      for (const issue of row.error.issues) {
        const wrongPrice = issue.path[0] === "price_pence";
        errors[`${wrongPrice ? "price" : "minutes"}-${serviceId}`] =
          wrongPrice ? "Enter a price such as 22.50, or leave blank." : "Enter 5 to 480, or leave blank.";
      }
    }
  }
  if (Object.keys(errors).length > 0) return { ...failed("Check the highlighted fields."), errors };
  const result = await saveBarberServices(owner, forms.id.parse(barberId), offered);
  if (!result.ok) return failed("Something changed while you were editing. Reload the page and try again.");
  refresh();
  return saved();
}

export async function createTimeOff(barberId: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.timeOffForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  return timeOffAnswer(await addTimeOff(owner, forms.id.parse(barberId), input.data, new Date()));
}

export async function createClosure(_: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.closureForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  return timeOffAnswer(await addClosure(owner, input.data, new Date()));
}

function timeOffAnswer(result: Awaited<ReturnType<typeof addTimeOff>>): FormState {
  if (result.ok) {
    refresh();
    return saved("Added.");
  }
  switch (result.error) {
    case "in_the_past": return failed("That has already passed. Choose a later time.");
    case "too_long": return failed("Time off can be up to a year.");
    case "not_found": return failed("There is no barber to add this for.");
    case "has_bookings": return failed(clashMessage(result.bookings));
  }
}

function clashMessage(clashes: DiaryEntry[]): string {
  if (clashes.length === 0) return "A waitlist offer is holding part of that time. Try again once it has run out.";
  const shown = clashes.slice(0, 5).map(
    (item) => `${formatDate(item.starts_at)}, ${formatTime(item.starts_at)}: ${item.name_on_booking}`,
  );
  const more = clashes.length > shown.length ? [`and ${clashes.length - shown.length} more`] : [];
  return ["Nothing was saved, because people are booked in then:", ...shown, ...more].join("\n");
}

export async function deleteTimeOff(timeOffId: string): Promise<FormState> {
  const owner = await requireOwner();
  const result = await removeTimeOff(owner, forms.id.parse(timeOffId));
  refresh();
  return result.ok ? saved("Removed.") : failed(GONE);
}

export async function deleteClosure(groupId: string): Promise<FormState> {
  const owner = await requireOwner();
  const result = await removeClosure(owner, forms.id.parse(groupId));
  refresh();
  return result.ok ? saved("Removed.") : failed(GONE);
}

export async function sendInvitation(barberId: string, _: FormState, form: FormData): Promise<FormState> {
  const owner = await requireOwner();
  const input = forms.inviteForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const result = await inviteBarber(owner, forms.id.parse(barberId), input.data.email);
  if (result.ok) {
    refresh();
    return saved("Invitation sent. The link lasts for an hour.");
  }
  switch (result.error) {
    case "not_found": return failed(GONE);
    case "has_login": return failed("This barber already has a login. Remove it before adding another.");
    case "email_in_use": return failed("That email address can't be used here. Try a different one.");
    case "too_many": return failed("Too many emails were sent just now. Wait a few minutes, then try again.");
    case "unavailable": return failed("We couldn't send the invitation just now. Please try again in a moment.");
  }
}

export async function deleteLogin(barberId: string): Promise<FormState> {
  const owner = await requireOwner();
  const result = await removeBarberLogin(owner, forms.id.parse(barberId));
  refresh();
  return result.ok ? saved("Login removed.") : failed(GONE);
}
