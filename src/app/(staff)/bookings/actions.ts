"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { workSoon } from "@/app/soon";
import { homeFor, requireStaff, type Staff } from "@/auth/session";
import { failed, invalid, saved, type FormState } from "@/core/form-state";
import { formatTime, londonDate } from "@/core/time";
import { addWalkIn, bookForClient, markBooking, moveBooking, nextBookingToday } from "@/services/staff-bookings";
import * as forms from "./forms";

const GONE = "That booking can't be found. Go back and try again.";
const TAKEN = "That time has just been taken. Go back and choose another.";
const problems = {
  not_found: GONE,
  not_offered: "That barber doesn't offer this service at the moment.",
  outside_hours: "That's outside working hours, or runs into a break.",
  slot_taken: TAKEN,
  in_the_past: "That time has passed. Go back and choose another.",
  not_open: "This booking is already finished or cancelled.",
  not_started: "This booking hasn't started yet.",
};

const refresh = () => revalidatePath("/", "layout");
const dayPage = (staff: Staff, at: Date) => {
  const date = londonDate(at);
  return date === londonDate(new Date()) ? homeFor(staff) : `${homeFor(staff)}?date=${date}`;
};

export async function mark(bookingId: string, status: string): Promise<FormState> {
  const staff = await requireStaff();
  const wanted = forms.status.parse(status);
  const result = await markBooking(staff, forms.id.parse(bookingId), wanted, new Date());
  refresh();
  workSoon(staff.shop_id);
  if (result.ok) return saved(wanted === "cancelled" ? "Cancelled." : "Saved.");
  if (result.error === "slot_taken") return failed("Someone else now has part of that time, so this can't be undone.");
  return failed(problems[result.error]);
}

export async function createBooking(_: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input = forms.phoneForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const { service, barber, at, name, email } = input.data;
  const result = await bookForClient(staff, { serviceId: service, barberId: barber, startsAt: at, name, email }, new Date());
  if (!result.ok) return failed(problems[result.error]);
  refresh();
  workSoon(staff.shop_id);
  redirect(dayPage(staff, at));
}

export async function seatWalkIn(_: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input = forms.walkInForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const { service, barber, name } = input.data;
  const now = new Date();
  const result = await addWalkIn(staff, { serviceId: service, barberId: barber, name }, now);
  if (!result.ok) {
    if (result.error !== "slot_taken") return failed(problems[result.error]);
    const next = await nextBookingToday(staff, barber, now);
    return failed(next
      ? `That doesn't fit. The next booking is at ${formatTime(next)}. If the chair is empty, mark the current booking done first.`
      : "That doesn't fit. Mark the current booking done first, or check for time off.");
  }
  refresh();
  redirect(homeFor(staff));
}

export async function moveTo(bookingId: string, _: FormState, form: FormData): Promise<FormState> {
  const staff = await requireStaff();
  const input = forms.moveForm.safeParse(Object.fromEntries(form));
  if (!input.success) return failed(TAKEN);
  const id = forms.id.parse(bookingId);
  const result = await moveBooking(staff, id, { barberId: input.data.barber, startsAt: input.data.at }, new Date());
  if (!result.ok) return failed(problems[result.error]);
  refresh();
  workSoon(staff.shop_id);
  redirect(`/bookings/${id}`);
}
